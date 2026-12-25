import os from 'node:os';
import { join } from 'node:path';
import { readFile } from 'node:fs/promises';

type Config = Awaited<ReturnType<typeof createConfig>>;
type DefaultConfig = {
  userHomeDir: string;
  configDirPath: string;
  configFilePath: string;
  shutdownTimeout: number;
};
type ConfigJson = {
  host: string;
  port: number;
};

export class ConfigNotFoundError extends Error {
  override readonly name = 'ConfigNotFoundError';
}

export class ConfigInvalidError extends Error {
  override readonly name = 'ConfigInvalidError';
}

const hasErrnoCode = (error: unknown, code: string): boolean =>
  typeof error === 'object' && error !== null && 'code' in error && error.code === code;

const isValidPort = (port: unknown): port is number =>
  typeof port === 'number' && Number.isInteger(port) && port >= 1 && port <= 65535;

const parseConfigJson = (raw: unknown): ConfigJson => {
  if (typeof raw !== 'object' || raw === null) {
    throw new ConfigInvalidError('Config file must contain a JSON object.');
  }

  const host = 'host' in raw ? raw.host : undefined;
  const port = 'port' in raw ? raw.port : undefined;

  if (typeof host !== 'string' || host.trim().length === 0) {
    throw new ConfigInvalidError('Config "host" must be a non-empty string.');
  }

  if (!isValidPort(port)) {
    throw new ConfigInvalidError('Config "port" must be an integer between 1 and 65535.');
  }

  return { host: host.trim(), port };
};

const userHomeDir = os.homedir();
const configDirPath = process.env['NHM_CONFIG_DIR']?.trim() || join(userHomeDir, '.nhm');
const configFilePath = join(configDirPath, 'config.json');

const defaultConfig: DefaultConfig = {
  userHomeDir,
  configDirPath,
  configFilePath,
  shutdownTimeout: 10000,
};

const loadConfig = async (): Promise<ConfigJson> => {
  try {
    const configString = await readFile(configFilePath, 'utf-8');
    const parsed: unknown = JSON.parse(configString);
    return parseConfigJson(parsed);
  } catch (error) {
    if (hasErrnoCode(error, 'ENOENT')) {
      throw new ConfigNotFoundError(
        `Config file "${configFilePath}" is not found.\n` +
          'Please run `nhm setup` first to configure your server.',
      );
    }

    if (error instanceof SyntaxError) {
      throw new ConfigInvalidError(`Config file "${configFilePath}" contains invalid JSON.`);
    }

    throw error;
  }
};

const createConfig = async () => {
  const config = await loadConfig();
  return {
    ...config,
    ...defaultConfig,
  };
};

export {
  type Config,
  type DefaultConfig,
  type ConfigJson,
  createConfig,
  loadConfig,
  defaultConfig,
};
