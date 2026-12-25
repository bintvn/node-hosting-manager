export interface BaseRecord {
  id: string;
  createdAt: string;
  updatedAt: string | null;
  deletedAt: string | null;
  disabled: boolean;
}

export type ServerPlatform = 'windows' | 'linux' | 'darwin';
export type UserRole = 'admin' | 'user';
export type AppDesiredState = 'running' | 'stopped';
export type DomainSslMode = 'none' | 'auto' | 'custom';
export type DeploymentStatus = 'pending' | 'running' | 'succeeded' | 'failed' | 'rolled_back';

export interface ServerRecord extends BaseRecord {
  name: string;
  hostname: string;
  host: string;
  platform: ServerPlatform;
  arch: string;
  isLocal: boolean;
  status: string;
}

export interface UserRecord extends BaseRecord {
  username: string;
  email: string;
  passwordHash: string;
  role: UserRole;
}

export interface SessionRecord extends BaseRecord {
  userId: string;
  tokenHash: string;
  expiresAt: string;
  lastUsedAt: string;
}

export interface ApiKeyRecord extends BaseRecord {
  userId: string;
  name: string;
  keyPrefix: string;
  keyHash: string;
  scopes: string[];
  lastUsedAt: string | null;
  expiresAt: string | null;
  revokedAt: string | null;
}

export interface AppRecord extends BaseRecord {
  serverId: string;
  ownerId: string;
  name: string;
  runtimePath: string;
  entryScript: string;
  workingDir: string;
  execArgv: string[];
  args: string[];
  envFilePath: string | null;
  desiredState: AppDesiredState;
  autoRestart: boolean;
  restartDelayMs: number;
  cpuPercent: number | null;
  memorySoftBytes: number | null;
  memoryHardBytes: number | null;
}

export interface DomainRecord extends BaseRecord {
  appId: string | null;
  serverId: string;
  hostname: string;
  sslEnabled: boolean;
  sslMode: DomainSslMode;
  isPrimary: boolean;
}

export interface AppEnvVarRecord extends BaseRecord {
  appId: string;
  key: string;
  encryptedValue: string;
  isSecret: boolean;
}

export interface DeploymentRecord extends BaseRecord {
  appId: string;
  triggeredBy: string | null;
  status: DeploymentStatus;
  ref: string | null;
  logSummary: string | null;
  startedAt: string;
  finishedAt: string | null;
}

export interface AuditLogRecord extends BaseRecord {
  actorUserId: string | null;
  action: string;
  targetType: string;
  targetId: string | null;
  metadataJson: string;
}
