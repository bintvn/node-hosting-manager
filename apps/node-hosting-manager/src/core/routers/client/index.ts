import type { Router } from 'minahasa';
import type { ApiDependencies } from '../../api/context.js';
import { createClientApiKeysRouter } from './api-keys.router.js';
import { createClientAppsRouter } from './apps.router.js';
import { createClientDeploymentsRouter } from './deployments.router.js';
import { createClientDomainsRouter } from './domains.router.js';
import { createClientIndexRouter } from './index.router.js';

export const createClientRouters = (deps: ApiDependencies): Record<string, Router> => ({
  '/': createClientIndexRouter(deps),
  '/apps': createClientAppsRouter(deps),
  '/domains': createClientDomainsRouter(deps),
  '/api-keys': createClientApiKeysRouter(deps),
  '/deployments': createClientDeploymentsRouter(deps),
});
