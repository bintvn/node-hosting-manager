import { appendFile, mkdir, open, rename, rm, stat, type FileHandle } from 'node:fs/promises';
import { join } from 'node:path';
import type { LogEntry, LogOptions } from '../types.js';
import { hasErrnoCode } from './exec.js';

export type AppLogStoreOptions = {
  readonly logDir: string;
  readonly maxLogBytes?: number;
};

type LogSubscriber = {
  readonly push: (entry: LogEntry) => void;
  readonly close: () => void;
};

const DEFAULT_MAX_LOG_BYTES = 5 * 1024 * 1024;
const MAX_TAIL_READ_BYTES = 512 * 1024;
const MAX_LIVE_BUFFER = 500;

const isLogStream = (value: unknown): value is LogEntry['stream'] =>
  value === 'stdout' || value === 'stderr' || value === 'system';

const parseLogLine = (line: string): LogEntry | null => {
  const trimmed = line.trim();
  if (trimmed.length === 0) return null;

  try {
    const parsed: unknown = JSON.parse(trimmed);
    if (typeof parsed !== 'object' || parsed === null) return null;

    const timestamp = 'timestamp' in parsed ? parsed.timestamp : undefined;
    const stream = 'stream' in parsed ? parsed.stream : undefined;
    const message = 'message' in parsed ? parsed.message : undefined;

    if (typeof timestamp !== 'string' || !isLogStream(stream) || typeof message !== 'string') {
      return null;
    }

    return { timestamp, stream, message };
  } catch {
    return null;
  }
};

const parseSinceMs = (since: Date | string): number => {
  const date = since instanceof Date ? since : new Date(since);
  const ms = date.getTime();
  if (Number.isNaN(ms)) {
    throw new Error(`Invalid log "since" timestamp: ${String(since)}`);
  }
  return ms;
};

const readTailEntries = async (
  filePath: string,
  limit: number,
  sinceMs?: number | undefined,
): Promise<LogEntry[]> => {
  if (limit <= 0) return [];

  let handle: FileHandle | undefined;
  try {
    handle = await open(filePath, 'r');
    const fileStat = await handle.stat();
    if (fileStat.size === 0) return [];

    const readSize = Math.min(fileStat.size, MAX_TAIL_READ_BYTES);
    const startOffset = fileStat.size - readSize;
    const buffer = Buffer.allocUnsafe(readSize);
    const { bytesRead } = await handle.read(buffer, 0, readSize, startOffset);
    let content = buffer.subarray(0, bytesRead).toString('utf-8');

    if (startOffset > 0) {
      const firstNewline = content.indexOf('\n');
      content = firstNewline === -1 ? '' : content.slice(firstNewline + 1);
    }

    const entries: LogEntry[] = [];
    for (const line of content.split('\n')) {
      const entry = parseLogLine(line);
      if (entry === null) continue;
      if (sinceMs !== undefined) {
        const entryMs = Date.parse(entry.timestamp);
        if (Number.isNaN(entryMs) || entryMs < sinceMs) continue;
      }
      entries.push(entry);
    }

    return entries.length > limit ? entries.slice(-limit) : entries;
  } catch (error) {
    if (hasErrnoCode(error, 'ENOENT')) return [];
    throw error;
  } finally {
    if (handle !== undefined) {
      await handle.close();
    }
  }
};

export class AppLogStore {
  private readonly logDir: string;
  private readonly logPath: string;
  private readonly backupLogPath: string;
  private readonly maxLogBytes: number;
  private readonly subscribers = new Set<LogSubscriber>();
  private queue: Promise<void> = Promise.resolve();
  private dirReady = false;
  private sizeBytes: number | null = null;
  private closed = false;

  constructor(options: AppLogStoreOptions) {
    this.logDir = options.logDir;
    this.logPath = join(options.logDir, 'combined.log');
    this.backupLogPath = join(options.logDir, 'combined.log.1');
    this.maxLogBytes = options.maxLogBytes ?? DEFAULT_MAX_LOG_BYTES;
  }

  append(stream: LogEntry['stream'], message: string): void {
    if (this.closed) return;

    const entry: LogEntry = {
      timestamp: new Date().toISOString(),
      stream,
      message,
    };
    const line = `${JSON.stringify(entry)}\n`;
    const byteLength = Buffer.byteLength(line, 'utf-8');

    this.queue = this.queue
      .then(async () => {
        if (this.closed) return;
        await this.writeLine(line, byteLength);
        for (const sub of this.subscribers) {
          sub.push(entry);
        }
      })
      .catch(() => undefined);
  }

  async *stream(options?: LogOptions): AsyncIterable<LogEntry> {
    const rawTail = options?.tail ?? 100;
    const tail = Number.isFinite(rawTail) ? Math.max(0, Math.floor(rawTail)) : 100;
    const follow = options?.follow ?? false;
    const signal = options?.signal;
    const sinceMs = options?.since !== undefined ? parseSinceMs(options.since) : undefined;

    if (signal?.aborted || this.closed) return;

    const liveQueue: LogEntry[] = [];
    let notify: (() => void) | null = null;
    let done = false;

    const wake = () => {
      if (notify !== null) {
        const resolve = notify;
        notify = null;
        resolve();
      }
    };

    const subscriber: LogSubscriber = {
      push: (entry) => {
        if (sinceMs !== undefined) {
          const entryMs = Date.parse(entry.timestamp);
          if (Number.isNaN(entryMs) || entryMs < sinceMs) return;
        }
        if (liveQueue.length >= MAX_LIVE_BUFFER) {
          liveQueue.shift();
        }
        liveQueue.push(entry);
        wake();
      },
      close: () => {
        done = true;
        wake();
      },
    };

    const onAbort = () => {
      done = true;
      wake();
    };

    if (signal !== undefined) {
      signal.addEventListener('abort', onAbort, { once: true });
    }

    try {
      let diskEntries: LogEntry[] = [];
      const readPromise = this.queue.then(async () => {
        if (done || this.closed) return;
        diskEntries = await readTailEntries(this.logPath, tail, sinceMs);
        if (follow && !done && !this.closed) {
          this.subscribers.add(subscriber);
        }
      });
      this.queue = readPromise.catch(() => undefined);
      await readPromise;

      for (const entry of diskEntries) {
        if (done) return;
        yield entry;
      }

      if (!follow || done || this.closed) return;

      while (!done) {
        const next = liveQueue.shift();
        if (next !== undefined) {
          yield next;
          continue;
        }

        await new Promise<void>((resolve) => {
          notify = resolve;
        });
      }
    } finally {
      this.subscribers.delete(subscriber);
      if (signal !== undefined) {
        signal.removeEventListener('abort', onAbort);
      }
    }
  }

  async flush(): Promise<void> {
    await this.queue;
  }

  async close(): Promise<void> {
    this.closed = true;
    for (const sub of this.subscribers) {
      sub.close();
    }
    this.subscribers.clear();
    await this.queue;
  }

  async destroy(): Promise<void> {
    await this.close();
    await rm(this.logDir, { recursive: true, force: true });
  }

  private async writeLine(line: string, byteLength: number): Promise<void> {
    if (!this.dirReady) {
      await mkdir(this.logDir, { recursive: true, mode: 0o700 });
      this.dirReady = true;
    }

    if (this.sizeBytes === null) {
      try {
        const info = await stat(this.logPath);
        this.sizeBytes = info.size;
      } catch (error) {
        if (!hasErrnoCode(error, 'ENOENT')) throw error;
        this.sizeBytes = 0;
      }
    }

    if (this.sizeBytes > 0 && this.sizeBytes + byteLength > this.maxLogBytes) {
      try {
        await rename(this.logPath, this.backupLogPath);
      } catch (error) {
        if (!hasErrnoCode(error, 'ENOENT')) throw error;
      }
      this.sizeBytes = 0;
    }

    await appendFile(this.logPath, line, 'utf-8');
    this.sizeBytes += byteLength;
  }
}
