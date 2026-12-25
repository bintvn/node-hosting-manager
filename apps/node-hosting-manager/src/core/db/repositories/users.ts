import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import {
  assertRowRecord,
  getRequiredEnum,
  getRequiredString,
  nowIso,
  readBaseRecord,
  toSqliteBool,
} from '../row-utils.js';
import type { UserRecord, UserRole } from '../types.js';

type SqlParam = string | number | null;

const USER_ROLES: readonly UserRole[] = ['admin', 'user'];

export type CreateUserInput = {
  id?: string | undefined;
  username: string;
  email: string;
  passwordHash: string;
  role: UserRole;
  disabled?: boolean | undefined;
};

export type UpdateUserInput = {
  username?: string | undefined;
  email?: string | undefined;
  passwordHash?: string | undefined;
  role?: UserRole | undefined;
  disabled?: boolean | undefined;
};

export type ListUsersOptions = {
  includeDeleted?: boolean | undefined;
  includeDisabled?: boolean | undefined;
  role?: UserRole | undefined;
};

export type UsersRepository = {
  create: (input: CreateUserInput) => UserRecord;
  findById: (id: string, includeDeleted?: boolean) => UserRecord | null;
  findByUsername: (username: string, includeDeleted?: boolean) => UserRecord | null;
  findByEmail: (email: string, includeDeleted?: boolean) => UserRecord | null;
  list: (options?: ListUsersOptions) => UserRecord[];
  update: (id: string, input: UpdateUserInput) => UserRecord | null;
  softDelete: (id: string) => boolean;
  restore: (id: string) => boolean;
  hardDelete: (id: string) => boolean;
};

const mapUserRow = (rawRow: unknown): UserRecord => {
  const row = assertRowRecord(rawRow, 'user row');
  return {
    ...readBaseRecord(row),
    username: getRequiredString(row, 'username'),
    email: getRequiredString(row, 'email'),
    passwordHash: getRequiredString(row, 'password_hash'),
    role: getRequiredEnum(row, 'role', USER_ROLES),
  };
};

export const createUsersRepository = (database: DatabaseSync): UsersRepository => {
  const findById = (id: string, includeDeleted = false): UserRecord | null => {
    const sql = includeDeleted
      ? 'SELECT * FROM users WHERE id = ? LIMIT 1'
      : 'SELECT * FROM users WHERE id = ? AND deleted_at IS NULL LIMIT 1';
    const row = database.prepare(sql).get(id);
    return row === undefined ? null : mapUserRow(row);
  };

  const findByUsername = (username: string, includeDeleted = false): UserRecord | null => {
    const sql = includeDeleted
      ? 'SELECT * FROM users WHERE username = ? LIMIT 1'
      : 'SELECT * FROM users WHERE username = ? AND deleted_at IS NULL LIMIT 1';
    const row = database.prepare(sql).get(username);
    return row === undefined ? null : mapUserRow(row);
  };

  const findByEmail = (email: string, includeDeleted = false): UserRecord | null => {
    const sql = includeDeleted
      ? 'SELECT * FROM users WHERE email = ? LIMIT 1'
      : 'SELECT * FROM users WHERE email = ? AND deleted_at IS NULL LIMIT 1';
    const row = database.prepare(sql).get(email);
    return row === undefined ? null : mapUserRow(row);
  };

  const list = (options?: ListUsersOptions): UserRecord[] => {
    const conditions: string[] = [];
    const params: SqlParam[] = [];

    if (!options?.includeDeleted) {
      conditions.push('deleted_at IS NULL');
    }
    if (options?.includeDisabled === false) {
      conditions.push('disabled = 0');
    }
    if (options?.role !== undefined) {
      conditions.push('role = ?');
      params.push(options.role);
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const rows = database
      .prepare(`SELECT * FROM users ${whereClause} ORDER BY created_at ASC`)
      .all(...params);
    return rows.map(mapUserRow);
  };

  const create = (input: CreateUserInput): UserRecord => {
    const id = input.id?.trim() || randomUUID();
    const createdAt = nowIso();
    database
      .prepare(
        `INSERT INTO users (
          id, created_at, updated_at, deleted_at, disabled,
          username, email, password_hash, role
        ) VALUES (?, ?, NULL, NULL, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        createdAt,
        toSqliteBool(input.disabled ?? false),
        input.username,
        input.email,
        input.passwordHash,
        input.role,
      );

    const created = findById(id, true);
    if (created === null) {
      throw new Error(`Failed to load newly created user "${id}".`);
    }
    return created;
  };

  const update = (id: string, input: UpdateUserInput): UserRecord | null => {
    const existing = findById(id);
    if (existing === null) {
      return null;
    }

    const setClauses: string[] = [];
    const params: SqlParam[] = [];

    if (input.username !== undefined) {
      setClauses.push('username = ?');
      params.push(input.username);
    }
    if (input.email !== undefined) {
      setClauses.push('email = ?');
      params.push(input.email);
    }
    if (input.passwordHash !== undefined) {
      setClauses.push('password_hash = ?');
      params.push(input.passwordHash);
    }
    if (input.role !== undefined) {
      setClauses.push('role = ?');
      params.push(input.role);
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
      .prepare(`UPDATE users SET ${setClauses.join(', ')} WHERE id = ? AND deleted_at IS NULL`)
      .run(...params);

    return findById(id);
  };

  const softDelete = (id: string): boolean => {
    const timestamp = nowIso();
    const result = database
      .prepare(
        'UPDATE users SET deleted_at = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL',
      )
      .run(timestamp, timestamp, id);
    return Number(result.changes) > 0;
  };

  const restore = (id: string): boolean => {
    const result = database
      .prepare(
        'UPDATE users SET deleted_at = NULL, updated_at = ? WHERE id = ? AND deleted_at IS NOT NULL',
      )
      .run(nowIso(), id);
    return Number(result.changes) > 0;
  };

  const hardDelete = (id: string): boolean => {
    const result = database.prepare('DELETE FROM users WHERE id = ?').run(id);
    return Number(result.changes) > 0;
  };

  return {
    create,
    findById,
    findByUsername,
    findByEmail,
    list,
    update,
    softDelete,
    restore,
    hardDelete,
  };
};
