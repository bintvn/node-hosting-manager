import type { BaseRecord } from './types.js';

export const isRowRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

export const assertRowRecord = (value: unknown, context = 'row'): Record<string, unknown> => {
  if (!isRowRecord(value)) {
    throw new Error(`Expected SQLite ${context} to be an object.`);
  }
  return value;
};

const readColumn = (row: Record<string, unknown>, column: string): unknown => {
  if (!Object.hasOwn(row, column)) {
    throw new Error(`Missing required column "${column}".`);
  }
  return row[column];
};

export const getRequiredString = (row: Record<string, unknown>, column: string): string => {
  const value = readColumn(row, column);
  if (typeof value !== 'string') {
    throw new Error(`Expected column "${column}" to be a string.`);
  }
  return value;
};

export const getNullableString = (row: Record<string, unknown>, column: string): string | null => {
  const value = readColumn(row, column);
  if (value === null) {
    return null;
  }
  if (typeof value !== 'string') {
    throw new Error(`Expected column "${column}" to be a string or null.`);
  }
  return value;
};

export const getRequiredInteger = (row: Record<string, unknown>, column: string): number => {
  const value = readColumn(row, column);
  if (typeof value !== 'number' || !Number.isInteger(value)) {
    throw new Error(`Expected column "${column}" to be an integer.`);
  }
  return value;
};

export const getNullableInteger = (row: Record<string, unknown>, column: string): number | null => {
  const value = readColumn(row, column);
  if (value === null) {
    return null;
  }
  if (typeof value !== 'number' || !Number.isInteger(value)) {
    throw new Error(`Expected column "${column}" to be an integer or null.`);
  }
  return value;
};

export const getRequiredBoolean = (row: Record<string, unknown>, column: string): boolean => {
  const value = readColumn(row, column);
  if (value === 0) {
    return false;
  }
  if (value === 1) {
    return true;
  }
  throw new Error(`Expected column "${column}" to be 0 or 1.`);
};

export const getRequiredEnum = <T extends string>(
  row: Record<string, unknown>,
  column: string,
  allowed: readonly T[],
): T => {
  const value = getRequiredString(row, column);
  for (const candidate of allowed) {
    if (value === candidate) {
      return candidate;
    }
  }
  throw new Error(`Unexpected value "${value}" in column "${column}".`);
};

export const getStringArray = (row: Record<string, unknown>, column: string): string[] => {
  const raw = getRequiredString(row, column);
  const parsed: unknown = JSON.parse(raw);
  if (!Array.isArray(parsed)) {
    throw new Error(`Expected column "${column}" to contain a JSON array.`);
  }
  const result: string[] = [];
  for (const item of parsed) {
    if (typeof item !== 'string') {
      throw new Error(`Expected column "${column}" to contain only strings.`);
    }
    result.push(item);
  }
  return result;
};

export const readBaseRecord = (row: Record<string, unknown>): BaseRecord => ({
  id: getRequiredString(row, 'id'),
  createdAt: getRequiredString(row, 'created_at'),
  updatedAt: getNullableString(row, 'updated_at'),
  deletedAt: getNullableString(row, 'deleted_at'),
  disabled: getRequiredBoolean(row, 'disabled'),
});

export const nowIso = (): string => new Date().toISOString();
export const toSqliteBool = (value: boolean): 0 | 1 => (value ? 1 : 0);
