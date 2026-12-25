import { spawn, type ChildProcess } from 'node:child_process';
import { createHash, timingSafeEqual } from 'node:crypto';
import { appendFile, mkdir, readFile, rm, unlink, writeFile } from 'node:fs/promises';
import net, { type Socket } from 'node:net';
import { userInfo } from 'node:os';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import type { AppProcessSpec, ProcessState, ProcessStatus, ResourceLimits } from '../types.js';
import { writeJsonAtomic } from '../utils/atomic-json.js';
import { readEnvFile } from '../utils/env-file.js';
import { hasErrnoCode, runCommand } from '../utils/exec.js';
import { AppLogStore } from '../utils/log-store.js';
import { assertValidAppId, assertValidSpec } from '../validators.js';
import { buildChildEnv, killProcessTreeWindows, waitForProcessExit } from './child-process.js';

export type SupervisorWorkerOptions = {
  readonly configDirPath: string;
  readonly maxLogBytes?: number;
};

type PersistedEntry = {
  readonly spec: AppProcessSpec;
  readonly desiredState: 'running' | 'stopped';
};

type ManagedApp = {
  spec: AppProcessSpec;
  desiredState: 'running' | 'stopped';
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

type RpcRequest = {
  readonly id: number;
  readonly token: string;
  readonly method: string;
  readonly params?: unknown;
};

const MAX_RPC_LINE_BYTES = 1 * 1024 * 1024;
const CRASH_LOOP_WINDOW_MS = 60_000;
const MAX_RESTARTS_IN_WINDOW = 5;
const MAX_BACKOFF_MS = 30_000;

export const getSupervisorPaths = (configDirPath: string) => {
  const normalized = resolve(configDirPath);
  const hash = createHash('sha256')
    .update(process.platform === 'win32' ? normalized.toLowerCase() : normalized)
    .digest('hex')
    .slice(0, 12);
  const runtimeDir = join(normalized, 'runtime');
  const pipePath =
    process.platform === 'win32'
      ? `\\\\.\\pipe\\nhm-supervisor-${hash}`
      : join(runtimeDir, 'supervisor.sock');

  return {
    normalizedConfigDir: normalized,
    runtimeDir,
    logsDir: join(normalized, 'logs'),
    pipePath,
    tokenPath: join(runtimeDir, 'supervisor.token'),
    pidPath: join(runtimeDir, 'supervisor.pid'),
    statePath: join(runtimeDir, 'supervisor-state.json'),
    errorLogPath: join(runtimeDir, 'supervisor-error.log'),
  };
};

export const restrictWindowsDirAcl = async (dirPath: string): Promise<void> => {
  if (process.platform !== 'win32') return;

  const { username } = userInfo();
  const grants = ['*S-1-5-18:(OI)(CI)F', '*S-1-5-32-544:(OI)(CI)F'];

  if (username.toUpperCase() !== 'SYSTEM' && !username.endsWith('$')) {
    const domain = process.env['USERDOMAIN']?.trim();
    const principal =
      domain !== undefined && domain.length > 0 ? `${domain}\\${username}` : username;
    grants.push(`${principal}:(OI)(CI)F`);
  }

  await runCommand('icacls', [dirPath, '/inheritance:r', '/grant:r', ...grants]);
};

const tokensEqual = (provided: string, expected: string): boolean => {
  const a = Buffer.from(provided, 'utf-8');
  const b = Buffer.from(expected, 'utf-8');
  if (a.byteLength !== b.byteLength) return false;
  return timingSafeEqual(a, b);
};

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const parseLimits = (raw: unknown): ResourceLimits | undefined => {
  if (raw === undefined) return undefined;
  if (!isPlainObject(raw)) throw new Error('Spec "limits" must be an object.');

  const result: {
    memorySoftBytes?: number;
    memoryHardBytes?: number;
    cpuPercent?: number;
    maxTasks?: number;
    maxOpenFiles?: number;
  } = {};

  if (typeof raw['memorySoftBytes'] === 'number') result.memorySoftBytes = raw['memorySoftBytes'];
  if (typeof raw['memoryHardBytes'] === 'number') result.memoryHardBytes = raw['memoryHardBytes'];
  if (typeof raw['cpuPercent'] === 'number') result.cpuPercent = raw['cpuPercent'];
  if (typeof raw['maxTasks'] === 'number') result.maxTasks = raw['maxTasks'];
  if (typeof raw['maxOpenFiles'] === 'number') result.maxOpenFiles = raw['maxOpenFiles'];

  return result;
};

const parseAppProcessSpec = (raw: unknown): AppProcessSpec => {
  if (!isPlainObject(raw)) throw new Error('Invalid spec payload.');

  const id = raw['id'];
  const name = raw['name'];
  const command = raw['command'];
  const argsRaw = raw['args'];
  const cwd = raw['cwd'];
  const envRaw = raw['env'];
  const autoRestart = raw['autoRestart'];
  const restartDelayMs = raw['restartDelayMs'];
  const stopTimeoutMs = raw['stopTimeoutMs'];

  if (typeof id !== 'string' || typeof name !== 'string' || typeof command !== 'string') {
    throw new Error('Spec requires string "id", "name", and "command".');
  }
  if (
    !Array.isArray(argsRaw) ||
    !argsRaw.every((item): item is string => typeof item === 'string')
  ) {
    throw new Error('Spec "args" must be a string array.');
  }
  if (typeof cwd !== 'string') throw new Error('Spec "cwd" must be a string.');
  if (!isPlainObject(envRaw)) throw new Error('Spec "env" must be an object.');

  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(envRaw)) {
    if (typeof value !== 'string') {
      throw new Error(`Spec env "${key}" must be a string.`);
    }
    env[key] = value;
  }

  if (
    typeof autoRestart !== 'boolean' ||
    typeof restartDelayMs !== 'number' ||
    typeof stopTimeoutMs !== 'number'
  ) {
    throw new Error('Spec requires boolean "autoRestart" and numeric delay/timeout.');
  }

  const limits = parseLimits(raw['limits']);
  const envFilePath = raw['envFilePath'];
  const gracefulIpc = raw['gracefulIpc'];
  const systemUser = raw['systemUser'];

  const spec: AppProcessSpec = {
    id,
    name,
    command,
    args: argsRaw,
    cwd,
    env,
    autoRestart,
    restartDelayMs,
    stopTimeoutMs,
    ...(typeof envFilePath === 'string' ? { envFilePath } : {}),
    ...(typeof systemUser === 'string' ? { systemUser } : {}),
    ...(typeof gracefulIpc === 'boolean' ? { gracefulIpc } : {}),
    ...(limits !== undefined ? { limits } : {}),
  };

  assertValidSpec(spec);
  return spec;
};

const parseRpcRequest = (line: string): RpcRequest => {
  const parsed: unknown = JSON.parse(line);
  if (!isPlainObject(parsed)) throw new Error('Invalid RPC request.');

  const id = parsed['id'];
  const token = parsed['token'];
  const method = parsed['method'];

  if (typeof id !== 'number' || typeof token !== 'string' || typeof method !== 'string') {
    throw new Error('RPC request requires numeric id, string token, and string method.');
  }

  return { id, token, method, params: parsed['params'] };
};

const sendJsonLine = (socket: Socket, payload: unknown): void => {
  if (!socket.destroyed && socket.writable) {
    socket.write(`${JSON.stringify(payload)}\n`);
  }
};

export const runWindowsSupervisorWorker = async (
  options: SupervisorWorkerOptions,
): Promise<void> => {
  const paths = getSupervisorPaths(options.configDirPath);
  const startedAt = new Date().toISOString();
  const apps = new Map<string, ManagedApp>();
  let stateWriteQueue: Promise<void> = Promise.resolve();
  let shuttingDown = false;

  await mkdir(paths.runtimeDir, { recursive: true, mode: 0o700 });
  await mkdir(paths.logsDir, { recursive: true, mode: 0o700 });
  await restrictWindowsDirAcl(paths.runtimeDir);
  await restrictWindowsDirAcl(paths.logsDir);

  const logWorkerError = async (error: unknown) => {
    const msg = error instanceof Error ? (error.stack ?? error.message) : String(error);
    await appendFile(paths.errorLogPath, `[${new Date().toISOString()}] ${msg}\n`, 'utf-8').catch(
      () => undefined,
    );
  };

  let authToken: string;
  try {
    authToken = (await readFile(paths.tokenPath, 'utf-8')).trim();
    if (authToken.length < 16) throw new Error('Supervisor token is missing or too short.');
  } catch (error) {
    await logWorkerError(error);
    process.exit(1);
    return;
  }

  const persistState = (): Promise<void> => {
    const entries: PersistedEntry[] = Array.from(apps.values(), (record) => ({
      spec: record.spec,
      desiredState: record.desiredState,
    }));
    const next = stateWriteQueue.then(() => writeJsonAtomic(paths.statePath, entries));
    stateWriteQueue = next.catch(() => undefined);
    return next;
  };

  const runExclusive = (record: ManagedApp, task: () => Promise<void>): Promise<void> => {
    const next = record.transitionQueue.then(task);
    record.transitionQueue = next.catch(() => undefined);
    return next;
  };

  const getAppOrThrow = (id: string): ManagedApp => {
    assertValidAppId(id);
    const record = apps.get(id);
    if (record === undefined) throw new Error(`App "${id}" is not registered.`);
    return record;
  };

  const buildStatus = (record: ManagedApp): ProcessStatus => ({
    id: record.spec.id,
    adapter: 'windows-supervisor',
    state: record.state,
    pid: record.pid,
    restartCount: record.restartCount,
    startedAt: record.startedAt,
    memoryBytes: null,
    cpuPercent: null,
    exitCode: record.exitCode,
    rawState: record.desiredState,
  });

  const clearRestartTimer = (record: ManagedApp): void => {
    if (record.restartTimer !== null) {
      clearTimeout(record.restartTimer);
      record.restartTimer = null;
    }
  };

  const scheduleRestart = (record: ManagedApp): void => {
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
      if (record.stopRequested || record.removed || shuttingDown) return;
      void runExclusive(record, async () => {
        await startInternal(record);
      }).catch((error: unknown) => {
        const detail = error instanceof Error ? error.message : String(error);
        record.logStore.append('system', `Auto-restart failed: ${detail}`);
        void logWorkerError(error);
      });
    }, delayMs);

    record.restartTimer.unref();
  };

  const startInternal = async (record: ManagedApp): Promise<void> => {
    if (record.removed || record.child !== null || shuttingDown) return;

    clearRestartTimer(record);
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

      if (record.stopRequested || record.removed || shuttingDown) {
        record.state = 'stopped';
        return;
      }

      if (!record.spec.autoRestart) {
        record.state = code === 0 ? 'stopped' : 'failed';
        return;
      }

      scheduleRestart(record);
    });
  };

  const stopInternal = async (record: ManagedApp, timeoutMs: number): Promise<void> => {
    clearRestartTimer(record);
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
  };

  const registerRecord = (
    spec: AppProcessSpec,
    desiredState: 'running' | 'stopped',
  ): ManagedApp => {
    const logStore = new AppLogStore({
      logDir: join(paths.logsDir, spec.id),
      ...(options.maxLogBytes !== undefined ? { maxLogBytes: options.maxLogBytes } : {}),
    });

    const record: ManagedApp = {
      spec,
      desiredState,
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

    apps.set(spec.id, record);
    return record;
  };

  const loadPersistedApps = async (): Promise<void> => {
    try {
      const content = await readFile(paths.statePath, 'utf-8');
      const parsed: unknown = JSON.parse(content);
      if (!Array.isArray(parsed)) return;

      for (let i = 0; i < parsed.length; i += 1) {
        const item: unknown = parsed[i];
        if (!isPlainObject(item)) continue;

        let spec: AppProcessSpec;
        try {
          spec = parseAppProcessSpec(item['spec']);
        } catch (error) {
          const detail = error instanceof Error ? error.message : String(error);
          await logWorkerError(`Skipping invalid persisted app entry at index ${i}: ${detail}`);
          continue;
        }

        const desiredState = item['desiredState'] === 'running' ? 'running' : 'stopped';
        const record = registerRecord(spec, desiredState);
        if (desiredState === 'running') {
          void runExclusive(record, async () => {
            await startInternal(record);
          }).catch((error: unknown) => {
            void logWorkerError(error);
          });
        }
      }
    } catch (error) {
      if (!hasErrnoCode(error, 'ENOENT')) {
        await logWorkerError(error);
      }
    }
  };

  let server: net.Server;

  const shutdownSupervisor = async () => {
    if (shuttingDown) return;
    shuttingDown = true;

    server.close();

    const records = Array.from(apps.values());
    await Promise.allSettled(
      records.map((record) =>
        runExclusive(record, async () => {
          await stopInternal(record, record.spec.stopTimeoutMs);
          await record.logStore.close();
        }),
      ),
    );
    await stateWriteQueue;
    await unlink(paths.pidPath).catch(() => undefined);
    if (process.platform !== 'win32') {
      await unlink(paths.pipePath).catch(() => undefined);
    }
    process.exit(0);
  };

  const handleRequest = async (socket: Socket, req: RpcRequest): Promise<void> => {
    if (!tokensEqual(req.token, authToken)) {
      sendJsonLine(socket, { id: req.id, ok: false, error: 'Unauthorized supervisor token.' });
      socket.end();
      return;
    }

    const params = isPlainObject(req.params) ? req.params : {};

    try {
      switch (req.method) {
        case 'ping': {
          sendJsonLine(socket, {
            id: req.id,
            ok: true,
            result: { pid: process.pid, startedAt, appCount: apps.size },
          });
          socket.end();
          return;
        }
        case 'apply': {
          const spec = parseAppProcessSpec(params['spec']);
          const existing = apps.get(spec.id);
          if (existing !== undefined) {
            await runExclusive(existing, async () => {
              existing.spec = spec;
            });
          } else {
            registerRecord(spec, 'stopped');
          }
          await persistState();
          sendJsonLine(socket, { id: req.id, ok: true, result: null });
          socket.end();
          return;
        }
        case 'start': {
          const id = params['id'];
          if (typeof id !== 'string') throw new Error('Missing app id.');
          const record = getAppOrThrow(id);
          await runExclusive(record, async () => {
            record.desiredState = 'running';
            await persistState();
            await startInternal(record);
          });
          sendJsonLine(socket, { id: req.id, ok: true, result: null });
          socket.end();
          return;
        }
        case 'stop': {
          const id = params['id'];
          if (typeof id !== 'string') throw new Error('Missing app id.');
          const timeoutMs =
            typeof params['timeoutMs'] === 'number' ? params['timeoutMs'] : undefined;
          const record = getAppOrThrow(id);
          await runExclusive(record, async () => {
            record.desiredState = 'stopped';
            await persistState();
            await stopInternal(record, timeoutMs ?? record.spec.stopTimeoutMs);
          });
          sendJsonLine(socket, { id: req.id, ok: true, result: null });
          socket.end();
          return;
        }
        case 'restart': {
          const id = params['id'];
          if (typeof id !== 'string') throw new Error('Missing app id.');
          const record = getAppOrThrow(id);
          await runExclusive(record, async () => {
            record.desiredState = 'running';
            await persistState();
            await stopInternal(record, record.spec.stopTimeoutMs);
            record.restartTimestamps = [];
            await startInternal(record);
          });
          sendJsonLine(socket, { id: req.id, ok: true, result: null });
          socket.end();
          return;
        }
        case 'remove': {
          const id = params['id'];
          if (typeof id !== 'string') throw new Error('Missing app id.');
          assertValidAppId(id);
          const record = apps.get(id);
          if (record === undefined) {
            await rm(join(paths.logsDir, id), { recursive: true, force: true });
            sendJsonLine(socket, { id: req.id, ok: true, result: null });
            socket.end();
            return;
          }
          await runExclusive(record, async () => {
            if (record.removed) return;
            record.desiredState = 'stopped';
            await stopInternal(record, record.spec.stopTimeoutMs);
            record.removed = true;
            apps.delete(id);
            await persistState();
            await record.logStore.destroy();
          });
          sendJsonLine(socket, { id: req.id, ok: true, result: null });
          socket.end();
          return;
        }
        case 'status': {
          const id = params['id'];
          if (typeof id !== 'string') throw new Error('Missing app id.');
          const record = getAppOrThrow(id);
          sendJsonLine(socket, { id: req.id, ok: true, result: buildStatus(record) });
          socket.end();
          return;
        }
        case 'list': {
          const list = Array.from(apps.values(), (record) => buildStatus(record));
          sendJsonLine(socket, { id: req.id, ok: true, result: list });
          socket.end();
          return;
        }
        case 'logs': {
          const id = params['id'];
          if (typeof id !== 'string') throw new Error('Missing app id.');
          const record = getAppOrThrow(id);
          const tail = typeof params['tail'] === 'number' ? params['tail'] : 100;
          const follow = params['follow'] === true;
          const sinceRaw = params['since'];
          if (sinceRaw !== undefined && typeof sinceRaw !== 'string') {
            throw new Error('Log "since" parameter must be an ISO timestamp string.');
          }

          const abortController = new AbortController();
          const onClose = () => abortController.abort();
          socket.once('close', onClose);
          socket.once('error', onClose);

          try {
            const logIterable = record.logStore.stream({
              tail,
              follow,
              ...(sinceRaw !== undefined ? { since: sinceRaw } : {}),
              signal: abortController.signal,
            });
            for await (const entry of logIterable) {
              if (socket.destroyed) break;
              sendJsonLine(socket, { id: req.id, event: 'log', entry });
            }
            if (!socket.destroyed) {
              sendJsonLine(socket, { id: req.id, event: 'end' });
              socket.end();
            }
          } finally {
            socket.removeListener('close', onClose);
            socket.removeListener('error', onClose);
          }
          return;
        }
        case 'shutdown': {
          sendJsonLine(socket, { id: req.id, ok: true, result: { stopping: true } });
          socket.end();
          void shutdownSupervisor();
          return;
        }
        default: {
          sendJsonLine(socket, { id: req.id, ok: false, error: `Unknown method "${req.method}".` });
          socket.end();
          return;
        }
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      sendJsonLine(socket, { id: req.id, ok: false, error: message });
      socket.end();
    }
  };

  server = net.createServer((socket) => {
    let buffer = '';
    let handled = false;

    const onData = (chunk: Buffer) => {
      if (handled) return;
      buffer += chunk.toString('utf-8');
      if (Buffer.byteLength(buffer, 'utf-8') > MAX_RPC_LINE_BYTES) {
        socket.destroy();
        return;
      }

      const newlineIdx = buffer.indexOf('\n');
      if (newlineIdx === -1) return;

      handled = true;
      socket.removeListener('data', onData);
      const line = buffer.slice(0, newlineIdx);

      try {
        const req = parseRpcRequest(line);
        void handleRequest(socket, req);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        sendJsonLine(socket, { id: -1, ok: false, error: message });
        socket.end();
      }
    };

    socket.on('data', onData);
    socket.on('error', () => undefined);
  });

  if (process.platform !== 'win32') {
    await unlink(paths.pipePath).catch((error: unknown) => {
      if (!hasErrnoCode(error, 'ENOENT')) throw error;
    });
  }

  await new Promise<void>((resolveListen, rejectListen) => {
    server.once('error', (error) => {
      if (hasErrnoCode(error, 'EADDRINUSE')) {
        process.exit(0);
      }
      rejectListen(error);
    });
    server.listen(paths.pipePath, () => {
      resolveListen();
    });
  });

  await writeFile(paths.pidPath, `${process.pid}\n`, { encoding: 'utf-8', mode: 0o600 });
  await loadPersistedApps();

  process.on('SIGINT', () => {
    void shutdownSupervisor();
  });
  process.on('SIGTERM', () => {
    void shutdownSupervisor();
  });
  process.on('uncaughtException', (error) => {
    void logWorkerError(error);
  });
  process.on('unhandledRejection', (reason) => {
    void logWorkerError(reason);
  });
};
