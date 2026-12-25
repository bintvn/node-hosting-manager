import { Router } from 'minahasa';
import { z } from 'zod';
import { getAuthContext, type ApiDependencies } from '../../api/context.js';
import { apiOk, createSuccessEnvelopeSchema, handleApiError, sendError } from '../../api/http.js';
import { isUniqueConstraintError, recordAudit, toPublicEnvVar } from '../../api/mappers.js';
import {
  API_SECURITY,
  AppEnvParamSchema,
  AppEnvVarPublicSchema,
  AppEnvVarRevealedSchema,
  AppIdParamSchema,
  AppSchema,
  AppWithStatusSchema,
  CreateClientAppBodySchema,
  DeletedResultSchema,
  DeployAppBodySchema,
  DeploymentSchema,
  ERROR_RESPONSES_PROTECTED,
  ListClientAppsQuerySchema,
  LogsQuerySchema,
  ProcessStatusSchema,
  SetEnvBodySchema,
  StopAppBodySchema,
  UpdateClientAppBodySchema,
} from '../../api/schemas.js';
import { streamAppLogsSse } from '../../api/sse.js';

export const createClientAppsRouter = (deps: ApiDependencies): Router => {
  const { appService, repositories } = deps;
  const router = new Router();

  router.get('/', {
    schema: {
      query: ListClientAppsQuerySchema,
      responses: {
        200: createSuccessEnvelopeSchema(z.array(AppWithStatusSchema)),
        ...ERROR_RESPONSES_PROTECTED,
      },
    },
    openapi: {
      tags: ['Client Apps'],
      summary: 'List apps owned by the current user with live process status',
      operationId: 'clientListApps',
      security: API_SECURITY,
    },
    async handler(request, response) {
      try {
        const auth = getAuthContext(request);
        if (auth === null) {
          sendError(response, 401, 'UNAUTHORIZED', 'Authentication required.');
          return;
        }

        const query = request.validated.query;
        const apps = await appService.list({
          ...(query.serverId !== undefined ? { serverId: query.serverId } : {}),
          ownerId: auth.user.id,
          ...(query.desiredState !== undefined ? { desiredState: query.desiredState } : {}),
        });
        return response.status(200).json(apiOk(apps));
      } catch (error) {
        handleApiError(error, response);
        return;
      }
    },
  });

  router.post('/', {
    schema: {
      body: CreateClientAppBodySchema,
      responses: {
        201: createSuccessEnvelopeSchema(AppSchema),
        ...ERROR_RESPONSES_PROTECTED,
      },
    },
    openapi: {
      tags: ['Client Apps'],
      summary: 'Create app owned by the current user',
      operationId: 'clientCreateApp',
      security: API_SECURITY,
    },
    handler(request, response) {
      try {
        const auth = getAuthContext(request);
        if (auth === null) {
          sendError(response, 401, 'UNAUTHORIZED', 'Authentication required.');
          return;
        }

        const localServer = repositories.servers.findLocal();
        if (localServer === null) {
          sendError(response, 404, 'SERVER_NOT_FOUND', 'Local server not found.');
          return;
        }

        const body = request.validated.body;
        const created = appService.create({
          serverId: localServer.id,
          ownerId: auth.user.id,
          name: body.name,
          runtimePath: body.runtimePath,
          entryScript: body.entryScript,
          workingDir: body.workingDir,
          ...(body.execArgv !== undefined ? { execArgv: body.execArgv } : {}),
          ...(body.args !== undefined ? { args: body.args } : {}),
          ...(body.envFilePath !== undefined ? { envFilePath: body.envFilePath } : {}),
          ...(body.autoRestart !== undefined ? { autoRestart: body.autoRestart } : {}),
          ...(body.restartDelayMs !== undefined ? { restartDelayMs: body.restartDelayMs } : {}),
          ...(body.cpuPercent !== undefined ? { cpuPercent: body.cpuPercent } : {}),
          ...(body.memorySoftBytes !== undefined ? { memorySoftBytes: body.memorySoftBytes } : {}),
          ...(body.memoryHardBytes !== undefined ? { memoryHardBytes: body.memoryHardBytes } : {}),
          actorUserId: auth.user.id,
        });

        return response.status(201).json(apiOk(created));
      } catch (error) {
        if (isUniqueConstraintError(error)) {
          sendError(response, 409, 'APP_CONFLICT', 'App already exists.');
          return;
        }
        handleApiError(error, response);
        return;
      }
    },
  });

  router.get('/:appId', {
    schema: {
      params: AppIdParamSchema,
      responses: {
        200: createSuccessEnvelopeSchema(AppWithStatusSchema),
        ...ERROR_RESPONSES_PROTECTED,
      },
    },
    openapi: {
      tags: ['Client Apps'],
      summary: 'Get owned app by id with live process status',
      operationId: 'clientGetApp',
      security: API_SECURITY,
    },
    async handler(request, response) {
      try {
        const auth = getAuthContext(request);
        if (auth === null) {
          sendError(response, 401, 'UNAUTHORIZED', 'Authentication required.');
          return;
        }

        const { appId } = request.validated.params;
        const app = appService.getById(appId);
        if (app.ownerId !== auth.user.id) {
          sendError(response, 404, 'APP_NOT_FOUND', `App "${appId}" not found.`);
          return;
        }

        const processStatus = await appService.status(appId);
        return response.status(200).json(apiOk({ app, processStatus }));
      } catch (error) {
        handleApiError(error, response);
        return;
      }
    },
  });

  router.patch('/:appId', {
    schema: {
      params: AppIdParamSchema,
      body: UpdateClientAppBodySchema,
      responses: {
        200: createSuccessEnvelopeSchema(AppSchema),
        ...ERROR_RESPONSES_PROTECTED,
      },
    },
    openapi: {
      tags: ['Client Apps'],
      summary: 'Update owned app configuration',
      operationId: 'clientUpdateApp',
      security: API_SECURITY,
    },
    handler(request, response) {
      try {
        const auth = getAuthContext(request);
        if (auth === null) {
          sendError(response, 401, 'UNAUTHORIZED', 'Authentication required.');
          return;
        }

        const { appId } = request.validated.params;
        const existing = appService.getById(appId);
        if (existing.ownerId !== auth.user.id) {
          sendError(response, 404, 'APP_NOT_FOUND', `App "${appId}" not found.`);
          return;
        }

        const body = request.validated.body;
        const updated = appService.update(appId, {
          ...(body.name !== undefined ? { name: body.name } : {}),
          ...(body.runtimePath !== undefined ? { runtimePath: body.runtimePath } : {}),
          ...(body.entryScript !== undefined ? { entryScript: body.entryScript } : {}),
          ...(body.workingDir !== undefined ? { workingDir: body.workingDir } : {}),
          ...(body.execArgv !== undefined ? { execArgv: body.execArgv } : {}),
          ...(body.args !== undefined ? { args: body.args } : {}),
          ...(body.envFilePath !== undefined ? { envFilePath: body.envFilePath } : {}),
          ...(body.autoRestart !== undefined ? { autoRestart: body.autoRestart } : {}),
          ...(body.restartDelayMs !== undefined ? { restartDelayMs: body.restartDelayMs } : {}),
          ...(body.cpuPercent !== undefined ? { cpuPercent: body.cpuPercent } : {}),
          ...(body.memorySoftBytes !== undefined ? { memorySoftBytes: body.memorySoftBytes } : {}),
          ...(body.memoryHardBytes !== undefined ? { memoryHardBytes: body.memoryHardBytes } : {}),
          actorUserId: auth.user.id,
        });

        return response.status(200).json(apiOk(updated));
      } catch (error) {
        if (isUniqueConstraintError(error)) {
          sendError(response, 409, 'APP_CONFLICT', 'App conflict occurred.');
          return;
        }
        handleApiError(error, response);
        return;
      }
    },
  });

  router.delete('/:appId', {
    schema: {
      params: AppIdParamSchema,
      responses: {
        200: createSuccessEnvelopeSchema(DeletedResultSchema),
        ...ERROR_RESPONSES_PROTECTED,
      },
    },
    openapi: {
      tags: ['Client Apps'],
      summary: 'Remove owned app',
      operationId: 'clientDeleteApp',
      security: API_SECURITY,
    },
    async handler(request, response) {
      try {
        const auth = getAuthContext(request);
        if (auth === null) {
          sendError(response, 401, 'UNAUTHORIZED', 'Authentication required.');
          return;
        }

        const { appId } = request.validated.params;
        const existing = appService.getById(appId);
        if (existing.ownerId !== auth.user.id) {
          sendError(response, 404, 'APP_NOT_FOUND', `App "${appId}" not found.`);
          return;
        }

        await appService.remove(appId, { actorUserId: auth.user.id });
        return response.status(200).json(apiOk({ deleted: true }));
      } catch (error) {
        handleApiError(error, response);
        return;
      }
    },
  });

  router.get('/:appId/status', {
    schema: {
      params: AppIdParamSchema,
      responses: {
        200: createSuccessEnvelopeSchema(ProcessStatusSchema),
        ...ERROR_RESPONSES_PROTECTED,
      },
    },
    openapi: {
      tags: ['Client Apps'],
      summary: 'Get live process status for an owned app',
      operationId: 'clientGetAppStatus',
      security: API_SECURITY,
    },
    async handler(request, response) {
      try {
        const auth = getAuthContext(request);
        if (auth === null) {
          sendError(response, 401, 'UNAUTHORIZED', 'Authentication required.');
          return;
        }

        const { appId } = request.validated.params;
        const app = appService.getById(appId);
        if (app.ownerId !== auth.user.id) {
          sendError(response, 404, 'APP_NOT_FOUND', `App "${appId}" not found.`);
          return;
        }

        const status = await appService.status(appId);
        return response.status(200).json(apiOk(status));
      } catch (error) {
        handleApiError(error, response);
        return;
      }
    },
  });

  router.post('/:appId/deploy', {
    schema: {
      params: AppIdParamSchema,
      body: DeployAppBodySchema,
      responses: {
        201: createSuccessEnvelopeSchema(DeploymentSchema),
        ...ERROR_RESPONSES_PROTECTED,
      },
    },
    openapi: {
      tags: ['Client Apps'],
      summary: 'Deploy owned app',
      operationId: 'clientDeployApp',
      security: API_SECURITY,
    },
    async handler(request, response) {
      try {
        const auth = getAuthContext(request);
        if (auth === null) {
          sendError(response, 401, 'UNAUTHORIZED', 'Authentication required.');
          return;
        }

        const { appId } = request.validated.params;
        const app = appService.getById(appId);
        if (app.ownerId !== auth.user.id) {
          sendError(response, 404, 'APP_NOT_FOUND', `App "${appId}" not found.`);
          return;
        }

        const body = request.validated.body;
        const deployment = await appService.deploy(appId, {
          ...(body.ref !== undefined ? { ref: body.ref } : {}),
          actorUserId: auth.user.id,
        });
        return response.status(201).json(apiOk(deployment));
      } catch (error) {
        handleApiError(error, response);
        return;
      }
    },
  });

  router.post('/:appId/start', {
    schema: {
      params: AppIdParamSchema,
      responses: {
        200: createSuccessEnvelopeSchema(ProcessStatusSchema),
        ...ERROR_RESPONSES_PROTECTED,
      },
    },
    openapi: {
      tags: ['Client Apps'],
      summary: 'Start owned app',
      operationId: 'clientStartApp',
      security: API_SECURITY,
    },
    async handler(request, response) {
      try {
        const auth = getAuthContext(request);
        if (auth === null) {
          sendError(response, 401, 'UNAUTHORIZED', 'Authentication required.');
          return;
        }

        const { appId } = request.validated.params;
        const app = appService.getById(appId);
        if (app.ownerId !== auth.user.id) {
          sendError(response, 404, 'APP_NOT_FOUND', `App "${appId}" not found.`);
          return;
        }

        const status = await appService.start(appId, { actorUserId: auth.user.id });
        return response.status(200).json(apiOk(status));
      } catch (error) {
        handleApiError(error, response);
        return;
      }
    },
  });

  router.post('/:appId/stop', {
    schema: {
      params: AppIdParamSchema,
      body: StopAppBodySchema,
      responses: {
        200: createSuccessEnvelopeSchema(ProcessStatusSchema),
        ...ERROR_RESPONSES_PROTECTED,
      },
    },
    openapi: {
      tags: ['Client Apps'],
      summary: 'Stop owned app',
      operationId: 'clientStopApp',
      security: API_SECURITY,
    },
    async handler(request, response) {
      try {
        const auth = getAuthContext(request);
        if (auth === null) {
          sendError(response, 401, 'UNAUTHORIZED', 'Authentication required.');
          return;
        }

        const { appId } = request.validated.params;
        const app = appService.getById(appId);
        if (app.ownerId !== auth.user.id) {
          sendError(response, 404, 'APP_NOT_FOUND', `App "${appId}" not found.`);
          return;
        }

        const body = request.validated.body;
        const status = await appService.stop(appId, {
          ...(body.timeoutMs !== undefined ? { timeoutMs: body.timeoutMs } : {}),
          actorUserId: auth.user.id,
        });
        return response.status(200).json(apiOk(status));
      } catch (error) {
        handleApiError(error, response);
        return;
      }
    },
  });

  router.post('/:appId/restart', {
    schema: {
      params: AppIdParamSchema,
      responses: {
        200: createSuccessEnvelopeSchema(ProcessStatusSchema),
        ...ERROR_RESPONSES_PROTECTED,
      },
    },
    openapi: {
      tags: ['Client Apps'],
      summary: 'Restart owned app',
      operationId: 'clientRestartApp',
      security: API_SECURITY,
    },
    async handler(request, response) {
      try {
        const auth = getAuthContext(request);
        if (auth === null) {
          sendError(response, 401, 'UNAUTHORIZED', 'Authentication required.');
          return;
        }

        const { appId } = request.validated.params;
        const app = appService.getById(appId);
        if (app.ownerId !== auth.user.id) {
          sendError(response, 404, 'APP_NOT_FOUND', `App "${appId}" not found.`);
          return;
        }

        const status = await appService.restart(appId, { actorUserId: auth.user.id });
        return response.status(200).json(apiOk(status));
      } catch (error) {
        handleApiError(error, response);
        return;
      }
    },
  });

  router.get('/:appId/logs', {
    schema: {
      params: AppIdParamSchema,
      query: LogsQuerySchema,
      responses: {
        200: z.string(),
        ...ERROR_RESPONSES_PROTECTED,
      },
    },
    openapi: {
      tags: ['Client Apps'],
      summary: 'Stream owned app logs via Server-Sent Events (SSE)',
      operationId: 'clientStreamAppLogs',
      security: API_SECURITY,
    },
    async handler(request, response) {
      try {
        const auth = getAuthContext(request);
        if (auth === null) {
          sendError(response, 401, 'UNAUTHORIZED', 'Authentication required.');
          return;
        }

        const { appId } = request.validated.params;
        const app = appService.getById(appId);
        if (app.ownerId !== auth.user.id) {
          sendError(response, 404, 'APP_NOT_FOUND', `App "${appId}" not found.`);
          return;
        }

        const query = request.validated.query;
        await streamAppLogsSse(response, appService, appId, {
          ...(query.tail !== undefined ? { tail: query.tail } : {}),
          ...(query.since !== undefined ? { since: query.since } : {}),
          ...(query.follow !== undefined ? { follow: query.follow } : {}),
        });
      } catch (error) {
        handleApiError(error, response);
      }
    },
  });

  router.get('/:appId/env', {
    schema: {
      params: AppIdParamSchema,
      responses: {
        200: createSuccessEnvelopeSchema(z.array(AppEnvVarPublicSchema)),
        ...ERROR_RESPONSES_PROTECTED,
      },
    },
    openapi: {
      tags: ['Client Apps'],
      summary: 'List owned app environment variables (secret values masked)',
      operationId: 'clientListAppEnv',
      security: API_SECURITY,
    },
    handler(request, response) {
      try {
        const auth = getAuthContext(request);
        if (auth === null) {
          sendError(response, 401, 'UNAUTHORIZED', 'Authentication required.');
          return;
        }

        const { appId } = request.validated.params;
        const app = appService.getById(appId);
        if (app.ownerId !== auth.user.id) {
          sendError(response, 404, 'APP_NOT_FOUND', `App "${appId}" not found.`);
          return;
        }

        const entries = appService.listEnv(appId).map(toPublicEnvVar);
        return response.status(200).json(apiOk(entries));
      } catch (error) {
        handleApiError(error, response);
        return;
      }
    },
  });

  router.put('/:appId/env/:key', {
    schema: {
      params: AppEnvParamSchema,
      body: SetEnvBodySchema,
      responses: {
        200: createSuccessEnvelopeSchema(AppEnvVarPublicSchema),
        ...ERROR_RESPONSES_PROTECTED,
      },
    },
    openapi: {
      tags: ['Client Apps'],
      summary: 'Create or update an environment variable for an owned app',
      operationId: 'clientSetAppEnv',
      security: API_SECURITY,
    },
    handler(request, response) {
      try {
        const auth = getAuthContext(request);
        if (auth === null) {
          sendError(response, 401, 'UNAUTHORIZED', 'Authentication required.');
          return;
        }

        const { appId, key } = request.validated.params;
        const app = appService.getById(appId);
        if (app.ownerId !== auth.user.id) {
          sendError(response, 404, 'APP_NOT_FOUND', `App "${appId}" not found.`);
          return;
        }

        const body = request.validated.body;
        const saved = appService.setEnv(appId, {
          key,
          value: body.value,
          ...(body.isSecret !== undefined ? { isSecret: body.isSecret } : {}),
          actorUserId: auth.user.id,
        });
        return response.status(200).json(apiOk(toPublicEnvVar(saved)));
      } catch (error) {
        handleApiError(error, response);
        return;
      }
    },
  });

  router.get('/:appId/env/:key/reveal', {
    schema: {
      params: AppEnvParamSchema,
      responses: {
        200: createSuccessEnvelopeSchema(AppEnvVarRevealedSchema),
        ...ERROR_RESPONSES_PROTECTED,
      },
    },
    openapi: {
      tags: ['Client Apps'],
      summary: 'Reveal decrypted value of an owned app environment variable',
      operationId: 'clientRevealAppEnv',
      security: API_SECURITY,
    },
    handler(request, response) {
      try {
        const auth = getAuthContext(request);
        if (auth === null) {
          sendError(response, 401, 'UNAUTHORIZED', 'Authentication required.');
          return;
        }

        const { appId, key } = request.validated.params;
        const app = appService.getById(appId);
        if (app.ownerId !== auth.user.id) {
          sendError(response, 404, 'APP_NOT_FOUND', `App "${appId}" not found.`);
          return;
        }

        const entry = appService.listEnv(appId).find((item) => item.key === key);
        if (entry === undefined) {
          sendError(response, 404, 'ENV_VAR_NOT_FOUND', `Environment variable "${key}" not found.`);
          return;
        }

        recordAudit(repositories, {
          actorUserId: auth.user.id,
          action: 'app.env.reveal',
          targetType: 'app',
          targetId: appId,
          metadata: { key },
        });
        return response.status(200).json(apiOk(entry));
      } catch (error) {
        handleApiError(error, response);
        return;
      }
    },
  });

  router.delete('/:appId/env/:key', {
    schema: {
      params: AppEnvParamSchema,
      responses: {
        200: createSuccessEnvelopeSchema(DeletedResultSchema),
        ...ERROR_RESPONSES_PROTECTED,
      },
    },
    openapi: {
      tags: ['Client Apps'],
      summary: 'Delete an environment variable from an owned app',
      operationId: 'clientDeleteAppEnv',
      security: API_SECURITY,
    },
    handler(request, response) {
      try {
        const auth = getAuthContext(request);
        if (auth === null) {
          sendError(response, 401, 'UNAUTHORIZED', 'Authentication required.');
          return;
        }

        const { appId, key } = request.validated.params;
        const app = appService.getById(appId);
        if (app.ownerId !== auth.user.id) {
          sendError(response, 404, 'APP_NOT_FOUND', `App "${appId}" not found.`);
          return;
        }

        appService.deleteEnv(appId, key, { actorUserId: auth.user.id });
        return response.status(200).json(apiOk({ deleted: true }));
      } catch (error) {
        handleApiError(error, response);
        return;
      }
    },
  });

  return router;
};
