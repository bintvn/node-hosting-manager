import { z } from 'zod';
import { ErrorEnvelopeSchema } from './http.js';

export const PositiveIntQuerySchema = z.string().pipe(z.coerce.number<string>().int().positive());

export const NonNegativeIntQuerySchema = z.string().pipe(z.coerce.number<string>().int().min(0));

export const LimitQuerySchema = z.string().pipe(z.coerce.number<string>().int().min(1).max(200));

export const BooleanQuerySchema = z
  .enum(['true', 'false', '1', '0'])
  .transform((value) => value === 'true' || value === '1');

export const IdParamSchema = z.object({
  id: z.string().min(1).max(128),
});

export const AppIdParamSchema = z.object({
  appId: z.string().min(1).max(128),
});

export const AppEnvParamSchema = z.object({
  appId: z.string().min(1).max(128),
  key: z.string().min(1).max(128),
});

export const ServerPlatformSchema = z.enum(['windows', 'linux', 'darwin']);
export const UserRoleSchema = z.enum(['admin', 'user']);
export const AppDesiredStateSchema = z.enum(['running', 'stopped']);
export const DomainSslModeSchema = z.enum(['none', 'auto', 'custom']);
export const DeploymentStatusSchema = z.enum([
  'pending',
  'running',
  'succeeded',
  'failed',
  'rolled_back',
]);
export const ProcessAdapterKindSchema = z.enum([
  'systemd',
  'launchd',
  'windows-supervisor',
  'child-process',
]);
export const ProcessStateSchema = z.enum([
  'running',
  'stopped',
  'starting',
  'stopping',
  'failed',
  'unknown',
]);

export const HostnameSchema = z
  .string()
  .trim()
  .min(1)
  .max(253)
  .regex(
    /^(?:\*\.)?[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)*$/,
    'Invalid hostname format.',
  )
  .transform((value) => value.toLowerCase());

export const UsernameSchema = z
  .string()
  .trim()
  .min(3)
  .max(64)
  .regex(
    /^[a-zA-Z0-9._-]+$/,
    'Username may contain only letters, numbers, dots, underscores, and hyphens.',
  );

export const EmailSchema = z
  .string()
  .trim()
  .pipe(z.email())
  .transform((value) => value.toLowerCase());

export const NullableIsoDatetimeSchema = z.iso.datetime({ offset: true }).nullable();

export const API_SECURITY: readonly Record<string, string[]>[] = [
  { apiKeyAuth: [] },
  { bearerAuth: [] },
  { sessionCookie: [] },
];

export const ERROR_RESPONSES_PUBLIC = {
  400: ErrorEnvelopeSchema,
  401: ErrorEnvelopeSchema,
  500: ErrorEnvelopeSchema,
};

export const ERROR_RESPONSES_PROTECTED = {
  400: ErrorEnvelopeSchema,
  401: ErrorEnvelopeSchema,
  403: ErrorEnvelopeSchema,
  404: ErrorEnvelopeSchema,
  409: ErrorEnvelopeSchema,
  500: ErrorEnvelopeSchema,
};

export const DeletedResultSchema = z
  .object({
    deleted: z.boolean(),
  })
  .meta({ 'x-minahasa-model': 'DeletedResult' });

export const LoggedOutResultSchema = z
  .object({
    loggedOut: z.boolean(),
  })
  .meta({ 'x-minahasa-model': 'LoggedOutResult' });

export const PublicUserSchema = z
  .object({
    id: z.string(),
    username: z.string(),
    email: z.string(),
    role: UserRoleSchema,
    disabled: z.boolean(),
    createdAt: z.string(),
    updatedAt: z.string().nullable(),
  })
  .meta({ 'x-minahasa-model': 'PublicUser' });

export const LoginBodySchema = z
  .object({
    identifier: z.string().trim().min(1).max(255),
    password: z.string().min(1).max(1024),
  })
  .meta({ 'x-minahasa-model': 'LoginInput' });

export const LoginResultSchema = z
  .object({
    user: PublicUserSchema,
    authKind: z.literal('session'),
    token: z.string(),
    expiresAt: z.string(),
  })
  .meta({ 'x-minahasa-model': 'LoginResult' });

export const AuthMeSchema = z
  .object({
    user: PublicUserSchema,
    authKind: z.enum(['session', 'api-key']),
    sessionId: z.string().nullable(),
    apiKeyId: z.string().nullable(),
    scopes: z.array(z.string()),
  })
  .meta({ 'x-minahasa-model': 'AuthMe' });

export const ProcessCapabilitiesSchema = z
  .object({
    persistentAcrossReboot: z.boolean(),
    resourceLimits: z.boolean(),
    userIsolation: z.boolean(),
    nativeLogJournal: z.boolean(),
    gracefulSignal: z.enum(['posix', 'ipc-or-kill']),
  })
  .meta({ 'x-minahasa-model': 'ProcessCapabilities' });

export const AdminOverviewSchema = z
  .object({
    access: z.literal('admin'),
    role: z.literal('admin'),
    adapter: ProcessAdapterKindSchema,
    capabilities: ProcessCapabilitiesSchema,
  })
  .meta({ 'x-minahasa-model': 'AdminOverview' });

export const ClientOverviewSchema = z
  .object({
    access: z.literal('client'),
    role: z.literal('user'),
    userId: z.string(),
  })
  .meta({ 'x-minahasa-model': 'ClientOverview' });

export const ServerSchema = z
  .object({
    id: z.string(),
    createdAt: z.string(),
    updatedAt: z.string().nullable(),
    deletedAt: z.string().nullable(),
    disabled: z.boolean(),
    name: z.string(),
    hostname: z.string(),
    host: z.string(),
    platform: ServerPlatformSchema,
    arch: z.string(),
    isLocal: z.boolean(),
    status: z.string(),
  })
  .meta({ 'x-minahasa-model': 'Server' });

export const CreateServerBodySchema = z
  .object({
    id: z.string().trim().min(1).max(128).optional(),
    name: z.string().trim().min(1).max(128),
    hostname: HostnameSchema,
    host: z.string().trim().min(1).max(255),
    platform: ServerPlatformSchema,
    arch: z.string().trim().min(1).max(64),
    isLocal: z.boolean().optional(),
    status: z.string().trim().min(1).max(64).optional(),
    disabled: z.boolean().optional(),
  })
  .meta({ 'x-minahasa-model': 'CreateServerInput' });

export const UpdateServerBodySchema = z
  .object({
    name: z.string().trim().min(1).max(128).optional(),
    hostname: HostnameSchema.optional(),
    host: z.string().trim().min(1).max(255).optional(),
    platform: ServerPlatformSchema.optional(),
    arch: z.string().trim().min(1).max(64).optional(),
    isLocal: z.boolean().optional(),
    status: z.string().trim().min(1).max(64).optional(),
    disabled: z.boolean().optional(),
  })
  .meta({ 'x-minahasa-model': 'UpdateServerInput' });

export const ListServersQuerySchema = z.object({
  platform: ServerPlatformSchema.optional(),
  isLocal: BooleanQuerySchema.optional(),
  includeDisabled: BooleanQuerySchema.optional(),
});

export const CreateUserBodySchema = z
  .object({
    id: z.string().trim().min(1).max(128).optional(),
    username: UsernameSchema,
    email: EmailSchema,
    password: z.string().min(8).max(1024),
    role: UserRoleSchema,
    disabled: z.boolean().optional(),
  })
  .meta({ 'x-minahasa-model': 'CreateUserInput' });

export const UpdateUserBodySchema = z
  .object({
    username: UsernameSchema.optional(),
    email: EmailSchema.optional(),
    password: z.string().min(8).max(1024).optional(),
    role: UserRoleSchema.optional(),
    disabled: z.boolean().optional(),
  })
  .meta({ 'x-minahasa-model': 'UpdateUserInput' });

export const ListUsersQuerySchema = z.object({
  role: UserRoleSchema.optional(),
  includeDisabled: BooleanQuerySchema.optional(),
});

export const AppSchema = z
  .object({
    id: z.string(),
    createdAt: z.string(),
    updatedAt: z.string().nullable(),
    deletedAt: z.string().nullable(),
    disabled: z.boolean(),
    serverId: z.string(),
    ownerId: z.string(),
    name: z.string(),
    runtimePath: z.string(),
    entryScript: z.string(),
    workingDir: z.string(),
    execArgv: z.array(z.string()),
    args: z.array(z.string()),
    envFilePath: z.string().nullable(),
    desiredState: AppDesiredStateSchema,
    autoRestart: z.boolean(),
    restartDelayMs: z.number().int(),
    cpuPercent: z.number().int().nullable(),
    memorySoftBytes: z.number().int().nullable(),
    memoryHardBytes: z.number().int().nullable(),
  })
  .meta({ 'x-minahasa-model': 'App' });

export const ProcessStatusSchema = z
  .object({
    id: z.string(),
    adapter: ProcessAdapterKindSchema,
    state: ProcessStateSchema,
    pid: z.number().int().nullable(),
    restartCount: z.number().int(),
    startedAt: z.string().nullable(),
    memoryBytes: z.number().nullable(),
    cpuPercent: z.number().nullable(),
    exitCode: z.number().int().nullable(),
    rawState: z.string().optional(),
  })
  .meta({ 'x-minahasa-model': 'ProcessStatus' });

export const AppWithStatusSchema = z
  .object({
    app: AppSchema,
    processStatus: ProcessStatusSchema,
  })
  .meta({ 'x-minahasa-model': 'AppWithStatus' });

export const CreateAppBodySchema = z
  .object({
    id: z.string().trim().min(1).max(128).optional(),
    serverId: z.string().trim().min(1).max(128),
    ownerId: z.string().trim().min(1).max(128).optional(),
    name: z.string().trim().min(1).max(128),
    runtimePath: z.string().trim().min(1).max(1024),
    entryScript: z.string().trim().min(1).max(1024),
    workingDir: z.string().trim().min(1).max(1024),
    execArgv: z.array(z.string()).optional(),
    args: z.array(z.string()).optional(),
    envFilePath: z.string().trim().min(1).max(1024).nullable().optional(),
    autoRestart: z.boolean().optional(),
    restartDelayMs: z.number().int().min(0).max(300_000).optional(),
    cpuPercent: z.number().int().min(1).nullable().optional(),
    memorySoftBytes: z.number().int().min(1).nullable().optional(),
    memoryHardBytes: z.number().int().min(1).nullable().optional(),
  })
  .meta({ 'x-minahasa-model': 'CreateAppInput' });

export const CreateClientAppBodySchema = z
  .object({
    id: z.string().trim().min(1).max(128).optional(),
    name: z.string().trim().min(1).max(128),
    runtimePath: z.string().trim().min(1).max(1024),
    entryScript: z.string().trim().min(1).max(1024),
    workingDir: z.string().trim().min(1).max(1024),
    execArgv: z.array(z.string()).optional(),
    args: z.array(z.string()).optional(),
    envFilePath: z.string().trim().min(1).max(1024).nullable().optional(),
    autoRestart: z.boolean().optional(),
    restartDelayMs: z.number().int().min(0).max(300_000).optional(),
    cpuPercent: z.number().int().min(1).nullable().optional(),
    memorySoftBytes: z.number().int().min(1).nullable().optional(),
    memoryHardBytes: z.number().int().min(1).nullable().optional(),
  })
  .meta({ 'x-minahasa-model': 'CreateClientAppInput' });

export const UpdateAppBodySchema = z
  .object({
    serverId: z.string().trim().min(1).max(128).optional(),
    ownerId: z.string().trim().min(1).max(128).optional(),
    name: z.string().trim().min(1).max(128).optional(),
    runtimePath: z.string().trim().min(1).max(1024).optional(),
    entryScript: z.string().trim().min(1).max(1024).optional(),
    workingDir: z.string().trim().min(1).max(1024).optional(),
    execArgv: z.array(z.string()).optional(),
    args: z.array(z.string()).optional(),
    envFilePath: z.string().trim().min(1).max(1024).nullable().optional(),
    autoRestart: z.boolean().optional(),
    restartDelayMs: z.number().int().min(0).max(300_000).optional(),
    cpuPercent: z.number().int().min(1).nullable().optional(),
    memorySoftBytes: z.number().int().min(1).nullable().optional(),
    memoryHardBytes: z.number().int().min(1).nullable().optional(),
  })
  .meta({ 'x-minahasa-model': 'UpdateAppInput' });

export const UpdateClientAppBodySchema = z
  .object({
    serverId: z.string().trim().min(1).max(128).optional(),
    name: z.string().trim().min(1).max(128).optional(),
    runtimePath: z.string().trim().min(1).max(1024).optional(),
    entryScript: z.string().trim().min(1).max(1024).optional(),
    workingDir: z.string().trim().min(1).max(1024).optional(),
    execArgv: z.array(z.string()).optional(),
    args: z.array(z.string()).optional(),
    envFilePath: z.string().trim().min(1).max(1024).nullable().optional(),
    autoRestart: z.boolean().optional(),
    restartDelayMs: z.number().int().min(0).max(300_000).optional(),
    cpuPercent: z.number().int().min(1).nullable().optional(),
    memorySoftBytes: z.number().int().min(1).nullable().optional(),
    memoryHardBytes: z.number().int().min(1).nullable().optional(),
  })
  .meta({ 'x-minahasa-model': 'UpdateClientAppInput' });

export const ListAdminAppsQuerySchema = z.object({
  serverId: z.string().min(1).max(128).optional(),
  ownerId: z.string().min(1).max(128).optional(),
  desiredState: AppDesiredStateSchema.optional(),
});

export const ListClientAppsQuerySchema = z.object({
  serverId: z.string().min(1).max(128).optional(),
  desiredState: AppDesiredStateSchema.optional(),
});

export const DeployAppBodySchema = z
  .object({
    ref: z.string().trim().max(255).nullable().optional(),
  })
  .meta({ 'x-minahasa-model': 'DeployAppInput' });

export const StopAppBodySchema = z
  .object({
    timeoutMs: z.number().int().min(0).max(300_000).optional(),
  })
  .meta({ 'x-minahasa-model': 'StopAppInput' });

export const LogsQuerySchema = z.object({
  tail: z.string().pipe(z.coerce.number<string>().int().min(1).max(10_000)).optional(),
  since: z
    .string()
    .min(1)
    .refine((value) => Number.isFinite(Date.parse(value)), 'Invalid since timestamp.')
    .optional(),
  follow: BooleanQuerySchema.optional(),
});

export const SetEnvBodySchema = z
  .object({
    value: z.string(),
    isSecret: z.boolean().optional(),
  })
  .meta({ 'x-minahasa-model': 'SetEnvInput' });

export const AppEnvVarPublicSchema = z
  .object({
    id: z.string(),
    appId: z.string(),
    key: z.string(),
    value: z.string().nullable(),
    hasValue: z.boolean(),
    isSecret: z.boolean(),
    createdAt: z.string(),
    updatedAt: z.string().nullable(),
  })
  .meta({ 'x-minahasa-model': 'AppEnvVar' });

export const AppEnvVarRevealedSchema = z
  .object({
    id: z.string(),
    appId: z.string(),
    key: z.string(),
    value: z.string(),
    isSecret: z.boolean(),
    createdAt: z.string(),
    updatedAt: z.string().nullable(),
  })
  .meta({ 'x-minahasa-model': 'AppEnvVarRevealed' });

export const DomainSchema = z
  .object({
    id: z.string(),
    createdAt: z.string(),
    updatedAt: z.string().nullable(),
    deletedAt: z.string().nullable(),
    disabled: z.boolean(),
    appId: z.string().nullable(),
    serverId: z.string(),
    hostname: z.string(),
    sslEnabled: z.boolean(),
    sslMode: DomainSslModeSchema,
    isPrimary: z.boolean(),
  })
  .meta({ 'x-minahasa-model': 'Domain' });

export const CreateDomainBodySchema = z
  .object({
    id: z.string().trim().min(1).max(128).optional(),
    appId: z.string().trim().min(1).max(128).nullable().optional(),
    serverId: z.string().trim().min(1).max(128),
    hostname: HostnameSchema,
    sslEnabled: z.boolean().optional(),
    sslMode: DomainSslModeSchema.optional(),
    isPrimary: z.boolean().optional(),
    disabled: z.boolean().optional(),
  })
  .meta({ 'x-minahasa-model': 'CreateDomainInput' });

export const CreateClientDomainBodySchema = z
  .object({
    id: z.string().trim().min(1).max(128).optional(),
    appId: z.string().trim().min(1).max(128),
    hostname: HostnameSchema,
    sslEnabled: z.boolean().optional(),
    sslMode: DomainSslModeSchema.optional(),
    isPrimary: z.boolean().optional(),
  })
  .meta({ 'x-minahasa-model': 'CreateClientDomainInput' });

export const UpdateDomainBodySchema = z
  .object({
    appId: z.string().trim().min(1).max(128).nullable().optional(),
    serverId: z.string().trim().min(1).max(128).optional(),
    hostname: HostnameSchema.optional(),
    sslEnabled: z.boolean().optional(),
    sslMode: DomainSslModeSchema.optional(),
    isPrimary: z.boolean().optional(),
    disabled: z.boolean().optional(),
  })
  .meta({ 'x-minahasa-model': 'UpdateDomainInput' });

export const UpdateClientDomainBodySchema = z
  .object({
    appId: z.string().trim().min(1).max(128).optional(),
    hostname: HostnameSchema.optional(),
    sslEnabled: z.boolean().optional(),
    sslMode: DomainSslModeSchema.optional(),
    isPrimary: z.boolean().optional(),
  })
  .meta({ 'x-minahasa-model': 'UpdateClientDomainInput' });

export const ListAdminDomainsQuerySchema = z.object({
  appId: z.string().min(1).max(128).optional(),
  serverId: z.string().min(1).max(128).optional(),
  sslEnabled: BooleanQuerySchema.optional(),
  sslMode: DomainSslModeSchema.optional(),
  isPrimary: BooleanQuerySchema.optional(),
});

export const ListClientDomainsQuerySchema = z.object({
  appId: z.string().min(1).max(128).optional(),
  sslEnabled: BooleanQuerySchema.optional(),
  sslMode: DomainSslModeSchema.optional(),
  isPrimary: BooleanQuerySchema.optional(),
});

export const ApiKeyPublicSchema = z
  .object({
    id: z.string(),
    createdAt: z.string(),
    updatedAt: z.string().nullable(),
    deletedAt: z.string().nullable(),
    disabled: z.boolean(),
    userId: z.string(),
    name: z.string(),
    keyPrefix: z.string(),
    scopes: z.array(z.string()),
    lastUsedAt: z.string().nullable(),
    expiresAt: z.string().nullable(),
    revokedAt: z.string().nullable(),
  })
  .meta({ 'x-minahasa-model': 'ApiKey' });

export const ApiKeyCreatedSchema = z
  .object({
    id: z.string(),
    createdAt: z.string(),
    updatedAt: z.string().nullable(),
    deletedAt: z.string().nullable(),
    disabled: z.boolean(),
    userId: z.string(),
    name: z.string(),
    keyPrefix: z.string(),
    scopes: z.array(z.string()),
    lastUsedAt: z.string().nullable(),
    expiresAt: z.string().nullable(),
    revokedAt: z.string().nullable(),
    rawKey: z.string(),
  })
  .meta({ 'x-minahasa-model': 'ApiKeyCreated' });

export const CreateApiKeyBodySchema = z
  .object({
    userId: z.string().trim().min(1).max(128).optional(),
    name: z.string().trim().min(1).max(128),
    scopes: z.array(z.string().trim().min(1).max(64)).max(50).optional(),
    expiresAt: NullableIsoDatetimeSchema.optional(),
  })
  .meta({ 'x-minahasa-model': 'CreateApiKeyInput' });

export const CreateClientApiKeyBodySchema = z
  .object({
    name: z.string().trim().min(1).max(128),
    scopes: z.array(z.string().trim().min(1).max(64)).max(50).optional(),
    expiresAt: NullableIsoDatetimeSchema.optional(),
  })
  .meta({ 'x-minahasa-model': 'CreateClientApiKeyInput' });

export const ListApiKeysQuerySchema = z.object({
  userId: z.string().min(1).max(128).optional(),
  includeDisabled: BooleanQuerySchema.optional(),
  includeRevoked: BooleanQuerySchema.optional(),
});

export const ListClientApiKeysQuerySchema = z.object({
  includeDisabled: BooleanQuerySchema.optional(),
  includeRevoked: BooleanQuerySchema.optional(),
});

export const DeploymentSchema = z
  .object({
    id: z.string(),
    createdAt: z.string(),
    updatedAt: z.string().nullable(),
    deletedAt: z.string().nullable(),
    disabled: z.boolean(),
    appId: z.string(),
    triggeredBy: z.string().nullable(),
    status: DeploymentStatusSchema,
    ref: z.string().nullable(),
    logSummary: z.string().nullable(),
    startedAt: z.string(),
    finishedAt: z.string().nullable(),
  })
  .meta({ 'x-minahasa-model': 'Deployment' });

export const ListDeploymentsQuerySchema = z.object({
  appId: z.string().min(1).max(128).optional(),
  triggeredBy: z.string().min(1).max(128).optional(),
  status: DeploymentStatusSchema.optional(),
  limit: LimitQuerySchema.optional(),
  offset: NonNegativeIntQuerySchema.optional(),
});

export const ListAppDeploymentsQuerySchema = z.object({
  status: DeploymentStatusSchema.optional(),
  limit: LimitQuerySchema.optional(),
  offset: NonNegativeIntQuerySchema.optional(),
});

export const AuditLogSchema = z
  .object({
    id: z.string(),
    createdAt: z.string(),
    updatedAt: z.string().nullable(),
    deletedAt: z.string().nullable(),
    disabled: z.boolean(),
    actorUserId: z.string().nullable(),
    action: z.string(),
    targetType: z.string(),
    targetId: z.string().nullable(),
    metadataJson: z.string(),
  })
  .meta({ 'x-minahasa-model': 'AuditLog' });

export const ListAuditLogsQuerySchema = z.object({
  actorUserId: z.string().min(1).max(128).optional(),
  action: z.string().min(1).max(128).optional(),
  targetType: z.string().min(1).max(64).optional(),
  targetId: z.string().min(1).max(128).optional(),
  limit: LimitQuerySchema.optional(),
  offset: NonNegativeIntQuerySchema.optional(),
});

export const ReconcileResultSchema = z
  .object({
    serverId: z.string().nullable(),
    checked: z.number().int(),
    started: z.array(z.string()),
    skipped: z.array(z.string()),
    failed: z.array(
      z.object({
        appId: z.string(),
        error: z.string(),
      }),
    ),
  })
  .meta({ 'x-minahasa-model': 'ReconcileResult' });
