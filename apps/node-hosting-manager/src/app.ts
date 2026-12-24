import { Minahasa } from 'minahasa';
import type { Config } from './config.js';
import { join } from 'node:path';
import router from './router.js';

const createApp = (config: Config) => {
  const app = new Minahasa({
    host: config.host,
    port: config.port,
  });

  app.serveDir('/', join(import.meta.dirname, '..', 'public', 'dashboard'));
  app.serveDir('/client', join(import.meta.dirname, '..', 'public', 'client'));

  app.router.add(router, '/api');

  app.on('ready', (port) => {
    console.log(`Node Hosting Manager is Listening on http://${config.host}:${port}`);
  });

  app.on('shutdown', () => {});

  return app;
};

export default createApp;
