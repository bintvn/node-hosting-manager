import type { DatabaseSync } from 'node:sqlite';

export type Migration = {
  version: number;
  name: string;
  sql: string;
};

const BASE_COLUMNS = `
  id TEXT PRIMARY KEY,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT DEFAULT NULL,
  deleted_at TEXT DEFAULT NULL,
  disabled INTEGER NOT NULL DEFAULT 0 CHECK (disabled IN (0, 1))
`;

export const MIGRATIONS: readonly Migration[] = [
  {
    version: 1,
    name: '001_initial_schema',
    sql: `
CREATE TABLE IF NOT EXISTS servers (
  ${BASE_COLUMNS},
  name TEXT NOT NULL UNIQUE,
  hostname TEXT NOT NULL,
  host TEXT NOT NULL,
  platform TEXT NOT NULL CHECK (platform IN ('windows', 'linux', 'darwin')),
  arch TEXT NOT NULL,
  is_local INTEGER NOT NULL DEFAULT 0 CHECK (is_local IN (0, 1)),
  status TEXT NOT NULL DEFAULT 'online'
);

CREATE TABLE IF NOT EXISTS users (
  ${BASE_COLUMNS},
  username TEXT NOT NULL UNIQUE,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('admin', 'user'))
);

CREATE TABLE IF NOT EXISTS sessions (
  ${BASE_COLUMNS},
  user_id TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TEXT NOT NULL,
  last_used_at TEXT NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_sessions_user_id ON sessions (user_id);

CREATE TABLE IF NOT EXISTS api_keys (
  ${BASE_COLUMNS},
  user_id TEXT NOT NULL,
  name TEXT NOT NULL,
  key_prefix TEXT NOT NULL,
  key_hash TEXT NOT NULL UNIQUE,
  scopes_json TEXT NOT NULL DEFAULT '[]',
  last_used_at TEXT DEFAULT NULL,
  expires_at TEXT DEFAULT NULL,
  revoked_at TEXT DEFAULT NULL,
  FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_api_keys_user_id ON api_keys (user_id);

CREATE TABLE IF NOT EXISTS apps (
  ${BASE_COLUMNS},
  server_id TEXT NOT NULL,
  owner_id TEXT NOT NULL,
  name TEXT NOT NULL,
  runtime_path TEXT NOT NULL,
  entry_script TEXT NOT NULL,
  working_dir TEXT NOT NULL,
  exec_argv_json TEXT NOT NULL DEFAULT '[]',
  args_json TEXT NOT NULL DEFAULT '[]',
  env_file_path TEXT DEFAULT NULL,
  desired_state TEXT NOT NULL DEFAULT 'stopped' CHECK (desired_state IN ('running', 'stopped')),
  auto_restart INTEGER NOT NULL DEFAULT 1 CHECK (auto_restart IN (0, 1)),
  restart_delay_ms INTEGER NOT NULL DEFAULT 3000,
  cpu_percent INTEGER DEFAULT NULL,
  memory_soft_bytes INTEGER DEFAULT NULL,
  memory_hard_bytes INTEGER DEFAULT NULL,
  UNIQUE (server_id, name),
  FOREIGN KEY (server_id) REFERENCES servers (id) ON DELETE CASCADE,
  FOREIGN KEY (owner_id) REFERENCES users (id) ON DELETE RESTRICT
);

CREATE INDEX IF NOT EXISTS idx_apps_owner_id ON apps (owner_id);
CREATE INDEX IF NOT EXISTS idx_apps_server_id ON apps (server_id);

CREATE TABLE IF NOT EXISTS domains (
  ${BASE_COLUMNS},
  app_id TEXT DEFAULT NULL,
  server_id TEXT NOT NULL,
  hostname TEXT NOT NULL UNIQUE,
  ssl_enabled INTEGER NOT NULL DEFAULT 0 CHECK (ssl_enabled IN (0, 1)),
  ssl_mode TEXT NOT NULL DEFAULT 'none' CHECK (ssl_mode IN ('none', 'auto', 'custom')),
  is_primary INTEGER NOT NULL DEFAULT 0 CHECK (is_primary IN (0, 1)),
  FOREIGN KEY (app_id) REFERENCES apps (id) ON DELETE SET NULL,
  FOREIGN KEY (server_id) REFERENCES servers (id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_domains_app_id ON domains (app_id);
CREATE INDEX IF NOT EXISTS idx_domains_server_id ON domains (server_id);

CREATE TABLE IF NOT EXISTS app_env_vars (
  ${BASE_COLUMNS},
  app_id TEXT NOT NULL,
  key TEXT NOT NULL,
  encrypted_value TEXT NOT NULL,
  is_secret INTEGER NOT NULL DEFAULT 1 CHECK (is_secret IN (0, 1)),
  UNIQUE (app_id, key),
  FOREIGN KEY (app_id) REFERENCES apps (id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS deployments (
  ${BASE_COLUMNS},
  app_id TEXT NOT NULL,
  triggered_by TEXT DEFAULT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending', 'running', 'succeeded', 'failed', 'rolled_back')),
  ref TEXT DEFAULT NULL,
  log_summary TEXT DEFAULT NULL,
  started_at TEXT NOT NULL,
  finished_at TEXT DEFAULT NULL,
  FOREIGN KEY (app_id) REFERENCES apps (id) ON DELETE CASCADE,
  FOREIGN KEY (triggered_by) REFERENCES users (id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_deployments_app_started ON deployments (app_id, started_at DESC);

CREATE TABLE IF NOT EXISTS audit_logs (
  ${BASE_COLUMNS},
  actor_user_id TEXT DEFAULT NULL,
  action TEXT NOT NULL,
  target_type TEXT NOT NULL,
  target_id TEXT DEFAULT NULL,
  metadata_json TEXT NOT NULL DEFAULT '{}',
  FOREIGN KEY (actor_user_id) REFERENCES users (id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_audit_logs_created_at ON audit_logs (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_logs_target ON audit_logs (target_type, target_id);
`,
  },
];

export const runMigrations = (
  database: DatabaseSync,
  migrations: readonly Migration[] = MIGRATIONS,
): number[] => {
  database.exec(`
CREATE TABLE IF NOT EXISTS schema_migrations (
  version INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  applied_at TEXT NOT NULL
);
`);

  const rows = database.prepare('SELECT version FROM schema_migrations').all();
  const appliedVersions = new Set<number>();

  for (const row of rows) {
    if (typeof row === 'object' && row !== null && 'version' in row) {
      const value = row['version'];
      if (typeof value === 'number') {
        appliedVersions.add(value);
      }
    }
  }

  const insertStmt = database.prepare(
    'INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)',
  );

  const newlyApplied: number[] = [];

  for (const migration of migrations) {
    if (appliedVersions.has(migration.version)) {
      continue;
    }

    database.exec('BEGIN');
    try {
      database.exec(migration.sql);
      insertStmt.run(migration.version, migration.name, new Date().toISOString());
      database.exec('COMMIT');
      newlyApplied.push(migration.version);
    } catch (error) {
      database.exec('ROLLBACK');
      throw error;
    }
  }

  return newlyApplied;
};
