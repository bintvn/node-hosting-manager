import createApp from '../core/app.js';
import type { Config } from '../core/config.js';
import db from '../core/db/index.js';
import { createRepositories } from '../core/db/repositories/index.js';
import { createAppService } from '../core/services/index.js';
import { createProcessAdapter } from '../process/resolve.js';

const serve = async (config: Config, publicDir: string) => {
  await db.initialize();
  const repositories = createRepositories(db.getConnection());

  const localServer = repositories.servers.findLocal();
  const admins = repositories.users.list({ role: 'admin' });
  if (localServer === null || admins.length === 0) {
    console.error('Database belum ada server lokal dan/atau user admin. Jalankan `nhm setup` terlebih dahulu.');
    process.exit(1);
  }

  const processAdapter = createProcessAdapter({ configDirPath: config.configDirPath });
  const appService = createAppService({
    db,
    repositories,
    processAdapter,
    defaultStopTimeoutMs: config.shutdownTimeout,
  });
  const app = createApp(config, db, publicDir);

  let isShuttingDown = false;

  const shutdown = async (signal: NodeJS.Signals) => {
    if (isShuttingDown) return;
    isShuttingDown = true;

    const forceTimer = setTimeout(() => {
      console.error(`Shutdown timed out after ${config.shutdownTimeout}ms. Forcing exit.`);
      process.exit(1);
    }, config.shutdownTimeout);

    forceTimer.unref();

    let exitCode = 0;

    try {
      console.log(`\nReceived ${signal}. Shutting down...`);
      await app.shutdown();
      await processAdapter.dispose();
      console.log('Closing database...');
      await db.destroy();
      console.log('Closing database... Done');
    } catch (error) {
      exitCode = 1;
      console.error('Error during shutdown:', error);
    } finally {
      clearTimeout(forceTimer);
      process.exit(exitCode);
    }
  };

  process.on('SIGINT', () => {
    void shutdown('SIGINT');
  });
  process.on('SIGTERM', () => {
    void shutdown('SIGTERM');
  });

  try {
    await appService.reconcile();
    await app.listen();
  } catch (error) {
    try {
      await processAdapter.dispose();
    } catch (disposeError) {
      console.error('Error disposing process adapter:', disposeError);
    }
    await db.destroy();
    throw error;
  }
};

export default serve;
