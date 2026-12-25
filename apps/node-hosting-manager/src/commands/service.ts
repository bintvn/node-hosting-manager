import { defaultConfig } from '../core/config.js';
import {
  installService,
  isServiceInstalled,
  uninstallService,
  type ServiceAction,
  type ServiceOptions,
} from '../core/service.js';

const service = async (options: {
  action: ServiceAction;
  configDir?: string | undefined;
}): Promise<void> => {
  const configDirPath = options.configDir ?? defaultConfig.configDirPath;
  const serviceOptions: ServiceOptions = { configDirPath };

  const installed = await isServiceInstalled(serviceOptions);

  if (options.action === 'status') {
    if (installed) {
      console.log(`NHM service is installed for config dir "${configDirPath}".`);
      process.exit(0);
    }
    console.log(`NHM service is not installed for config dir "${configDirPath}".`);
    process.exit(1);
  }

  if (options.action === 'install') {
    if (installed) {
      console.log(`NHM service is already installed for config dir "${configDirPath}".`);
      return;
    }
    await installService(serviceOptions);
    console.log(`NHM service installed for config dir "${configDirPath}".`);
    return;
  }

  if (options.action === 'uninstall') {
    if (!installed) {
      console.log(`NHM service is not installed for config dir "${configDirPath}".`);
      return;
    }
    await uninstallService(serviceOptions);
    console.log(`NHM service uninstalled for config dir "${configDirPath}".`);
    return;
  }
};

export default service;

export type { ServiceAction, ServiceOptions } from '../core/service.js';