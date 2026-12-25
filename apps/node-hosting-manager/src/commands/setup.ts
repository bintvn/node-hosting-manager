import { intro, outro, text, confirm, isCancel, cancel } from '@clack/prompts';
import type { Config } from '../core/config.js';
import { writeFile } from 'node:fs/promises';
import { mkdir } from 'node:fs/promises';

function cancelled() {
  cancel('Setup cancelled.');
  process.exit(0);
}

const setup = async (config: Config) => {
  console.clear();

  intro('Node Hosting Manager Setup');

  const host = await text({
    message: 'What host to listen?',
    placeholder: 'localhost or 127.0.0.1',
    defaultValue: '127.0.0.1',
    validate(value) {
      if (!value) return 'Host is required!';
    },
  });

  if (isCancel(host)) return cancelled();

  const port = await text({
    message: 'What port to listen?',
    placeholder: '8000',
    defaultValue: '8000',
    validate(value) {
      if (!value) return 'Host is required!';
    },
  });

  if (isCancel(port)) return cancelled();

  const ok = await confirm({ message: 'Continue?' });

  await mkdir(config.configDirPath, { recursive: true });
  await writeFile(config.configFilePath, JSON.stringify({ host, port }, null, 2));

  outro(ok ? "You're all set!\n\n run `nhm serve` to start the server." : 'Stopped.');

  process.exit(0);
};

export default setup;
