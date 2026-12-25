import { Router } from 'minahasa';
import { z } from 'zod';
import { generateApiKey } from '../../api/auth.js';
import { getAuthContext, type ApiDependencies } from '../../api/context.js';
import { apiOk, createSuccessEnvelopeSchema, handleApiError, sendError } from '../../api/http.js';
import {
  isForeignKeyConstraintError,
  isUniqueConstraintError,
  recordAudit,
  toPublicApiKey,
} from '../../api/mappers.js';
import {
  API_SECURITY,
  ApiKeyCreatedSchema,
  ApiKeyPublicSchema,
  CreateClientApiKeyBodySchema,
  DeletedResultSchema,
  ERROR_RESPONSES_PROTECTED,
  IdParamSchema,
  ListClientApiKeysQuerySchema,
} from '../../api/schemas.js';

export const createClientApiKeysRouter = (deps: ApiDependencies): Router => {
  const { db, repositories } = deps;
  const router = new Router();

  router.get('/', {
    schema: {
      query: ListClientApiKeysQuerySchema,
      responses: {
        200: createSuccessEnvelopeSchema(z.array(ApiKeyPublicSchema)),
        ...ERROR_RESPONSES_PROTECTED,
      },
    },
    openapi: {
      tags: ['Client API Keys'],
      summary: 'List API keys owned by the current user',
      operationId: 'clientListApiKeys',
      security: API_SECURITY,
    },
    handler(request, response) {
      try {
        const auth = getAuthContext(request);
        if (auth === null) {
          sendError(response, 401, 'UNAUTHORIZED', 'Authentication required.');
          return;
        }

        const query = request.validated.query;
        const apiKeys = repositories.apiKeys.list({
          userId: auth.user.id,
          ...(query.includeDisabled !== undefined
            ? { includeDisabled: query.includeDisabled }
            : {}),
          ...(query.includeRevoked !== undefined ? { includeRevoked: query.includeRevoked } : {}),
        });

        return response.status(200).json(apiOk(apiKeys.map(toPublicApiKey)));
      } catch (error) {
        handleApiError(error, response);
        return;
      }
    },
  });

  router.get('/:id', {
    schema: {
      params: IdParamSchema,
      responses: {
        200: createSuccessEnvelopeSchema(ApiKeyPublicSchema),
        ...ERROR_RESPONSES_PROTECTED,
      },
    },
    openapi: {
      tags: ['Client API Keys'],
      summary: 'Get owned API key by id',
      operationId: 'clientGetApiKey',
      security: API_SECURITY,
    },
    handler(request, response) {
      try {
        const auth = getAuthContext(request);
        if (auth === null) {
          sendError(response, 401, 'UNAUTHORIZED', 'Authentication required.');
          return;
        }

        const { id } = request.validated.params;
        const apiKey = repositories.apiKeys.findById(id);
        if (apiKey === null || apiKey.userId !== auth.user.id) {
          sendError(response, 404, 'API_KEY_NOT_FOUND', `API key "${id}" not found.`);
          return;
        }

        return response.status(200).json(apiOk(toPublicApiKey(apiKey)));
      } catch (error) {
        handleApiError(error, response);
        return;
      }
    },
  });

  router.post('/', {
    schema: {
      body: CreateClientApiKeyBodySchema,
      responses: {
        201: createSuccessEnvelopeSchema(ApiKeyCreatedSchema),
        ...ERROR_RESPONSES_PROTECTED,
      },
    },
    openapi: {
      tags: ['Client API Keys'],
      summary: 'Create API key for the current user',
      operationId: 'clientCreateApiKey',
      security: API_SECURITY,
    },
    handler(request, response) {
      try {
        const auth = getAuthContext(request);
        if (auth === null) {
          sendError(response, 401, 'UNAUTHORIZED', 'Authentication required.');
          return;
        }

        const body = request.validated.body;
        const { rawKey, keyPrefix, keyHash } = generateApiKey();

        const created = db.transaction(() => {
          const apiKey = repositories.apiKeys.create({
            userId: auth.user.id,
            name: body.name,
            keyPrefix,
            keyHash,
            ...(body.scopes !== undefined ? { scopes: body.scopes } : {}),
            ...(body.expiresAt !== undefined ? { expiresAt: body.expiresAt } : {}),
          });
          recordAudit(repositories, {
            actorUserId: auth.user.id,
            action: 'api_key.create',
            targetType: 'api_key',
            targetId: apiKey.id,
            metadata: {
              userId: apiKey.userId,
              name: apiKey.name,
              keyPrefix: apiKey.keyPrefix,
              scopes: apiKey.scopes,
              expiresAt: apiKey.expiresAt,
            },
          });
          return apiKey;
        });

        return response.status(201).json(
          apiOk({
            ...toPublicApiKey(created),
            rawKey,
          }),
        );
      } catch (error) {
        if (isUniqueConstraintError(error)) {
          sendError(response, 409, 'API_KEY_CONFLICT', 'API key conflict occurred.');
          return;
        }
        if (isForeignKeyConstraintError(error)) {
          sendError(response, 400, 'BAD_REQUEST', 'Referenced user does not exist.');
          return;
        }
        handleApiError(error, response);
        return;
      }
    },
  });

  router.post('/:id/revoke', {
    schema: {
      params: IdParamSchema,
      responses: {
        200: createSuccessEnvelopeSchema(ApiKeyPublicSchema),
        ...ERROR_RESPONSES_PROTECTED,
      },
    },
    openapi: {
      tags: ['Client API Keys'],
      summary: 'Revoke owned API key',
      operationId: 'clientRevokeApiKey',
      security: API_SECURITY,
    },
    handler(request, response) {
      try {
        const auth = getAuthContext(request);
        if (auth === null) {
          sendError(response, 401, 'UNAUTHORIZED', 'Authentication required.');
          return;
        }

        const { id } = request.validated.params;
        const existing = repositories.apiKeys.findById(id);
        if (existing === null || existing.userId !== auth.user.id) {
          sendError(response, 404, 'API_KEY_NOT_FOUND', `API key "${id}" not found.`);
          return;
        }

        if (existing.revokedAt !== null) {
          return response.status(200).json(apiOk(toPublicApiKey(existing)));
        }

        const revoked = db.transaction(() => {
          const ok = repositories.apiKeys.revoke(id);
          if (!ok) {
            return null;
          }
          recordAudit(repositories, {
            actorUserId: auth.user.id,
            action: 'api_key.revoke',
            targetType: 'api_key',
            targetId: existing.id,
            metadata: {
              userId: existing.userId,
              name: existing.name,
              keyPrefix: existing.keyPrefix,
            },
          });
          return repositories.apiKeys.findById(id);
        });

        if (revoked === null) {
          sendError(response, 404, 'API_KEY_NOT_FOUND', `API key "${id}" not found.`);
          return;
        }

        return response.status(200).json(apiOk(toPublicApiKey(revoked)));
      } catch (error) {
        handleApiError(error, response);
        return;
      }
    },
  });

  router.delete('/:id', {
    schema: {
      params: IdParamSchema,
      responses: {
        200: createSuccessEnvelopeSchema(DeletedResultSchema),
        ...ERROR_RESPONSES_PROTECTED,
      },
    },
    openapi: {
      tags: ['Client API Keys'],
      summary: 'Delete owned API key',
      operationId: 'clientDeleteApiKey',
      security: API_SECURITY,
    },
    handler(request, response) {
      try {
        const auth = getAuthContext(request);
        if (auth === null) {
          sendError(response, 401, 'UNAUTHORIZED', 'Authentication required.');
          return;
        }

        const { id } = request.validated.params;
        const existing = repositories.apiKeys.findById(id);
        if (existing === null || existing.userId !== auth.user.id) {
          sendError(response, 404, 'API_KEY_NOT_FOUND', `API key "${id}" not found.`);
          return;
        }

        db.transaction(() => {
          repositories.apiKeys.hardDelete(id);
          recordAudit(repositories, {
            actorUserId: auth.user.id,
            action: 'api_key.delete',
            targetType: 'api_key',
            targetId: id,
            metadata: {
              userId: existing.userId,
              name: existing.name,
              keyPrefix: existing.keyPrefix,
            },
          });
        });

        return response.status(200).json(apiOk({ deleted: true }));
      } catch (error) {
        handleApiError(error, response);
        return;
      }
    },
  });

  return router;
};
