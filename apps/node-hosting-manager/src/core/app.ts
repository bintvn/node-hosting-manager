import { Minahasa } from 'minahasa';
import type { Config } from './config.js';
import { join } from 'node:path';
import type { DB } from './db/index.js';
import { adminRouter, clientRouter } from './routers/index.js';

const createApp = (config: Config, _db: DB, publicDir: string) => {
  const app = new Minahasa({
    host: config.host,
    port: config.port,
  });

  app.router.add(adminRouter, '/api/admin');
  app.router.add(clientRouter, '/api/client');
  app.serveDir('/client', join(publicDir, 'client'));
  app.serveDir('/', join(publicDir, 'dashboard'));

  app.on('ready', (port) => {
    console.log(`Node Hosting Manager is Listening on http://${config.host}:${port}`);
  });

  return app;
};

export default createApp;
