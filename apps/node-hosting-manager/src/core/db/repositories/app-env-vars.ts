import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import {
  assertRowRecord,
  getRequiredBoolean,
  getRequiredString,
  nowIso,
  readBaseRecord,
  toSqliteBool,
} from '../row-utils.js';
import type { AppEnvVarRecord } from '../types.js';

type SqlParam = string | number | null;

export type CreateAppEnvVarInput = {
  id?: string | undefined;
  appId: string;
  key: string;
  encryptedValue: string;
  isSecret?: boolean | undefined;
  disabled?: boolean | undefined;
};

export type UpdateAppEnvVarInput = {
  key?: string | undefined;
  encryptedValue?: string | undefined;
  isSecret?: boolean | undefined;
  disabled?: boolean | undefined;
};

export type ListAppEnvVarsOptions = {
  includeDeleted?: boolean | undefined;
  includeDisabled?: boolean | undefined;
};

export type AppEnvVarsRepository = {
  create: (input: CreateAppEnvVarInput) => AppEnvVarRecord;
  upsert: (input: CreateAppEnvVarInput) => AppEnvVarRecord;
  findById: (id: string, includeDeleted?: boolean) => AppEnvVarRecord | null;
  findByAppAndKey: (appId: string, key: string, includeDeleted?: boolean) => AppEnvVarRecord | null;
  listByAppId: (appId: string, options?: ListAppEnvVarsOptions) => AppEnvVarRecord[];
  update: (id: string, input: UpdateAppEnvVarInput) => AppEnvVarRecord | null;
  softDelete: (id: string) => boolean;
  softDeleteByAppAndKey: (appId: string, key: string) => boolean;
  restore: (id: string) => boolean;
  hardDelete: (id: string) => boolean;
  hardDeleteByAppAndKey: (appId: string, key: string) => boolean;
};

const mapAppEnvVarRow = (rawRow: unknown): AppEnvVarRecord => {
  const row = assertRowRecord(rawRow, 'app env var row');
  return {
    ...readBaseRecord(row),
    appId: getRequiredString(row, 'app_id'),
    key: getRequiredString(row, 'key'),
    encryptedValue: getRequiredString(row, 'encrypted_value'),
    isSecret: getRequiredBoolean(row, 'is_secret'),
  };
};

export const createAppEnvVarsRepository = (database: DatabaseSync): AppEnvVarsRepository => {
  const findById = (id: string, includeDeleted = false): AppEnvVarRecord | null => {
    const sql = includeDeleted
      ? 'SELECT * FROM app_env_vars WHERE id = ? LIMIT 1'
      : 'SELECT * FROM app_env_vars WHERE id = ? AND deleted_at IS NULL LIMIT 1';
    const row = database.prepare(sql).get(id);
    return row === undefined ? null : mapAppEnvVarRow(row);
  };

  const findByAppAndKey = (
    appId: string,
    key: string,
    includeDeleted = false,
  ): AppEnvVarRecord | null => {
    const sql = includeDeleted
      ? 'SELECT * FROM app_env_vars WHERE app_id = ? AND key = ? LIMIT 1'
      : 'SELECT * FROM app_env_vars WHERE app_id = ? AND key = ? AND deleted_at IS NULL LIMIT 1';
    const row = database.prepare(sql).get(appId, key);
    return row === undefined ? null : mapAppEnvVarRow(row);
  };

  const listByAppId = (appId: string, options?: ListAppEnvVarsOptions): AppEnvVarRecord[] => {
    const conditions: string[] = ['app_id = ?'];
    const params: SqlParam[] = [appId];

    if (!options?.includeDeleted) {
      conditions.push('deleted_at IS NULL');
    }
    if (options?.includeDisabled === false) {
      conditions.push('disabled = 0');
    }

    const rows = database
      .prepare(`SELECT * FROM app_env_vars WHERE ${conditions.join(' AND ')} ORDER BY key ASC`)
      .all(...params);
    return rows.map(mapAppEnvVarRow);
  };

  const create = (input: CreateAppEnvVarInput): AppEnvVarRecord => {
    const id = input.id?.trim() || randomUUID();
    const createdAt = nowIso();
    database
      .prepare(
        `INSERT INTO app_env_vars (
          id, created_at, updated_at, deleted_at, disabled,
          app_id, key, encrypted_value, is_secret
        ) VALUES (?, ?, NULL, NULL, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        createdAt,
        toSqliteBool(input.disabled ?? false),
        input.appId,
        input.key,
        input.encryptedValue,
        toSqliteBool(input.isSecret ?? true),
      );

    const created = findById(id, true);
    if (created === null) {
      throw new Error(`Failed to load newly created app env var "${id}".`);
    }
    return created;
  };

  const upsert = (input: CreateAppEnvVarInput): AppEnvVarRecord => {
    const id = input.id?.trim() || randomUUID();
    const timestamp = nowIso();
    database
      .prepare(
        `INSERT INTO app_env_vars (
          id, created_at, updated_at, deleted_at, disabled,
          app_id, key, encrypted_value, is_secret
        ) VALUES (?, ?, NULL, NULL, ?, ?, ?, ?, ?)
        ON CONFLICT(app_id, key) DO UPDATE SET
          encrypted_value = excluded.encrypted_value,
          is_secret = excluded.is_secret,
          disabled = excluded.disabled,
          deleted_at = NULL,
          updated_at = excluded.created_at`,
      )
      .run(
        id,
        timestamp,
        toSqliteBool(input.disabled ?? false),
        input.appId,
        input.key,
        input.encryptedValue,
        toSqliteBool(input.isSecret ?? true),
      );

    const saved = findByAppAndKey(input.appId, input.key, true);
    if (saved === null) {
      throw new Error(
        `Failed to load upserted app env var "${input.key}" for app "${input.appId}".`,
      );
    }
    return saved;
  };

  const update = (id: string, input: UpdateAppEnvVarInput): AppEnvVarRecord | null => {
    const existing = findById(id);
    if (existing === null) {
      return null;
    }

    const setClauses: string[] = [];
    const params: SqlParam[] = [];

    if (input.key !== undefined) {
      setClauses.push('key = ?');
      params.push(input.key);
    }
    if (input.encryptedValue !== undefined) {
      setClauses.push('encrypted_value = ?');
      params.push(input.encryptedValue);
    }
    if (input.isSecret !== undefined) {
      setClauses.push('is_secret = ?');
      params.push(toSqliteBool(input.isSecret));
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
      .prepare(
        `UPDATE app_env_vars SET ${setClauses.join(', ')} WHERE id = ? AND deleted_at IS NULL`,
      )
      .run(...params);

    return findById(id);
  };

  const softDelete = (id: string): boolean => {
    const timestamp = nowIso();
    const result = database
      .prepare(
        'UPDATE app_env_vars SET deleted_at = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL',
      )
      .run(timestamp, timestamp, id);
    return Number(result.changes) > 0;
  };

  const softDeleteByAppAndKey = (appId: string, key: string): boolean => {
    const timestamp = nowIso();
    const result = database
      .prepare(
        `UPDATE app_env_vars
         SET deleted_at = ?, updated_at = ?
         WHERE app_id = ? AND key = ? AND deleted_at IS NULL`,
      )
      .run(timestamp, timestamp, appId, key);
    return Number(result.changes) > 0;
  };

  const restore = (id: string): boolean => {
    const result = database
      .prepare(
        'UPDATE app_env_vars SET deleted_at = NULL, updated_at = ? WHERE id = ? AND deleted_at IS NOT NULL',
      )
      .run(nowIso(), id);
    return Number(result.changes) > 0;
  };

  const hardDelete = (id: string): boolean => {
    const result = database.prepare('DELETE FROM app_env_vars WHERE id = ?').run(id);
    return Number(result.changes) > 0;
  };

  const hardDeleteByAppAndKey = (appId: string, key: string): boolean => {
    const result = database
      .prepare('DELETE FROM app_env_vars WHERE app_id = ? AND key = ?')
      .run(appId, key);
    return Number(result.changes) > 0;
  };

  return {
    create,
    upsert,
    findById,
    findByAppAndKey,
    listByAppId,
    update,
    softDelete,
    softDeleteByAppAndKey,
    restore,
    hardDelete,
    hardDeleteByAppAndKey,
  };
};
