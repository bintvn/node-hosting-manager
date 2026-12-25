import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import {
  assertRowRecord,
  getNullableInteger,
  getNullableString,
  getRequiredBoolean,
  getRequiredEnum,
  getRequiredInteger,
  getRequiredString,
  getStringArray,
  nowIso,
  readBaseRecord,
  toSqliteBool,
} from '../row-utils.js';
import type { AppDesiredState, AppRecord } from '../types.js';

type SqlParam = string | number | null;

const APP_DESIRED_STATES: readonly AppDesiredState[] = ['running', 'stopped'];

export type CreateAppInput = {
  id?: string | undefined;
  serverId: string;
  ownerId: string;
  name: string;
  runtimePath: string;
  entryScript: string;
  workingDir: string;
  execArgv?: string[] | undefined;
  args?: string[] | undefined;
  envFilePath?: string | null | undefined;
  desiredState?: AppDesiredState | undefined;
  autoRestart?: boolean | undefined;
  restartDelayMs?: number | undefined;
  cpuPercent?: number | null | undefined;
  memorySoftBytes?: number | null | undefined;
  memoryHardBytes?: number | null | undefined;
  disabled?: boolean | undefined;
};

export type UpdateAppInput = {
  serverId?: string | undefined;
  ownerId?: string | undefined;
  name?: string | undefined;
  runtimePath?: string | undefined;
  entryScript?: string | undefined;
  workingDir?: string | undefined;
  execArgv?: string[] | undefined;
  args?: string[] | undefined;
  envFilePath?: string | null | undefined;
  desiredState?: AppDesiredState | undefined;
  autoRestart?: boolean | undefined;
  restartDelayMs?: number | undefined;
  cpuPercent?: number | null | undefined;
  memorySoftBytes?: number | null | undefined;
  memoryHardBytes?: number | null | undefined;
  disabled?: boolean | undefined;
};

export type ListAppsOptions = {
  serverId?: string | undefined;
  ownerId?: string | undefined;
  desiredState?: AppDesiredState | undefined;
  includeDeleted?: boolean | undefined;
  includeDisabled?: boolean | undefined;
};

export type AppsRepository = {
  create: (input: CreateAppInput) => AppRecord;
  findById: (id: string, includeDeleted?: boolean) => AppRecord | null;
  findByServerAndName: (
    serverId: string,
    name: string,
    includeDeleted?: boolean,
  ) => AppRecord | null;
  list: (options?: ListAppsOptions) => AppRecord[];
  update: (id: string, input: UpdateAppInput) => AppRecord | null;
  softDelete: (id: string) => boolean;
  restore: (id: string) => boolean;
  hardDelete: (id: string) => boolean;
};

const mapAppRow = (rawRow: unknown): AppRecord => {
  const row = assertRowRecord(rawRow, 'app row');
  return {
    ...readBaseRecord(row),
    serverId: getRequiredString(row, 'server_id'),
    ownerId: getRequiredString(row, 'owner_id'),
    name: getRequiredString(row, 'name'),
    runtimePath: getRequiredString(row, 'runtime_path'),
    entryScript: getRequiredString(row, 'entry_script'),
    workingDir: getRequiredString(row, 'working_dir'),
    execArgv: getStringArray(row, 'exec_argv_json'),
    args: getStringArray(row, 'args_json'),
    envFilePath: getNullableString(row, 'env_file_path'),
    desiredState: getRequiredEnum(row, 'desired_state', APP_DESIRED_STATES),
    autoRestart: getRequiredBoolean(row, 'auto_restart'),
    restartDelayMs: getRequiredInteger(row, 'restart_delay_ms'),
    cpuPercent: getNullableInteger(row, 'cpu_percent'),
    memorySoftBytes: getNullableInteger(row, 'memory_soft_bytes'),
    memoryHardBytes: getNullableInteger(row, 'memory_hard_bytes'),
  };
};

export const createAppsRepository = (database: DatabaseSync): AppsRepository => {
  const findById = (id: string, includeDeleted = false): AppRecord | null => {
    const sql = includeDeleted
      ? 'SELECT * FROM apps WHERE id = ? LIMIT 1'
      : 'SELECT * FROM apps WHERE id = ? AND deleted_at IS NULL LIMIT 1';
    const row = database.prepare(sql).get(id);
    return row === undefined ? null : mapAppRow(row);
  };

  const findByServerAndName = (
    serverId: string,
    name: string,
    includeDeleted = false,
  ): AppRecord | null => {
    const sql = includeDeleted
      ? 'SELECT * FROM apps WHERE server_id = ? AND name = ? LIMIT 1'
      : 'SELECT * FROM apps WHERE server_id = ? AND name = ? AND deleted_at IS NULL LIMIT 1';
    const row = database.prepare(sql).get(serverId, name);
    return row === undefined ? null : mapAppRow(row);
  };

  const list = (options?: ListAppsOptions): AppRecord[] => {
    const conditions: string[] = [];
    const params: SqlParam[] = [];

    if (!options?.includeDeleted) {
      conditions.push('deleted_at IS NULL');
    }
    if (options?.includeDisabled === false) {
      conditions.push('disabled = 0');
    }
    if (options?.serverId !== undefined) {
      conditions.push('server_id = ?');
      params.push(options.serverId);
    }
    if (options?.ownerId !== undefined) {
      conditions.push('owner_id = ?');
      params.push(options.ownerId);
    }
    if (options?.desiredState !== undefined) {
      conditions.push('desired_state = ?');
      params.push(options.desiredState);
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const rows = database
      .prepare(`SELECT * FROM apps ${whereClause} ORDER BY created_at ASC`)
      .all(...params);
    return rows.map(mapAppRow);
  };

  const create = (input: CreateAppInput): AppRecord => {
    const id = input.id?.trim() || randomUUID();
    const createdAt = nowIso();
    database
      .prepare(
        `INSERT INTO apps (
          id, created_at, updated_at, deleted_at, disabled,
          server_id, owner_id, name, runtime_path, entry_script, working_dir,
          exec_argv_json, args_json, env_file_path, desired_state,
          auto_restart, restart_delay_ms, cpu_percent, memory_soft_bytes, memory_hard_bytes
        ) VALUES (?, ?, NULL, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        createdAt,
        toSqliteBool(input.disabled ?? false),
        input.serverId,
        input.ownerId,
        input.name,
        input.runtimePath,
        input.entryScript,
        input.workingDir,
        JSON.stringify(input.execArgv ?? []),
        JSON.stringify(input.args ?? []),
        input.envFilePath ?? null,
        input.desiredState ?? 'stopped',
        toSqliteBool(input.autoRestart ?? true),
        input.restartDelayMs ?? 3000,
        input.cpuPercent ?? null,
        input.memorySoftBytes ?? null,
        input.memoryHardBytes ?? null,
      );

    const created = findById(id, true);
    if (created === null) {
      throw new Error(`Failed to load newly created app "${id}".`);
    }
    return created;
  };

  const update = (id: string, input: UpdateAppInput): AppRecord | null => {
    const existing = findById(id);
    if (existing === null) {
      return null;
    }

    const setClauses: string[] = [];
    const params: SqlParam[] = [];

    if (input.serverId !== undefined) {
      setClauses.push('server_id = ?');
      params.push(input.serverId);
    }
    if (input.ownerId !== undefined) {
      setClauses.push('owner_id = ?');
      params.push(input.ownerId);
    }
    if (input.name !== undefined) {
      setClauses.push('name = ?');
      params.push(input.name);
    }
    if (input.runtimePath !== undefined) {
      setClauses.push('runtime_path = ?');
      params.push(input.runtimePath);
    }
    if (input.entryScript !== undefined) {
      setClauses.push('entry_script = ?');
      params.push(input.entryScript);
    }
    if (input.workingDir !== undefined) {
      setClauses.push('working_dir = ?');
      params.push(input.workingDir);
    }
    if (input.execArgv !== undefined) {
      setClauses.push('exec_argv_json = ?');
      params.push(JSON.stringify(input.execArgv));
    }
    if (input.args !== undefined) {
      setClauses.push('args_json = ?');
      params.push(JSON.stringify(input.args));
    }
    if (input.envFilePath !== undefined) {
      setClauses.push('env_file_path = ?');
      params.push(input.envFilePath);
    }
    if (input.desiredState !== undefined) {
      setClauses.push('desired_state = ?');
      params.push(input.desiredState);
    }
    if (input.autoRestart !== undefined) {
      setClauses.push('auto_restart = ?');
      params.push(toSqliteBool(input.autoRestart));
    }
    if (input.restartDelayMs !== undefined) {
      setClauses.push('restart_delay_ms = ?');
      params.push(input.restartDelayMs);
    }
    if (input.cpuPercent !== undefined) {
      setClauses.push('cpu_percent = ?');
      params.push(input.cpuPercent);
    }
    if (input.memorySoftBytes !== undefined) {
      setClauses.push('memory_soft_bytes = ?');
      params.push(input.memorySoftBytes);
    }
    if (input.memoryHardBytes !== undefined) {
      setClauses.push('memory_hard_bytes = ?');
      params.push(input.memoryHardBytes);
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
      .prepare(`UPDATE apps SET ${setClauses.join(', ')} WHERE id = ? AND deleted_at IS NULL`)
      .run(...params);

    return findById(id);
  };

  const softDelete = (id: string): boolean => {
    const timestamp = nowIso();
    const result = database
      .prepare('UPDATE apps SET deleted_at = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL')
      .run(timestamp, timestamp, id);
    return Number(result.changes) > 0;
  };

  const restore = (id: string): boolean => {
    const result = database
      .prepare(
        'UPDATE apps SET deleted_at = NULL, updated_at = ? WHERE id = ? AND deleted_at IS NOT NULL',
      )
      .run(nowIso(), id);
    return Number(result.changes) > 0;
  };

  const hardDelete = (id: string): boolean => {
    const result = database.prepare('DELETE FROM apps WHERE id = ?').run(id);
    return Number(result.changes) > 0;
  };

  return {
    create,
    findById,
    findByServerAndName,
    list,
    update,
    softDelete,
    restore,
    hardDelete,
  };
};
