import createApp from '../core/app.js';
import type { Config } from '../core/config.js';
import db from '../core/db/index.js';
import { createProcessAdapter } from '../process/resolve.js';

const serve = async (config: Config, publicDir: string) => {
  await db.initialize();
  const processAdapter = createProcessAdapter({ configDirPath: config.configDirPath });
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
    await app.listen();
  } catch (error) {
    await db.destroy();
    throw error;
  }
};

export default serve;
