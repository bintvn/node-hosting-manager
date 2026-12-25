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
  CreateDomainBodySchema,
  DeletedResultSchema,
  DomainSchema,
  ERROR_RESPONSES_PROTECTED,
  IdParamSchema,
  ListAdminDomainsQuerySchema,
  UpdateDomainBodySchema,
} from '../../api/schemas.js';

export const createAdminDomainsRouter = (deps: ApiDependencies): Router => {
  const { db, repositories } = deps;
  const router = new Router();

  router.get('/', {
    schema: {
      query: ListAdminDomainsQuerySchema,
      responses: {
        200: createSuccessEnvelopeSchema(z.array(DomainSchema)),
        ...ERROR_RESPONSES_PROTECTED,
      },
    },
    openapi: {
      tags: ['Admin Domains'],
      summary: 'List domains',
      operationId: 'adminListDomains',
      security: API_SECURITY,
    },
    handler(request, response) {
      try {
        const query = request.validated.query;
        const domains = repositories.domains.list({
          ...(query.appId !== undefined ? { appId: query.appId } : {}),
          ...(query.serverId !== undefined ? { serverId: query.serverId } : {}),
          ...(query.sslEnabled !== undefined ? { sslEnabled: query.sslEnabled } : {}),
          ...(query.sslMode !== undefined ? { sslMode: query.sslMode } : {}),
          ...(query.isPrimary !== undefined ? { isPrimary: query.isPrimary } : {}),
        });
        return response.status(200).json(apiOk(domains));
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
      tags: ['Admin Domains'],
      summary: 'Get domain by id',
      operationId: 'adminGetDomain',
      security: API_SECURITY,
    },
    handler(request, response) {
      try {
        const { id } = request.validated.params;
        const domain = repositories.domains.findById(id);
        if (domain === null) {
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
      body: CreateDomainBodySchema,
      responses: {
        201: createSuccessEnvelopeSchema(DomainSchema),
        ...ERROR_RESPONSES_PROTECTED,
      },
    },
    openapi: {
      tags: ['Admin Domains'],
      summary: 'Create domain',
      operationId: 'adminCreateDomain',
      security: API_SECURITY,
    },
    handler(request, response) {
      try {
        const auth = getAuthContext(request);
        const body = request.validated.body;

        if (body.id !== undefined && repositories.domains.findById(body.id, true) !== null) {
          sendError(response, 409, 'DOMAIN_CONFLICT', `Domain id "${body.id}" already exists.`);
          return;
        }

        if (repositories.servers.findById(body.serverId) === null) {
          sendError(response, 404, 'SERVER_NOT_FOUND', `Server "${body.serverId}" not found.`);
          return;
        }

        if (body.appId !== undefined && body.appId !== null) {
          const app = repositories.apps.findById(body.appId);
          if (app === null) {
            sendError(response, 404, 'APP_NOT_FOUND', `App "${body.appId}" not found.`);
            return;
          }
          if (app.serverId !== body.serverId) {
            sendError(
              response,
              400,
              'BAD_REQUEST',
              'Domain serverId must match the assigned app serverId.',
            );
            return;
          }
        }

        if (repositories.domains.findByHostname(body.hostname, true) !== null) {
          sendError(response, 409, 'DOMAIN_CONFLICT', `Domain "${body.hostname}" already exists.`);
          return;
        }

        const created = db.transaction(() => {
          const domain = repositories.domains.create({
            ...(body.id !== undefined ? { id: body.id } : {}),
            ...(body.appId !== undefined ? { appId: body.appId } : {}),
            serverId: body.serverId,
            hostname: body.hostname,
            ...(body.sslEnabled !== undefined ? { sslEnabled: body.sslEnabled } : {}),
            ...(body.sslMode !== undefined ? { sslMode: body.sslMode } : {}),
            ...(body.isPrimary !== undefined ? { isPrimary: body.isPrimary } : {}),
            ...(body.disabled !== undefined ? { disabled: body.disabled } : {}),
          });
          recordAudit(repositories, {
            actorUserId: auth?.user.id ?? null,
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
          sendError(response, 400, 'BAD_REQUEST', 'Referenced server or app does not exist.');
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
      body: UpdateDomainBodySchema,
      responses: {
        200: createSuccessEnvelopeSchema(DomainSchema),
        ...ERROR_RESPONSES_PROTECTED,
      },
    },
    openapi: {
      tags: ['Admin Domains'],
      summary: 'Update domain',
      operationId: 'adminUpdateDomain',
      security: API_SECURITY,
    },
    handler(request, response) {
      try {
        const auth = getAuthContext(request);
        const { id } = request.validated.params;
        const body = request.validated.body;

        const existing = repositories.domains.findById(id);
        if (existing === null) {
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

        const nextServerId = body.serverId ?? existing.serverId;
        const nextAppId = body.appId !== undefined ? body.appId : existing.appId;

        if (body.serverId !== undefined && body.serverId !== existing.serverId) {
          if (repositories.servers.findById(body.serverId) === null) {
            sendError(response, 404, 'SERVER_NOT_FOUND', `Server "${body.serverId}" not found.`);
            return;
          }
        }

        if (nextAppId !== null && (body.appId !== undefined || body.serverId !== undefined)) {
          const app = repositories.apps.findById(nextAppId);
          if (app === null) {
            sendError(response, 404, 'APP_NOT_FOUND', `App "${nextAppId}" not found.`);
            return;
          }
          if (app.serverId !== nextServerId) {
            sendError(
              response,
              400,
              'BAD_REQUEST',
              'Domain serverId must match the assigned app serverId.',
            );
            return;
          }
        }

        const updateInput = {
          ...(body.appId !== undefined ? { appId: body.appId } : {}),
          ...(body.serverId !== undefined ? { serverId: body.serverId } : {}),
          ...(body.hostname !== undefined ? { hostname: body.hostname } : {}),
          ...(body.sslEnabled !== undefined ? { sslEnabled: body.sslEnabled } : {}),
          ...(body.sslMode !== undefined ? { sslMode: body.sslMode } : {}),
          ...(body.isPrimary !== undefined ? { isPrimary: body.isPrimary } : {}),
          ...(body.disabled !== undefined ? { disabled: body.disabled } : {}),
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
            actorUserId: auth?.user.id ?? null,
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
          sendError(response, 400, 'BAD_REQUEST', 'Referenced server or app does not exist.');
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
      tags: ['Admin Domains'],
      summary: 'Delete domain',
      operationId: 'adminDeleteDomain',
      security: API_SECURITY,
    },
    handler(request, response) {
      try {
        const auth = getAuthContext(request);
        const { id } = request.validated.params;

        const existing = repositories.domains.findById(id);
        if (existing === null) {
          sendError(response, 404, 'DOMAIN_NOT_FOUND', `Domain "${id}" not found.`);
          return;
        }

        db.transaction(() => {
          repositories.domains.hardDelete(id);
          recordAudit(repositories, {
            actorUserId: auth?.user.id ?? null,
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
