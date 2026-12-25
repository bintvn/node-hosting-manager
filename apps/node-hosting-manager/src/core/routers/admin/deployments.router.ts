import { Router } from 'minahasa';
import { z } from 'zod';
import type { ApiDependencies } from '../../api/context.js';
import { apiOk, createSuccessEnvelopeSchema, handleApiError, sendError } from '../../api/http.js';
import {
  API_SECURITY,
  DeploymentSchema,
  ERROR_RESPONSES_PROTECTED,
  IdParamSchema,
  ListDeploymentsQuerySchema,
} from '../../api/schemas.js';

export const createAdminDeploymentsRouter = (deps: ApiDependencies): Router => {
  const { repositories } = deps;
  const router = new Router();

  router.get('/', {
    schema: {
      query: ListDeploymentsQuerySchema,
      responses: {
        200: createSuccessEnvelopeSchema(z.array(DeploymentSchema)),
        ...ERROR_RESPONSES_PROTECTED,
      },
    },
    openapi: {
      tags: ['Admin Deployments'],
      summary: 'List deployments',
      operationId: 'adminListDeployments',
      security: API_SECURITY,
    },
    handler(request, response) {
      try {
        const query = request.validated.query;
        const deployments = repositories.deployments.list({
          ...(query.appId !== undefined ? { appId: query.appId } : {}),
          ...(query.triggeredBy !== undefined ? { triggeredBy: query.triggeredBy } : {}),
          ...(query.status !== undefined ? { status: query.status } : {}),
          ...(query.limit !== undefined ? { limit: query.limit } : {}),
          ...(query.offset !== undefined ? { offset: query.offset } : {}),
        });
        return response.status(200).json(apiOk(deployments));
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
        200: createSuccessEnvelopeSchema(DeploymentSchema),
        ...ERROR_RESPONSES_PROTECTED,
      },
    },
    openapi: {
      tags: ['Admin Deployments'],
      summary: 'Get deployment by id',
      operationId: 'adminGetDeployment',
      security: API_SECURITY,
    },
    handler(request, response) {
      try {
        const { id } = request.validated.params;
        const deployment = repositories.deployments.findById(id);
        if (deployment === null) {
          sendError(response, 404, 'DEPLOYMENT_NOT_FOUND', `Deployment "${id}" not found.`);
          return;
        }
        return response.status(200).json(apiOk(deployment));
      } catch (error) {
        handleApiError(error, response);
        return;
      }
    },
  });

  return router;
};
