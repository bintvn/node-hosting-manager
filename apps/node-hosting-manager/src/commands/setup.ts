import { isIP } from 'node:net';
import { styleText } from 'node:util';
import { cancel, confirm, intro, isCancel, outro, password, text } from '@clack/prompts';
import { ConfigNotFoundError, loadConfig, type ConfigJson, type DefaultConfig } from '../core/config.js';
import type { Repositories } from '../core/db/repositories/index.js';
import { finalizeSetup, openSetupDatabase, type SetupAdminInput } from '../core/setup.js';
import { printBanner } from '../utils/banner.js';
import { cli } from '../utils/cli.utils.js';

function cancelled(message = 'Setup cancelled.'): never {
  cancel(message);
  process.exit(0);
}

const promptAdmin = async (repositories: Repositories): Promise<SetupAdminInput> => {
  let username = '';
  while (true) {
    const input = await text({
      message: 'Admin username',
      validate: (value) => {
        const trimmed = (value ?? '').trim();
        if (trimmed.length < 3) return 'Username must be at least 3 characters.';
        if (trimmed.length > 64) return 'Username must be at most 64 characters.';
        if (!/^[a-zA-Z0-9._-]+$/.test(trimmed)) {
          return 'Username may contain only letters, numbers, dots, underscores, and hyphens.';
        }
        return undefined;
      },
    });
    if (isCancel(input)) return cancelled();
    username = input.trim();
    if (repositories.users.findByUsername(username) !== null) {
      cancel('Username already exists. Try again.');
      continue;
    }
    break;
  }

  let email = '';
  while (true) {
    const input = await text({
      message: 'Admin email',
      validate: (value) => {
        const trimmed = (value ?? '').trim();
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) return 'Enter a valid email address.';
        return undefined;
      },
    });
    if (isCancel(input)) return cancelled();
    email = input.trim().toLowerCase();
    if (repositories.users.findByEmail(email) !== null) {
      cancel('Email already exists. Try again.');
      continue;
    }
    break;
  }

  while (true) {
    const passwordInput = await password({
      message: 'Admin password (min 12 characters)',
      validate: (value) => {
        const candidate = value ?? '';
        if (candidate.length < 12) return 'Password must be at least 12 characters.';
        if (candidate.length > 128) return 'Password must be at most 128 characters.';
        return undefined;
      },
    });
    if (isCancel(passwordInput)) return cancelled();

    const confirmPassword = await password({ message: 'Confirm admin password' });
    if (isCancel(confirmPassword)) return cancelled();

    if (passwordInput !== confirmPassword) {
      cancel('Passwords do not match. Try again.');
      continue;
    }

    return { username, email, password: passwordInput };
  }
};

const setup = async (defaultConfig: DefaultConfig, version: string) => {
  cli.clearScreen();
  printBanner({ version });

  intro('NHM (Node Hosting Manager) Setup');

  let existingConfig: ConfigJson | null = null;
  try {
    existingConfig = await loadConfig();
  } catch (error) {
    if (!(error instanceof ConfigNotFoundError)) throw error;
  }

  const host = await text({
    message: 'What host to listen?',
    placeholder: '127.0.0.1',
    defaultValue: existingConfig?.host ?? '127.0.0.1',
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
    defaultValue: String(existingConfig?.port ?? 3000),
    validate: (value) => {
      const trimmed = (value ?? '').trim();
      if (!/^\d+$/.test(trimmed)) return 'Port must be a number.';
      const num = Number(trimmed);
      if (num < 1 || num > 65535) return 'Port must be between 1 and 65535.';
      return undefined;
    },
  });
  if (isCancel(port)) return cancelled();

  const ok = await confirm({
    message: existingConfig === null ? 'Continue?' : 'Update configuration and continue?',
  });
  if (isCancel(ok) || !ok) return cancelled('Stopped.');

  const repositories = await openSetupDatabase(defaultConfig);
  const admins = repositories.users.list({ role: 'admin' });
  const admin = admins.length === 0 ? await promptAdmin(repositories) : undefined;

  const result = await finalizeSetup(
    defaultConfig,
    host.trim(),
    Number(port.trim()),
    admin,
    repositories,
  );

  const command =
    process.env['NODE_ENV'] === 'development'
      ? `Press ${styleText('bold', styleText('yellow', 'CTRL+C'))} and run \`${styleText('gray', 'bun dev:serve')}\``
      : `Run \`${styleText('gray', 'nhm serve')}\``;

  outro(
    result.createdAdmin
      ? `You're all set! Admin user created.\n\n${command} to start the server.`
      : `Configuration updated. Admin user already existed and was not changed.\n\n${command} to start the server.`,
  );
};

export default setup;