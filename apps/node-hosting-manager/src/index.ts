#!/usr/bin/env node

import { Command } from 'commander';
import pkg from '../package.json' with { type: 'json' };
import serve from './commands/serve.js';
import { existsSync } from 'fs';
import setup from './commands/setup.js';
import service, { type ServiceAction } from './commands/service.js';
import { createConfig, defaultConfig } from './core/config.js';
import { join } from 'path';
import { runWindowsSupervisorWorker } from './process/adapters/index.js';

const publicDir = join(import.meta.dirname, '..', 'public');

(async () => {
  try {
    const program = new Command();

    program
      .name('nhm')
      .description(
        'NHM (Node Hosting Manager) A self-hosted Node.js web hosting control panel for managing servers, domains, websites, and user accounts.',
      )
      .version(pkg.version, '-v, --version', 'Display the current version')
      .helpOption('-h, --help', 'Display help for command');

    program
      .command('serve')
      .description('Start the Node Hosting Manager server')
      .action(async () => {
        const config = await createConfig();

        if (!existsSync(config.configFilePath)) {
          console.error('Please run `nhm setup` first to configure host, port, etc.');

          process.exit(1);
        }

        await serve(config, publicDir);
      });

    program
      .command('setup')
      .description('Setup NHM')
      .action(async () => {
        await setup(defaultConfig, pkg.version);
      });

    program
      .command('service')
      .description('Manage NHM service persistence (boot/daemon for nhm serve)')
      .requiredOption('--action <install|uninstall|status>', 'Service action')
      .option('--config-dir <dir>', 'NHM configuration directory')
      .action(async (options: { action: string; configDir?: string }) => {
        await service({
          action: options.action as ServiceAction,
          configDir: options.configDir,
        });
      });

    program
      .command('__windows-supervisor', { hidden: true })
      .description('Internal detached supervisor worker for Windows production mode')
      .requiredOption('--config-dir <dir>', 'NHM configuration directory')
      .action(async (options: { configDir: string }) => {
        await runWindowsSupervisorWorker({ configDirPath: options.configDir });
      });

    await program.parseAsync();
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  }
})();
