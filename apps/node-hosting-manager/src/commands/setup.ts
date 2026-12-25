import { mkdir, writeFile } from 'node:fs/promises';
import { isIP } from 'node:net';
import { styleText } from 'node:util';
import { cancel, confirm, intro, isCancel, outro, text } from '@clack/prompts';
import type { DefaultConfig } from '../core/config.js';
import { printBanner } from '../utils/banner.js';
import { cli } from '../utils/cli.utils.js';

function cancelled(message = 'Setup cancelled.'): never {
  cancel(message);
  process.exit(0);
}

const setup = async (defaultConfig: DefaultConfig, version: string) => {
  cli.clearScreen();
  printBanner({ version });

  intro('NHM (Node Hosting Manager) Setup');

  const host = await text({
    message: 'What host to listen?',
    placeholder: '127.0.0.1',
    defaultValue: '127.0.0.1',
    validate: (value) => {
      const trimmed = (value ?? '').trim();
      if (!trimmed) return 'Host is required.';
      if (trimmed !== 'localhost' && isIP(trimmed) === 0 && !/^[a-zA-Z0-9.-]+$/.test(trimmed)) {
        return 'Enter a valid IP address or hostname.';
      }
      return undefined;
    },
  });
  if (isCancel(host)) return cancelled();

  const port = await text({
    message: 'What port to listen?',
    placeholder: '3000',
    defaultValue: '3000',
    validate: (value) => {
      const trimmed = (value ?? '').trim();
      if (!/^\d+$/.test(trimmed)) return 'Port must be a number.';
      const num = Number(trimmed);
      if (num < 1 || num > 65535) return 'Port must be between 1 and 65535.';
      return undefined;
    },
  });
  if (isCancel(port)) return cancelled();

  const ok = await confirm({ message: 'Continue?' });
  if (isCancel(ok) || !ok) return cancelled('Stopped.');

  await mkdir(defaultConfig.configDirPath, { recursive: true, mode: 0o700 });
  await writeFile(
    defaultConfig.configFilePath,
    JSON.stringify({ host: host.trim(), port: Number(port.trim()) }, null, 2),
    { mode: 0o600 },
  );

  const command =
    process.env['NODE_ENV'] === 'development'
      ? `Press ${styleText('bold', styleText('yellow', 'CTRL+C'))} and run \`${styleText('gray', 'bun dev:serve')}\``
      : `Run \`${styleText('gray', 'nhm serve')}\``;

  outro(`You're all set!\n\n${command} to start the server.`);
};

export default setup;
