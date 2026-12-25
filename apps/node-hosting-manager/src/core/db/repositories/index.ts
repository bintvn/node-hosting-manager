import type { DatabaseSync } from 'node:sqlite';
import {
  createAppEnvVarsRepository,
  type AppEnvVarsRepository,
  type CreateAppEnvVarInput,
  type ListAppEnvVarsOptions,
  type UpdateAppEnvVarInput,
} from './app-env-vars.js';
import {
  createApiKeysRepository,
  type ApiKeysRepository,
  type CreateApiKeyInput,
  type ListApiKeysOptions,
  type UpdateApiKeyInput,
} from './api-keys.js';
import {
  createAppsRepository,
  type AppsRepository,
  type CreateAppInput,
  type ListAppsOptions,
  type UpdateAppInput,
} from './apps.js';
import {
  createAuditLogsRepository,
  type AuditLogsRepository,
  type CreateAuditLogInput,
  type ListAuditLogsOptions,
} from './audit-logs.js';
import {
  createDeploymentsRepository,
  type CreateDeploymentInput,
  type DeploymentsRepository,
  type ListDeploymentsOptions,
  type UpdateDeploymentInput,
} from './deployments.js';
import {
  createDomainsRepository,
  type CreateDomainInput,
  type DomainsRepository,
  type ListDomainsOptions,
  type UpdateDomainInput,
} from './domains.js';
import {
  createServersRepository,
  type CreateServerInput,
  type ListServersOptions,
  type ServersRepository,
  type UpdateServerInput,
} from './servers.js';
import {
  createSessionsRepository,
  type CreateSessionInput,
  type ListSessionsOptions,
  type SessionsRepository,
} from './sessions.js';
import {
  createUsersRepository,
  type CreateUserInput,
  type ListUsersOptions,
  type UpdateUserInput,
  type UsersRepository,
} from './users.js';

export type Repositories = {
  servers: ServersRepository;
  users: UsersRepository;
  sessions: SessionsRepository;
  apiKeys: ApiKeysRepository;
  apps: AppsRepository;
  domains: DomainsRepository;
  appEnvVars: AppEnvVarsRepository;
  deployments: DeploymentsRepository;
  auditLogs: AuditLogsRepository;
};

export const createRepositories = (database: DatabaseSync): Repositories => ({
  servers: createServersRepository(database),
  users: createUsersRepository(database),
  sessions: createSessionsRepository(database),
  apiKeys: createApiKeysRepository(database),
  apps: createAppsRepository(database),
  domains: createDomainsRepository(database),
  appEnvVars: createAppEnvVarsRepository(database),
  deployments: createDeploymentsRepository(database),
  auditLogs: createAuditLogsRepository(database),
});

export {
  createServersRepository,
  createUsersRepository,
  createSessionsRepository,
  createApiKeysRepository,
  createAppsRepository,
  createDomainsRepository,
  createAppEnvVarsRepository,
  createDeploymentsRepository,
  createAuditLogsRepository,
  type ServersRepository,
  type CreateServerInput,
  type UpdateServerInput,
  type ListServersOptions,
  type UsersRepository,
  type CreateUserInput,
  type UpdateUserInput,
  type ListUsersOptions,
  type SessionsRepository,
  type CreateSessionInput,
  type ListSessionsOptions,
  type ApiKeysRepository,
  type CreateApiKeyInput,
  type UpdateApiKeyInput,
  type ListApiKeysOptions,
  type AppsRepository,
  type CreateAppInput,
  type UpdateAppInput,
  type ListAppsOptions,
  type DomainsRepository,
  type CreateDomainInput,
  type UpdateDomainInput,
  type ListDomainsOptions,
  type AppEnvVarsRepository,
  type CreateAppEnvVarInput,
  type UpdateAppEnvVarInput,
  type ListAppEnvVarsOptions,
  type DeploymentsRepository,
  type CreateDeploymentInput,
  type UpdateDeploymentInput,
  type ListDeploymentsOptions,
  type AuditLogsRepository,
  type CreateAuditLogInput,
  type ListAuditLogsOptions,
};
