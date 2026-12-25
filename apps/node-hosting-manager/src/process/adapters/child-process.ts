import { spawn, type ChildProcess } from 'node:child_process';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import type {
  AppProcessSpec,
  LogEntry,
  LogOptions,
  ProcessAdapter,
  ProcessCapabilities,
  ProcessState,
  ProcessStatus,
} from '../types.js';
import { readEnvFile } from '../utils/env-file.js';
import { AppLogStore } from '../utils/log-store.js';
import { assertValidAppId, assertValidSpec } from '../validators.js';

export type ChildProcessAdapterOptions = {
  readonly logsDir: string;
  readonly maxLogBytes?: number;
};

type ManagedApp = {
  spec: AppProcessSpec;
  state: ProcessState;
  child: ChildProcess | null;
  pid: number | null;
  startedAt: string | null;
  exitCode: number | null;
  restartCount: number;
  restartTimestamps: number[];
  restartTimer: NodeJS.Timeout | null;
  stopRequested: boolean;
  removed: boolean;
  transitionQueue: Promise<void>;
  logStore: AppLogStore;
};

const CRASH_LOOP_WINDOW_MS = 60_000;
const MAX_RESTARTS_IN_WINDOW = 5;
const MAX_BACKOFF_MS = 30_000;

const BASE_ENV_KEYS = new Set([
  'PATH',
  'HOME',
  'USERPROFILE',
  'SYSTEMROOT',
  'SYSTEMDRIVE',
  'COMSPEC',
  'TEMP',
  'TMP',
  'TMPDIR',
  'PATHEXT',
  'APPDATA',
  'LOCALAPPDATA',
  'LANG',
  'LC_ALL',
  'TZ',
]);

export const buildChildEnv = (
  appEnv: Readonly<Record<string, string>>,
  envFile?: Readonly<Record<string, string>> | undefined,
): NodeJS.ProcessEnv => {
  const env: NodeJS.ProcessEnv = {};
  const winKeyMap = process.platform === 'win32' ? new Map<string, string>() : null;

  const setEnv = (key: string, value: string): void => {
    if (winKeyMap !== null) {
      const upper = key.toUpperCase();
      const existingKey = winKeyMap.get(upper);
      if (existingKey !== undefined && existingKey !== key) {
        delete env[existingKey];
      }
      winKeyMap.set(upper, key);
    }
    env[key] = value;
  };

  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined && BASE_ENV_KEYS.has(key.toUpperCase())) {
      setEnv(key, value);
    }
  }

  if (envFile !== undefined) {
    for (const [key, value] of Object.entries(envFile)) {
      setEnv(key, value);
    }
  }

  for (const [key, value] of Object.entries(appEnv)) {
    setEnv(key, value);
  }

  return env;
};

export const waitForProcessExit = (child: ChildProcess, timeoutMs: number): Promise<boolean> => {
  if (child.exitCode !== null || child.signalCode !== null) {
    return Promise.resolve(true);
  }

  return new Promise<boolean>((resolve) => {
    const onExit = () => {
      clearTimeout(timer);
      resolve(true);
    };
    const timer = setTimeout(() => {
      child.removeListener('exit', onExit);
      resolve(false);
    }, timeoutMs);
    timer.unref();
    child.once('exit', onExit);
  });
};

export const killProcessTreeWindows = (pid: number, timeoutMs = 3_000): Promise<void> =>
  new Promise<void>((resolve) => {
    const killer = spawn('taskkill', ['/PID', String(pid), '/T', '/F'], {
      stdio: 'ignore',
      windowsHide: true,
      shell: false,
    });
    const done = () => {
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(() => {
      killer.kill();
      resolve();
    }, timeoutMs);
    timer.unref();
    killer.once('close', done);
    killer.once('error', done);
  });

export class ChildProcessAdapter implements ProcessAdapter {
  readonly kind = 'child-process' as const;
  readonly capabilities: ProcessCapabilities = {
    persistentAcrossReboot: false,
    resourceLimits: false,
    userIsolation: false,
    nativeLogJournal: false,
    gracefulSignal: process.platform === 'win32' ? 'ipc-or-kill' : 'posix',
  };

  private readonly logsDir: string;
  private readonly maxLogBytes: number | undefined;
  private readonly apps = new Map<string, ManagedApp>();

  constructor(options: ChildProcessAdapterOptions) {
    this.logsDir = options.logsDir;
    this.maxLogBytes = options.maxLogBytes;
  }

  async apply(spec: AppProcessSpec): Promise<void> {
    assertValidSpec(spec);

    const existing = this.apps.get(spec.id);
    if (existing !== undefined) {
      await this.runExclusive(existing, async () => {
        existing.spec = spec;
      });
      return;
    }

    const logStore = new AppLogStore({
      logDir: join(this.logsDir, spec.id),
      ...(this.maxLogBytes !== undefined ? { maxLogBytes: this.maxLogBytes } : {}),
    });

    const record: ManagedApp = {
      spec,
      state: 'stopped',
      child: null,
      pid: null,
      startedAt: null,
      exitCode: null,
      restartCount: 0,
      restartTimestamps: [],
      restartTimer: null,
      stopRequested: false,
      removed: false,
      transitionQueue: Promise.resolve(),
      logStore,
    };

    this.apps.set(spec.id, record);
  }

  async start(id: string): Promise<void> {
    const record = this.getAppOrThrow(id);
    await this.runExclusive(record, async () => {
      await this.startInternal(record);
    });
  }

  async stop(id: string, timeoutMs?: number): Promise<void> {
    const record = this.getAppOrThrow(id);
    await this.runExclusive(record, async () => {
      await this.stopInternal(record, timeoutMs ?? record.spec.stopTimeoutMs);
    });
  }

  async restart(id: string): Promise<void> {
    const record = this.getAppOrThrow(id);
    await this.runExclusive(record, async () => {
      await this.stopInternal(record, record.spec.stopTimeoutMs);
      record.restartTimestamps = [];
      await this.startInternal(record);
    });
  }

  async remove(id: string): Promise<void> {
    assertValidAppId(id);
    const record = this.apps.get(id);
    if (record === undefined) {
      return;
    }

    await this.runExclusive(record, async () => {
      if (record.removed) {
        return;
      }
      await this.stopInternal(record, record.spec.stopTimeoutMs);
      record.removed = true;
      this.apps.delete(id);
      await record.logStore.destroy();
    });
  }

  async status(id: string): Promise<ProcessStatus> {
    return this.buildStatus(this.getAppOrThrow(id));
  }

  async list(): Promise<readonly ProcessStatus[]> {
    return Array.from(this.apps.values(), (record) => this.buildStatus(record));
  }

  logs(id: string, options?: LogOptions): AsyncIterable<LogEntry> {
    const record = this.getAppOrThrow(id);
    return record.logStore.stream(options);
  }

  async dispose(): Promise<void> {
    const records = Array.from(this.apps.values());
    await Promise.allSettled(
      records.map((record) =>
        this.runExclusive(record, async () => {
          await this.stopInternal(record, record.spec.stopTimeoutMs);
          await record.logStore.close();
        }),
      ),
    );
  }

  private getAppOrThrow(id: string): ManagedApp {
    assertValidAppId(id);
    const record = this.apps.get(id);
    if (record === undefined) {
      throw new Error(`App "${id}" is not registered.`);
    }
    return record;
  }

  private runExclusive(record: ManagedApp, task: () => Promise<void>): Promise<void> {
    const next = record.transitionQueue.then(task);
    record.transitionQueue = next.catch(() => undefined);
    return next;
  }

  private buildStatus(record: ManagedApp): ProcessStatus {
    return {
      id: record.spec.id,
      adapter: this.kind,
      state: record.state,
      pid: record.pid,
      restartCount: record.restartCount,
      startedAt: record.startedAt,
      memoryBytes: null,
      cpuPercent: null,
      exitCode: record.exitCode,
    };
  }

  private clearRestartTimer(record: ManagedApp): void {
    if (record.restartTimer !== null) {
      clearTimeout(record.restartTimer);
      record.restartTimer = null;
    }
  }

  private async startInternal(record: ManagedApp): Promise<void> {
    if (record.removed || record.child !== null) return;

    this.clearRestartTimer(record);
    record.stopRequested = false;
    record.state = 'starting';
    record.exitCode = null;

    const { spec } = record;
    let envFile: Record<string, string> | undefined;
    if (spec.envFilePath !== undefined) {
      try {
        envFile = await readEnvFile(spec.envFilePath);
      } catch (error) {
        record.state = 'failed';
        const detail = error instanceof Error ? error.message : String(error);
        record.logStore.append('system', `Failed to load env file: ${detail}`);
        throw error;
      }
    }

    let child: ChildProcess;

    try {
      child = spawn(spec.command, [...spec.args], {
        cwd: spec.cwd,
        env: buildChildEnv(spec.env, envFile),
        stdio:
          spec.gracefulIpc === true
            ? ['ignore', 'pipe', 'pipe', 'ipc']
            : ['ignore', 'pipe', 'pipe'],
        shell: false,
        windowsHide: true,
      });
    } catch (error) {
      record.state = 'failed';
      const detail = error instanceof Error ? error.message : String(error);
      record.logStore.append('system', `Failed to spawn process: ${detail}`);
      throw error;
    }

    record.child = child;
    record.pid = child.pid ?? null;
    record.startedAt = new Date().toISOString();
    record.state = 'running';

    record.logStore.append(
      'system',
      `Process started (pid=${record.pid ?? 'unknown'}): ${spec.command}`,
    );

    const stdoutReader =
      child.stdout !== null ? createInterface({ input: child.stdout, crlfDelay: Infinity }) : null;
    const stderrReader =
      child.stderr !== null ? createInterface({ input: child.stderr, crlfDelay: Infinity }) : null;

    stdoutReader?.on('line', (line) => {
      record.logStore.append('stdout', line);
    });
    stderrReader?.on('line', (line) => {
      record.logStore.append('stderr', line);
    });

    child.once('close', () => {
      stdoutReader?.close();
      stderrReader?.close();
    });

    child.once('error', (error) => {
      if (record.child !== child) return;
      record.child = null;
      record.pid = null;
      record.state = 'failed';
      record.logStore.append('system', `Process error: ${error.message}`);
    });

    child.once('exit', (code, signal) => {
      if (record.child !== child) return;
      record.child = null;
      record.pid = null;
      record.exitCode = code;

      record.logStore.append(
        'system',
        `Process exited (code=${code ?? 'null'}, signal=${signal ?? 'null'})`,
      );

      if (record.stopRequested || record.removed) {
        record.state = 'stopped';
        return;
      }

      if (!record.spec.autoRestart) {
        record.state = code === 0 ? 'stopped' : 'failed';
        return;
      }

      this.scheduleRestart(record);
    });
  }

  private async stopInternal(record: ManagedApp, timeoutMs: number): Promise<void> {
    this.clearRestartTimer(record);
    record.stopRequested = true;

    const child = record.child;
    if (child === null) {
      record.state = 'stopped';
      return;
    }

    record.state = 'stopping';
    record.logStore.append('system', `Stopping process (pid=${record.pid ?? 'unknown'})...`);

    let exited = false;

    if (process.platform === 'win32') {
      if (record.spec.gracefulIpc === true && child.connected) {
        try {
          child.send('nhm:shutdown', () => undefined);
          exited = await waitForProcessExit(child, timeoutMs);
        } catch {}
      }

      if (!exited && child.exitCode === null && child.signalCode === null) {
        if (child.pid !== undefined) {
          await killProcessTreeWindows(child.pid);
        }
        exited = await waitForProcessExit(child, 2_000);
      } else {
        exited = true;
      }
    } else {
      child.kill('SIGTERM');
      exited = await waitForProcessExit(child, timeoutMs);
      if (!exited) {
        record.logStore.append('system', 'Grace period exceeded; sending SIGKILL.');
        child.kill('SIGKILL');
        exited = await waitForProcessExit(child, 2_000);
      }
    }

    if (!exited && record.child === child) {
      record.state = 'failed';
      record.logStore.append(
        'system',
        `Process (pid=${record.pid ?? 'unknown'}) did not exit after forced termination.`,
      );
      throw new Error(
        `Process "${record.spec.id}" (pid=${record.pid ?? 'unknown'}) did not exit after forced termination.`,
      );
    }

    record.state = 'stopped';
  }

  private scheduleRestart(record: ManagedApp): void {
    const now = Date.now();
    record.restartTimestamps = record.restartTimestamps.filter(
      (ts) => now - ts < CRASH_LOOP_WINDOW_MS,
    );

    if (record.restartTimestamps.length >= MAX_RESTARTS_IN_WINDOW) {
      record.state = 'failed';
      record.logStore.append('system', 'Crash loop detected; auto-restart paused.');
      return;
    }

    record.restartTimestamps.push(now);
    record.restartCount += 1;

    const baseDelay = Math.max(record.spec.restartDelayMs, 500);
    const delayMs = Math.min(
      baseDelay * 2 ** (record.restartTimestamps.length - 1),
      MAX_BACKOFF_MS,
    );
    record.state = 'starting';

    record.logStore.append('system', `Scheduling restart in ${delayMs}ms...`);

    record.restartTimer = setTimeout(() => {
      record.restartTimer = null;
      if (record.stopRequested || record.removed) return;
      void this.runExclusive(record, async () => {
        await this.startInternal(record);
      }).catch((error: unknown) => {
        const detail = error instanceof Error ? error.message : String(error);
        record.logStore.append('system', `Auto-restart failed: ${detail}`);
      });
    }, delayMs);
  }
}
