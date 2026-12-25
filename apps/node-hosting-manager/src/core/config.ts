import { join } from 'path';
import os from 'node:os';
import { readFile } from 'node:fs/promises';

type Config = Awaited<ReturnType<typeof createConfig>>;
type DefaultConfig = {
  userHomeDir: string;
  configDirPath: string;
  configFilePath: string;
};
type ConfigJson = {
  host: string;
  port: number;
};

const userHomeDir = os.homedir();
const configDirPath = join(userHomeDir, '.nhm');
const configFilePath = join(configDirPath, 'config.json');

const defaultConfig: DefaultConfig = {
  userHomeDir,
  configDirPath,
  configFilePath,
};

const createConfig = async () => {
  const config = await loadConfig();

  return {
    ...config,
    ...defaultConfig,
  };
};

const loadConfig = async (): Promise<ConfigJson> => {
  try {
    const configString = await readFile(configFilePath, 'utf-8');
    const configObject = JSON.parse(configString);

    return configObject as ConfigJson;
  } catch (error) {
    if (error instanceof Error) {
      if (error.message.includes('ENOENT: no such file or directory'))
        throw new ConfigNotFoundError(
          `Config file "${configFilePath}" is not found.\n` +
            'Please run the setup `nhm setup` to configure your server.',
        );
    }

    throw error;
  }
};

export class ConfigNotFoundError extends Error {}

export { type Config, type DefaultConfig, createConfig, loadConfig, defaultConfig };
