import { spawn } from 'node:child_process';
import { mkdir, readdir, rename, unlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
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
import { hasErrnoCode, runCommand } from '../utils/exec.js';
import { assertValidAppId, assertValidSpec, ProcessSpecValidationError } from '../validators.js';

export type SystemdScope = 'system' | 'user';

export type SystemdAdapterOptions = {
  readonly scope: SystemdScope;
  readonly configDirPath: string;
  readonly unitDir?: string;
  readonly sliceName?: string;
};

type ParsedJournalEntry = {
  readonly entry: LogEntry;
  readonly timestampMs: number | null;
};

const UNIT_PREFIX = 'nhm-app-';
const UNIT_SUFFIX = '.service';
const UNIT_FILE_REGEX = /^nhm-app-([a-z0-9][a-z0-9_-]{0,48})\.service$/;
const DIGITS_REGEX = /^\d+$/;
const DEFAULT_SLICE = 'nhm_apps.slice';
const SLICE_NAME_REGEX = /^[a-z0-9][a-z0-9_]{0,31}\.slice$/;
const MAX_STDERR_CHARS = 4_096;

const SYSTEMCTL_PROPS = [
  'Id',
  'LoadState',
  'ActiveState',
  'SubState',
  'MainPID',
  'MemoryCurrent',
  'NRestarts',
  'ActiveEnterTimestamp',
  'ExecMainStatus',
].join(',');

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const assertNoLineBreaks = (value: string, field: string): void => {
  if (value.includes('\r') || value.includes('\n') || value.includes('\0')) {
    throw new ProcessSpecValidationError(
      `Field "${field}" must not contain newlines or NUL bytes.`,
    );
  }
};

const escapeSpecifiers = (value: string): string => value.replaceAll('%', '%%');

const escapeExecToken = (token: string, field: string): string => {
  assertNoLineBreaks(token, field);
  const needsQuotes = token.length === 0 || /[\s'"\\$%;&<>|]/.test(token);
  const escaped = token
    .replaceAll('\\', '\\\\')
    .replaceAll('"', '\\"')
    .replaceAll('$', '$$')
    .replaceAll('%', '%%');
  return needsQuotes ? `"${escaped}"` : escaped;
};

const formatEnvFile = (env: Readonly<Record<string, string>>): string => {
  const lines: string[] = [];
  for (const [key, value] of Object.entries(env)) {
    assertNoLineBreaks(key, `env.${key}`);
    assertNoLineBreaks(value, `env.${key}`);
    const escaped = value.replaceAll('\\', '\\\\').replaceAll('"', '\\"');
    lines.push(`${key}="${escaped}"`);
  }
  return lines.length > 0 ? `${lines.join('\n')}\n` : '';
};

const writeFileAtomic = async (filePath: string, content: string, mode: number): Promise<void> => {
  const tmpPath = `${filePath}.tmp.${process.pid}.${Date.now()}`;
  try {
    await writeFile(tmpPath, content, { encoding: 'utf-8', mode });
    await rename(tmpPath, filePath);
  } catch (error) {
    await unlink(tmpPath).catch(() => undefined);
    throw error;
  }
};

const mapSystemdState = (activeState: string, subState: string): ProcessState => {
  if (activeState === 'active') {
    if (subState === 'running') return 'running';
    if (subState === 'auto-restart' || subState === 'exited') return 'starting';
    return 'running';
  }
  if (activeState === 'activating' || activeState === 'reloading') return 'starting';
  if (activeState === 'deactivating') return 'stopping';
  if (activeState === 'failed') return 'failed';
  if (activeState === 'inactive') return 'stopped';
  return 'unknown';
};

const parseOptionalUint = (raw: string | undefined): number | null => {
  if (raw === undefined || !DIGITS_REGEX.test(raw)) return null;
  const num = Number(raw);
  return Number.isSafeInteger(num) ? num : null;
};

const parseSystemdTimestamp = (raw: string | undefined): string | null => {
  if (raw === undefined) return null;
  const trimmed = raw.trim();
  if (trimmed.length === 0 || trimmed === 'n/a') return null;
  const ms = Date.parse(trimmed);
  return Number.isNaN(ms) ? null : new Date(ms).toISOString();
};

const parseSinceDate = (since: Date | string): Date => {
  const date = since instanceof Date ? since : new Date(since);
  if (Number.isNaN(date.getTime())) {
    throw new Error(`Invalid log "since" timestamp: ${String(since)}`);
  }
  return date;
};

const formatJournalSince = (date: Date): string =>
  date
    .toISOString()
    .replace('T', ' ')
    .replace(/\.\d{3}Z$/, ' UTC');

const parseJournalMessage = (raw: unknown): string => {
  if (typeof raw === 'string') return raw;
  if (Array.isArray(raw)) {
    const bytes = raw.filter((item): item is number => typeof item === 'number');
    return Buffer.from(bytes).toString('utf-8');
  }
  return '';
};

const parseJournalStream = (parsed: Record<string, unknown>): LogEntry['stream'] => {
  if (parsed['_COMM'] === 'systemd') return 'system';
  const priorityRaw = parsed['PRIORITY'];
  if (typeof priorityRaw === 'string' && DIGITS_REGEX.test(priorityRaw)) {
    if (Number(priorityRaw) <= 4) return 'stderr';
  }
  return 'stdout';
};

const parseJournalLine = (line: string): ParsedJournalEntry | null => {
  const trimmed = line.trim();
  if (trimmed.length === 0) return null;

  try {
    const parsed: unknown = JSON.parse(trimmed);
    if (!isPlainObject(parsed)) return null;

    const tsRaw = parsed['__REALTIME_TIMESTAMP'];
    let timestampMs: number | null = null;
    if (typeof tsRaw === 'string' && DIGITS_REGEX.test(tsRaw)) {
      const rawUs = Number(tsRaw);
      if (Number.isSafeInteger(rawUs)) {
        timestampMs = Math.floor(rawUs / 1000);
      }
    }

    const timestamp =
      timestampMs !== null ? new Date(timestampMs).toISOString() : new Date().toISOString();

    return {
      entry: {
        timestamp,
        stream: parseJournalStream(parsed),
        message: parseJournalMessage(parsed['MESSAGE']),
      },
      timestampMs,
    };
  } catch {
    return null;
  }
};

const parseShowBlocks = (stdout: string): Record<string, string>[] => {
  const blocks = stdout
    .split(/\r?\n\r?\n/)
    .map((block) => block.trim())
    .filter((block) => block.length > 0);

  return blocks.map((block) => {
    const props: Record<string, string> = {};
    for (const line of block.split(/\r?\n/)) {
      const idx = line.indexOf('=');
      if (idx <= 0) continue;
      const key = line.slice(0, idx);
      const value = line.slice(idx + 1);
      props[key] = value;
    }
    return props;
  });
};

const getDefaultUnitDir = (scope: SystemdScope): string => {
  if (scope === 'system') return '/etc/systemd/system';
  const xdgConfig = process.env['XDG_CONFIG_HOME']?.trim();
  const baseConfig = xdgConfig && xdgConfig.length > 0 ? xdgConfig : join(os.homedir(), '.config');
  return join(baseConfig, 'systemd', 'user');
};

export class SystemdAdapter implements ProcessAdapter {
  readonly kind = 'systemd' as const;
  readonly capabilities: ProcessCapabilities;

  private readonly scope: SystemdScope;
  private readonly scopeArgs: readonly string[];
  private readonly unitDir: string;
  private readonly envDir: string;
  private readonly sliceName: string;

  constructor(options: SystemdAdapterOptions) {
    this.scope = options.scope;
    this.scopeArgs = options.scope === 'user' ? ['--user'] : [];
    this.unitDir = options.unitDir ?? getDefaultUnitDir(options.scope);
    this.envDir = join(options.configDirPath, 'env');
    this.sliceName = options.sliceName ?? DEFAULT_SLICE;

    if (!SLICE_NAME_REGEX.test(this.sliceName)) {
      throw new ProcessSpecValidationError(
        `Invalid sliceName "${this.sliceName}". Use underscore (e.g. nhm_apps.slice).`,
      );
    }

    this.capabilities = {
      persistentAcrossReboot: true,
      resourceLimits: options.scope === 'system',
      userIsolation: options.scope === 'system',
      nativeLogJournal: true,
      gracefulSignal: 'posix',
    };
  }

  async apply(spec: AppProcessSpec): Promise<void> {
    assertValidSpec(spec);
    assertNoLineBreaks(spec.name, 'name');
    assertNoLineBreaks(spec.command, 'command');
    assertNoLineBreaks(spec.cwd, 'cwd');

    if (spec.envFilePath !== undefined) {
      assertNoLineBreaks(spec.envFilePath, 'envFilePath');
    }

    await mkdir(this.unitDir, { recursive: true, mode: 0o755 });

    if (this.scope === 'system') {
      await this.ensureSliceUnit();
    }

    const managedEnvPath = this.getManagedEnvPath(spec.id);
    const hasInlineEnv = Object.keys(spec.env).length > 0;

    if (hasInlineEnv) {
      await mkdir(this.envDir, { recursive: true, mode: 0o700 });
      await writeFileAtomic(managedEnvPath, formatEnvFile(spec.env), 0o600);
    } else {
      await unlink(managedEnvPath).catch((error: unknown) => {
        if (!hasErrnoCode(error, 'ENOENT')) throw error;
      });
    }

    const unitContent = this.renderUnit(spec, hasInlineEnv ? managedEnvPath : undefined);
    await writeFileAtomic(this.getUnitPath(spec.id), unitContent, 0o644);
    await runCommand('systemctl', [...this.scopeArgs, 'daemon-reload']);
  }

  async start(id: string): Promise<void> {
    assertValidAppId(id);
    const unitName = this.getUnitName(id);
    await runCommand('systemctl', [...this.scopeArgs, 'enable', '--now', unitName]);
  }

  async stop(id: string, timeoutMs?: number): Promise<void> {
    assertValidAppId(id);
    const unitName = this.getUnitName(id);
    const commandTimeout = Math.max(timeoutMs ?? 15_000, 10_000) + 5_000;
    await runCommand(
      'systemctl',
      [...this.scopeArgs, 'disable', '--now', unitName],
      commandTimeout,
    );
  }

  async restart(id: string): Promise<void> {
    assertValidAppId(id);
    const unitName = this.getUnitName(id);
    await runCommand('systemctl', [...this.scopeArgs, 'enable', unitName]);
    await runCommand('systemctl', [...this.scopeArgs, 'restart', unitName]);
  }

  async remove(id: string): Promise<void> {
    assertValidAppId(id);
    const unitName = this.getUnitName(id);

    await runCommand('systemctl', [...this.scopeArgs, 'disable', '--now', unitName]).catch(
      () => undefined,
    );

    await unlink(this.getUnitPath(id)).catch((error: unknown) => {
      if (!hasErrnoCode(error, 'ENOENT')) throw error;
    });
    await unlink(this.getManagedEnvPath(id)).catch((error: unknown) => {
      if (!hasErrnoCode(error, 'ENOENT')) throw error;
    });

    await runCommand('systemctl', [...this.scopeArgs, 'daemon-reload']);
    await runCommand('systemctl', [...this.scopeArgs, 'reset-failed', unitName]).catch(
      () => undefined,
    );
  }

  async status(id: string): Promise<ProcessStatus> {
    assertValidAppId(id);
    const unitName = this.getUnitName(id);
    const { stdout } = await runCommand('systemctl', [
      ...this.scopeArgs,
      'show',
      `--property=${SYSTEMCTL_PROPS}`,
      '--timestamp=utc',
      '--no-pager',
      unitName,
    ]);

    const blocks = parseShowBlocks(stdout);
    const props = blocks[0];
    if (props === undefined || props['LoadState'] === 'not-found') {
      throw new Error(`App "${id}" is not registered in systemd.`);
    }

    return this.mapPropsToStatus(id, props);
  }

  async list(): Promise<readonly ProcessStatus[]> {
    const unitNames = await this.listManagedUnitNames();
    if (unitNames.length === 0) return [];

    const { stdout } = await runCommand('systemctl', [
      ...this.scopeArgs,
      'show',
      `--property=${SYSTEMCTL_PROPS}`,
      '--timestamp=utc',
      '--no-pager',
      ...unitNames,
    ]);

    const statuses: ProcessStatus[] = [];
    for (const props of parseShowBlocks(stdout)) {
      const unitId = props['Id'];
      if (unitId === undefined) continue;
      const match = UNIT_FILE_REGEX.exec(unitId);
      const appId = match?.[1];
      if (appId === undefined) continue;
      if (props['LoadState'] === 'not-found') continue;
      statuses.push(this.mapPropsToStatus(appId, props));
    }

    return statuses;
  }

  async *logs(id: string, options?: LogOptions): AsyncIterable<LogEntry> {
    assertValidAppId(id);
    const signal = options?.signal;
    if (signal?.aborted) return;

    const rawTail = options?.tail ?? 100;
    const tail = Number.isFinite(rawTail) ? Math.max(0, Math.floor(rawTail)) : 100;
    const follow = options?.follow ?? false;
    const sinceDate = options?.since !== undefined ? parseSinceDate(options.since) : undefined;
    const sinceMs = sinceDate?.getTime();

    const args: string[] = [
      ...this.scopeArgs,
      '-u',
      this.getUnitName(id),
      '-n',
      String(tail),
      '-o',
      'json',
      '--no-pager',
    ];
    if (sinceDate !== undefined) {
      // Narrow the journalctl query by whole UTC second, then filter sub-second precision below.
      args.push('--since', formatJournalSince(sinceDate));
    }
    if (follow) args.push('-f');

    const child = spawn('journalctl', args, {
      stdio: ['ignore', 'pipe', 'pipe'],
      shell: false,
      windowsHide: true,
    });

    let abortedByConsumer = false;
    const onAbort = () => {
      abortedByConsumer = true;
      child.kill('SIGTERM');
    };
    signal?.addEventListener('abort', onAbort, { once: true });

    const queue: LogEntry[] = [];
    let notify: (() => void) | null = null;
    let finished = false;
    let spawnError: Error | null = null;
    let stderrText = '';
    let stderrTruncated = false;

    const wake = () => {
      if (notify !== null) {
        const resolve = notify;
        notify = null;
        resolve();
      }
    };

    child.stderr.setEncoding('utf-8');
    child.stderr.on('data', (chunk: Buffer | string) => {
      if (stderrText.length >= MAX_STDERR_CHARS) {
        stderrTruncated = true;
        return;
      }
      const text = typeof chunk === 'string' ? chunk : chunk.toString('utf-8');
      const remaining = MAX_STDERR_CHARS - stderrText.length;
      if (text.length > remaining) {
        stderrText += text.slice(0, remaining);
        stderrTruncated = true;
      } else {
        stderrText += text;
      }
    });

    const reader = createInterface({ input: child.stdout, crlfDelay: Infinity });
    reader.on('line', (line) => {
      const parsed = parseJournalLine(line);
      if (parsed === null) return;
      if (sinceMs !== undefined && (parsed.timestampMs === null || parsed.timestampMs < sinceMs)) {
        return;
      }
      queue.push(parsed.entry);
      wake();
    });

    child.once('error', (error) => {
      spawnError = error;
      finished = true;
      wake();
    });

    child.once('close', (code, exitSignal) => {
      if (!abortedByConsumer && !signal?.aborted && spawnError === null) {
        if (code !== null && code !== 0) {
          const trimmed = stderrText.trim();
          const detail =
            trimmed.length > 0
              ? `${trimmed}${stderrTruncated ? '... [truncated]' : ''}`
              : `exit code ${code}`;
          spawnError = new Error(`journalctl failed (code=${code}): ${detail}`);
        } else if (code === null && exitSignal !== null) {
          const trimmed = stderrText.trim();
          const detail =
            trimmed.length > 0 ? `: ${trimmed}${stderrTruncated ? '... [truncated]' : ''}` : '';
          spawnError = new Error(`journalctl terminated by signal ${exitSignal}${detail}`);
        }
      }
      finished = true;
      wake();
    });

    try {
      while (true) {
        const next = queue.shift();
        if (next !== undefined) {
          yield next;
          continue;
        }
        if (finished || signal?.aborted) {
          if (spawnError !== null && !signal?.aborted) {
            throw spawnError;
          }
          return;
        }
        await new Promise<void>((resolve) => {
          notify = resolve;
        });
      }
    } finally {
      signal?.removeEventListener('abort', onAbort);
      reader.close();
      if (child.exitCode === null && child.signalCode === null) {
        abortedByConsumer = true;
        child.kill('SIGTERM');
      }
    }
  }

  async dispose(): Promise<void> {}

  private getUnitName(id: string): string {
    return `${UNIT_PREFIX}${id}${UNIT_SUFFIX}`;
  }

  private getUnitPath(id: string): string {
    return join(this.unitDir, this.getUnitName(id));
  }

  private getManagedEnvPath(id: string): string {
    return join(this.envDir, `${id}.env`);
  }

  private async ensureSliceUnit(): Promise<void> {
    const slicePath = join(this.unitDir, this.sliceName);
    const content = [
      '[Unit]',
      'Description=NHM Managed Node.js Applications Slice',
      'Before=slices.target',
      '',
      '[Slice]',
      '',
    ].join('\n');

    try {
      await writeFile(slicePath, content, { encoding: 'utf-8', mode: 0o644, flag: 'wx' });
    } catch (error) {
      if (!hasErrnoCode(error, 'EEXIST')) throw error;
    }
  }

  private renderUnit(spec: AppProcessSpec, managedEnvPath?: string | undefined): string {
    const execParts = [
      escapeExecToken(spec.command, 'command'),
      ...spec.args.map((arg, index) => escapeExecToken(arg, `args[${index}]`)),
    ];

    const serviceLines: string[] = [
      'Type=simple',
      ...(this.scope === 'system' ? [`Slice=${this.sliceName}`] : []),
      `WorkingDirectory=${escapeSpecifiers(spec.cwd)}`,
      `ExecStart=${execParts.join(' ')}`,
    ];

    // Emit spec.envFilePath before managedEnvPath so inline env overrides file values and missing files fail fast.
    if (spec.envFilePath !== undefined) {
      serviceLines.push(`EnvironmentFile=${escapeSpecifiers(spec.envFilePath)}`);
    }
    if (managedEnvPath !== undefined) {
      serviceLines.push(`EnvironmentFile=${escapeSpecifiers(managedEnvPath)}`);
    }

    if (this.scope === 'system' && spec.systemUser !== undefined) {
      serviceLines.push(`User=${spec.systemUser}`);
    }

    serviceLines.push(
      `Restart=${spec.autoRestart ? 'always' : 'no'}`,
      `RestartSec=${Math.max(0, Math.round(spec.restartDelayMs))}ms`,
      `TimeoutStopSec=${Math.max(1, Math.ceil(spec.stopTimeoutMs / 1000))}s`,
      'KillMode=mixed',
      'KillSignal=SIGTERM',
      'NoNewPrivileges=yes',
      'StandardOutput=journal',
      'StandardError=journal',
      `SyslogIdentifier=${UNIT_PREFIX}${spec.id}`,
    );

    const limits = spec.limits;
    if (limits !== undefined) {
      if (limits.memorySoftBytes !== undefined) {
        serviceLines.push(`MemoryHigh=${Math.round(limits.memorySoftBytes)}`);
      }
      if (limits.memoryHardBytes !== undefined) {
        serviceLines.push(`MemoryMax=${Math.round(limits.memoryHardBytes)}`);
      }
      if (limits.cpuPercent !== undefined) {
        serviceLines.push(`CPUQuota=${Math.round(limits.cpuPercent)}%`);
      }
      if (limits.maxTasks !== undefined) {
        serviceLines.push(`TasksMax=${Math.round(limits.maxTasks)}`);
      }
      if (limits.maxOpenFiles !== undefined) {
        serviceLines.push(`LimitNOFILE=${Math.round(limits.maxOpenFiles)}`);
      }
    }

    const wantedBy = this.scope === 'system' ? 'multi-user.target' : 'default.target';

    return [
      '[Unit]',
      `Description=NHM App: ${escapeSpecifiers(spec.name)}`,
      'After=network-online.target',
      'Wants=network-online.target',
      'StartLimitIntervalSec=60',
      'StartLimitBurst=5',
      '',
      '[Service]',
      ...serviceLines,
      '',
      '[Install]',
      `WantedBy=${wantedBy}`,
      '',
    ].join('\n');
  }

  private async listManagedUnitNames(): Promise<string[]> {
    try {
      const files = await readdir(this.unitDir);
      return files.filter((file) => UNIT_FILE_REGEX.test(file)).sort();
    } catch (error) {
      if (hasErrnoCode(error, 'ENOENT')) return [];
      throw error;
    }
  }

  private mapPropsToStatus(id: string, props: Record<string, string>): ProcessStatus {
    const activeState = props['ActiveState'] ?? 'unknown';
    const subState = props['SubState'] ?? 'unknown';
    const state = mapSystemdState(activeState, subState);
    const rawPid = parseOptionalUint(props['MainPID']);
    const pid = rawPid !== null && rawPid > 0 ? rawPid : null;
    const startedAt = parseSystemdTimestamp(props['ActiveEnterTimestamp']);
    const exitCode =
      state === 'failed' || (state === 'stopped' && startedAt !== null)
        ? parseOptionalUint(props['ExecMainStatus'])
        : null;

    return {
      id,
      adapter: this.kind,
      state,
      pid,
      restartCount: parseOptionalUint(props['NRestarts']) ?? 0,
      startedAt,
      memoryBytes: parseOptionalUint(props['MemoryCurrent']),
      cpuPercent: null,
      exitCode,
      rawState: `${activeState}/${subState}`,
    };
  }
}
