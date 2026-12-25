import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import {
  assertRowRecord,
  getNullableString,
  getRequiredBoolean,
  getRequiredEnum,
  getRequiredString,
  nowIso,
  readBaseRecord,
  toSqliteBool,
} from '../row-utils.js';
import type { DomainRecord, DomainSslMode } from '../types.js';

type SqlParam = string | number | null;

const DOMAIN_SSL_MODES: readonly DomainSslMode[] = ['none', 'auto', 'custom'];

export type CreateDomainInput = {
  id?: string | undefined;
  appId?: string | null | undefined;
  serverId: string;
  hostname: string;
  sslEnabled?: boolean | undefined;
  sslMode?: DomainSslMode | undefined;
  isPrimary?: boolean | undefined;
  disabled?: boolean | undefined;
};

export type UpdateDomainInput = {
  appId?: string | null | undefined;
  serverId?: string | undefined;
  hostname?: string | undefined;
  sslEnabled?: boolean | undefined;
  sslMode?: DomainSslMode | undefined;
  isPrimary?: boolean | undefined;
  disabled?: boolean | undefined;
};

export type ListDomainsOptions = {
  appId?: string | null | undefined;
  serverId?: string | undefined;
  sslEnabled?: boolean | undefined;
  sslMode?: DomainSslMode | undefined;
  isPrimary?: boolean | undefined;
  includeDeleted?: boolean | undefined;
  includeDisabled?: boolean | undefined;
};

export type DomainsRepository = {
  create: (input: CreateDomainInput) => DomainRecord;
  findById: (id: string, includeDeleted?: boolean) => DomainRecord | null;
  findByHostname: (hostname: string, includeDeleted?: boolean) => DomainRecord | null;
  list: (options?: ListDomainsOptions) => DomainRecord[];
  update: (id: string, input: UpdateDomainInput) => DomainRecord | null;
  softDelete: (id: string) => boolean;
  restore: (id: string) => boolean;
  hardDelete: (id: string) => boolean;
};

const mapDomainRow = (rawRow: unknown): DomainRecord => {
  const row = assertRowRecord(rawRow, 'domain row');
  return {
    ...readBaseRecord(row),
    appId: getNullableString(row, 'app_id'),
    serverId: getRequiredString(row, 'server_id'),
    hostname: getRequiredString(row, 'hostname'),
    sslEnabled: getRequiredBoolean(row, 'ssl_enabled'),
    sslMode: getRequiredEnum(row, 'ssl_mode', DOMAIN_SSL_MODES),
    isPrimary: getRequiredBoolean(row, 'is_primary'),
  };
};

export const createDomainsRepository = (database: DatabaseSync): DomainsRepository => {
  const findById = (id: string, includeDeleted = false): DomainRecord | null => {
    const sql = includeDeleted
      ? 'SELECT * FROM domains WHERE id = ? LIMIT 1'
      : 'SELECT * FROM domains WHERE id = ? AND deleted_at IS NULL LIMIT 1';
    const row = database.prepare(sql).get(id);
    return row === undefined ? null : mapDomainRow(row);
  };

  const findByHostname = (hostname: string, includeDeleted = false): DomainRecord | null => {
    const sql = includeDeleted
      ? 'SELECT * FROM domains WHERE hostname = ? LIMIT 1'
      : 'SELECT * FROM domains WHERE hostname = ? AND deleted_at IS NULL LIMIT 1';
    const row = database.prepare(sql).get(hostname);
    return row === undefined ? null : mapDomainRow(row);
  };

  const list = (options?: ListDomainsOptions): DomainRecord[] => {
    const conditions: string[] = [];
    const params: SqlParam[] = [];

    if (!options?.includeDeleted) {
      conditions.push('deleted_at IS NULL');
    }
    if (options?.includeDisabled === false) {
      conditions.push('disabled = 0');
    }
    if (options?.appId === null) {
      conditions.push('app_id IS NULL');
    } else if (options?.appId !== undefined) {
      conditions.push('app_id = ?');
      params.push(options.appId);
    }
    if (options?.serverId !== undefined) {
      conditions.push('server_id = ?');
      params.push(options.serverId);
    }
    if (options?.sslEnabled !== undefined) {
      conditions.push('ssl_enabled = ?');
      params.push(toSqliteBool(options.sslEnabled));
    }
    if (options?.sslMode !== undefined) {
      conditions.push('ssl_mode = ?');
      params.push(options.sslMode);
    }
    if (options?.isPrimary !== undefined) {
      conditions.push('is_primary = ?');
      params.push(toSqliteBool(options.isPrimary));
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const rows = database
      .prepare(`SELECT * FROM domains ${whereClause} ORDER BY created_at ASC`)
      .all(...params);
    return rows.map(mapDomainRow);
  };

  const create = (input: CreateDomainInput): DomainRecord => {
    const id = input.id?.trim() || randomUUID();
    const createdAt = nowIso();
    database
      .prepare(
        `INSERT INTO domains (
          id, created_at, updated_at, deleted_at, disabled,
          app_id, server_id, hostname, ssl_enabled, ssl_mode, is_primary
        ) VALUES (?, ?, NULL, NULL, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        createdAt,
        toSqliteBool(input.disabled ?? false),
        input.appId ?? null,
        input.serverId,
        input.hostname,
        toSqliteBool(input.sslEnabled ?? false),
        input.sslMode ?? 'none',
        toSqliteBool(input.isPrimary ?? false),
      );

    const created = findById(id, true);
    if (created === null) {
      throw new Error(`Failed to load newly created domain "${id}".`);
    }
    return created;
  };

  const update = (id: string, input: UpdateDomainInput): DomainRecord | null => {
    const existing = findById(id);
    if (existing === null) {
      return null;
    }

    const setClauses: string[] = [];
    const params: SqlParam[] = [];

    if (input.appId !== undefined) {
      setClauses.push('app_id = ?');
      params.push(input.appId);
    }
    if (input.serverId !== undefined) {
      setClauses.push('server_id = ?');
      params.push(input.serverId);
    }
    if (input.hostname !== undefined) {
      setClauses.push('hostname = ?');
      params.push(input.hostname);
    }
    if (input.sslEnabled !== undefined) {
      setClauses.push('ssl_enabled = ?');
      params.push(toSqliteBool(input.sslEnabled));
    }
    if (input.sslMode !== undefined) {
      setClauses.push('ssl_mode = ?');
      params.push(input.sslMode);
    }
    if (input.isPrimary !== undefined) {
      setClauses.push('is_primary = ?');
      params.push(toSqliteBool(input.isPrimary));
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
      .prepare(`UPDATE domains SET ${setClauses.join(', ')} WHERE id = ? AND deleted_at IS NULL`)
      .run(...params);

    return findById(id);
  };

  const softDelete = (id: string): boolean => {
    const timestamp = nowIso();
    const result = database
      .prepare(
        'UPDATE domains SET deleted_at = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL',
      )
      .run(timestamp, timestamp, id);
    return Number(result.changes) > 0;
  };

  const restore = (id: string): boolean => {
    const result = database
      .prepare(
        'UPDATE domains SET deleted_at = NULL, updated_at = ? WHERE id = ? AND deleted_at IS NOT NULL',
      )
      .run(nowIso(), id);
    return Number(result.changes) > 0;
  };

  const hardDelete = (id: string): boolean => {
    const result = database.prepare('DELETE FROM domains WHERE id = ?').run(id);
    return Number(result.changes) > 0;
  };

  return {
    create,
    findById,
    findByHostname,
    list,
    update,
    softDelete,
    restore,
    hardDelete,
  };
};
