#!/usr/bin/env node

import { Command } from 'commander';
import pkg from '../package.json' with { type: 'json' };
import serve from './commands/serve.js';
import { createConfig } from './core/config.js';
import { existsSync } from 'fs';
import setup from './commands/setup.js';

(async () => {
  try {
    const config = await createConfig();
    const program = new Command();

    program
      .name('nhm')
      .description(
        'A self-hosted Node.js web hosting control panel for managing servers, domains, websites, and user accounts.',
      )
      .version(pkg.version, '-v, --version', 'Display the current version')
      .helpOption('-h, --help', 'Display help for command');

    program
      .command('serve')
      .description('Start the Node Hosting Manager server')
      .action(async () => {
        if (!existsSync(config.configFilePath)) {
          console.error('Please run `nhm setup` first to configure host, port, etc.');

          process.exit(0);
        }

        await serve(config);
      });

    program
      .command('setup')
      .description('Setup NHM')
      .action(async () => {
        await setup(config);
      });

    await program.parseAsync();
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  }
})();
