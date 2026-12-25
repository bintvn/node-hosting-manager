import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import {
  assertRowRecord,
  getNullableString,
  getRequiredString,
  getStringArray,
  nowIso,
  readBaseRecord,
  toSqliteBool,
} from '../row-utils.js';
import type { ApiKeyRecord } from '../types.js';

type SqlParam = string | number | null;

export type CreateApiKeyInput = {
  id?: string | undefined;
  userId: string;
  name: string;
  keyPrefix: string;
  keyHash: string;
  scopes?: string[] | undefined;
  lastUsedAt?: string | null | undefined;
  expiresAt?: string | null | undefined;
  revokedAt?: string | null | undefined;
  disabled?: boolean | undefined;
};

export type UpdateApiKeyInput = {
  name?: string | undefined;
  scopes?: string[] | undefined;
  lastUsedAt?: string | null | undefined;
  expiresAt?: string | null | undefined;
  revokedAt?: string | null | undefined;
  disabled?: boolean | undefined;
};

export type ListApiKeysOptions = {
  userId?: string | undefined;
  includeDeleted?: boolean | undefined;
  includeDisabled?: boolean | undefined;
  includeRevoked?: boolean | undefined;
};

export type ApiKeysRepository = {
  create: (input: CreateApiKeyInput) => ApiKeyRecord;
  findById: (id: string, includeDeleted?: boolean) => ApiKeyRecord | null;
  findByKeyHash: (keyHash: string, includeDeleted?: boolean) => ApiKeyRecord | null;
  findActiveByKeyHash: (keyHash: string, now?: string) => ApiKeyRecord | null;
  list: (options?: ListApiKeysOptions) => ApiKeyRecord[];
  touch: (id: string, now?: string) => boolean;
  update: (id: string, input: UpdateApiKeyInput) => ApiKeyRecord | null;
  revoke: (id: string, revokedAt?: string) => boolean;
  softDelete: (id: string) => boolean;
  restore: (id: string) => boolean;
  hardDelete: (id: string) => boolean;
};

const mapApiKeyRow = (rawRow: unknown): ApiKeyRecord => {
  const row = assertRowRecord(rawRow, 'api key row');
  return {
    ...readBaseRecord(row),
    userId: getRequiredString(row, 'user_id'),
    name: getRequiredString(row, 'name'),
    keyPrefix: getRequiredString(row, 'key_prefix'),
    keyHash: getRequiredString(row, 'key_hash'),
    scopes: getStringArray(row, 'scopes_json'),
    lastUsedAt: getNullableString(row, 'last_used_at'),
    expiresAt: getNullableString(row, 'expires_at'),
    revokedAt: getNullableString(row, 'revoked_at'),
  };
};

export const createApiKeysRepository = (database: DatabaseSync): ApiKeysRepository => {
  const findById = (id: string, includeDeleted = false): ApiKeyRecord | null => {
    const sql = includeDeleted
      ? 'SELECT * FROM api_keys WHERE id = ? LIMIT 1'
      : 'SELECT * FROM api_keys WHERE id = ? AND deleted_at IS NULL LIMIT 1';
    const row = database.prepare(sql).get(id);
    return row === undefined ? null : mapApiKeyRow(row);
  };

  const findByKeyHash = (keyHash: string, includeDeleted = false): ApiKeyRecord | null => {
    const sql = includeDeleted
      ? 'SELECT * FROM api_keys WHERE key_hash = ? LIMIT 1'
      : 'SELECT * FROM api_keys WHERE key_hash = ? AND deleted_at IS NULL LIMIT 1';
    const row = database.prepare(sql).get(keyHash);
    return row === undefined ? null : mapApiKeyRow(row);
  };

  const findActiveByKeyHash = (keyHash: string, now = nowIso()): ApiKeyRecord | null => {
    const row = database
      .prepare(
        `SELECT * FROM api_keys
         WHERE key_hash = ?
           AND deleted_at IS NULL
           AND disabled = 0
           AND revoked_at IS NULL
           AND (expires_at IS NULL OR expires_at > ?)
         LIMIT 1`,
      )
      .get(keyHash, now);
    return row === undefined ? null : mapApiKeyRow(row);
  };

  const list = (options?: ListApiKeysOptions): ApiKeyRecord[] => {
    const conditions: string[] = [];
    const params: SqlParam[] = [];

    if (!options?.includeDeleted) {
      conditions.push('deleted_at IS NULL');
    }
    if (options?.includeDisabled === false) {
      conditions.push('disabled = 0');
    }
    if (options?.includeRevoked === false) {
      conditions.push('revoked_at IS NULL');
    }
    if (options?.userId !== undefined) {
      conditions.push('user_id = ?');
      params.push(options.userId);
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const rows = database
      .prepare(`SELECT * FROM api_keys ${whereClause} ORDER BY created_at DESC`)
      .all(...params);
    return rows.map(mapApiKeyRow);
  };

  const create = (input: CreateApiKeyInput): ApiKeyRecord => {
    const id = input.id?.trim() || randomUUID();
    const createdAt = nowIso();
    database
      .prepare(
        `INSERT INTO api_keys (
          id, created_at, updated_at, deleted_at, disabled,
          user_id, name, key_prefix, key_hash, scopes_json,
          last_used_at, expires_at, revoked_at
        ) VALUES (?, ?, NULL, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        createdAt,
        toSqliteBool(input.disabled ?? false),
        input.userId,
        input.name,
        input.keyPrefix,
        input.keyHash,
        JSON.stringify(input.scopes ?? []),
        input.lastUsedAt ?? null,
        input.expiresAt ?? null,
        input.revokedAt ?? null,
      );

    const created = findById(id, true);
    if (created === null) {
      throw new Error(`Failed to load newly created api key "${id}".`);
    }
    return created;
  };

  const touch = (id: string, now = nowIso()): boolean => {
    const result = database
      .prepare(
        'UPDATE api_keys SET last_used_at = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL',
      )
      .run(now, now, id);
    return Number(result.changes) > 0;
  };

  const update = (id: string, input: UpdateApiKeyInput): ApiKeyRecord | null => {
    const existing = findById(id);
    if (existing === null) {
      return null;
    }

    const setClauses: string[] = [];
    const params: SqlParam[] = [];

    if (input.name !== undefined) {
      setClauses.push('name = ?');
      params.push(input.name);
    }
    if (input.scopes !== undefined) {
      setClauses.push('scopes_json = ?');
      params.push(JSON.stringify(input.scopes));
    }
    if (input.lastUsedAt !== undefined) {
      setClauses.push('last_used_at = ?');
      params.push(input.lastUsedAt);
    }
    if (input.expiresAt !== undefined) {
      setClauses.push('expires_at = ?');
      params.push(input.expiresAt);
    }
    if (input.revokedAt !== undefined) {
      setClauses.push('revoked_at = ?');
      params.push(input.revokedAt);
    }
    if (input.disabled !== undefined) {
      setClauses.push('disabled = ?');
      params.push(toSqliteBool(input.disabled));
    }

    if (setClauses.length === 0) {
      return existing;
    }

    setClauses.push('updated_at = ?');
    params.push(nowIso());
    params.push(id);

    database
      .prepare(`UPDATE api_keys SET ${setClauses.join(', ')} WHERE id = ? AND deleted_at IS NULL`)
      .run(...params);

    return findById(id);
  };

  const revoke = (id: string, revokedAt = nowIso()): boolean => {
    const result = database
      .prepare(
        `UPDATE api_keys
         SET revoked_at = ?, disabled = 1, updated_at = ?
         WHERE id = ? AND deleted_at IS NULL AND revoked_at IS NULL`,
      )
      .run(revokedAt, revokedAt, id);
    return Number(result.changes) > 0;
  };

  const softDelete = (id: string): boolean => {
    const timestamp = nowIso();
    const result = database
      .prepare(
        'UPDATE api_keys SET deleted_at = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL',
      )
      .run(timestamp, timestamp, id);
    return Number(result.changes) > 0;
  };

  const restore = (id: string): boolean => {
    const result = database
      .prepare(
        'UPDATE api_keys SET deleted_at = NULL, updated_at = ? WHERE id = ? AND deleted_at IS NOT NULL',
      )
      .run(nowIso(), id);
    return Number(result.changes) > 0;
  };

  const hardDelete = (id: string): boolean => {
    const result = database.prepare('DELETE FROM api_keys WHERE id = ?').run(id);
    return Number(result.changes) > 0;
  };

  return {
    create,
    findById,
    findByKeyHash,
    findActiveByKeyHash,
    list,
    touch,
    update,
    revoke,
    softDelete,
    restore,
    hardDelete,
  };
};
