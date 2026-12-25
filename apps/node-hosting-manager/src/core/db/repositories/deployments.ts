import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import {
  assertRowRecord,
  getNullableString,
  getRequiredEnum,
  getRequiredString,
  nowIso,
  readBaseRecord,
  toSqliteBool,
} from '../row-utils.js';
import type { DeploymentRecord, DeploymentStatus } from '../types.js';

type SqlParam = string | number | null;

const DEPLOYMENT_STATUSES: readonly DeploymentStatus[] = [
  'pending',
  'running',
  'succeeded',
  'failed',
  'rolled_back',
];

export type CreateDeploymentInput = {
  id?: string | undefined;
  appId: string;
  triggeredBy?: string | null | undefined;
  status: DeploymentStatus;
  ref?: string | null | undefined;
  logSummary?: string | null | undefined;
  startedAt?: string | undefined;
  finishedAt?: string | null | undefined;
  disabled?: boolean | undefined;
};

export type UpdateDeploymentInput = {
  status?: DeploymentStatus | undefined;
  ref?: string | null | undefined;
  logSummary?: string | null | undefined;
  finishedAt?: string | null | undefined;
  disabled?: boolean | undefined;
};

export type ListDeploymentsOptions = {
  appId?: string | undefined;
  triggeredBy?: string | null | undefined;
  status?: DeploymentStatus | undefined;
  includeDeleted?: boolean | undefined;
  includeDisabled?: boolean | undefined;
  limit?: number | undefined;
  offset?: number | undefined;
};

export type DeploymentsRepository = {
  create: (input: CreateDeploymentInput) => DeploymentRecord;
  findById: (id: string, includeDeleted?: boolean) => DeploymentRecord | null;
  findLatestByAppId: (appId: string, includeDeleted?: boolean) => DeploymentRecord | null;
  list: (options?: ListDeploymentsOptions) => DeploymentRecord[];
  update: (id: string, input: UpdateDeploymentInput) => DeploymentRecord | null;
  softDelete: (id: string) => boolean;
  restore: (id: string) => boolean;
  hardDelete: (id: string) => boolean;
};

const mapDeploymentRow = (rawRow: unknown): DeploymentRecord => {
  const row = assertRowRecord(rawRow, 'deployment row');
  return {
    ...readBaseRecord(row),
    appId: getRequiredString(row, 'app_id'),
    triggeredBy: getNullableString(row, 'triggered_by'),
    status: getRequiredEnum(row, 'status', DEPLOYMENT_STATUSES),
    ref: getNullableString(row, 'ref'),
    logSummary: getNullableString(row, 'log_summary'),
    startedAt: getRequiredString(row, 'started_at'),
    finishedAt: getNullableString(row, 'finished_at'),
  };
};

export const createDeploymentsRepository = (database: DatabaseSync): DeploymentsRepository => {
  const findById = (id: string, includeDeleted = false): DeploymentRecord | null => {
    const sql = includeDeleted
      ? 'SELECT * FROM deployments WHERE id = ? LIMIT 1'
      : 'SELECT * FROM deployments WHERE id = ? AND deleted_at IS NULL LIMIT 1';
    const row = database.prepare(sql).get(id);
    return row === undefined ? null : mapDeploymentRow(row);
  };

  const findLatestByAppId = (appId: string, includeDeleted = false): DeploymentRecord | null => {
    const sql = includeDeleted
      ? 'SELECT * FROM deployments WHERE app_id = ? ORDER BY started_at DESC, rowid DESC LIMIT 1'
      : 'SELECT * FROM deployments WHERE app_id = ? AND deleted_at IS NULL ORDER BY started_at DESC, rowid DESC LIMIT 1';
    const row = database.prepare(sql).get(appId);
    return row === undefined ? null : mapDeploymentRow(row);
  };

  const list = (options?: ListDeploymentsOptions): DeploymentRecord[] => {
    const conditions: string[] = [];
    const params: SqlParam[] = [];

    if (!options?.includeDeleted) {
      conditions.push('deleted_at IS NULL');
    }
    if (options?.includeDisabled === false) {
      conditions.push('disabled = 0');
    }
    if (options?.appId !== undefined) {
      conditions.push('app_id = ?');
      params.push(options.appId);
    }
    if (options?.triggeredBy === null) {
      conditions.push('triggered_by IS NULL');
    } else if (options?.triggeredBy !== undefined) {
      conditions.push('triggered_by = ?');
      params.push(options.triggeredBy);
    }
    if (options?.status !== undefined) {
      conditions.push('status = ?');
      params.push(options.status);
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
        `SELECT * FROM deployments ${whereClause} ORDER BY started_at DESC, rowid DESC ${paginationClause}`,
      )
      .all(...params);
    return rows.map(mapDeploymentRow);
  };

  const create = (input: CreateDeploymentInput): DeploymentRecord => {
    const id = input.id?.trim() || randomUUID();
    const createdAt = nowIso();
    const startedAt = input.startedAt ?? createdAt;

    database
      .prepare(
        `INSERT INTO deployments (
          id, created_at, updated_at, deleted_at, disabled,
          app_id, triggered_by, status, ref, log_summary, started_at, finished_at
        ) VALUES (?, ?, NULL, NULL, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        createdAt,
        toSqliteBool(input.disabled ?? false),
        input.appId,
        input.triggeredBy ?? null,
        input.status,
        input.ref ?? null,
        input.logSummary ?? null,
        startedAt,
        input.finishedAt ?? null,
      );

    const created = findById(id, true);
    if (created === null) {
      throw new Error(`Failed to load newly created deployment "${id}".`);
    }
    return created;
  };

  const update = (id: string, input: UpdateDeploymentInput): DeploymentRecord | null => {
    const existing = findById(id);
    if (existing === null) {
      return null;
    }

    const setClauses: string[] = [];
    const params: SqlParam[] = [];

    if (input.status !== undefined) {
      setClauses.push('status = ?');
      params.push(input.status);
    }
    if (input.ref !== undefined) {
      setClauses.push('ref = ?');
      params.push(input.ref);
    }
    if (input.logSummary !== undefined) {
      setClauses.push('log_summary = ?');
      params.push(input.logSummary);
    }
    if (input.finishedAt !== undefined) {
      setClauses.push('finished_at = ?');
      params.push(input.finishedAt);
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
        `UPDATE deployments SET ${setClauses.join(', ')} WHERE id = ? AND deleted_at IS NULL`,
      )
      .run(...params);

    return findById(id);
  };

  const softDelete = (id: string): boolean => {
    const timestamp = nowIso();
    const result = database
      .prepare(
        'UPDATE deployments SET deleted_at = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL',
      )
      .run(timestamp, timestamp, id);
    return Number(result.changes) > 0;
  };

  const restore = (id: string): boolean => {
    const result = database
      .prepare(
        'UPDATE deployments SET deleted_at = NULL, updated_at = ? WHERE id = ? AND deleted_at IS NOT NULL',
      )
      .run(nowIso(), id);
    return Number(result.changes) > 0;
  };

  const hardDelete = (id: string): boolean => {
    const result = database.prepare('DELETE FROM deployments WHERE id = ?').run(id);
    return Number(result.changes) > 0;
  };

  return {
    create,
    findById,
    findLatestByAppId,
    list,
    update,
    softDelete,
    restore,
    hardDelete,
  };
};
