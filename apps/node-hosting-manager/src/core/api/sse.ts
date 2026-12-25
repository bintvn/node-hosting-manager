import type { LogOptions } from '../../process/types.js';
import { isServiceError } from '../services/errors.js';
import type { AppService } from '../services/index.js';
import { apiError, handleApiError, type JsonResponseWriter } from './http.js';

const SSE_HEARTBEAT_INTERVAL_MS = 15_000;

export type SseResponseWriter = JsonResponseWriter & {
  readonly destroyed: boolean;
  writeHead(statusCode: number, headers: Record<string, string>): unknown;
  flushHeaders(): void;
  write(chunk: string): unknown;
  once(event: 'close', listener: () => void): unknown;
  off(event: 'close', listener: () => void): unknown;
  end(): unknown;
};

export type SseLogStreamOptions = {
  tail?: number | undefined;
  since?: string | undefined;
  follow?: boolean | undefined;
};

const writeSseEvent = (response: SseResponseWriter, event: string, data: unknown): void => {
  if (response.writableEnded || response.destroyed) {
    return;
  }
  response.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
};

export const streamAppLogsSse = async (
  response: SseResponseWriter,
  appService: AppService,
  appId: string,
  options: SseLogStreamOptions,
): Promise<void> => {
  let currentStatus;
  try {
    currentStatus = await appService.status(appId);
  } catch (error) {
    handleApiError(error, response);
    return;
  }

  if (response.headersSent || response.writableEnded) {
    return;
  }

  response.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  response.flushHeaders();

  const abortController = new AbortController();
  const onClose = (): void => {
    if (!response.writableEnded) {
      abortController.abort();
    }
  };
  response.once('close', onClose);

  let heartbeatTimer: NodeJS.Timeout | undefined;

  try {
    if (currentStatus.rawState === 'unregistered') {
      writeSseEvent(response, 'end', { reason: 'unregistered' });
      return;
    }

    if (options.follow === true) {
      heartbeatTimer = setInterval(() => {
        if (!response.writableEnded && !response.destroyed) {
          response.write(': keepalive\n\n');
        }
      }, SSE_HEARTBEAT_INTERVAL_MS);
      heartbeatTimer.unref();
    }

    const logOptions: LogOptions = {
      ...(options.tail !== undefined ? { tail: options.tail } : {}),
      ...(options.since !== undefined ? { since: options.since } : {}),
      ...(options.follow !== undefined ? { follow: options.follow } : {}),
      signal: abortController.signal,
    };

    const stream = appService.logs(appId, logOptions);
    for await (const entry of stream) {
      if (abortController.signal.aborted || response.writableEnded) {
        break;
      }
      writeSseEvent(response, 'log', entry);
    }

    if (!abortController.signal.aborted && !response.writableEnded) {
      writeSseEvent(response, 'end', { reason: 'eof' });
    }
  } catch (error) {
    if (!abortController.signal.aborted && !response.writableEnded) {
      if (isServiceError(error)) {
        writeSseEvent(response, 'error', apiError(error.code, error.message));
      } else {
        writeSseEvent(response, 'error', apiError('STREAM_ERROR', 'Log stream interrupted.'));
      }
    }
  } finally {
    if (heartbeatTimer !== undefined) {
      clearInterval(heartbeatTimer);
    }
    response.off('close', onClose);
    if (!response.writableEnded) {
      response.end();
    }
  }
};
