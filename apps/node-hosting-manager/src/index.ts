#!/usr/bin/env node

import { Command } from 'commander';
import pkg from '../package.json' with { type: 'json' };
import serve from './commands/serve.js';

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
    await serve();
  });

try {
  await program.parseAsync();
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
}
