import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import {
  assertRowRecord,
  getRequiredBoolean,
  getRequiredEnum,
  getRequiredString,
  nowIso,
  readBaseRecord,
  toSqliteBool,
} from '../row-utils.js';
import type { ServerPlatform, ServerRecord } from '../types.js';

type SqlParam = string | number | null;

const SERVER_PLATFORMS: readonly ServerPlatform[] = ['windows', 'linux', 'darwin'];

export type CreateServerInput = {
  id?: string | undefined;
  name: string;
  hostname: string;
  host: string;
  platform: ServerPlatform;
  arch: string;
  isLocal?: boolean | undefined;
  status?: string | undefined;
  disabled?: boolean | undefined;
};

export type UpdateServerInput = {
  name?: string | undefined;
  hostname?: string | undefined;
  host?: string | undefined;
  platform?: ServerPlatform | undefined;
  arch?: string | undefined;
  isLocal?: boolean | undefined;
  status?: string | undefined;
  disabled?: boolean | undefined;
};

export type ListServersOptions = {
  includeDeleted?: boolean | undefined;
  includeDisabled?: boolean | undefined;
  platform?: ServerPlatform | undefined;
  isLocal?: boolean | undefined;
};

export type ServersRepository = {
  create: (input: CreateServerInput) => ServerRecord;
  findById: (id: string, includeDeleted?: boolean) => ServerRecord | null;
  findByName: (name: string, includeDeleted?: boolean) => ServerRecord | null;
  findLocal: (includeDeleted?: boolean) => ServerRecord | null;
  list: (options?: ListServersOptions) => ServerRecord[];
  update: (id: string, input: UpdateServerInput) => ServerRecord | null;
  softDelete: (id: string) => boolean;
  restore: (id: string) => boolean;
  hardDelete: (id: string) => boolean;
};

const mapServerRow = (rawRow: unknown): ServerRecord => {
  const row = assertRowRecord(rawRow, 'server row');
  return {
    ...readBaseRecord(row),
    name: getRequiredString(row, 'name'),
    hostname: getRequiredString(row, 'hostname'),
    host: getRequiredString(row, 'host'),
    platform: getRequiredEnum(row, 'platform', SERVER_PLATFORMS),
    arch: getRequiredString(row, 'arch'),
    isLocal: getRequiredBoolean(row, 'is_local'),
    status: getRequiredString(row, 'status'),
  };
};

export const createServersRepository = (database: DatabaseSync): ServersRepository => {
  const findById = (id: string, includeDeleted = false): ServerRecord | null => {
    const sql = includeDeleted
      ? 'SELECT * FROM servers WHERE id = ? LIMIT 1'
      : 'SELECT * FROM servers WHERE id = ? AND deleted_at IS NULL LIMIT 1';
    const row = database.prepare(sql).get(id);
    return row === undefined ? null : mapServerRow(row);
  };

  const findByName = (name: string, includeDeleted = false): ServerRecord | null => {
    const sql = includeDeleted
      ? 'SELECT * FROM servers WHERE name = ? LIMIT 1'
      : 'SELECT * FROM servers WHERE name = ? AND deleted_at IS NULL LIMIT 1';
    const row = database.prepare(sql).get(name);
    return row === undefined ? null : mapServerRow(row);
  };

  const findLocal = (includeDeleted = false): ServerRecord | null => {
    const sql = includeDeleted
      ? 'SELECT * FROM servers WHERE is_local = 1 ORDER BY created_at ASC LIMIT 1'
      : 'SELECT * FROM servers WHERE is_local = 1 AND deleted_at IS NULL ORDER BY created_at ASC LIMIT 1';
    const row = database.prepare(sql).get();
    return row === undefined ? null : mapServerRow(row);
  };

  const list = (options?: ListServersOptions): ServerRecord[] => {
    const conditions: string[] = [];
    const params: SqlParam[] = [];

    if (!options?.includeDeleted) {
      conditions.push('deleted_at IS NULL');
    }
    if (options?.includeDisabled === false) {
      conditions.push('disabled = 0');
    }
    if (options?.platform !== undefined) {
      conditions.push('platform = ?');
      params.push(options.platform);
    }
    if (options?.isLocal !== undefined) {
      conditions.push('is_local = ?');
      params.push(toSqliteBool(options.isLocal));
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const rows = database
      .prepare(`SELECT * FROM servers ${whereClause} ORDER BY created_at ASC`)
      .all(...params);
    return rows.map(mapServerRow);
  };

  const create = (input: CreateServerInput): ServerRecord => {
    const id = input.id?.trim() || randomUUID();
    const createdAt = nowIso();
    database
      .prepare(
        `INSERT INTO servers (
          id, created_at, updated_at, deleted_at, disabled,
          name, hostname, host, platform, arch, is_local, status
        ) VALUES (?, ?, NULL, NULL, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        createdAt,
        toSqliteBool(input.disabled ?? false),
        input.name,
        input.hostname,
        input.host,
        input.platform,
        input.arch,
        toSqliteBool(input.isLocal ?? false),
        input.status ?? 'online',
      );

    const created = findById(id, true);
    if (created === null) {
      throw new Error(`Failed to load newly created server "${id}".`);
    }
    return created;
  };

  const update = (id: string, input: UpdateServerInput): ServerRecord | null => {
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
    if (input.hostname !== undefined) {
      setClauses.push('hostname = ?');
      params.push(input.hostname);
    }
    if (input.host !== undefined) {
      setClauses.push('host = ?');
      params.push(input.host);
    }
    if (input.platform !== undefined) {
      setClauses.push('platform = ?');
      params.push(input.platform);
    }
    if (input.arch !== undefined) {
      setClauses.push('arch = ?');
      params.push(input.arch);
    }
    if (input.isLocal !== undefined) {
      setClauses.push('is_local = ?');
      params.push(toSqliteBool(input.isLocal));
    }
    if (input.status !== undefined) {
      setClauses.push('status = ?');
      params.push(input.status);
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
      .prepare(`UPDATE servers SET ${setClauses.join(', ')} WHERE id = ? AND deleted_at IS NULL`)
      .run(...params);

    return findById(id);
  };

  const softDelete = (id: string): boolean => {
    const timestamp = nowIso();
    const result = database
      .prepare(
        'UPDATE servers SET deleted_at = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL',
      )
      .run(timestamp, timestamp, id);
    return Number(result.changes) > 0;
  };

  const restore = (id: string): boolean => {
    const result = database
      .prepare(
        'UPDATE servers SET deleted_at = NULL, updated_at = ? WHERE id = ? AND deleted_at IS NOT NULL',
      )
      .run(nowIso(), id);
    return Number(result.changes) > 0;
  };

  const hardDelete = (id: string): boolean => {
    const result = database.prepare('DELETE FROM servers WHERE id = ?').run(id);
    return Number(result.changes) > 0;
  };

  return {
    create,
    findById,
    findByName,
    findLocal,
    list,
    update,
    softDelete,
    restore,
    hardDelete,
  };
};
