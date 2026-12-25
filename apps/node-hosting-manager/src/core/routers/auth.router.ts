import { Router, type RequestHandler } from 'minahasa';
import { clearSessionCookie, generateSessionToken, setSessionCookie } from '../api/auth.js';
import type { ApiDependencies } from '../api/context.js';
import { getAuthContext, toPublicUser } from '../api/context.js';
import { apiOk, createSuccessEnvelopeSchema, handleApiError, sendError } from '../api/http.js';
import { recordAudit } from '../api/mappers.js';
import {
  API_SECURITY,
  AuthMeSchema,
  ERROR_RESPONSES_PUBLIC,
  LoggedOutResultSchema,
  LoginBodySchema,
  LoginResultSchema,
} from '../api/schemas.js';
import { verifyPassword } from '../db/crypto.js';

export const createAuthRouter = (deps: ApiDependencies, requireAuth: RequestHandler): Router => {
  const { repositories } = deps;
  const router = new Router();

  router.post('/login', {
    schema: {
      body: LoginBodySchema,
      responses: {
        200: createSuccessEnvelopeSchema(LoginResultSchema),
        ...ERROR_RESPONSES_PUBLIC,
      },
    },
    openapi: {
      tags: ['Auth'],
      summary: 'Authenticate and create a session',
      operationId: 'authLogin',
      security: [],
    },
    async handler(request, response) {
      try {
        const { identifier, password } = request.validated.body;
        const user =
          repositories.users.findByUsername(identifier) ??
          repositories.users.findByEmail(identifier.toLowerCase());

        if (user === null || user.disabled) {
          sendError(response, 401, 'INVALID_CREDENTIALS', 'Invalid username, email, or password.');
          return;
        }

        const passwordValid = await verifyPassword(password, user.passwordHash);
        if (!passwordValid) {
          sendError(response, 401, 'INVALID_CREDENTIALS', 'Invalid username, email, or password.');
          return;
        }

        const { rawToken, tokenHash, expiresAt } = generateSessionToken();
        const session = repositories.sessions.create({
          userId: user.id,
          tokenHash,
          expiresAt,
        });

        recordAudit(repositories, {
          actorUserId: user.id,
          action: 'auth.login',
          targetType: 'session',
          targetId: session.id,
        });

        setSessionCookie(request, response, rawToken);

        return response.status(200).json(
          apiOk({
            user: toPublicUser(user),
            authKind: 'session' as const,
            token: rawToken,
            expiresAt,
          }),
        );
      } catch (error) {
        handleApiError(error, response);
        return;
      }
    },
  });

  router.post('/logout', {
    middleware: [requireAuth],
    schema: {
      responses: {
        200: createSuccessEnvelopeSchema(LoggedOutResultSchema),
        ...ERROR_RESPONSES_PUBLIC,
      },
    },
    openapi: {
      tags: ['Auth'],
      summary: 'Revoke the active session',
      operationId: 'authLogout',
      security: API_SECURITY,
    },
    handler(request, response) {
      try {
        const auth = getAuthContext(request);
        if (auth === null) {
          sendError(response, 401, 'UNAUTHORIZED', 'Authentication required.');
          return;
        }

        if (auth.kind === 'session' && auth.sessionId !== null) {
          repositories.sessions.softDelete(auth.sessionId);
          recordAudit(repositories, {
            actorUserId: auth.user.id,
            action: 'auth.logout',
            targetType: 'session',
            targetId: auth.sessionId,
          });
        }

        clearSessionCookie(request, response);
        return response.status(200).json(apiOk({ loggedOut: true }));
      } catch (error) {
        handleApiError(error, response);
        return;
      }
    },
  });

  router.get('/me', {
    middleware: [requireAuth],
    schema: {
      responses: {
        200: createSuccessEnvelopeSchema(AuthMeSchema),
        ...ERROR_RESPONSES_PUBLIC,
      },
    },
    openapi: {
      tags: ['Auth'],
      summary: 'Get the authenticated account',
      operationId: 'authMe',
      security: API_SECURITY,
    },
    handler(request, response) {
      const auth = getAuthContext(request);
      if (auth === null) {
        sendError(response, 401, 'UNAUTHORIZED', 'Authentication required.');
        return;
      }

      return response.status(200).json(
        apiOk({
          user: auth.user,
          authKind: auth.kind,
          sessionId: auth.sessionId,
          apiKeyId: auth.apiKeyId,
          scopes: auth.scopes,
        }),
      );
    },
  });

  return router;
};
