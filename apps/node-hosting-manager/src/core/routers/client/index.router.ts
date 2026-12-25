import { Router } from 'minahasa';
import type { z } from 'zod';
import { getAuthContext, type ApiDependencies } from '../../api/context.js';
import { apiOk, createSuccessEnvelopeSchema, handleApiError, sendError } from '../../api/http.js';
import {
  API_SECURITY,
  ClientOverviewSchema,
  ERROR_RESPONSES_PROTECTED,
} from '../../api/schemas.js';

type ClientOverview = z.infer<typeof ClientOverviewSchema>;

export const createClientIndexRouter = (_deps: ApiDependencies): Router => {
  const router = new Router();

  router.get('/', {
    schema: {
      responses: {
        200: createSuccessEnvelopeSchema(ClientOverviewSchema),
        ...ERROR_RESPONSES_PROTECTED,
      },
    },
    openapi: {
      tags: ['Client'],
      summary: 'Get client overview',
      operationId: 'clientGetOverview',
      security: API_SECURITY,
    },
    handler(request, response) {
      try {
        const auth = getAuthContext(request);
        if (auth === null) {
          sendError(response, 401, 'UNAUTHORIZED', 'Authentication required.');
          return;
        }

        const overview: ClientOverview = {
          access: 'client',
          role: 'user',
          userId: auth.user.id,
        };

        return response.status(200).json(apiOk(overview));
      } catch (error) {
        handleApiError(error, response);
        return;
      }
    },
  });

  return router;
};
