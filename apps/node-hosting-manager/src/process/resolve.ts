import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { ChildProcessAdapter, SystemdAdapter, WindowsSupervisorAdapter } from './adapters/index.js';
import type { ProcessAdapter, ProcessAdapterPreference } from './types.js';

export type WorkerLaunchConfig = {
  readonly command: string;
  readonly args: readonly string[];
};

export type ResolveAdapterOptions = {
  readonly configDirPath: string;
  readonly preference?: ProcessAdapterPreference | undefined;
  readonly windowsWorker?: WorkerLaunchConfig | undefined;
  readonly windowsBootTaskInstalled?: boolean | undefined;
};

const VALID_PREFERENCES = new Set<string>([
  'auto',
  'child-process',
  'systemd',
  'systemd-user',
  'windows-supervisor',
  'launchd',
  'launchd-user',
]);

const UNSAFE_EXEC_FLAGS = new Set([
  '--watch',
  '--watch-preserve-output',
  '--watch-path',
  '--hot',
  '--inspect',
  '--inspect-brk',
  '--inspect-wait',
  '--inspect-port',
  '--debug',
  '--debug-brk',
  '--eval',
  '-e',
  '--print',
  '-p',
]);

const UNSAFE_VALUE_FLAGS = new Set([
  '--watch-path',
  '--inspect-port',
  '--eval',
  '-e',
  '--print',
  '-p',
]);

const isPreference = (value: string): value is ProcessAdapterPreference =>
  VALID_PREFERENCES.has(value);

const isRoot = (): boolean => typeof process.getuid === 'function' && process.getuid() === 0;

const isSystemdPid1 = (): boolean => {
  if (process.platform !== 'linux') return false;
  try {
    return readFileSync('/proc/1/comm', 'utf-8').trim() === 'systemd';
  } catch {
    return false;
  }
};

const filterSafeExecArgv = (execArgv: readonly string[]): string[] => {
  const safe: string[] = [];
  for (let i = 0; i < execArgv.length; i++) {
    const arg = execArgv[i];
    if (arg === undefined) continue;

    const eqIdx = arg.indexOf('=');
    const flagName = eqIdx === -1 ? arg : arg.slice(0, eqIdx);

    if (UNSAFE_EXEC_FLAGS.has(flagName)) {
      if (eqIdx === -1 && UNSAFE_VALUE_FLAGS.has(flagName)) {
        const next = execArgv[i + 1];
        if (next !== undefined && !next.startsWith('-')) {
          i += 1;
        }
      }
      continue;
    }

    safe.push(arg);
  }
  return safe;
};

export const buildDefaultWindowsWorker = (configDirPath: string): WorkerLaunchConfig => {
  const entryScript = process.argv[1];
  if (entryScript === undefined || entryScript.trim().length === 0) {
    throw new Error('Cannot resolve NHM entrypoint for Windows supervisor worker.');
  }

  return {
    command: process.execPath,
    args: [
      ...filterSafeExecArgv(process.execArgv),
      resolve(entryScript),
      '__windows-supervisor',
      '--config-dir',
      resolve(configDirPath),
    ],
  };
};

const resolvePreference = (explicit?: ProcessAdapterPreference): ProcessAdapterPreference => {
  if (explicit !== undefined) return explicit;
  const fromEnv = process.env['NHM_PROCESS_ADAPTER']?.trim();
  if (fromEnv === undefined || fromEnv.length === 0) return 'auto';
  if (!isPreference(fromEnv)) {
    throw new Error(
      `Invalid NHM_PROCESS_ADAPTER "${fromEnv}". Allowed: ${Array.from(VALID_PREFERENCES).join(', ')}.`,
    );
  }
  return fromEnv;
};

export const createProcessAdapter = (options: ResolveAdapterOptions): ProcessAdapter => {
  const configDirPath = resolve(options.configDirPath);
  const preference = resolvePreference(options.preference);
  const logsDir = join(configDirPath, 'logs');

  const createWindowsSupervisor = () => {
    const worker = options.windowsWorker ?? buildDefaultWindowsWorker(configDirPath);
    return new WindowsSupervisorAdapter({
      configDirPath,
      workerCommand: worker.command,
      workerArgs: worker.args,
      ...(options.windowsBootTaskInstalled !== undefined
        ? { bootTaskInstalled: options.windowsBootTaskInstalled }
        : {}),
    });
  };

  if (preference === 'child-process') {
    return new ChildProcessAdapter({ logsDir });
  }
  if (preference === 'systemd') {
    return new SystemdAdapter({ scope: 'system', configDirPath });
  }
  if (preference === 'systemd-user') {
    return new SystemdAdapter({ scope: 'user', configDirPath });
  }
  if (preference === 'windows-supervisor') {
    return createWindowsSupervisor();
  }

  if (preference === 'auto') {
    if (process.env['NODE_ENV'] === 'development') {
      return new ChildProcessAdapter({ logsDir });
    }

    if (process.platform === 'linux' && isRoot() && isSystemdPid1()) {
      return new SystemdAdapter({ scope: 'system', configDirPath });
    }

    if (process.platform === 'win32') {
      return createWindowsSupervisor();
    }

    return new ChildProcessAdapter({ logsDir });
  }

  throw new Error(`Adapter "${preference}" is not implemented yet.`);
};
