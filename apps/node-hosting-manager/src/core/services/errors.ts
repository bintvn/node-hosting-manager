export type ServiceErrorCode =
  | 'APP_NOT_FOUND'
  | 'APP_CONFLICT'
  | 'SERVER_NOT_FOUND'
  | 'USER_NOT_FOUND'
  | 'ENV_VAR_NOT_FOUND'
  | 'APP_VALIDATION_ERROR';

export class ServiceError extends Error {
  override readonly name: string = 'ServiceError';
  readonly code: ServiceErrorCode;
  readonly statusCode: number;

  constructor(
    code: ServiceErrorCode,
    statusCode: number,
    message: string,
    options?: ErrorOptions | undefined,
  ) {
    if (options !== undefined) {
      super(message, options);
    } else {
      super(message);
    }
    this.code = code;
    this.statusCode = statusCode;
  }
}

export class AppNotFoundError extends ServiceError {
  override readonly name = 'AppNotFoundError';

  constructor(appId: string, options?: ErrorOptions | undefined) {
    super('APP_NOT_FOUND', 404, `App "${appId}" not found.`, options);
  }
}

export class AppConflictError extends ServiceError {
  override readonly name = 'AppConflictError';

  constructor(message: string, options?: ErrorOptions | undefined) {
    super('APP_CONFLICT', 409, message, options);
  }
}

export class ServerNotFoundError extends ServiceError {
  override readonly name = 'ServerNotFoundError';

  constructor(serverId: string, options?: ErrorOptions | undefined) {
    super('SERVER_NOT_FOUND', 404, `Server "${serverId}" not found.`, options);
  }
}

export class UserNotFoundError extends ServiceError {
  override readonly name = 'UserNotFoundError';

  constructor(userId: string, options?: ErrorOptions | undefined) {
    super('USER_NOT_FOUND', 404, `User "${userId}" not found.`, options);
  }
}

export class EnvVarNotFoundError extends ServiceError {
  override readonly name = 'EnvVarNotFoundError';

  constructor(appId: string, key: string, options?: ErrorOptions | undefined) {
    super(
      'ENV_VAR_NOT_FOUND',
      404,
      `Environment variable "${key}" not found for app "${appId}".`,
      options,
    );
  }
}

export class AppValidationError extends ServiceError {
  override readonly name = 'AppValidationError';

  constructor(message: string, options?: ErrorOptions | undefined) {
    super('APP_VALIDATION_ERROR', 400, message, options);
  }
}

export const isServiceError = (error: unknown): error is ServiceError =>
  error instanceof ServiceError;
