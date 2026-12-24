import { join } from 'path';
import os from 'node:os';
import { readFile } from 'node:fs/promises';

type Config = Awaited<ReturnType<typeof createConfig>>;
type ConfigJson = {
  host: string;
  port: number;
};

const userHomeDir = os.homedir();
const configDirPath = join(userHomeDir, '.nhm');
const configFilePath = join(configDirPath, 'config.json');

const createConfig = async () => {
  const config = await loadConfig();

  return {
    ...config,
    userHomeDir,
    configDirPath,
    configFilePath,
  };
};

const loadConfig = async (): Promise<ConfigJson> => {
  try {
    const configString = await readFile(configFilePath, 'utf-8');
    const configObject = JSON.parse(configString);

    return configObject as ConfigJson;
  } catch (error) {
    throw error;
  }
};

export { type Config, createConfig, loadConfig };
