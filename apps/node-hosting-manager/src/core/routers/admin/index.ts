import type { Router } from 'minahasa';
import type { ApiDependencies } from '../../api/context.js';
import { createAdminApiKeysRouter } from './api-keys.router.js';
import { createAdminAppsRouter } from './apps.router.js';
import { createAdminAuditLogsRouter } from './audit-logs.router.js';
import { createAdminDeploymentsRouter } from './deployments.router.js';
import { createAdminDomainsRouter } from './domains.router.js';
import { createAdminIndexRouter } from './index.router.js';
import { createAdminServersRouter } from './servers.router.js';
import { createAdminUsersRouter } from './users.router.js';

export const createAdminRouters = (deps: ApiDependencies): Record<string, Router> => ({
  '/': createAdminIndexRouter(deps),
  '/servers': createAdminServersRouter(deps),
  '/users': createAdminUsersRouter(deps),
  '/apps': createAdminAppsRouter(deps),
  '/domains': createAdminDomainsRouter(deps),
  '/api-keys': createAdminApiKeysRouter(deps),
  '/deployments': createAdminDeploymentsRouter(deps),
  '/audit-logs': createAdminAuditLogsRouter(deps),
});
