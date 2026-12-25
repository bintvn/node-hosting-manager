import { join } from 'node:path';
import { Minahasa, Router } from 'minahasa';
import { createProcessAdapter } from '../process/resolve.js';
import { createAuthMiddlewares } from './api/auth.js';
import type { ApiDependencies } from './api/context.js';
import type { Config } from './config.js';
import type { DB } from './db/index.js';
import { createRepositories } from './db/repositories/index.js';
import { createAdminRouters, createAuthRouter, createClientRouters } from './routers/index.js';
import { createAppService } from './services/index.js';

const createApp = (config: Config, db: DB, publicDir: string) => {
  const repositories = createRepositories(db.getConnection());
  const processAdapter = createProcessAdapter({
    configDirPath: config.configDirPath,
  });
  const appService = createAppService({
    db,
    repositories,
    processAdapter,
    defaultStopTimeoutMs: config.shutdownTimeout,
  });

  const deps: ApiDependencies = {
    db,
    repositories,
    appService,
    processAdapter,
    config,
  };

  const { requireAuth, requireRole } = createAuthMiddlewares(repositories);

  const app = new Minahasa({
    host: config.host,
    port: config.port,
    openapi: {
      endpoint: '/docs/openapi.json',
      includeUndocumented: false,
      info: { title: 'NHM API Reference', version: '0.0.0' },
      servers: [{ url: '/' }],
    },
  });

  app.router.add(createAuthRouter(deps, requireAuth), '/api/auth');

  const adminAuthRouter = new Router();
  adminAuthRouter.use(requireAuth, requireRole('admin'));
  app.router.add(adminAuthRouter, '/api/admin');

  const adminRouters = createAdminRouters(deps);
  for (const [path, router] of Object.entries(adminRouters)) {
    const mountPath = path === '/' ? '/api/admin' : `/api/admin${path}`;
    app.router.add(router, mountPath);
  }

  const clientAuthRouter = new Router();
  clientAuthRouter.use(requireAuth, requireRole('user'));
  app.router.add(clientAuthRouter, '/api/client');

  const clientRouters = createClientRouters(deps);
  for (const [path, router] of Object.entries(clientRouters)) {
    const mountPath = path === '/' ? '/api/client' : `/api/client${path}`;
    app.router.add(router, mountPath);
  }

  app.serveDir('/client', join(publicDir, 'client'));
  app.serveDir('/', join(publicDir, 'dashboard'));

  app.on('ready', (port) => {
    console.log(`Node Hosting Manager is Listening on http://${config.host}:${port}`);
  });

  return app;
};

export default createApp;
