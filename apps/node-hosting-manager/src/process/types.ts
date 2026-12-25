export type ProcessState = 'running' | 'stopped' | 'starting' | 'stopping' | 'failed' | 'unknown';

export type ProcessAdapterKind = 'systemd' | 'launchd' | 'windows-supervisor' | 'child-process';

export type ProcessAdapterPreference =
  | 'auto'
  | 'child-process'
  | 'systemd'
  | 'systemd-user'
  | 'windows-supervisor'
  | 'launchd'
  | 'launchd-user';

export type ResourceLimits = {
  readonly memorySoftBytes?: number;
  readonly memoryHardBytes?: number;
  readonly cpuPercent?: number;
  readonly maxTasks?: number;
  readonly maxOpenFiles?: number;
};

export type AppProcessSpec = {
  readonly id: string;
  readonly name: string;
  readonly command: string;
  readonly args: readonly string[];
  readonly cwd: string;
  readonly env: Readonly<Record<string, string>>;
  readonly envFilePath?: string;
  readonly systemUser?: string;
  readonly autoRestart: boolean;
  readonly restartDelayMs: number;
  readonly stopTimeoutMs: number;
  /** Opt-in graceful shutdown lewat Node IPC di Windows (`process.on('message', ...)`). */
  readonly gracefulIpc?: boolean;
  readonly limits?: ResourceLimits;
};

export type ProcessStatus = {
  readonly id: string;
  readonly adapter: ProcessAdapterKind;
  readonly state: ProcessState;
  readonly pid: number | null;
  readonly restartCount: number;
  readonly startedAt: string | null;
  readonly memoryBytes: number | null;
  readonly cpuPercent: number | null;
  readonly exitCode: number | null;
  readonly rawState?: string;
};

export type LogEntry = {
  readonly timestamp: string;
  readonly stream: 'stdout' | 'stderr' | 'system';
  readonly message: string;
};

export type LogOptions = {
  tail?: number | undefined;
  follow?: boolean | undefined;
  since?: Date | string | undefined;
  signal?: AbortSignal | undefined;
};

export type ProcessCapabilities = {
  readonly persistentAcrossReboot: boolean;
  readonly resourceLimits: boolean;
  readonly userIsolation: boolean;
  readonly nativeLogJournal: boolean;
  readonly gracefulSignal: 'posix' | 'ipc-or-kill';
};

export interface ProcessAdapter {
  readonly kind: ProcessAdapterKind;
  readonly capabilities: ProcessCapabilities;

  apply(spec: AppProcessSpec): Promise<void>;
  start(id: string): Promise<void>;
  stop(id: string, timeoutMs?: number): Promise<void>;
  restart(id: string): Promise<void>;
  remove(id: string): Promise<void>;
  status(id: string): Promise<ProcessStatus>;
  list(): Promise<readonly ProcessStatus[]>;
  logs(id: string, options?: LogOptions): AsyncIterable<LogEntry>;
  dispose(): Promise<void>;
}
