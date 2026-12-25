import type { IncomingMessage } from 'node:http';
import type { ProcessAdapter } from '../../process/types.js';
import type { Config } from '../config.js';
import type { DB } from '../db/index.js';
import type { Repositories } from '../db/repositories/index.js';
import type { UserRecord, UserRole } from '../db/types.js';
import type { AppService } from '../services/index.js';

export type ApiDependencies = {
  db: DB;
  repositories: Repositories;
  appService: AppService;
  processAdapter: ProcessAdapter;
  config: Config;
};

export type PublicUser = {
  id: string;
  username: string;
  email: string;
  role: UserRole;
  disabled: boolean;
  createdAt: string;
  updatedAt: string | null;
};

export type AuthContext = {
  kind: 'session' | 'api-key';
  user: PublicUser;
  sessionId: string | null;
  apiKeyId: string | null;
  scopes: string[];
};

const authContextStore = new WeakMap<IncomingMessage, AuthContext>();

export const toPublicUser = (user: UserRecord): PublicUser => ({
  id: user.id,
  username: user.username,
  email: user.email,
  role: user.role,
  disabled: user.disabled,
  createdAt: user.createdAt,
  updatedAt: user.updatedAt,
});

export const setAuthContext = (request: IncomingMessage, context: AuthContext): void => {
  authContextStore.set(request, context);
};

export const getAuthContext = (request: IncomingMessage): AuthContext | null =>
  authContextStore.get(request) ?? null;
