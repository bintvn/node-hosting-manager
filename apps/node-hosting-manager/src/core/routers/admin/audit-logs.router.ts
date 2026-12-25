import { Router } from 'minahasa';
import { z } from 'zod';
import type { ApiDependencies } from '../../api/context.js';
import { apiOk, createSuccessEnvelopeSchema, handleApiError, sendError } from '../../api/http.js';
import {
  API_SECURITY,
  AuditLogSchema,
  ERROR_RESPONSES_PROTECTED,
  IdParamSchema,
  ListAuditLogsQuerySchema,
} from '../../api/schemas.js';

export const createAdminAuditLogsRouter = (deps: ApiDependencies): Router => {
  const { repositories } = deps;
  const router = new Router();

  router.get('/', {
    schema: {
      query: ListAuditLogsQuerySchema,
      responses: {
        200: createSuccessEnvelopeSchema(z.array(AuditLogSchema)),
        ...ERROR_RESPONSES_PROTECTED,
      },
    },
    openapi: {
      tags: ['Admin Audit Logs'],
      summary: 'List audit logs',
      operationId: 'adminListAuditLogs',
      security: API_SECURITY,
    },
    handler(request, response) {
      try {
        const query = request.validated.query;
        const auditLogs = repositories.auditLogs.list({
          ...(query.actorUserId !== undefined ? { actorUserId: query.actorUserId } : {}),
          ...(query.action !== undefined ? { action: query.action } : {}),
          ...(query.targetType !== undefined ? { targetType: query.targetType } : {}),
          ...(query.targetId !== undefined ? { targetId: query.targetId } : {}),
          ...(query.limit !== undefined ? { limit: query.limit } : {}),
          ...(query.offset !== undefined ? { offset: query.offset } : {}),
        });
        return response.status(200).json(apiOk(auditLogs));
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
        200: createSuccessEnvelopeSchema(AuditLogSchema),
        ...ERROR_RESPONSES_PROTECTED,
      },
    },
    openapi: {
      tags: ['Admin Audit Logs'],
      summary: 'Get audit log by id',
      operationId: 'adminGetAuditLog',
      security: API_SECURITY,
    },
    handler(request, response) {
      try {
        const { id } = request.validated.params;
        const auditLog = repositories.auditLogs.findById(id);
        if (auditLog === null) {
          sendError(response, 404, 'AUDIT_LOG_NOT_FOUND', `Audit log "${id}" not found.`);
          return;
        }
        return response.status(200).json(apiOk(auditLog));
      } catch (error) {
        handleApiError(error, response);
        return;
      }
    },
  });

  return router;
};
