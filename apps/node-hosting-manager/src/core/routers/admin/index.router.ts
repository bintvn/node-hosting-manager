import { Router } from 'minahasa';
import type { ApiDependencies } from '../../api/context.js';
import { apiOk, createSuccessEnvelopeSchema, handleApiError } from '../../api/http.js';
import {
  API_SECURITY,
  AdminOverviewSchema,
  ERROR_RESPONSES_PROTECTED,
  ReconcileResultSchema,
} from '../../api/schemas.js';

export const createAdminIndexRouter = (deps: ApiDependencies): Router => {
  const { processAdapter, appService } = deps;
  const router = new Router();

  router.get('/', {
    schema: {
      responses: {
        200: createSuccessEnvelopeSchema(AdminOverviewSchema),
        ...ERROR_RESPONSES_PROTECTED,
      },
    },
    openapi: {
      tags: ['Admin'],
      summary: 'Get admin API overview and process adapter capabilities',
      operationId: 'adminOverview',
      security: API_SECURITY,
    },
    handler(_request, response) {
      return response.status(200).json(
        apiOk({
          access: 'admin' as const,
          role: 'admin' as const,
          adapter: processAdapter.kind,
          capabilities: {
            persistentAcrossReboot: processAdapter.capabilities.persistentAcrossReboot,
            resourceLimits: processAdapter.capabilities.resourceLimits,
            userIsolation: processAdapter.capabilities.userIsolation,
            nativeLogJournal: processAdapter.capabilities.nativeLogJournal,
            gracefulSignal: processAdapter.capabilities.gracefulSignal,
          },
        }),
      );
    },
  });

  router.post('/reconcile', {
    schema: {
      responses: {
        200: createSuccessEnvelopeSchema(ReconcileResultSchema),
        ...ERROR_RESPONSES_PROTECTED,
      },
    },
    openapi: {
      tags: ['Admin'],
      summary: 'Reconcile local apps with desired running state',
      operationId: 'adminReconcile',
      security: API_SECURITY,
    },
    async handler(_request, response) {
      try {
        const result = await appService.reconcile();
        return response.status(200).json(apiOk(result));
      } catch (error) {
        handleApiError(error, response);
        return;
      }
    },
  });

  return router;
};
