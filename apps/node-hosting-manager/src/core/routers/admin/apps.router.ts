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
  CreateAppBodySchema,
  DeletedResultSchema,
  DeployAppBodySchema,
  DeploymentSchema,
  ERROR_RESPONSES_PROTECTED,
  ListAdminAppsQuerySchema,
  LogsQuerySchema,
  ProcessStatusSchema,
  ReconcileResultSchema,
  SetEnvBodySchema,
  StopAppBodySchema,
  UpdateAppBodySchema,
} from '../../api/schemas.js';
import { streamAppLogsSse } from '../../api/sse.js';

export const createAdminAppsRouter = (deps: ApiDependencies): Router => {
  const { appService, repositories } = deps;
  const router = new Router();

  router.get('/', {
    schema: {
      query: ListAdminAppsQuerySchema,
      responses: {
        200: createSuccessEnvelopeSchema(z.array(AppWithStatusSchema)),
        ...ERROR_RESPONSES_PROTECTED,
      },
    },
    openapi: {
      tags: ['Admin Apps'],
      summary: 'List apps with live process status',
      operationId: 'adminListApps',
      security: API_SECURITY,
    },
    async handler(request, response) {
      try {
        const query = request.validated.query;
        const apps = await appService.list({
          ...(query.serverId !== undefined ? { serverId: query.serverId } : {}),
          ...(query.ownerId !== undefined ? { ownerId: query.ownerId } : {}),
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
      body: CreateAppBodySchema,
      responses: {
        201: createSuccessEnvelopeSchema(AppSchema),
        ...ERROR_RESPONSES_PROTECTED,
      },
    },
    openapi: {
      tags: ['Admin Apps'],
      summary: 'Create app',
      operationId: 'adminCreateApp',
      security: API_SECURITY,
    },
    handler(request, response) {
      try {
        const auth = getAuthContext(request);
        const body = request.validated.body;
        const ownerId = body.ownerId ?? auth?.user.id;

        if (ownerId === undefined) {
          sendError(response, 401, 'UNAUTHORIZED', 'Authentication required.');
          return;
        }

        const created = appService.create({
          ...(body.id !== undefined ? { id: body.id } : {}),
          serverId: body.serverId,
          ownerId,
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
          actorUserId: auth?.user.id ?? null,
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

  // Static route must be registered before dynamic /:appId routes.
  router.post('/reconcile', {
    schema: {
      responses: {
        200: createSuccessEnvelopeSchema(ReconcileResultSchema),
        ...ERROR_RESPONSES_PROTECTED,
      },
    },
    openapi: {
      tags: ['Admin Apps'],
      summary: 'Reconcile desired state for managed apps',
      operationId: 'adminReconcileApps',
      security: API_SECURITY,
    },
    async handler(request, response) {
      try {
        const auth = getAuthContext(request);
        const result = await appService.reconcile();
        recordAudit(repositories, {
          actorUserId: auth?.user.id ?? null,
          action: 'app.reconcile',
          targetType: 'server',
          targetId: result.serverId,
          metadata: {
            checked: result.checked,
            startedCount: result.started.length,
            skippedCount: result.skipped.length,
            failedCount: result.failed.length,
          },
        });
        return response.status(200).json(apiOk(result));
      } catch (error) {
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
      tags: ['Admin Apps'],
      summary: 'Get app by id with live process status',
      operationId: 'adminGetApp',
      security: API_SECURITY,
    },
    async handler(request, response) {
      try {
        const { appId } = request.validated.params;
        const app = appService.getById(appId);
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
      body: UpdateAppBodySchema,
      responses: {
        200: createSuccessEnvelopeSchema(AppSchema),
        ...ERROR_RESPONSES_PROTECTED,
      },
    },
    openapi: {
      tags: ['Admin Apps'],
      summary: 'Update app configuration',
      operationId: 'adminUpdateApp',
      security: API_SECURITY,
    },
    handler(request, response) {
      try {
        const auth = getAuthContext(request);
        const { appId } = request.validated.params;
        const body = request.validated.body;

        const updated = appService.update(appId, {
          ...(body.serverId !== undefined ? { serverId: body.serverId } : {}),
          ...(body.ownerId !== undefined ? { ownerId: body.ownerId } : {}),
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
          actorUserId: auth?.user.id ?? null,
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
      tags: ['Admin Apps'],
      summary: 'Remove app',
      operationId: 'adminDeleteApp',
      security: API_SECURITY,
    },
    async handler(request, response) {
      try {
        const auth = getAuthContext(request);
        const { appId } = request.validated.params;
        await appService.remove(appId, { actorUserId: auth?.user.id ?? null });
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
      tags: ['Admin Apps'],
      summary: 'Get live process status for an app',
      operationId: 'adminGetAppStatus',
      security: API_SECURITY,
    },
    async handler(request, response) {
      try {
        const { appId } = request.validated.params;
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
      tags: ['Admin Apps'],
      summary: 'Deploy app',
      operationId: 'adminDeployApp',
      security: API_SECURITY,
    },
    async handler(request, response) {
      try {
        const auth = getAuthContext(request);
        const { appId } = request.validated.params;
        const body = request.validated.body;
        const deployment = await appService.deploy(appId, {
          ...(body.ref !== undefined ? { ref: body.ref } : {}),
          actorUserId: auth?.user.id ?? null,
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
      tags: ['Admin Apps'],
      summary: 'Start app',
      operationId: 'adminStartApp',
      security: API_SECURITY,
    },
    async handler(request, response) {
      try {
        const auth = getAuthContext(request);
        const { appId } = request.validated.params;
        const status = await appService.start(appId, { actorUserId: auth?.user.id ?? null });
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
      tags: ['Admin Apps'],
      summary: 'Stop app',
      operationId: 'adminStopApp',
      security: API_SECURITY,
    },
    async handler(request, response) {
      try {
        const auth = getAuthContext(request);
        const { appId } = request.validated.params;
        const body = request.validated.body;
        const status = await appService.stop(appId, {
          ...(body.timeoutMs !== undefined ? { timeoutMs: body.timeoutMs } : {}),
          actorUserId: auth?.user.id ?? null,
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
      tags: ['Admin Apps'],
      summary: 'Restart app',
      operationId: 'adminRestartApp',
      security: API_SECURITY,
    },
    async handler(request, response) {
      try {
        const auth = getAuthContext(request);
        const { appId } = request.validated.params;
        const status = await appService.restart(appId, { actorUserId: auth?.user.id ?? null });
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
      tags: ['Admin Apps'],
      summary: 'Stream app logs via Server-Sent Events (SSE)',
      operationId: 'adminStreamAppLogs',
      security: API_SECURITY,
    },
    async handler(request, response) {
      try {
        const { appId } = request.validated.params;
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
      tags: ['Admin Apps'],
      summary: 'List app environment variables (secret values masked)',
      operationId: 'adminListAppEnv',
      security: API_SECURITY,
    },
    handler(request, response) {
      try {
        const { appId } = request.validated.params;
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
      tags: ['Admin Apps'],
      summary: 'Create or update an app environment variable',
      operationId: 'adminSetAppEnv',
      security: API_SECURITY,
    },
    handler(request, response) {
      try {
        const auth = getAuthContext(request);
        const { appId, key } = request.validated.params;
        const body = request.validated.body;
        const saved = appService.setEnv(appId, {
          key,
          value: body.value,
          ...(body.isSecret !== undefined ? { isSecret: body.isSecret } : {}),
          actorUserId: auth?.user.id ?? null,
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
      tags: ['Admin Apps'],
      summary: 'Reveal decrypted value of an app environment variable',
      operationId: 'adminRevealAppEnv',
      security: API_SECURITY,
    },
    handler(request, response) {
      try {
        const auth = getAuthContext(request);
        const { appId, key } = request.validated.params;
        const entry = appService.listEnv(appId).find((item) => item.key === key);
        if (entry === undefined) {
          sendError(response, 404, 'ENV_VAR_NOT_FOUND', `Environment variable "${key}" not found.`);
          return;
        }
        recordAudit(repositories, {
          actorUserId: auth?.user.id ?? null,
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
      tags: ['Admin Apps'],
      summary: 'Delete an app environment variable',
      operationId: 'adminDeleteAppEnv',
      security: API_SECURITY,
    },
    handler(request, response) {
      try {
        const auth = getAuthContext(request);
        const { appId, key } = request.validated.params;
        appService.deleteEnv(appId, key, { actorUserId: auth?.user.id ?? null });
        return response.status(200).json(apiOk({ deleted: true }));
      } catch (error) {
        handleApiError(error, response);
        return;
      }
    },
  });

  return router;
};
