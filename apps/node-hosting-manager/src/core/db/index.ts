import { chmod, mkdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { defaultConfig } from '../config.js';
import { decryptSecret, encryptSecret, loadOrCreateMasterKey } from './crypto.js';
import { runMigrations } from './migrations.js';

type DbInitOptions = {
  configDirPath?: string | undefined;
  dbPath?: string | undefined;
  masterKeyPath?: string | undefined;
};

type DbPaths = {
  dbPath: string;
  masterKeyPath: string;
};

type DB = {
  initialize: (options?: DbInitOptions) => Promise<void>;
  destroy: () => Promise<void>;
  isInitialized: () => boolean;
  getPaths: () => DbPaths | null;
  getConnection: () => DatabaseSync;
  transaction: <T>(fn: () => T) => T;
  encrypt: (plaintext: string) => string;
  decrypt: (payload: string) => string;
};

const resolvePaths = (options?: DbInitOptions): DbPaths => {
  const configDirPath = options?.configDirPath?.trim() || defaultConfig.configDirPath;
  const dataDirPath = join(configDirPath, 'data');
  const dbPath = options?.dbPath?.trim() || join(dataDirPath, 'nhm.db');
  const masterKeyPath = options?.masterKeyPath?.trim() || join(dataDirPath, 'master.key');
  return { dbPath, masterKeyPath };
};

const createDatabase = (): DB => {
  let database: DatabaseSync | null = null;
  let masterKey: Buffer | null = null;
  let currentPaths: DbPaths | null = null;
  let initPromise: Promise<void> | null = null;
  let transactionDepth = 0;

  const getConnection = (): DatabaseSync => {
    if (database === null) {
      throw new Error('Database has not been initialized. Call db.initialize() first.');
    }
    return database;
  };

  const getMasterKey = (): Buffer => {
    if (masterKey === null) {
      throw new Error('Database master key is not loaded. Call db.initialize() first.');
    }
    return masterKey;
  };

  const initialize = async (options?: DbInitOptions): Promise<void> => {
    if (database !== null) {
      return;
    }
    if (initPromise !== null) {
      return initPromise;
    }

    initPromise = (async () => {
      const paths = resolvePaths(options);

      if (paths.dbPath !== ':memory:') {
        await mkdir(dirname(paths.dbPath), { recursive: true, mode: 0o700 });
      }

      const loadedMasterKey = await loadOrCreateMasterKey(paths.masterKeyPath);
      const openedDatabase = new DatabaseSync(paths.dbPath);

      try {
        openedDatabase.exec('PRAGMA journal_mode = WAL;');
        openedDatabase.exec('PRAGMA foreign_keys = ON;');
        openedDatabase.exec('PRAGMA busy_timeout = 5000;');
        openedDatabase.exec('PRAGMA synchronous = NORMAL;');
        runMigrations(openedDatabase);

        if (paths.dbPath !== ':memory:' && process.platform !== 'win32') {
          await chmod(paths.dbPath, 0o600);
        }
      } catch (error) {
        try {
          openedDatabase.close();
        } catch {}
        throw error;
      }

      database = openedDatabase;
      masterKey = loadedMasterKey;
      currentPaths = paths;
      transactionDepth = 0;
    })();

    try {
      await initPromise;
    } finally {
      initPromise = null;
    }
  };

  const destroy = async (): Promise<void> => {
    if (initPromise !== null) {
      try {
        await initPromise;
      } catch {}
    }

    if (database === null) {
      return;
    }

    const target = database;
    database = null;
    masterKey = null;
    currentPaths = null;
    transactionDepth = 0;
    target.close();
  };

  const transaction = <T>(fn: () => T): T => {
    const conn = getConnection();
    const depth = transactionDepth;
    const savepointName = `nhm_sp_${depth}`;
    transactionDepth += 1;

    if (depth === 0) {
      conn.exec('BEGIN IMMEDIATE');
    } else {
      conn.exec(`SAVEPOINT ${savepointName}`);
    }

    try {
      const result = fn();
      if (depth === 0) {
        conn.exec('COMMIT');
      } else {
        conn.exec(`RELEASE SAVEPOINT ${savepointName}`);
      }
      return result;
    } catch (error) {
      try {
        if (depth === 0) {
          conn.exec('ROLLBACK');
        } else {
          conn.exec(`ROLLBACK TO SAVEPOINT ${savepointName}`);
          conn.exec(`RELEASE SAVEPOINT ${savepointName}`);
        }
      } catch {}
      throw error;
    } finally {
      transactionDepth -= 1;
    }
  };

  return {
    initialize,
    destroy,
    isInitialized: () => database !== null,
    getPaths: () => currentPaths,
    getConnection,
    transaction,
    encrypt: (plaintext: string) => encryptSecret(plaintext, getMasterKey()),
    decrypt: (payload: string) => decryptSecret(payload, getMasterKey()),
  };
};

const db = createDatabase();

export { type DB, type DbInitOptions, type DbPaths, createDatabase };
export default db;
