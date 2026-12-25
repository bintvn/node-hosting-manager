import { Router } from 'minahasa';
import { z } from 'zod';
import { getAuthContext, type ApiDependencies } from '../../api/context.js';
import { apiOk, createSuccessEnvelopeSchema, handleApiError, sendError } from '../../api/http.js';
import {
  isForeignKeyConstraintError,
  isUniqueConstraintError,
  recordAudit,
} from '../../api/mappers.js';
import {
  API_SECURITY,
  CreateClientDomainBodySchema,
  DeletedResultSchema,
  DomainSchema,
  ERROR_RESPONSES_PROTECTED,
  IdParamSchema,
  ListClientDomainsQuerySchema,
  UpdateClientDomainBodySchema,
} from '../../api/schemas.js';

export const createClientDomainsRouter = (deps: ApiDependencies): Router => {
  const { db, repositories } = deps;
  const router = new Router();

  const isOwnedDomain = (domain: { appId: string | null }, ownerId: string): boolean => {
    if (domain.appId === null) {
      return false;
    }
    const app = repositories.apps.findById(domain.appId);
    return app !== null && app.ownerId === ownerId;
  };

  router.get('/', {
    schema: {
      query: ListClientDomainsQuerySchema,
      responses: {
        200: createSuccessEnvelopeSchema(z.array(DomainSchema)),
        ...ERROR_RESPONSES_PROTECTED,
      },
    },
    openapi: {
      tags: ['Client Domains'],
      summary: 'List domains attached to apps owned by the current user',
      operationId: 'clientListDomains',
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
        const ownedAppIds = new Set(
          repositories.apps.list({ ownerId: auth.user.id }).map((app) => app.id),
        );

        if (ownedAppIds.size === 0) {
          return response.status(200).json(apiOk([]));
        }

        if (query.appId !== undefined && !ownedAppIds.has(query.appId)) {
          return response.status(200).json(apiOk([]));
        }

        const domains = repositories.domains.list({
          ...(query.appId !== undefined ? { appId: query.appId } : {}),
          ...(query.sslEnabled !== undefined ? { sslEnabled: query.sslEnabled } : {}),
          ...(query.sslMode !== undefined ? { sslMode: query.sslMode } : {}),
          ...(query.isPrimary !== undefined ? { isPrimary: query.isPrimary } : {}),
        });

        const ownedDomains = domains.filter(
          (domain) => domain.appId !== null && ownedAppIds.has(domain.appId),
        );

        return response.status(200).json(apiOk(ownedDomains));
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
        200: createSuccessEnvelopeSchema(DomainSchema),
        ...ERROR_RESPONSES_PROTECTED,
      },
    },
    openapi: {
      tags: ['Client Domains'],
      summary: 'Get owned domain by id',
      operationId: 'clientGetDomain',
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
        const domain = repositories.domains.findById(id);
        if (domain === null || !isOwnedDomain(domain, auth.user.id)) {
          sendError(response, 404, 'DOMAIN_NOT_FOUND', `Domain "${id}" not found.`);
          return;
        }

        return response.status(200).json(apiOk(domain));
      } catch (error) {
        handleApiError(error, response);
        return;
      }
    },
  });

  router.post('/', {
    schema: {
      body: CreateClientDomainBodySchema,
      responses: {
        201: createSuccessEnvelopeSchema(DomainSchema),
        ...ERROR_RESPONSES_PROTECTED,
      },
    },
    openapi: {
      tags: ['Client Domains'],
      summary: 'Create domain for an owned app',
      operationId: 'clientCreateDomain',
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

        if (body.id !== undefined && repositories.domains.findById(body.id, true) !== null) {
          sendError(response, 409, 'DOMAIN_CONFLICT', `Domain id "${body.id}" already exists.`);
          return;
        }

        const app = repositories.apps.findById(body.appId);
        if (app === null || app.ownerId !== auth.user.id) {
          sendError(response, 404, 'APP_NOT_FOUND', `App "${body.appId}" not found.`);
          return;
        }

        if (repositories.domains.findByHostname(body.hostname, true) !== null) {
          sendError(response, 409, 'DOMAIN_CONFLICT', `Domain "${body.hostname}" already exists.`);
          return;
        }

        const created = db.transaction(() => {
          const domain = repositories.domains.create({
            ...(body.id !== undefined ? { id: body.id } : {}),
            appId: app.id,
            serverId: app.serverId,
            hostname: body.hostname,
            ...(body.sslEnabled !== undefined ? { sslEnabled: body.sslEnabled } : {}),
            ...(body.sslMode !== undefined ? { sslMode: body.sslMode } : {}),
            ...(body.isPrimary !== undefined ? { isPrimary: body.isPrimary } : {}),
          });
          recordAudit(repositories, {
            actorUserId: auth.user.id,
            action: 'domain.create',
            targetType: 'domain',
            targetId: domain.id,
            metadata: {
              hostname: domain.hostname,
              serverId: domain.serverId,
              appId: domain.appId,
              isPrimary: domain.isPrimary,
            },
          });
          return domain;
        });

        return response.status(201).json(apiOk(created));
      } catch (error) {
        if (isUniqueConstraintError(error)) {
          sendError(response, 409, 'DOMAIN_CONFLICT', 'Domain already exists.');
          return;
        }
        if (isForeignKeyConstraintError(error)) {
          sendError(response, 400, 'BAD_REQUEST', 'Referenced app does not exist.');
          return;
        }
        handleApiError(error, response);
        return;
      }
    },
  });

  router.patch('/:id', {
    schema: {
      params: IdParamSchema,
      body: UpdateClientDomainBodySchema,
      responses: {
        200: createSuccessEnvelopeSchema(DomainSchema),
        ...ERROR_RESPONSES_PROTECTED,
      },
    },
    openapi: {
      tags: ['Client Domains'],
      summary: 'Update owned domain',
      operationId: 'clientUpdateDomain',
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
        const body = request.validated.body;

        const existing = repositories.domains.findById(id);
        if (existing === null || !isOwnedDomain(existing, auth.user.id)) {
          sendError(response, 404, 'DOMAIN_NOT_FOUND', `Domain "${id}" not found.`);
          return;
        }

        if (body.hostname !== undefined && body.hostname !== existing.hostname) {
          const conflict = repositories.domains.findByHostname(body.hostname, true);
          if (conflict !== null && conflict.id !== existing.id) {
            sendError(
              response,
              409,
              'DOMAIN_CONFLICT',
              `Domain "${body.hostname}" already exists.`,
            );
            return;
          }
        }

        const updateInput = {
          ...(body.hostname !== undefined ? { hostname: body.hostname } : {}),
          ...(body.sslEnabled !== undefined ? { sslEnabled: body.sslEnabled } : {}),
          ...(body.sslMode !== undefined ? { sslMode: body.sslMode } : {}),
          ...(body.isPrimary !== undefined ? { isPrimary: body.isPrimary } : {}),
        };

        const fields = Object.keys(updateInput);
        if (fields.length === 0) {
          return response.status(200).json(apiOk(existing));
        }

        const updated = db.transaction(() => {
          const saved = repositories.domains.update(id, updateInput);
          if (saved === null) {
            return null;
          }
          recordAudit(repositories, {
            actorUserId: auth.user.id,
            action: 'domain.update',
            targetType: 'domain',
            targetId: saved.id,
            metadata: { fields },
          });
          return saved;
        });

        if (updated === null) {
          sendError(response, 404, 'DOMAIN_NOT_FOUND', `Domain "${id}" not found.`);
          return;
        }

        return response.status(200).json(apiOk(updated));
      } catch (error) {
        if (isUniqueConstraintError(error)) {
          sendError(response, 409, 'DOMAIN_CONFLICT', 'Domain hostname already exists.');
          return;
        }
        if (isForeignKeyConstraintError(error)) {
          sendError(response, 400, 'BAD_REQUEST', 'Referenced app does not exist.');
          return;
        }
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
      tags: ['Client Domains'],
      summary: 'Delete owned domain',
      operationId: 'clientDeleteDomain',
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
        const existing = repositories.domains.findById(id);
        if (existing === null || !isOwnedDomain(existing, auth.user.id)) {
          sendError(response, 404, 'DOMAIN_NOT_FOUND', `Domain "${id}" not found.`);
          return;
        }

        db.transaction(() => {
          repositories.domains.hardDelete(id);
          recordAudit(repositories, {
            actorUserId: auth.user.id,
            action: 'domain.delete',
            targetType: 'domain',
            targetId: id,
            metadata: {
              hostname: existing.hostname,
              serverId: existing.serverId,
              appId: existing.appId,
            },
          });
        });

        return response.status(200).json(apiOk({ deleted: true }));
      } catch (error) {
        if (isForeignKeyConstraintError(error)) {
          sendError(response, 409, 'DOMAIN_IN_USE', 'Domain is still referenced by other records.');
          return;
        }
        handleApiError(error, response);
        return;
      }
    },
  });

  return router;
};
