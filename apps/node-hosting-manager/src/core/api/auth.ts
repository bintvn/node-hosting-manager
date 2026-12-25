import { createHash, randomBytes } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import type { RequestHandler } from 'minahasa';
import type { Repositories } from '../db/repositories/index.js';
import type { UserRole } from '../db/types.js';
import { getAuthContext, setAuthContext, toPublicUser } from './context.js';
import {
  appendSetCookieHeader,
  type CookieResponseWriter,
  isSecureRequest,
  type JsonResponseWriter,
  parseCookies,
  sendError,
  serializeCookie,
} from './http.js';

export const SESSION_COOKIE_NAME = 'nhm_session';
export const SESSION_TTL_SECONDS = 7 * 24 * 60 * 60;
export const SESSION_TTL_MS = SESSION_TTL_SECONDS * 1000;

const API_KEY_PREFIX_LENGTH = 12;

export const hashToken = (rawToken: string): string =>
  createHash('sha256').update(rawToken, 'utf-8').digest('hex');

export const generateSessionToken = (): {
  rawToken: string;
  tokenHash: string;
  expiresAt: string;
} => {
  const rawToken = randomBytes(32).toString('base64url');
  return {
    rawToken,
    tokenHash: hashToken(rawToken),
    expiresAt: new Date(Date.now() + SESSION_TTL_MS).toISOString(),
  };
};

export const generateApiKey = (): {
  rawKey: string;
  keyPrefix: string;
  keyHash: string;
} => {
  const rawKey = `nhm_${randomBytes(32).toString('base64url')}`;
  return {
    rawKey,
    keyPrefix: rawKey.slice(0, API_KEY_PREFIX_LENGTH),
    keyHash: hashToken(rawKey),
  };
};

export const extractApiKey = (header: string | string[] | undefined): string | null => {
  if (typeof header !== 'string') {
    return null;
  }
  const trimmed = header.trim();
  return trimmed.length > 0 ? trimmed : null;
};

export const extractBearerToken = (authorization: string | undefined): string | null => {
  if (authorization === undefined) {
    return null;
  }
  const trimmed = authorization.trim();
  const spaceIndex = trimmed.indexOf(' ');
  if (spaceIndex <= 0) {
    return null;
  }
  if (trimmed.slice(0, spaceIndex).toLowerCase() !== 'bearer') {
    return null;
  }
  const token = trimmed.slice(spaceIndex + 1).trim();
  return token.length > 0 ? token : null;
};

export const setSessionCookie = (
  request: IncomingMessage,
  response: CookieResponseWriter,
  rawToken: string,
  maxAgeSeconds: number = SESSION_TTL_SECONDS,
): void => {
  const cookie = serializeCookie(SESSION_COOKIE_NAME, rawToken, {
    path: '/',
    httpOnly: true,
    sameSite: 'Lax',
    maxAge: maxAgeSeconds,
    secure: isSecureRequest(request),
  });
  appendSetCookieHeader(response, cookie);
};

export const clearSessionCookie = (
  request: IncomingMessage,
  response: CookieResponseWriter,
): void => {
  setSessionCookie(request, response, '', 0);
};

export const createAuthMiddlewares = (repositories: Repositories) => {
  const authenticateSessionToken = (
    rawToken: string,
    request: IncomingMessage,
    response: JsonResponseWriter,
    next: () => void,
  ): void => {
    const session = repositories.sessions.findActiveByTokenHash(hashToken(rawToken));
    if (session === null) {
      sendError(response, 401, 'UNAUTHORIZED', 'Invalid or expired session.');
      return;
    }
    const user = repositories.users.findById(session.userId);
    if (user === null || user.disabled) {
      sendError(response, 401, 'UNAUTHORIZED', 'Account is unavailable.');
      return;
    }
    repositories.sessions.touch(session.id);
    setAuthContext(request, {
      kind: 'session',
      user: toPublicUser(user),
      sessionId: session.id,
      apiKeyId: null,
      scopes: [],
    });
    next();
  };

  const requireAuth: RequestHandler = (request, response, next) => {
    if (request.headers['x-api-key'] !== undefined) {
      const rawKey = extractApiKey(request.headers['x-api-key']);
      if (rawKey === null) {
        sendError(response, 401, 'UNAUTHORIZED', 'Invalid API key.');
        return;
      }
      const apiKey = repositories.apiKeys.findActiveByKeyHash(hashToken(rawKey));
      if (apiKey === null) {
        sendError(response, 401, 'UNAUTHORIZED', 'Invalid or expired API key.');
        return;
      }
      const user = repositories.users.findById(apiKey.userId);
      if (user === null || user.disabled) {
        sendError(response, 401, 'UNAUTHORIZED', 'Account is unavailable.');
        return;
      }
      repositories.apiKeys.touch(apiKey.id);
      setAuthContext(request, {
        kind: 'api-key',
        user: toPublicUser(user),
        sessionId: null,
        apiKeyId: apiKey.id,
        scopes: apiKey.scopes,
      });
      next();
      return;
    }

    if (request.headers.authorization !== undefined) {
      const rawToken = extractBearerToken(request.headers.authorization);
      if (rawToken === null) {
        sendError(response, 401, 'UNAUTHORIZED', 'Invalid authorization header.');
        return;
      }
      authenticateSessionToken(rawToken, request, response, next);
      return;
    }

    const cookieToken = parseCookies(request.headers.cookie).get(SESSION_COOKIE_NAME);
    if (cookieToken === undefined || cookieToken.length === 0) {
      sendError(response, 401, 'UNAUTHORIZED', 'Authentication required.');
      return;
    }

    authenticateSessionToken(cookieToken, request, response, next);
  };

  const requireRole = (allowedRole: UserRole): RequestHandler => {
    return (request, response, next) => {
      const auth = getAuthContext(request);
      if (auth === null) {
        sendError(response, 401, 'UNAUTHORIZED', 'Authentication required.');
        return;
      }
      if (auth.user.role !== allowedRole) {
        sendError(
          response,
          403,
          'FORBIDDEN',
          'You do not have permission to access this resource.',
        );
        return;
      }
      next();
    };
  };

  return { requireAuth, requireRole };
};
