import { createHash } from 'node:crypto';
import { chmod, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { runCommand } from '../process/utils/exec.js';

const ENTRY_SCRIPT = join(import.meta.dirname, '..', 'index.js');

const quote = (value: string): string => {
  if (value.includes('"') || value.includes('\r') || value.includes('\n')) {
    throw new Error('Service command line path/argument must not contain quotes or newlines.');
  }
  return `"${value}"`;
};

const getWindowsTaskName = (configDirPath: string): string => {
  const normalized = resolve(configDirPath).toLowerCase();
  const hash = createHash('sha256').update(normalized).digest('hex').slice(0, 10);
  return `NHM-Daemon-${hash}`;
};

const buildWindowsServeCommand = (configDirPath: string): string => {
  return `cmd /c ${quote(`set NHM_CONFIG_DIR=${configDirPath} && ${quote(process.execPath)} ${quote(ENTRY_SCRIPT)} serve`)}`;
};

export const installWindowsService = async (configDirPath: string): Promise<void> => {
  const taskName = getWindowsTaskName(configDirPath);
  const taskRun = buildWindowsServeCommand(configDirPath);
  const args = ['/Create', '/TN', taskName, '/SC', 'ONSTART', '/TR', taskRun, '/F', '/RL', 'HIGHEST'];
  await runCommand('schtasks', args);
};

export const uninstallWindowsService = async (configDirPath: string): Promise<void> => {
  const taskName = getWindowsTaskName(configDirPath);
  await runCommand('schtasks', ['/Delete', '/TN', taskName, '/F']).catch(() => undefined);
};

export const isWindowsServiceInstalled = async (configDirPath: string): Promise<boolean> => {
  const taskName = getWindowsTaskName(configDirPath);
  try {
    await runCommand('schtasks', ['/Query', '/TN', taskName]);
    return true;
  } catch {
    return false;
  }
};

const getSystemdUnitPath = (): string => '/etc/systemd/system/nhm.service';

const renderSystemdUnit = (configDirPath: string): string => {
  return [
    '[Unit]',
    'Description=NHM (Node Hosting Manager)',
    'After=network.target',
    '',
    '[Service]',
    'Type=simple',
    `ExecStart=${quote(process.execPath)} ${quote(ENTRY_SCRIPT)} serve`,
    'Restart=on-failure',
    'RestartSec=5',
    `Environment=NHM_CONFIG_DIR=${configDirPath}`,
    'WorkingDirectory=' + quote(join(ENTRY_SCRIPT, '..')),
    '',
    '[Install]',
    'WantedBy=multi-user.target',
    '',
  ].join('\n');
};

export const installLinuxService = async (configDirPath: string): Promise<void> => {
  const unitPath = getSystemdUnitPath();
  await mkdir('/etc/systemd/system', { recursive: true });
  await writeFile(unitPath, renderSystemdUnit(configDirPath), { mode: 0o644 });
  await chmod(unitPath, 0o644);
  await runCommand('systemctl', ['daemon-reload']);
  await runCommand('systemctl', ['enable', '--now', 'nhm.service']);
};

export const uninstallLinuxService = async (_configDirPath: string): Promise<void> => {
  await runCommand('systemctl', ['stop', 'nhm.service']).catch(() => undefined);
  await runCommand('systemctl', ['disable', 'nhm.service']).catch(() => undefined);
  try {
    await readFile(getSystemdUnitPath());
    await runCommand('rm', [getSystemdUnitPath()]);
  } catch {
    // unit file already absent
  }
  await runCommand('systemctl', ['daemon-reload']).catch(() => undefined);
};

export const isLinuxServiceInstalled = async (): Promise<boolean> => {
  try {
    await readFile(getSystemdUnitPath());
    return true;
  } catch {
    return false;
  }
};

export type ServiceAction = 'install' | 'uninstall' | 'status';

export type ServiceOptions = {
  readonly configDirPath: string;
};

export const installService = async (options: ServiceOptions): Promise<void> => {
  if (process.platform === 'win32') {
    await installWindowsService(options.configDirPath);
  } else {
    await installLinuxService(options.configDirPath);
  }
};

export const uninstallService = async (options: ServiceOptions): Promise<void> => {
  if (process.platform === 'win32') {
    await uninstallWindowsService(options.configDirPath);
  } else {
    await uninstallLinuxService(options.configDirPath);
  }
};

export const isServiceInstalled = async (options: ServiceOptions): Promise<boolean> => {
  if (process.platform === 'win32') {
    return isWindowsServiceInstalled(options.configDirPath);
  }
  return isLinuxServiceInstalled();
};

export const renderSystemdUnitContent = (configDirPath: string): string => {
  return renderSystemdUnit(configDirPath);
};