import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import {
  assertRowRecord,
  getRequiredString,
  nowIso,
  readBaseRecord,
  toSqliteBool,
} from '../row-utils.js';
import type { SessionRecord } from '../types.js';

type SqlParam = string | number | null;

export type CreateSessionInput = {
  id?: string | undefined;
  userId: string;
  tokenHash: string;
  expiresAt: string;
  lastUsedAt?: string | undefined;
  disabled?: boolean | undefined;
};

export type ListSessionsOptions = {
  includeDeleted?: boolean | undefined;
  includeDisabled?: boolean | undefined;
  onlyActive?: boolean | undefined;
  now?: string | undefined;
};

export type SessionsRepository = {
  create: (input: CreateSessionInput) => SessionRecord;
  findById: (id: string, includeDeleted?: boolean) => SessionRecord | null;
  findByTokenHash: (tokenHash: string, includeDeleted?: boolean) => SessionRecord | null;
  findActiveByTokenHash: (tokenHash: string, now?: string) => SessionRecord | null;
  listByUserId: (userId: string, options?: ListSessionsOptions) => SessionRecord[];
  touch: (id: string, now?: string) => boolean;
  softDelete: (id: string) => boolean;
  softDeleteByUserId: (userId: string) => number;
  restore: (id: string) => boolean;
  hardDelete: (id: string) => boolean;
  hardDeleteExpired: (now?: string) => number;
};

const mapSessionRow = (rawRow: unknown): SessionRecord => {
  const row = assertRowRecord(rawRow, 'session row');
  return {
    ...readBaseRecord(row),
    userId: getRequiredString(row, 'user_id'),
    tokenHash: getRequiredString(row, 'token_hash'),
    expiresAt: getRequiredString(row, 'expires_at'),
    lastUsedAt: getRequiredString(row, 'last_used_at'),
  };
};

export const createSessionsRepository = (database: DatabaseSync): SessionsRepository => {
  const findById = (id: string, includeDeleted = false): SessionRecord | null => {
    const sql = includeDeleted
      ? 'SELECT * FROM sessions WHERE id = ? LIMIT 1'
      : 'SELECT * FROM sessions WHERE id = ? AND deleted_at IS NULL LIMIT 1';
    const row = database.prepare(sql).get(id);
    return row === undefined ? null : mapSessionRow(row);
  };

  const findByTokenHash = (tokenHash: string, includeDeleted = false): SessionRecord | null => {
    const sql = includeDeleted
      ? 'SELECT * FROM sessions WHERE token_hash = ? LIMIT 1'
      : 'SELECT * FROM sessions WHERE token_hash = ? AND deleted_at IS NULL LIMIT 1';
    const row = database.prepare(sql).get(tokenHash);
    return row === undefined ? null : mapSessionRow(row);
  };

  const findActiveByTokenHash = (tokenHash: string, now = nowIso()): SessionRecord | null => {
    const row = database
      .prepare(
        `SELECT * FROM sessions
         WHERE token_hash = ?
           AND deleted_at IS NULL
           AND disabled = 0
           AND expires_at > ?
         LIMIT 1`,
      )
      .get(tokenHash, now);
    return row === undefined ? null : mapSessionRow(row);
  };

  const listByUserId = (userId: string, options?: ListSessionsOptions): SessionRecord[] => {
    const conditions: string[] = ['user_id = ?'];
    const params: SqlParam[] = [userId];

    if (options?.onlyActive) {
      conditions.push('deleted_at IS NULL', 'disabled = 0', 'expires_at > ?');
      params.push(options.now ?? nowIso());
    } else {
      if (!options?.includeDeleted) {
        conditions.push('deleted_at IS NULL');
      }
      if (options?.includeDisabled === false) {
        conditions.push('disabled = 0');
      }
    }

    const rows = database
      .prepare(`SELECT * FROM sessions WHERE ${conditions.join(' AND ')} ORDER BY created_at DESC`)
      .all(...params);
    return rows.map(mapSessionRow);
  };

  const create = (input: CreateSessionInput): SessionRecord => {
    const id = input.id?.trim() || randomUUID();
    const createdAt = nowIso();
    const lastUsedAt = input.lastUsedAt ?? createdAt;

    database
      .prepare(
        `INSERT INTO sessions (
          id, created_at, updated_at, deleted_at, disabled,
          user_id, token_hash, expires_at, last_used_at
        ) VALUES (?, ?, NULL, NULL, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        createdAt,
        toSqliteBool(input.disabled ?? false),
        input.userId,
        input.tokenHash,
        input.expiresAt,
        lastUsedAt,
      );

    const created = findById(id, true);
    if (created === null) {
      throw new Error(`Failed to load newly created session "${id}".`);
    }
    return created;
  };

  const touch = (id: string, now = nowIso()): boolean => {
    const result = database
      .prepare(
        'UPDATE sessions SET last_used_at = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL',
      )
      .run(now, now, id);
    return Number(result.changes) > 0;
  };

  const softDelete = (id: string): boolean => {
    const timestamp = nowIso();
    const result = database
      .prepare(
        'UPDATE sessions SET deleted_at = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL',
      )
      .run(timestamp, timestamp, id);
    return Number(result.changes) > 0;
  };

  const softDeleteByUserId = (userId: string): number => {
    const timestamp = nowIso();
    const result = database
      .prepare(
        'UPDATE sessions SET deleted_at = ?, updated_at = ? WHERE user_id = ? AND deleted_at IS NULL',
      )
      .run(timestamp, timestamp, userId);
    return Number(result.changes);
  };

  const restore = (id: string): boolean => {
    const result = database
      .prepare(
        'UPDATE sessions SET deleted_at = NULL, updated_at = ? WHERE id = ? AND deleted_at IS NOT NULL',
      )
      .run(nowIso(), id);
    return Number(result.changes) > 0;
  };

  const hardDelete = (id: string): boolean => {
    const result = database.prepare('DELETE FROM sessions WHERE id = ?').run(id);
    return Number(result.changes) > 0;
  };

  const hardDeleteExpired = (now = nowIso()): number => {
    const result = database.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(now);
    return Number(result.changes);
  };

  return {
    create,
    findById,
    findByTokenHash,
    findActiveByTokenHash,
    listByUserId,
    touch,
    softDelete,
    softDeleteByUserId,
    restore,
    hardDelete,
    hardDeleteExpired,
  };
};
