import {
  ProcessSpecValidationError,
  assertValidAppId,
  assertValidSpec,
} from '../../process/validators.js';
import type { AppProcessSpec, ResourceLimits } from '../../process/types.js';
import type { AppEnvVarRecord, AppRecord } from '../db/types.js';
import { AppValidationError } from './errors.js';

export const DEFAULT_STOP_TIMEOUT_MS = 10000;

const ENV_KEY_REGEX = /^[A-Za-z_][A-Za-z0-9_]*$/;
const FORBIDDEN_ENV_KEYS = new Set<string>(['__proto__', 'constructor', 'prototype']);

export type BuildAppProcessSpecOptions = {
  readonly stopTimeoutMs?: number | undefined;
};

export const assertValidEnvEntry = (key: string, value: string): void => {
  if (!ENV_KEY_REGEX.test(key) || FORBIDDEN_ENV_KEYS.has(key)) {
    throw new AppValidationError(`Invalid environment variable key "${key}".`);
  }
  if (value.includes('\0')) {
    throw new AppValidationError(`Environment variable "${key}" must not contain NUL bytes.`);
  }
};

export const validateAppId = (appId: string): void => {
  try {
    assertValidAppId(appId);
  } catch (error) {
    if (error instanceof ProcessSpecValidationError) {
      throw new AppValidationError(error.message, { cause: error });
    }
    throw error;
  }
};

export const decryptEnvMap = (
  envVars: readonly AppEnvVarRecord[],
  decrypt: (payload: string) => string,
): Record<string, string> => {
  const env: Record<string, string> = {};
  for (const envVar of envVars) {
    const value = decrypt(envVar.encryptedValue);
    assertValidEnvEntry(envVar.key, value);
    Object.defineProperty(env, envVar.key, {
      value,
      enumerable: true,
      writable: true,
      configurable: true,
    });
  }
  return env;
};

const buildResourceLimits = (app: AppRecord): ResourceLimits | undefined => {
  const limits: ResourceLimits = {
    ...(app.cpuPercent !== null ? { cpuPercent: app.cpuPercent } : {}),
    ...(app.memorySoftBytes !== null ? { memorySoftBytes: app.memorySoftBytes } : {}),
    ...(app.memoryHardBytes !== null ? { memoryHardBytes: app.memoryHardBytes } : {}),
  };
  return Object.keys(limits).length > 0 ? limits : undefined;
};

export const buildAppProcessSpec = (
  app: AppRecord,
  env: Readonly<Record<string, string>>,
  options?: BuildAppProcessSpecOptions,
): AppProcessSpec => {
  if (app.entryScript.trim().length === 0) {
    throw new AppValidationError('App "entryScript" must be a non-empty string.');
  }

  const limits = buildResourceLimits(app);
  const spec: AppProcessSpec = {
    id: app.id,
    name: app.name,
    command: app.runtimePath,
    args: [...app.execArgv, app.entryScript, ...app.args],
    cwd: app.workingDir,
    env,
    ...(app.envFilePath !== null ? { envFilePath: app.envFilePath } : {}),
    autoRestart: app.autoRestart,
    restartDelayMs: app.restartDelayMs,
    stopTimeoutMs: options?.stopTimeoutMs ?? DEFAULT_STOP_TIMEOUT_MS,
    ...(limits !== undefined ? { limits } : {}),
  };

  try {
    assertValidSpec(spec);
  } catch (error) {
    if (error instanceof ProcessSpecValidationError) {
      throw new AppValidationError(error.message, { cause: error });
    }
    throw error;
  }

  return spec;
};
