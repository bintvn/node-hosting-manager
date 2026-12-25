import type { Repositories } from '../db/repositories/index.js';
import type { ApiKeyRecord } from '../db/types.js';
import type { AppEnvVarEntry } from '../services/index.js';

export type PublicApiKey = {
  id: string;
  createdAt: string;
  updatedAt: string | null;
  deletedAt: string | null;
  disabled: boolean;
  userId: string;
  name: string;
  keyPrefix: string;
  scopes: string[];
  lastUsedAt: string | null;
  expiresAt: string | null;
  revokedAt: string | null;
};

export type PublicEnvVar = {
  id: string;
  appId: string;
  key: string;
  value: string | null;
  hasValue: boolean;
  isSecret: boolean;
  createdAt: string;
  updatedAt: string | null;
};

export type AuditInput = {
  actorUserId: string | null;
  action: string;
  targetType: string;
  targetId: string | null;
  metadata?: Record<string, unknown> | undefined;
};

export const toPublicApiKey = (record: ApiKeyRecord): PublicApiKey => ({
  id: record.id,
  createdAt: record.createdAt,
  updatedAt: record.updatedAt,
  deletedAt: record.deletedAt,
  disabled: record.disabled,
  userId: record.userId,
  name: record.name,
  keyPrefix: record.keyPrefix,
  scopes: record.scopes,
  lastUsedAt: record.lastUsedAt,
  expiresAt: record.expiresAt,
  revokedAt: record.revokedAt,
});

export const toPublicEnvVar = (entry: AppEnvVarEntry): PublicEnvVar => ({
  id: entry.id,
  appId: entry.appId,
  key: entry.key,
  value: entry.isSecret ? null : entry.value,
  hasValue: true,
  isSecret: entry.isSecret,
  createdAt: entry.createdAt,
  updatedAt: entry.updatedAt,
});

export const recordAudit = (repositories: Repositories, input: AuditInput): void => {
  repositories.auditLogs.create({
    actorUserId: input.actorUserId,
    action: input.action,
    targetType: input.targetType,
    targetId: input.targetId,
    metadataJson: JSON.stringify(input.metadata ?? {}),
  });
};

export const isUniqueConstraintError = (error: unknown): boolean =>
  error instanceof Error && error.message.includes('UNIQUE constraint failed');

export const isForeignKeyConstraintError = (error: unknown): boolean =>
  error instanceof Error && error.message.includes('FOREIGN KEY constraint failed');
