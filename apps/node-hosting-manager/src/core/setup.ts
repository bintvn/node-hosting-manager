import { chmod, mkdir, writeFile } from 'node:fs/promises';
import os from 'node:os';
import { hashPassword } from './db/crypto.js';
import db from './db/index.js';
import { createRepositories, type Repositories } from './db/repositories/index.js';
import type { DefaultConfig } from './config.js';
import type { ServerRecord, UserRecord } from './db/types.js';

export type SetupAdminInput = {
  readonly username: string;
  readonly email: string;
  readonly password: string;
};

export type SetupResult = {
  readonly createdAdmin: boolean;
  readonly localServerId: string;
};

const detectPlatform = (): ServerRecord['platform'] => {
  if (process.platform === 'win32') return 'windows';
  if (process.platform === 'darwin') return 'darwin';
  return 'linux';
};

export const openSetupDatabase = async (config: DefaultConfig): Promise<Repositories> => {
  await db.initialize({ configDirPath: config.configDirPath });
  return createRepositories(db.getConnection());
};

export const ensureLocalServer = (repositories: Repositories): ServerRecord => {
  const existing = repositories.servers.findLocal();
  if (existing !== null) return existing;

  const hostname = os.hostname().trim().toLowerCase() || 'localhost';

  return repositories.servers.create({
    name: 'Local',
    hostname,
    host: '127.0.0.1',
    platform: detectPlatform(),
    arch: os.arch(),
    isLocal: true,
    status: 'online',
  });
};

export const createAdmin = async (
  repositories: Repositories,
  input: SetupAdminInput,
): Promise<UserRecord> => {
  if (repositories.users.findByUsername(input.username) !== null) {
    throw new Error(`Username "${input.username}" already exists.`);
  }

  if (repositories.users.findByEmail(input.email) !== null) {
    throw new Error(`Email "${input.email}" already exists.`);
  }

  const passwordHash = await hashPassword(input.password);

  return repositories.users.create({
    username: input.username,
    email: input.email,
    passwordHash,
    role: 'admin',
  });
};

export const writeConfig = async (
  config: DefaultConfig,
  host: string,
  port: number,
): Promise<void> => {
  await mkdir(config.configDirPath, { recursive: true, mode: 0o700 });
  await writeFile(config.configFilePath, JSON.stringify({ host, port }, null, 2), { mode: 0o600 });
  await chmod(config.configFilePath, 0o600);
};

export const finalizeSetup = async (
  config: DefaultConfig,
  host: string,
  port: number,
  admin: SetupAdminInput | undefined,
  repositories: Repositories,
): Promise<SetupResult> => {
  const localServer = ensureLocalServer(repositories);

  let createdAdmin = false;
  if (admin !== undefined && repositories.users.list({ role: 'admin' }).length === 0) {
    await createAdmin(repositories, admin);
    createdAdmin = true;
  }

  await writeConfig(config, host, port);

  return { createdAdmin, localServerId: localServer.id };
};

export const seedSetup = async (
  config: DefaultConfig,
  host: string,
  port: number,
  admin?: SetupAdminInput,
): Promise<SetupResult> => {
  const repositories = await openSetupDatabase(config);
  return finalizeSetup(config, host, port, admin, repositories);
};