import { Router } from 'minahasa';
import { z } from 'zod';
import { getAuthContext, type ApiDependencies } from '../../api/context.js';
import { apiOk, createSuccessEnvelopeSchema, handleApiError, sendError } from '../../api/http.js';
import {
  API_SECURITY,
  DeploymentSchema,
  ERROR_RESPONSES_PROTECTED,
  IdParamSchema,
  ListDeploymentsQuerySchema,
} from '../../api/schemas.js';

export const createClientDeploymentsRouter = (deps: ApiDependencies): Router => {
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
      tags: ['Client Deployments'],
      summary: 'List deployments for apps owned by the current user',
      operationId: 'clientListDeployments',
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

        if (query.appId !== undefined) {
          if (!ownedAppIds.has(query.appId)) {
            return response.status(200).json(apiOk([]));
          }

          const deployments = repositories.deployments.list({
            appId: query.appId,
            ...(query.status !== undefined ? { status: query.status } : {}),
            ...(query.limit !== undefined ? { limit: query.limit } : {}),
            ...(query.offset !== undefined ? { offset: query.offset } : {}),
          });

          return response.status(200).json(apiOk(deployments));
        }

        // Filter ownership before slicing so pagination stays accurate across owned apps.
        const allDeployments = repositories.deployments.list({
          ...(query.status !== undefined ? { status: query.status } : {}),
        });
        const ownedDeployments = allDeployments.filter((deployment) =>
          ownedAppIds.has(deployment.appId),
        );

        const offset = query.offset ?? 0;
        const paginated =
          query.limit !== undefined
            ? ownedDeployments.slice(offset, offset + query.limit)
            : ownedDeployments.slice(offset);

        return response.status(200).json(apiOk(paginated));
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
      tags: ['Client Deployments'],
      summary: 'Get deployment by id for an owned app',
      operationId: 'clientGetDeployment',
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
        const deployment = repositories.deployments.findById(id);
        if (deployment === null) {
          sendError(response, 404, 'DEPLOYMENT_NOT_FOUND', `Deployment "${id}" not found.`);
          return;
        }

        const app = repositories.apps.findById(deployment.appId);
        if (app === null || app.ownerId !== auth.user.id) {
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
