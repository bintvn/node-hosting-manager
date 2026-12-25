import type { IncomingMessage } from 'node:http';
import { z } from 'zod';
import { isServiceError } from '../services/errors.js';

export type SuccessEnvelope<T> = {
  success: true;
  data: T;
};

export type SuccessEnvelopeWithMeta<T, M> = {
  success: true;
  data: T;
  meta: M;
};

export type ErrorEnvelope = {
  success: false;
  error: {
    code: string;
    message: string;
    details?: unknown;
  };
};

export type CookieOptions = {
  maxAge?: number | undefined;
  path?: string | undefined;
  httpOnly?: boolean | undefined;
  secure?: boolean | undefined;
  sameSite?: 'Lax' | 'Strict' | 'None' | undefined;
};

export type JsonResponseWriter = {
  readonly headersSent: boolean;
  readonly writableEnded: boolean;
  status(code: number): {
    setHeader(name: string, value: string | number | readonly string[]): unknown;
    end(chunk: string): unknown;
  };
};

export type CookieResponseWriter = {
  getHeader(name: string): string | number | string[] | undefined;
  setHeader(name: string, value: string | number | readonly string[]): unknown;
};

export const ErrorDetailSchema = z.object({
  code: z.string(),
  message: z.string(),
  details: z.unknown().optional(),
});

export const ErrorEnvelopeSchema = z
  .object({
    success: z.literal(false),
    error: ErrorDetailSchema,
  })
  .meta({ 'x-minahasa-model': 'ApiErrorResponse' });

export const createSuccessEnvelopeSchema = <TData extends z.ZodType>(dataSchema: TData) =>
  z.object({
    success: z.literal(true),
    data: dataSchema,
  });

export const createSuccessEnvelopeWithMetaSchema = <
  TData extends z.ZodType,
  TMeta extends z.ZodType,
>(
  dataSchema: TData,
  metaSchema: TMeta,
) =>
  z.object({
    success: z.literal(true),
    data: dataSchema,
    meta: metaSchema,
  });

export const apiOk = <T>(data: T): SuccessEnvelope<T> => ({
  success: true,
  data,
});

export const apiOkWithMeta = <T, M>(data: T, meta: M): SuccessEnvelopeWithMeta<T, M> => ({
  success: true,
  data,
  meta,
});

export const apiError = (code: string, message: string, details?: unknown): ErrorEnvelope => ({
  success: false,
  error: {
    code,
    message,
    ...(details !== undefined ? { details } : {}),
  },
});

export const sendJsonEnvelope = (
  response: JsonResponseWriter,
  statusCode: number,
  payload: unknown,
): void => {
  if (response.headersSent || response.writableEnded) {
    return;
  }
  const body = JSON.stringify(payload);
  const target = response.status(statusCode);
  target.setHeader('Content-Type', 'application/json; charset=utf-8');
  target.setHeader('Content-Length', Buffer.byteLength(body, 'utf-8'));
  target.end(body);
};

export const sendError = (
  response: JsonResponseWriter,
  statusCode: number,
  code: string,
  message: string,
  details?: unknown,
): void => {
  sendJsonEnvelope(response, statusCode, apiError(code, message, details));
};

export const handleApiError = (error: unknown, response: JsonResponseWriter): void => {
  if (isServiceError(error)) {
    sendError(response, error.statusCode, error.code, error.message);
    return;
  }
  if (error instanceof SyntaxError) {
    sendError(response, 400, 'BAD_REQUEST', 'Malformed JSON request body.');
    return;
  }
  console.error('Unhandled API error:', error);
  sendError(response, 500, 'INTERNAL_ERROR', 'Internal server error.');
};

export const parseCookies = (cookieHeader: string | undefined): Map<string, string> => {
  const cookies = new Map<string, string>();
  if (cookieHeader === undefined || cookieHeader.length === 0) {
    return cookies;
  }

  for (const part of cookieHeader.split(';')) {
    const eqIndex = part.indexOf('=');
    if (eqIndex <= 0) {
      continue;
    }
    const name = part.slice(0, eqIndex).trim();
    const rawValue = part.slice(eqIndex + 1).trim();
    if (name.length === 0 || cookies.has(name)) {
      continue;
    }
    try {
      cookies.set(name, decodeURIComponent(rawValue));
    } catch {
      cookies.set(name, rawValue);
    }
  }

  return cookies;
};

export const serializeCookie = (name: string, value: string, options?: CookieOptions): string => {
  const parts = [`${name}=${encodeURIComponent(value)}`];
  if (options?.maxAge !== undefined) {
    parts.push(`Max-Age=${Math.max(0, Math.floor(options.maxAge))}`);
  }
  parts.push(`Path=${options?.path ?? '/'}`);
  if (options?.httpOnly === true) {
    parts.push('HttpOnly');
  }
  if (options?.secure === true) {
    parts.push('Secure');
  }
  if (options?.sameSite !== undefined) {
    parts.push(`SameSite=${options.sameSite}`);
  }
  return parts.join('; ');
};

export const appendSetCookieHeader = (
  response: CookieResponseWriter,
  cookieValue: string,
): void => {
  const existing = response.getHeader('Set-Cookie');
  if (existing === undefined) {
    response.setHeader('Set-Cookie', cookieValue);
    return;
  }
  if (Array.isArray(existing)) {
    response.setHeader('Set-Cookie', [...existing.map(String), cookieValue]);
    return;
  }
  response.setHeader('Set-Cookie', [String(existing), cookieValue]);
};

export const isSecureRequest = (request: IncomingMessage): boolean => {
  if ('encrypted' in request.socket && request.socket.encrypted === true) {
    return true;
  }
  const header = request.headers['x-forwarded-proto'];
  if (header === undefined) {
    return false;
  }
  const entries = (Array.isArray(header) ? header : [header])
    .flatMap((entry) => entry.split(','))
    .map((entry) => entry.trim().toLowerCase())
    .filter((entry) => entry.length > 0);
  return entries[entries.length - 1] === 'https';
};
