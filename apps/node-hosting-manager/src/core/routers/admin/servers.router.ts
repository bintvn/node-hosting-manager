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
  CreateServerBodySchema,
  DeletedResultSchema,
  ERROR_RESPONSES_PROTECTED,
  IdParamSchema,
  ListServersQuerySchema,
  ServerSchema,
  UpdateServerBodySchema,
} from '../../api/schemas.js';

export const createAdminServersRouter = (deps: ApiDependencies): Router => {
  const { db, repositories } = deps;
  const router = new Router();

  router.get('/', {
    schema: {
      query: ListServersQuerySchema,
      responses: {
        200: createSuccessEnvelopeSchema(z.array(ServerSchema)),
        ...ERROR_RESPONSES_PROTECTED,
      },
    },
    openapi: {
      tags: ['Admin Servers'],
      summary: 'List servers',
      operationId: 'adminListServers',
      security: API_SECURITY,
    },
    handler(request, response) {
      try {
        const query = request.validated.query;
        const servers = repositories.servers.list({
          ...(query.platform !== undefined ? { platform: query.platform } : {}),
          ...(query.isLocal !== undefined ? { isLocal: query.isLocal } : {}),
          ...(query.includeDisabled !== undefined
            ? { includeDisabled: query.includeDisabled }
            : {}),
        });
        return response.status(200).json(apiOk(servers));
      } catch (error) {
        handleApiError(error, response);
        return;
      }
    },
  });

  router.get('/local', {
    schema: {
      responses: {
        200: createSuccessEnvelopeSchema(ServerSchema),
        ...ERROR_RESPONSES_PROTECTED,
      },
    },
    openapi: {
      tags: ['Admin Servers'],
      summary: 'Get local server',
      operationId: 'adminGetLocalServer',
      security: API_SECURITY,
    },
    handler(_request, response) {
      try {
        const server = repositories.servers.findLocal();
        if (server === null) {
          sendError(response, 404, 'SERVER_NOT_FOUND', 'Local server not found.');
          return;
        }
        return response.status(200).json(apiOk(server));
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
        200: createSuccessEnvelopeSchema(ServerSchema),
        ...ERROR_RESPONSES_PROTECTED,
      },
    },
    openapi: {
      tags: ['Admin Servers'],
      summary: 'Get server by id',
      operationId: 'adminGetServer',
      security: API_SECURITY,
    },
    handler(request, response) {
      try {
        const { id } = request.validated.params;
        const server = repositories.servers.findById(id);
        if (server === null) {
          sendError(response, 404, 'SERVER_NOT_FOUND', `Server "${id}" not found.`);
          return;
        }
        return response.status(200).json(apiOk(server));
      } catch (error) {
        handleApiError(error, response);
        return;
      }
    },
  });

  router.post('/', {
    schema: {
      body: CreateServerBodySchema,
      responses: {
        201: createSuccessEnvelopeSchema(ServerSchema),
        ...ERROR_RESPONSES_PROTECTED,
      },
    },
    openapi: {
      tags: ['Admin Servers'],
      summary: 'Create server',
      operationId: 'adminCreateServer',
      security: API_SECURITY,
    },
    handler(request, response) {
      try {
        const auth = getAuthContext(request);
        const body = request.validated.body;

        if (body.id !== undefined && repositories.servers.findById(body.id, true) !== null) {
          sendError(response, 409, 'SERVER_CONFLICT', `Server id "${body.id}" already exists.`);
          return;
        }
        if (repositories.servers.findByName(body.name, true) !== null) {
          sendError(response, 409, 'SERVER_CONFLICT', `Server "${body.name}" already exists.`);
          return;
        }

        const created = db.transaction(() => {
          const server = repositories.servers.create({
            ...(body.id !== undefined ? { id: body.id } : {}),
            name: body.name,
            hostname: body.hostname,
            host: body.host,
            platform: body.platform,
            arch: body.arch,
            ...(body.isLocal !== undefined ? { isLocal: body.isLocal } : {}),
            ...(body.status !== undefined ? { status: body.status } : {}),
            ...(body.disabled !== undefined ? { disabled: body.disabled } : {}),
          });
          recordAudit(repositories, {
            actorUserId: auth?.user.id ?? null,
            action: 'server.create',
            targetType: 'server',
            targetId: server.id,
            metadata: { name: server.name, hostname: server.hostname, isLocal: server.isLocal },
          });
          return server;
        });

        return response.status(201).json(apiOk(created));
      } catch (error) {
        if (isUniqueConstraintError(error)) {
          sendError(response, 409, 'SERVER_CONFLICT', 'Server already exists.');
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
      body: UpdateServerBodySchema,
      responses: {
        200: createSuccessEnvelopeSchema(ServerSchema),
        ...ERROR_RESPONSES_PROTECTED,
      },
    },
    openapi: {
      tags: ['Admin Servers'],
      summary: 'Update server',
      operationId: 'adminUpdateServer',
      security: API_SECURITY,
    },
    handler(request, response) {
      try {
        const auth = getAuthContext(request);
        const { id } = request.validated.params;
        const body = request.validated.body;

        const existing = repositories.servers.findById(id);
        if (existing === null) {
          sendError(response, 404, 'SERVER_NOT_FOUND', `Server "${id}" not found.`);
          return;
        }

        if (body.name !== undefined && body.name !== existing.name) {
          const conflict = repositories.servers.findByName(body.name, true);
          if (conflict !== null && conflict.id !== existing.id) {
            sendError(response, 409, 'SERVER_CONFLICT', `Server "${body.name}" already exists.`);
            return;
          }
        }

        const updateInput = {
          ...(body.name !== undefined ? { name: body.name } : {}),
          ...(body.hostname !== undefined ? { hostname: body.hostname } : {}),
          ...(body.host !== undefined ? { host: body.host } : {}),
          ...(body.platform !== undefined ? { platform: body.platform } : {}),
          ...(body.arch !== undefined ? { arch: body.arch } : {}),
          ...(body.isLocal !== undefined ? { isLocal: body.isLocal } : {}),
          ...(body.status !== undefined ? { status: body.status } : {}),
          ...(body.disabled !== undefined ? { disabled: body.disabled } : {}),
        };

        const fields = Object.keys(updateInput);
        if (fields.length === 0) {
          return response.status(200).json(apiOk(existing));
        }

        const updated = db.transaction(() => {
          const saved = repositories.servers.update(id, updateInput);
          if (saved === null) {
            return null;
          }
          recordAudit(repositories, {
            actorUserId: auth?.user.id ?? null,
            action: 'server.update',
            targetType: 'server',
            targetId: saved.id,
            metadata: { fields },
          });
          return saved;
        });

        if (updated === null) {
          sendError(response, 404, 'SERVER_NOT_FOUND', `Server "${id}" not found.`);
          return;
        }

        return response.status(200).json(apiOk(updated));
      } catch (error) {
        if (isUniqueConstraintError(error)) {
          sendError(response, 409, 'SERVER_CONFLICT', 'Server name already exists.');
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
      tags: ['Admin Servers'],
      summary: 'Delete server',
      operationId: 'adminDeleteServer',
      security: API_SECURITY,
    },
    handler(request, response) {
      try {
        const auth = getAuthContext(request);
        const { id } = request.validated.params;

        const existing = repositories.servers.findById(id);
        if (existing === null) {
          sendError(response, 404, 'SERVER_NOT_FOUND', `Server "${id}" not found.`);
          return;
        }

        if (repositories.apps.list({ serverId: id, includeDeleted: true }).length > 0) {
          sendError(
            response,
            409,
            'SERVER_IN_USE',
            'Cannot delete server while apps are assigned to it.',
          );
          return;
        }

        if (repositories.domains.list({ serverId: id, includeDeleted: true }).length > 0) {
          sendError(
            response,
            409,
            'SERVER_IN_USE',
            'Cannot delete server while domains are assigned to it.',
          );
          return;
        }

        db.transaction(() => {
          repositories.servers.hardDelete(id);
          recordAudit(repositories, {
            actorUserId: auth?.user.id ?? null,
            action: 'server.delete',
            targetType: 'server',
            targetId: id,
            metadata: { name: existing.name },
          });
        });

        return response.status(200).json(apiOk({ deleted: true }));
      } catch (error) {
        if (isForeignKeyConstraintError(error)) {
          sendError(response, 409, 'SERVER_IN_USE', 'Server is still referenced by other records.');
          return;
        }
        handleApiError(error, response);
        return;
      }
    },
  });

  return router;
};
