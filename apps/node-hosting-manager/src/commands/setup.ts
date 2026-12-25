import { intro, outro, text, confirm, isCancel, cancel } from '@clack/prompts';
import type { DefaultConfig } from '../core/config.js';
import { writeFile } from 'node:fs/promises';
import { mkdir } from 'node:fs/promises';

function cancelled() {
  cancel('Setup cancelled.');
  process.exit(0);
}

const setup = async (defaultConfig: DefaultConfig) => {
  console.clear();

  intro('NHM (Node Hosting Manager Setup)');

  const host = await text({
    message: 'What host to listen?',
    placeholder: '127.0.0.1',
    defaultValue: '127.0.0.1',
  });

  if (isCancel(host)) return cancelled();

  const port = await text({
    message: 'What port to listen?',
    placeholder: '8000',
    defaultValue: '8000',
  });

  if (isCancel(port)) return cancelled();

  const ok = await confirm({ message: 'Continue?' });

  await mkdir(defaultConfig.configDirPath, { recursive: true });
  await writeFile(
    defaultConfig.configFilePath,
    JSON.stringify({ host, port: parseInt(port, 10) }, null, 2),
  );

  let message = '';

  if (process.env['NODE_ENV'] === 'development') {
    message = "You're all set!\n\n Press CTRL+C run `bun dev:serve` to start the server.";
  } else {
    message = "You're all set!\n\n run `nhm serve` to start the server.";
  }

  outro(ok ? message : 'Stopped.');

  process.exit(0);
};

export default setup;
