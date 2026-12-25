import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import {
  assertRowRecord,
  getNullableString,
  getRequiredString,
  nowIso,
  readBaseRecord,
  toSqliteBool,
} from '../row-utils.js';
import type { AuditLogRecord } from '../types.js';

type SqlParam = string | number | null;

export type CreateAuditLogInput = {
  id?: string | undefined;
  actorUserId?: string | null | undefined;
  action: string;
  targetType: string;
  targetId?: string | null | undefined;
  metadataJson?: string | undefined;
  disabled?: boolean | undefined;
};

export type ListAuditLogsOptions = {
  actorUserId?: string | null | undefined;
  action?: string | undefined;
  targetType?: string | undefined;
  targetId?: string | null | undefined;
  includeDeleted?: boolean | undefined;
  includeDisabled?: boolean | undefined;
  limit?: number | undefined;
  offset?: number | undefined;
};

export type AuditLogsRepository = {
  create: (input: CreateAuditLogInput) => AuditLogRecord;
  findById: (id: string, includeDeleted?: boolean) => AuditLogRecord | null;
  list: (options?: ListAuditLogsOptions) => AuditLogRecord[];
  softDelete: (id: string) => boolean;
  restore: (id: string) => boolean;
  hardDelete: (id: string) => boolean;
};

const mapAuditLogRow = (rawRow: unknown): AuditLogRecord => {
  const row = assertRowRecord(rawRow, 'audit log row');
  return {
    ...readBaseRecord(row),
    actorUserId: getNullableString(row, 'actor_user_id'),
    action: getRequiredString(row, 'action'),
    targetType: getRequiredString(row, 'target_type'),
    targetId: getNullableString(row, 'target_id'),
    metadataJson: getRequiredString(row, 'metadata_json'),
  };
};

export const createAuditLogsRepository = (database: DatabaseSync): AuditLogsRepository => {
  const findById = (id: string, includeDeleted = false): AuditLogRecord | null => {
    const sql = includeDeleted
      ? 'SELECT * FROM audit_logs WHERE id = ? LIMIT 1'
      : 'SELECT * FROM audit_logs WHERE id = ? AND deleted_at IS NULL LIMIT 1';
    const row = database.prepare(sql).get(id);
    return row === undefined ? null : mapAuditLogRow(row);
  };

  const list = (options?: ListAuditLogsOptions): AuditLogRecord[] => {
    const conditions: string[] = [];
    const params: SqlParam[] = [];

    if (!options?.includeDeleted) {
      conditions.push('deleted_at IS NULL');
    }
    if (options?.includeDisabled === false) {
      conditions.push('disabled = 0');
    }
    if (options?.actorUserId === null) {
      conditions.push('actor_user_id IS NULL');
    } else if (options?.actorUserId !== undefined) {
      conditions.push('actor_user_id = ?');
      params.push(options.actorUserId);
    }
    if (options?.action !== undefined) {
      conditions.push('action = ?');
      params.push(options.action);
    }
    if (options?.targetType !== undefined) {
      conditions.push('target_type = ?');
      params.push(options.targetType);
    }
    if (options?.targetId === null) {
      conditions.push('target_id IS NULL');
    } else if (options?.targetId !== undefined) {
      conditions.push('target_id = ?');
      params.push(options.targetId);
    }

    let paginationClause = '';
    if (options !== undefined && (options.limit !== undefined || options.offset !== undefined)) {
      const limit = options.limit ?? -1;
      if (options.limit !== undefined && (!Number.isInteger(options.limit) || options.limit < 1)) {
        throw new Error('Pagination "limit" must be a positive integer.');
      }
      const offset = options.offset ?? 0;
      if (!Number.isInteger(offset) || offset < 0) {
        throw new Error('Pagination "offset" must be a non-negative integer.');
      }
      paginationClause = 'LIMIT ? OFFSET ?';
      params.push(limit, offset);
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const rows = database
      .prepare(
        `SELECT * FROM audit_logs ${whereClause} ORDER BY created_at DESC, rowid DESC ${paginationClause}`,
      )
      .all(...params);
    return rows.map(mapAuditLogRow);
  };

  const create = (input: CreateAuditLogInput): AuditLogRecord => {
    const id = input.id?.trim() || randomUUID();
    const createdAt = nowIso();
    database
      .prepare(
        `INSERT INTO audit_logs (
          id, created_at, updated_at, deleted_at, disabled,
          actor_user_id, action, target_type, target_id, metadata_json
        ) VALUES (?, ?, NULL, NULL, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        createdAt,
        toSqliteBool(input.disabled ?? false),
        input.actorUserId ?? null,
        input.action,
        input.targetType,
        input.targetId ?? null,
        input.metadataJson ?? '{}',
      );

    const created = findById(id, true);
    if (created === null) {
      throw new Error(`Failed to load newly created audit log "${id}".`);
    }
    return created;
  };

  const softDelete = (id: string): boolean => {
    const timestamp = nowIso();
    const result = database
      .prepare(
        'UPDATE audit_logs SET deleted_at = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL',
      )
      .run(timestamp, timestamp, id);
    return Number(result.changes) > 0;
  };

  const restore = (id: string): boolean => {
    const result = database
      .prepare(
        'UPDATE audit_logs SET deleted_at = NULL, updated_at = ? WHERE id = ? AND deleted_at IS NOT NULL',
      )
      .run(nowIso(), id);
    return Number(result.changes) > 0;
  };

  const hardDelete = (id: string): boolean => {
    const result = database.prepare('DELETE FROM audit_logs WHERE id = ?').run(id);
    return Number(result.changes) > 0;
  };

  return {
    create,
    findById,
    list,
    softDelete,
    restore,
    hardDelete,
  };
};
