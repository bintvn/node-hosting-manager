import { isAbsolute } from 'node:path';
import type { AppProcessSpec } from './types.js';

const APP_ID_REGEX = /^[a-z0-9][a-z0-9_-]{0,48}$/;
const ENV_KEY_REGEX = /^[A-Za-z_][A-Za-z0-9_]*$/;
const SYSTEM_USER_REGEX = /^[a-z_][a-z0-9_-]{0,31}$/;
const WINDOWS_RESERVED_APP_IDS = new Set<string>([
  'con',
  'prn',
  'aux',
  'nul',
  'com1',
  'com2',
  'com3',
  'com4',
  'com5',
  'com6',
  'com7',
  'com8',
  'com9',
  'lpt1',
  'lpt2',
  'lpt3',
  'lpt4',
  'lpt5',
  'lpt6',
  'lpt7',
  'lpt8',
  'lpt9',
]);

export class ProcessSpecValidationError extends Error {
  override readonly name = 'ProcessSpecValidationError';
}

const hasNullByte = (value: string): boolean => value.includes('\0');
const hasLineBreakOrNull = (value: string): boolean => /[\0\r\n]/.test(value);

export const isValidAppId = (id: string): boolean =>
  APP_ID_REGEX.test(id) && !WINDOWS_RESERVED_APP_IDS.has(id);

export const assertValidAppId = (id: string): void => {
  if (!APP_ID_REGEX.test(id)) {
    throw new ProcessSpecValidationError(
      `Invalid app id "${id}". Must match ${APP_ID_REGEX.source}.`,
    );
  }
  if (WINDOWS_RESERVED_APP_IDS.has(id)) {
    throw new ProcessSpecValidationError(
      `Invalid app id "${id}". Reserved Windows device names are not allowed.`,
    );
  }
};

export const assertValidSpec = (spec: AppProcessSpec): void => {
  assertValidAppId(spec.id);

  if (spec.name.trim().length === 0 || hasLineBreakOrNull(spec.name)) {
    throw new ProcessSpecValidationError(
      'Spec "name" must be non-empty and must not contain newlines or NUL bytes.',
    );
  }

  if (
    spec.command.trim().length === 0 ||
    !isAbsolute(spec.command) ||
    hasLineBreakOrNull(spec.command)
  ) {
    throw new ProcessSpecValidationError('Spec "command" must be a valid absolute path.');
  }

  if (spec.cwd.trim().length === 0 || !isAbsolute(spec.cwd) || hasLineBreakOrNull(spec.cwd)) {
    throw new ProcessSpecValidationError('Spec "cwd" must be a valid absolute path.');
  }

  for (const arg of spec.args) {
    if (hasNullByte(arg)) {
      throw new ProcessSpecValidationError('Spec "args" must not contain NUL bytes.');
    }
  }

  for (const [key, value] of Object.entries(spec.env)) {
    if (!ENV_KEY_REGEX.test(key) || hasNullByte(value)) {
      throw new ProcessSpecValidationError(`Invalid environment variable entry "${key}".`);
    }
  }

  if (spec.envFilePath !== undefined) {
    if (!isAbsolute(spec.envFilePath) || hasLineBreakOrNull(spec.envFilePath)) {
      throw new ProcessSpecValidationError('Spec "envFilePath" must be a valid absolute path.');
    }
  }

  if (spec.systemUser !== undefined && !SYSTEM_USER_REGEX.test(spec.systemUser)) {
    throw new ProcessSpecValidationError(`Invalid systemUser "${spec.systemUser}".`);
  }

  if (!Number.isFinite(spec.restartDelayMs) || spec.restartDelayMs < 0) {
    throw new ProcessSpecValidationError('Spec "restartDelayMs" must be a non-negative number.');
  }

  if (!Number.isFinite(spec.stopTimeoutMs) || spec.stopTimeoutMs < 0) {
    throw new ProcessSpecValidationError('Spec "stopTimeoutMs" must be a non-negative number.');
  }

  if (spec.limits !== undefined) {
    const { memorySoftBytes, memoryHardBytes, cpuPercent, maxTasks, maxOpenFiles } = spec.limits;

    for (const [key, value] of Object.entries(spec.limits)) {
      if (value !== undefined && (!Number.isFinite(value) || value <= 0)) {
        throw new ProcessSpecValidationError(`Limit "${key}" must be a positive finite number.`);
      }
    }

    const integerLimits: ReadonlyArray<readonly [string, number | undefined]> = [
      ['memorySoftBytes', memorySoftBytes],
      ['memoryHardBytes', memoryHardBytes],
      ['maxTasks', maxTasks],
      ['maxOpenFiles', maxOpenFiles],
    ];
    for (const [key, value] of integerLimits) {
      if (value !== undefined && !Number.isInteger(value)) {
        throw new ProcessSpecValidationError(`Limit "${key}" must be a positive integer.`);
      }
    }

    if (cpuPercent !== undefined && cpuPercent < 1) {
      throw new ProcessSpecValidationError('Limit "cpuPercent" must be at least 1.');
    }

    if (
      memorySoftBytes !== undefined &&
      memoryHardBytes !== undefined &&
      memorySoftBytes > memoryHardBytes
    ) {
      throw new ProcessSpecValidationError(
        'Limit "memorySoftBytes" must not exceed "memoryHardBytes".',
      );
    }
  }
};
