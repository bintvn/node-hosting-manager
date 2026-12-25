import { spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { mkdir, readFile, rename, rm, unlink, writeFile } from 'node:fs/promises';
import net, { type Socket } from 'node:net';
import { join, resolve } from 'node:path';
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
import { hasErrnoCode, runCommand } from '../utils/exec.js';
import { assertValidAppId, assertValidSpec } from '../validators.js';
import { getSupervisorPaths, restrictWindowsDirAcl } from './windows-supervisor-worker.js';

export type WindowsSupervisorAdapterOptions = {
  readonly configDirPath: string;
  readonly workerCommand: string;
  readonly workerArgs: readonly string[];
  readonly bootTaskInstalled?: boolean;
};

export type WindowsBootTaskOptions = {
  readonly configDirPath: string;
  readonly workerCommand: string;
  readonly workerArgs: readonly string[];
  readonly trigger?: 'ONSTART' | 'ONLOGON';
};

const SPAWN_WAIT_MS = 8_000;
const SPAWN_POLL_MS = 100;
const RPC_TIMEOUT_MS = 20_000;

const VALID_STATES = new Set<string>([
  'running',
  'stopped',
  'starting',
  'stopping',
  'failed',
  'unknown',
]);

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const isProcessState = (value: unknown): value is ProcessState =>
  typeof value === 'string' && VALID_STATES.has(value);

const isLogStream = (value: unknown): value is LogEntry['stream'] =>
  value === 'stdout' || value === 'stderr' || value === 'system';

const parseProcessStatus = (raw: unknown): ProcessStatus => {
  if (!isPlainObject(raw)) throw new Error('Invalid status payload from supervisor.');

  const id = raw['id'];
  const state = raw['state'];
  const pid = raw['pid'];
  const restartCount = raw['restartCount'];
  const startedAt = raw['startedAt'];
  const memoryBytes = raw['memoryBytes'];
  const cpuPercent = raw['cpuPercent'];
  const exitCode = raw['exitCode'];
  const rawState = raw['rawState'];

  if (typeof id !== 'string' || !isProcessState(state) || typeof restartCount !== 'number') {
    throw new Error('Malformed status payload from supervisor.');
  }

  return {
    id,
    adapter: 'windows-supervisor',
    state,
    pid: typeof pid === 'number' ? pid : null,
    restartCount,
    startedAt: typeof startedAt === 'string' ? startedAt : null,
    memoryBytes: typeof memoryBytes === 'number' ? memoryBytes : null,
    cpuPercent: typeof cpuPercent === 'number' ? cpuPercent : null,
    exitCode: typeof exitCode === 'number' ? exitCode : null,
    ...(typeof rawState === 'string' ? { rawState } : {}),
  };
};

const parseLogEntry = (raw: unknown): LogEntry | null => {
  if (!isPlainObject(raw)) return null;
  const timestamp = raw['timestamp'];
  const stream = raw['stream'];
  const message = raw['message'];
  if (typeof timestamp !== 'string' || !isLogStream(stream) || typeof message !== 'string') {
    return null;
  }
  return { timestamp, stream, message };
};

const sleep = (ms: number): Promise<void> =>
  new Promise((resolveSleep) => {
    setTimeout(resolveSleep, ms);
  });

const writeTokenAtomic = async (tokenPath: string, token: string): Promise<void> => {
  const tmpPath = `${tokenPath}.tmp.${process.pid}.${Date.now()}`;
  try {
    await writeFile(tmpPath, `${token}\n`, { encoding: 'utf-8', mode: 0o600 });
    await rename(tmpPath, tokenPath);
  } catch (error) {
    await unlink(tmpPath).catch(() => undefined);
    throw error;
  }
};

const writeJsonAtomic = async (filePath: string, data: unknown): Promise<void> => {
  const tmpPath = `${filePath}.tmp.${process.pid}.${Date.now()}`;
  try {
    await writeFile(tmpPath, JSON.stringify(data, null, 2), { encoding: 'utf-8', mode: 0o600 });
    await rename(tmpPath, filePath);
  } catch (error) {
    await unlink(tmpPath).catch(() => undefined);
    throw error;
  }
};

const buildTaskCommandLine = (command: string, args: readonly string[]): string => {
  const quote = (value: string): string => {
    if (value.includes('"') || value.includes('\r') || value.includes('\n')) {
      throw new Error('Windows boot task path/argument must not contain quotes or newlines.');
    }
    return `\\"${value}\\"`;
  };
  return [quote(command), ...args.map(quote)].join(' ');
};

export const getWindowsBootTaskName = (configDirPath: string): string => {
  const normalized = resolve(configDirPath).toLowerCase();
  const hash = createHash('sha256').update(normalized).digest('hex').slice(0, 10);
  return `NHM-Supervisor-${hash}`;
};

export const installWindowsBootTask = async (options: WindowsBootTaskOptions): Promise<string> => {
  if (process.platform !== 'win32') {
    throw new Error('Windows boot task registration is only supported on Windows.');
  }

  const paths = getSupervisorPaths(options.configDirPath);
  await mkdir(paths.runtimeDir, { recursive: true, mode: 0o700 });
  await restrictWindowsDirAcl(paths.runtimeDir);

  try {
    await readFile(paths.tokenPath, 'utf-8');
  } catch (error) {
    if (!hasErrnoCode(error, 'ENOENT')) throw error;
    await writeTokenAtomic(paths.tokenPath, randomBytes(32).toString('hex'));
  }

  const taskName = getWindowsBootTaskName(options.configDirPath);
  const trigger = options.trigger ?? 'ONSTART';
  const taskRun = buildTaskCommandLine(options.workerCommand, options.workerArgs);
  const args = ['/Create', '/TN', taskName, '/SC', trigger, '/TR', taskRun, '/F'];
  if (trigger === 'ONSTART') {
    args.push('/RL', 'HIGHEST');
  }

  await runCommand('schtasks', args);
  return taskName;
};

export const uninstallWindowsBootTask = async (configDirPath: string): Promise<void> => {
  if (process.platform !== 'win32') return;
  const taskName = getWindowsBootTaskName(configDirPath);
  await runCommand('schtasks', ['/Delete', '/TN', taskName, '/F']).catch(() => undefined);
};

export const isWindowsBootTaskInstalled = async (configDirPath: string): Promise<boolean> => {
  if (process.platform !== 'win32') return false;
  const taskName = getWindowsBootTaskName(configDirPath);
  try {
    await runCommand('schtasks', ['/Query', '/TN', taskName]);
    return true;
  } catch {
    return false;
  }
};

export class WindowsSupervisorAdapter implements ProcessAdapter {
  readonly kind = 'windows-supervisor' as const;
  readonly capabilities: ProcessCapabilities;

  private readonly paths: ReturnType<typeof getSupervisorPaths>;
  private readonly workerCommand: string;
  private readonly workerArgs: readonly string[];
  private readonly activeLogSockets = new Set<Socket>();
  private ensurePromise: Promise<string> | null = null;
  private nextRequestId = 1;

  constructor(options: WindowsSupervisorAdapterOptions) {
    this.paths = getSupervisorPaths(options.configDirPath);
    this.workerCommand = options.workerCommand;
    this.workerArgs = [...options.workerArgs];
    this.capabilities = {
      persistentAcrossReboot: options.bootTaskInstalled === true,
      resourceLimits: false,
      userIsolation: false,
      nativeLogJournal: false,
      gracefulSignal: process.platform === 'win32' ? 'ipc-or-kill' : 'posix',
    };
  }

  async apply(spec: AppProcessSpec): Promise<void> {
    assertValidSpec(spec);
    await this.rpc('apply', { spec });
  }

  async start(id: string): Promise<void> {
    assertValidAppId(id);
    await this.rpc('start', { id });
  }

  async stop(id: string, timeoutMs?: number): Promise<void> {
    assertValidAppId(id);
    const rpcTimeout = Math.max(timeoutMs ?? 15_000, 10_000) + 10_000;
    await this.rpc('stop', { id, ...(timeoutMs !== undefined ? { timeoutMs } : {}) }, rpcTimeout);
  }

  async restart(id: string): Promise<void> {
    assertValidAppId(id);
    await this.rpc('restart', { id }, 30_000);
  }

  async remove(id: string): Promise<void> {
    assertValidAppId(id);

    if (this.ensurePromise !== null) {
      const token = await this.ensurePromise;
      await this.rawRpc(token, 'remove', { id }, 30_000);
      return;
    }

    const token = await this.readTokenIfExists();
    if (token !== null && (await this.tryPing(token))) {
      await this.rawRpc(token, 'remove', { id }, 30_000);
      return;
    }

    await this.removeOffline(id);
  }

  async status(id: string): Promise<ProcessStatus> {
    assertValidAppId(id);
    const result = await this.rpc('status', { id });
    return parseProcessStatus(result);
  }

  async list(): Promise<readonly ProcessStatus[]> {
    const result = await this.rpc('list', {});
    if (!Array.isArray(result)) {
      throw new Error('Invalid list payload from supervisor.');
    }
    return result.map((item) => parseProcessStatus(item));
  }

  async *logs(id: string, options?: LogOptions): AsyncIterable<LogEntry> {
    assertValidAppId(id);
    const signal = options?.signal;
    if (signal?.aborted) return;

    let sinceIso: string | undefined;
    if (options?.since !== undefined) {
      const date = options.since instanceof Date ? options.since : new Date(options.since);
      if (Number.isNaN(date.getTime())) {
        throw new Error(`Invalid log "since" timestamp: ${String(options.since)}`);
      }
      sinceIso = date.toISOString();
    }

    const token = await this.ensureSupervisor();
    const requestId = this.nextRequestId++;
    const socket = await this.connectPipe();
    this.activeLogSockets.add(socket);

    const onAbort = () => {
      socket.destroy();
    };
    signal?.addEventListener('abort', onAbort, { once: true });

    const queue: LogEntry[] = [];
    let notify: (() => void) | null = null;
    let done = false;
    let streamError: Error | null = null;

    const wake = () => {
      if (notify !== null) {
        const resolveWait = notify;
        notify = null;
        resolveWait();
      }
    };

    const reader = createInterface({ input: socket, crlfDelay: Infinity });
    reader.on('line', (line) => {
      try {
        const parsed: unknown = JSON.parse(line);
        if (!isPlainObject(parsed)) return;

        if (parsed['ok'] === false) {
          streamError = new Error(
            typeof parsed['error'] === 'string' ? parsed['error'] : 'Supervisor log error.',
          );
          done = true;
          wake();
          return;
        }

        if (parsed['event'] === 'end') {
          done = true;
          wake();
          return;
        }

        if (parsed['event'] === 'log') {
          const entry = parseLogEntry(parsed['entry']);
          if (entry !== null) {
            queue.push(entry);
            wake();
          }
        }
      } catch (error) {
        streamError = error instanceof Error ? error : new Error(String(error));
        done = true;
        wake();
      }
    });

    socket.once('error', (error) => {
      if (!signal?.aborted) streamError = error;
      done = true;
      wake();
    });
    socket.once('close', () => {
      done = true;
      wake();
    });

    socket.write(
      `${JSON.stringify({
        id: requestId,
        token,
        method: 'logs',
        params: {
          id,
          tail: options?.tail ?? 100,
          follow: options?.follow ?? false,
          ...(sinceIso !== undefined ? { since: sinceIso } : {}),
        },
      })}\n`,
    );

    try {
      while (true) {
        const next = queue.shift();
        if (next !== undefined) {
          yield next;
          continue;
        }
        if (done || signal?.aborted) {
          if (streamError !== null && !signal?.aborted) throw streamError;
          return;
        }
        await new Promise<void>((resolveWait) => {
          notify = resolveWait;
        });
      }
    } finally {
      this.activeLogSockets.delete(socket);
      signal?.removeEventListener('abort', onAbort);
      reader.close();
      socket.destroy();
    }
  }

  /**
   * Menutup stream log lokal saja; supervisor & semua app production TETAP hidup
   * saat `nhm serve` berhenti atau restart.
   */
  async dispose(): Promise<void> {
    for (const socket of this.activeLogSockets) {
      socket.destroy();
    }
    this.activeLogSockets.clear();
  }

  /**
   * Mematikan supervisor daemon secara eksplisit (misalnya untuk uninstall/maintenance).
   */
  async stopSupervisor(): Promise<void> {
    const token = await this.readTokenIfExists();
    if (token === null) return;
    try {
      await this.rawRpc(token, 'shutdown', {}, 15_000);
    } catch {}
  }

  private async removeOffline(id: string): Promise<void> {
    let entries: unknown[];
    try {
      const content = await readFile(this.paths.statePath, 'utf-8');
      const parsed: unknown = JSON.parse(content);
      if (!Array.isArray(parsed)) {
        throw new Error(`Invalid supervisor state in "${this.paths.statePath}".`);
      }
      entries = parsed;
    } catch (error) {
      if (hasErrnoCode(error, 'ENOENT')) {
        throw new Error(`App "${id}" is not registered.`);
      }
      throw error;
    }

    const filtered = entries.filter((item) => {
      if (!isPlainObject(item)) return true;
      const spec = item['spec'];
      return !(isPlainObject(spec) && spec['id'] === id);
    });

    if (filtered.length === entries.length) {
      throw new Error(`App "${id}" is not registered.`);
    }

    await writeJsonAtomic(this.paths.statePath, filtered);
    await rm(join(this.paths.logsDir, id), { recursive: true, force: true });
  }

  private async ensureSupervisor(): Promise<string> {
    if (this.ensurePromise !== null) return this.ensurePromise;

    const promise = (async () => {
      await mkdir(this.paths.runtimeDir, { recursive: true, mode: 0o700 });

      const existingToken = await this.readTokenIfExists();
      if (existingToken !== null && (await this.tryPing(existingToken))) {
        return existingToken;
      }

      await restrictWindowsDirAcl(this.paths.runtimeDir);

      const token = existingToken ?? randomBytes(32).toString('hex');
      if (existingToken === null) {
        await writeTokenAtomic(this.paths.tokenPath, token);
      }

      const env: NodeJS.ProcessEnv = { ...process.env };
      env['NHM_CONFIG_DIR'] = this.paths.normalizedConfigDir;

      const child = spawn(this.workerCommand, [...this.workerArgs], {
        detached: true,
        stdio: 'ignore',
        windowsHide: true,
        shell: false,
        env,
      });
      child.unref();

      const deadline = Date.now() + SPAWN_WAIT_MS;
      while (Date.now() < deadline) {
        const currentToken = (await this.readTokenIfExists()) ?? token;
        if (await this.tryPing(currentToken)) {
          return currentToken;
        }
        await sleep(SPAWN_POLL_MS);
      }

      throw new Error(
        `Timed out waiting for NHM Windows supervisor at "${this.paths.pipePath}". ` +
          `Check "${this.paths.errorLogPath}" for details.`,
      );
    })();

    this.ensurePromise = promise;
    try {
      return await promise;
    } finally {
      this.ensurePromise = null;
    }
  }

  private async readTokenIfExists(): Promise<string | null> {
    try {
      const token = (await readFile(this.paths.tokenPath, 'utf-8')).trim();
      return token.length >= 16 ? token : null;
    } catch (error) {
      if (hasErrnoCode(error, 'ENOENT')) return null;
      throw error;
    }
  }

  private async tryPing(token: string): Promise<boolean> {
    try {
      await this.rawRpc(token, 'ping', {}, 1_000);
      return true;
    } catch {
      return false;
    }
  }

  private async rpc(method: string, params: unknown, timeoutMs = RPC_TIMEOUT_MS): Promise<unknown> {
    const token = await this.ensureSupervisor();
    return this.rawRpc(token, method, params, timeoutMs);
  }

  private connectPipe(): Promise<Socket> {
    return new Promise<Socket>((resolveConnect, rejectConnect) => {
      const socket = net.createConnection(this.paths.pipePath);
      const onError = (error: Error) => {
        socket.removeListener('connect', onConnect);
        rejectConnect(error);
      };
      const onConnect = () => {
        socket.removeListener('error', onError);
        resolveConnect(socket);
      };
      socket.once('error', onError);
      socket.once('connect', onConnect);
    });
  }

  private async rawRpc(
    token: string,
    method: string,
    params: unknown,
    timeoutMs: number,
  ): Promise<unknown> {
    const socket = await this.connectPipe();
    const requestId = this.nextRequestId++;

    return new Promise<unknown>((resolveRpc, rejectRpc) => {
      let settled = false;
      let buffer = '';

      const finish = (fn: () => void) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        socket.destroy();
        fn();
      };

      const timer = setTimeout(() => {
        finish(() => rejectRpc(new Error(`Supervisor RPC "${method}" timed out.`)));
      }, timeoutMs);
      timer.unref();

      socket.on('data', (chunk: Buffer) => {
        buffer += chunk.toString('utf-8');
        const newlineIdx = buffer.indexOf('\n');
        if (newlineIdx === -1) return;

        const line = buffer.slice(0, newlineIdx);
        try {
          const parsed: unknown = JSON.parse(line);
          if (!isPlainObject(parsed)) {
            finish(() => rejectRpc(new Error('Invalid RPC response from supervisor.')));
            return;
          }
          if (parsed['ok'] === true) {
            finish(() => resolveRpc(parsed['result']));
            return;
          }
          const message =
            typeof parsed['error'] === 'string' ? parsed['error'] : `RPC "${method}" failed.`;
          finish(() => rejectRpc(new Error(message)));
        } catch (error) {
          finish(() => rejectRpc(error instanceof Error ? error : new Error(String(error))));
        }
      });

      socket.once('error', (error) => {
        finish(() => rejectRpc(error));
      });
      socket.once('close', () => {
        finish(() =>
          rejectRpc(new Error(`Supervisor closed pipe before replying to "${method}".`)),
        );
      });

      socket.write(`${JSON.stringify({ id: requestId, token, method, params })}\n`);
    });
  }
}
