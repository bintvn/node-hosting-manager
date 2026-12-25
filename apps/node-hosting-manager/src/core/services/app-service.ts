import { randomUUID } from 'node:crypto';
import type { LogEntry, LogOptions, ProcessAdapter, ProcessStatus } from '../../process/types.js';
import type { DB } from '../db/index.js';
import type { Repositories, UpdateAppInput } from '../db/repositories/index.js';
import type { AppDesiredState, AppRecord, DeploymentRecord } from '../db/types.js';
import {
  DEFAULT_STOP_TIMEOUT_MS,
  assertValidEnvEntry,
  buildAppProcessSpec,
  decryptEnvMap,
  validateAppId,
} from './app-spec.js';
import {
  AppConflictError,
  AppNotFoundError,
  AppValidationError,
  EnvVarNotFoundError,
  ServerNotFoundError,
  UserNotFoundError,
} from './errors.js';

export type ServiceLogger = {
  info: (message: string) => void;
  warn: (message: string) => void;
  error: (message: string, error?: unknown) => void;
};

export type AppServiceDependencies = {
  db: DB;
  repositories: Repositories;
  processAdapter: ProcessAdapter;
  defaultStopTimeoutMs?: number | undefined;
  logger?: ServiceLogger | undefined;
};

export type AppActionOptions = {
  actorUserId?: string | null | undefined;
};

export type DeployAppOptions = AppActionOptions & {
  ref?: string | null | undefined;
};

export type StopAppOptions = AppActionOptions & {
  timeoutMs?: number | undefined;
};

export type CreateAppServiceInput = AppActionOptions & {
  id?: string | undefined;
  serverId: string;
  ownerId: string;
  name: string;
  runtimePath: string;
  entryScript: string;
  workingDir: string;
  execArgv?: string[] | undefined;
  args?: string[] | undefined;
  envFilePath?: string | null | undefined;
  autoRestart?: boolean | undefined;
  restartDelayMs?: number | undefined;
  cpuPercent?: number | null | undefined;
  memorySoftBytes?: number | null | undefined;
  memoryHardBytes?: number | null | undefined;
};

export type UpdateAppServiceInput = AppActionOptions & {
  serverId?: string | undefined;
  ownerId?: string | undefined;
  name?: string | undefined;
  runtimePath?: string | undefined;
  entryScript?: string | undefined;
  workingDir?: string | undefined;
  execArgv?: string[] | undefined;
  args?: string[] | undefined;
  envFilePath?: string | null | undefined;
  autoRestart?: boolean | undefined;
  restartDelayMs?: number | undefined;
  cpuPercent?: number | null | undefined;
  memorySoftBytes?: number | null | undefined;
  memoryHardBytes?: number | null | undefined;
};

export type ListAppsServiceOptions = {
  serverId?: string | undefined;
  ownerId?: string | undefined;
  desiredState?: AppDesiredState | undefined;
};

export type SetAppEnvInput = AppActionOptions & {
  key: string;
  value: string;
  isSecret?: boolean | undefined;
};

export type AppEnvVarEntry = {
  id: string;
  appId: string;
  key: string;
  value: string;
  isSecret: boolean;
  createdAt: string;
  updatedAt: string | null;
};

export type AppWithStatus = {
  app: AppRecord;
  processStatus: ProcessStatus;
};

export type ReconcileFailure = {
  appId: string;
  error: string;
};

export type ReconcileResult = {
  serverId: string | null;
  checked: number;
  started: string[];
  skipped: string[];
  failed: ReconcileFailure[];
};

export type AppService = {
  create: (input: CreateAppServiceInput) => AppRecord;
  getById: (appId: string) => AppRecord;
  list: (options?: ListAppsServiceOptions) => Promise<AppWithStatus[]>;
  update: (appId: string, input: UpdateAppServiceInput) => AppRecord;
  setEnv: (appId: string, input: SetAppEnvInput) => AppEnvVarEntry;
  deleteEnv: (appId: string, key: string, options?: AppActionOptions) => void;
  listEnv: (appId: string) => AppEnvVarEntry[];
  deploy: (appId: string, options?: DeployAppOptions) => Promise<DeploymentRecord>;
  start: (appId: string, options?: AppActionOptions) => Promise<ProcessStatus>;
  stop: (appId: string, options?: StopAppOptions) => Promise<ProcessStatus>;
  restart: (appId: string, options?: AppActionOptions) => Promise<ProcessStatus>;
  remove: (appId: string, options?: AppActionOptions) => Promise<void>;
  status: (appId: string) => Promise<ProcessStatus>;
  logs: (appId: string, options?: LogOptions) => AsyncIterable<LogEntry>;
  reconcile: () => Promise<ReconcileResult>;
};

const nowIso = (): string => new Date().toISOString();

const formatErrorMessage = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

export const createAppService = (deps: AppServiceDependencies): AppService => {
  const { db, repositories, processAdapter } = deps;
  const logger: ServiceLogger = deps.logger ?? console;
  const defaultStopTimeoutMs = deps.defaultStopTimeoutMs ?? DEFAULT_STOP_TIMEOUT_MS;

  if (!Number.isFinite(defaultStopTimeoutMs) || defaultStopTimeoutMs < 0) {
    throw new AppValidationError(
      'Option "defaultStopTimeoutMs" must be a non-negative finite number.',
    );
  }

  const createUnregisteredStatus = (appId: string): ProcessStatus => ({
    id: appId,
    adapter: processAdapter.kind,
    state: 'stopped',
    pid: null,
    restartCount: 0,
    startedAt: null,
    memoryBytes: null,
    cpuPercent: null,
    exitCode: null,
    rawState: 'unregistered',
  });

  const requireApp = (appId: string): AppRecord => {
    const app = repositories.apps.findById(appId);
    if (app === null) {
      throw new AppNotFoundError(appId);
    }
    return app;
  };

  const requireServer = (serverId: string): void => {
    if (repositories.servers.findById(serverId) === null) {
      throw new ServerNotFoundError(serverId);
    }
  };

  const requireUser = (userId: string): void => {
    if (repositories.users.findById(userId) === null) {
      throw new UserNotFoundError(userId);
    }
  };

  const ensureActorExists = (actorUserId: string | null | undefined): void => {
    if (actorUserId !== undefined && actorUserId !== null) {
      requireUser(actorUserId);
    }
  };

  const writeAuditLog = (
    action: string,
    targetId: string | null,
    actorUserId: string | null | undefined,
    metadata?: Record<string, unknown>,
  ): void => {
    repositories.auditLogs.create({
      actorUserId: actorUserId ?? null,
      action,
      targetType: 'app',
      targetId,
      metadataJson: JSON.stringify(metadata ?? {}),
    });
  };

  const writeAuditLogSafe = (
    action: string,
    targetId: string,
    metadata: Record<string, unknown>,
  ): void => {
    try {
      writeAuditLog(action, targetId, null, metadata);
    } catch (auditError) {
      logger.error(`Failed to write audit log "${action}" for app "${targetId}".`, auditError);
    }
  };

  const buildSpecForApp = (app: AppRecord) => {
    const envVars = repositories.appEnvVars.listByAppId(app.id);
    const env = decryptEnvMap(envVars, db.decrypt);
    return buildAppProcessSpec(app, env, { stopTimeoutMs: defaultStopTimeoutMs });
  };

  const create = (input: CreateAppServiceInput): AppRecord => {
    requireServer(input.serverId);
    requireUser(input.ownerId);
    ensureActorExists(input.actorUserId);

    const appId = input.id !== undefined ? input.id.trim() : randomUUID();
    validateAppId(appId);

    if (repositories.apps.findById(appId, true) !== null) {
      throw new AppConflictError(`App id "${appId}" already exists.`);
    }

    const name = input.name.trim();
    if (repositories.apps.findByServerAndName(input.serverId, name, true) !== null) {
      throw new AppConflictError(`App "${name}" already exists on server "${input.serverId}".`);
    }

    const candidate: AppRecord = {
      id: appId,
      createdAt: nowIso(),
      updatedAt: null,
      deletedAt: null,
      disabled: false,
      serverId: input.serverId,
      ownerId: input.ownerId,
      name,
      runtimePath: input.runtimePath,
      entryScript: input.entryScript,
      workingDir: input.workingDir,
      execArgv: input.execArgv ?? [],
      args: input.args ?? [],
      envFilePath: input.envFilePath ?? null,
      desiredState: 'stopped',
      autoRestart: input.autoRestart ?? true,
      restartDelayMs: input.restartDelayMs ?? 3000,
      cpuPercent: input.cpuPercent ?? null,
      memorySoftBytes: input.memorySoftBytes ?? null,
      memoryHardBytes: input.memoryHardBytes ?? null,
    };

    buildAppProcessSpec(candidate, {}, { stopTimeoutMs: defaultStopTimeoutMs });

    return db.transaction(() => {
      const created = repositories.apps.create({
        id: appId,
        serverId: input.serverId,
        ownerId: input.ownerId,
        name,
        runtimePath: input.runtimePath,
        entryScript: input.entryScript,
        workingDir: input.workingDir,
        ...(input.execArgv !== undefined ? { execArgv: input.execArgv } : {}),
        ...(input.args !== undefined ? { args: input.args } : {}),
        ...(input.envFilePath !== undefined ? { envFilePath: input.envFilePath } : {}),
        desiredState: 'stopped',
        ...(input.autoRestart !== undefined ? { autoRestart: input.autoRestart } : {}),
        ...(input.restartDelayMs !== undefined ? { restartDelayMs: input.restartDelayMs } : {}),
        ...(input.cpuPercent !== undefined ? { cpuPercent: input.cpuPercent } : {}),
        ...(input.memorySoftBytes !== undefined ? { memorySoftBytes: input.memorySoftBytes } : {}),
        ...(input.memoryHardBytes !== undefined ? { memoryHardBytes: input.memoryHardBytes } : {}),
      });
      writeAuditLog('app.create', created.id, input.actorUserId, {
        serverId: created.serverId,
        ownerId: created.ownerId,
        name: created.name,
      });
      return created;
    });
  };

  const getById = (appId: string): AppRecord => requireApp(appId);

  const list = async (options?: ListAppsServiceOptions): Promise<AppWithStatus[]> => {
    const apps = repositories.apps.list(options);
    const statuses = await processAdapter.list();
    const statusById = new Map<string, ProcessStatus>();
    for (const item of statuses) {
      statusById.set(item.id, item);
    }

    return apps.map((app) => ({
      app,
      processStatus: statusById.get(app.id) ?? createUnregisteredStatus(app.id),
    }));
  };

  const update = (appId: string, input: UpdateAppServiceInput): AppRecord => {
    const existing = requireApp(appId);
    ensureActorExists(input.actorUserId);

    const nextServerId = input.serverId ?? existing.serverId;
    const nextOwnerId = input.ownerId ?? existing.ownerId;
    const nextName = input.name !== undefined ? input.name.trim() : existing.name;

    if (input.serverId !== undefined && input.serverId !== existing.serverId) {
      requireServer(nextServerId);
    }
    if (input.ownerId !== undefined && input.ownerId !== existing.ownerId) {
      requireUser(nextOwnerId);
    }
    if (nextServerId !== existing.serverId || nextName !== existing.name) {
      const conflict = repositories.apps.findByServerAndName(nextServerId, nextName, true);
      if (conflict !== null && conflict.id !== existing.id) {
        throw new AppConflictError(`App "${nextName}" already exists on server "${nextServerId}".`);
      }
    }

    const candidate: AppRecord = {
      ...existing,
      serverId: nextServerId,
      ownerId: nextOwnerId,
      name: nextName,
      runtimePath: input.runtimePath ?? existing.runtimePath,
      entryScript: input.entryScript ?? existing.entryScript,
      workingDir: input.workingDir ?? existing.workingDir,
      execArgv: input.execArgv ?? existing.execArgv,
      args: input.args ?? existing.args,
      envFilePath: input.envFilePath !== undefined ? input.envFilePath : existing.envFilePath,
      autoRestart: input.autoRestart ?? existing.autoRestart,
      restartDelayMs: input.restartDelayMs ?? existing.restartDelayMs,
      cpuPercent: input.cpuPercent !== undefined ? input.cpuPercent : existing.cpuPercent,
      memorySoftBytes:
        input.memorySoftBytes !== undefined ? input.memorySoftBytes : existing.memorySoftBytes,
      memoryHardBytes:
        input.memoryHardBytes !== undefined ? input.memoryHardBytes : existing.memoryHardBytes,
    };

    buildSpecForApp(candidate);

    const updatePayload: UpdateAppInput = {
      ...(input.serverId !== undefined ? { serverId: input.serverId } : {}),
      ...(input.ownerId !== undefined ? { ownerId: input.ownerId } : {}),
      ...(input.name !== undefined ? { name: nextName } : {}),
      ...(input.runtimePath !== undefined ? { runtimePath: input.runtimePath } : {}),
      ...(input.entryScript !== undefined ? { entryScript: input.entryScript } : {}),
      ...(input.workingDir !== undefined ? { workingDir: input.workingDir } : {}),
      ...(input.execArgv !== undefined ? { execArgv: input.execArgv } : {}),
      ...(input.args !== undefined ? { args: input.args } : {}),
      ...(input.envFilePath !== undefined ? { envFilePath: input.envFilePath } : {}),
      ...(input.autoRestart !== undefined ? { autoRestart: input.autoRestart } : {}),
      ...(input.restartDelayMs !== undefined ? { restartDelayMs: input.restartDelayMs } : {}),
      ...(input.cpuPercent !== undefined ? { cpuPercent: input.cpuPercent } : {}),
      ...(input.memorySoftBytes !== undefined ? { memorySoftBytes: input.memorySoftBytes } : {}),
      ...(input.memoryHardBytes !== undefined ? { memoryHardBytes: input.memoryHardBytes } : {}),
    };

    const changedFields = Object.keys(updatePayload);
    if (changedFields.length === 0) {
      return existing;
    }

    return db.transaction(() => {
      const updated = repositories.apps.update(appId, updatePayload);
      if (updated === null) {
        throw new AppNotFoundError(appId);
      }
      writeAuditLog('app.update', updated.id, input.actorUserId, { fields: changedFields });
      return updated;
    });
  };

  const setEnv = (appId: string, input: SetAppEnvInput): AppEnvVarEntry => {
    requireApp(appId);
    ensureActorExists(input.actorUserId);
    assertValidEnvEntry(input.key, input.value);

    const encryptedValue = db.encrypt(input.value);
    return db.transaction(() => {
      const saved = repositories.appEnvVars.upsert({
        appId,
        key: input.key,
        encryptedValue,
        ...(input.isSecret !== undefined ? { isSecret: input.isSecret } : {}),
      });
      writeAuditLog('app.env.set', appId, input.actorUserId, {
        key: saved.key,
        isSecret: saved.isSecret,
      });
      return {
        id: saved.id,
        appId: saved.appId,
        key: saved.key,
        value: input.value,
        isSecret: saved.isSecret,
        createdAt: saved.createdAt,
        updatedAt: saved.updatedAt,
      };
    });
  };

  const deleteEnv = (appId: string, key: string, options?: AppActionOptions): void => {
    requireApp(appId);
    ensureActorExists(options?.actorUserId);

    db.transaction(() => {
      const deleted = repositories.appEnvVars.hardDeleteByAppAndKey(appId, key);
      if (!deleted) {
        throw new EnvVarNotFoundError(appId, key);
      }
      writeAuditLog('app.env.delete', appId, options?.actorUserId, { key });
    });
  };

  const listEnv = (appId: string): AppEnvVarEntry[] => {
    requireApp(appId);
    const rows = repositories.appEnvVars.listByAppId(appId);
    return rows.map((row) => ({
      id: row.id,
      appId: row.appId,
      key: row.key,
      value: db.decrypt(row.encryptedValue),
      isSecret: row.isSecret,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    }));
  };

  const deploy = async (appId: string, options?: DeployAppOptions): Promise<DeploymentRecord> => {
    const app = requireApp(appId);
    const triggeredBy = options?.actorUserId ?? null;
    ensureActorExists(triggeredBy);

    const deployment = repositories.deployments.create({
      appId: app.id,
      triggeredBy,
      status: 'running',
      ref: options?.ref ?? null,
    });

    try {
      const spec = buildSpecForApp(app);
      await processAdapter.apply(spec);

      const currentStatus = await processAdapter.status(app.id);
      const shouldRestart = currentStatus.state === 'running' || currentStatus.state === 'starting';

      if (shouldRestart) {
        await processAdapter.restart(app.id);
      } else {
        await processAdapter.start(app.id);
      }

      return db.transaction(() => {
        repositories.apps.update(app.id, { desiredState: 'running' });
        const finished = repositories.deployments.update(deployment.id, {
          status: 'succeeded',
          finishedAt: nowIso(),
          logSummary: shouldRestart
            ? 'Applied spec and restarted process.'
            : 'Applied spec and started process.',
        });
        writeAuditLog('app.deploy', app.id, triggeredBy, {
          deploymentId: deployment.id,
          status: 'succeeded',
          ref: options?.ref ?? null,
        });
        return finished ?? deployment;
      });
    } catch (error) {
      const message = formatErrorMessage(error);
      db.transaction(() => {
        repositories.deployments.update(deployment.id, {
          status: 'failed',
          finishedAt: nowIso(),
          logSummary: message,
        });
        writeAuditLog('app.deploy', app.id, triggeredBy, {
          deploymentId: deployment.id,
          status: 'failed',
          ref: options?.ref ?? null,
          error: message,
        });
      });
      throw error;
    }
  };

  const start = async (appId: string, options?: AppActionOptions): Promise<ProcessStatus> => {
    const app = requireApp(appId);
    ensureActorExists(options?.actorUserId);

    const spec = buildSpecForApp(app);
    await processAdapter.apply(spec);
    await processAdapter.start(app.id);

    db.transaction(() => {
      repositories.apps.update(app.id, { desiredState: 'running' });
      writeAuditLog('app.start', app.id, options?.actorUserId, {});
    });

    return processAdapter.status(app.id);
  };

  const stop = async (appId: string, options?: StopAppOptions): Promise<ProcessStatus> => {
    const app = requireApp(appId);
    ensureActorExists(options?.actorUserId);

    const timeoutMs = options?.timeoutMs ?? defaultStopTimeoutMs;
    if (!Number.isFinite(timeoutMs) || timeoutMs < 0) {
      throw new AppValidationError('Stop "timeoutMs" must be a non-negative finite number.');
    }

    const statuses = await processAdapter.list();
    const existingStatus = statuses.find((item) => item.id === app.id);

    if (existingStatus === undefined) {
      db.transaction(() => {
        repositories.apps.update(app.id, { desiredState: 'stopped' });
        writeAuditLog('app.stop', app.id, options?.actorUserId, {
          timeoutMs,
          unregistered: true,
        });
      });

      return createUnregisteredStatus(app.id);
    }

    await processAdapter.stop(app.id, timeoutMs);

    db.transaction(() => {
      repositories.apps.update(app.id, { desiredState: 'stopped' });
      writeAuditLog('app.stop', app.id, options?.actorUserId, { timeoutMs });
    });

    return processAdapter.status(app.id);
  };

  const restart = async (appId: string, options?: AppActionOptions): Promise<ProcessStatus> => {
    const app = requireApp(appId);
    ensureActorExists(options?.actorUserId);

    const spec = buildSpecForApp(app);
    await processAdapter.apply(spec);
    await processAdapter.restart(app.id);

    db.transaction(() => {
      repositories.apps.update(app.id, { desiredState: 'running' });
      writeAuditLog('app.restart', app.id, options?.actorUserId, {});
    });

    return processAdapter.status(app.id);
  };

  const remove = async (appId: string, options?: AppActionOptions): Promise<void> => {
    const app = requireApp(appId);
    ensureActorExists(options?.actorUserId);

    await processAdapter.remove(app.id);

    db.transaction(() => {
      const deleted = repositories.apps.hardDelete(app.id);
      if (!deleted) {
        throw new AppNotFoundError(app.id);
      }
      writeAuditLog('app.remove', app.id, options?.actorUserId, {
        serverId: app.serverId,
        name: app.name,
      });
    });
  };

  const status = async (appId: string): Promise<ProcessStatus> => {
    requireApp(appId);
    const statuses = await processAdapter.list();
    return statuses.find((item) => item.id === appId) ?? createUnregisteredStatus(appId);
  };

  const logs = (appId: string, options?: LogOptions): AsyncIterable<LogEntry> => {
    requireApp(appId);
    return processAdapter.logs(appId, options);
  };

  const reconcile = async (): Promise<ReconcileResult> => {
    const localServer = repositories.servers.findLocal();
    if (localServer === null) {
      logger.warn('No local server record found. Skipping app reconciliation.');
      return {
        serverId: null,
        checked: 0,
        started: [],
        skipped: [],
        failed: [],
      };
    }

    const desiredRunningApps = repositories.apps.list({
      serverId: localServer.id,
      desiredState: 'running',
    });

    const started: string[] = [];
    const skipped: string[] = [];
    const failed: ReconcileFailure[] = [];

    const statuses = await processAdapter.list();
    const statusById = new Map<string, ProcessStatus>();
    for (const item of statuses) {
      statusById.set(item.id, item);
    }

    for (const app of desiredRunningApps) {
      try {
        const currentStatus = statusById.get(app.id) ?? createUnregisteredStatus(app.id);
        if (currentStatus.state === 'running' || currentStatus.state === 'starting') {
          skipped.push(app.id);
          continue;
        }

        const spec = buildSpecForApp(app);
        await processAdapter.apply(spec);
        await processAdapter.start(app.id);
        started.push(app.id);
        logger.info(`Reconciled app "${app.name}" (${app.id}): started.`);
        writeAuditLogSafe('app.reconcile.started', app.id, {
          previousState: currentStatus.rawState ?? currentStatus.state,
        });
      } catch (error) {
        const message = formatErrorMessage(error);
        failed.push({ appId: app.id, error: message });
        logger.error(`Failed to reconcile app "${app.name}" (${app.id}): ${message}`, error);
        writeAuditLogSafe('app.reconcile.failed', app.id, { error: message });
      }
    }

    return {
      serverId: localServer.id,
      checked: desiredRunningApps.length,
      started,
      skipped,
      failed,
    };
  };

  return {
    create,
    getById,
    list,
    update,
    setEnv,
    deleteEnv,
    listEnv,
    deploy,
    start,
    stop,
    restart,
    remove,
    status,
    logs,
    reconcile,
  };
};
