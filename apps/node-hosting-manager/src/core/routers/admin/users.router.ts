import { Router } from 'minahasa';
import { z } from 'zod';
import { getAuthContext, toPublicUser, type ApiDependencies } from '../../api/context.js';
import { apiOk, createSuccessEnvelopeSchema, handleApiError, sendError } from '../../api/http.js';
import {
  isForeignKeyConstraintError,
  isUniqueConstraintError,
  recordAudit,
} from '../../api/mappers.js';
import {
  API_SECURITY,
  CreateUserBodySchema,
  DeletedResultSchema,
  ERROR_RESPONSES_PROTECTED,
  IdParamSchema,
  ListUsersQuerySchema,
  PublicUserSchema,
  UpdateUserBodySchema,
} from '../../api/schemas.js';
import { hashPassword } from '../../db/crypto.js';

export const createAdminUsersRouter = (deps: ApiDependencies): Router => {
  const { db, repositories } = deps;
  const router = new Router();

  router.get('/', {
    schema: {
      query: ListUsersQuerySchema,
      responses: {
        200: createSuccessEnvelopeSchema(z.array(PublicUserSchema)),
        ...ERROR_RESPONSES_PROTECTED,
      },
    },
    openapi: {
      tags: ['Admin Users'],
      summary: 'List users',
      operationId: 'adminListUsers',
      security: API_SECURITY,
    },
    handler(request, response) {
      try {
        const query = request.validated.query;
        const users = repositories.users.list({
          ...(query.role !== undefined ? { role: query.role } : {}),
          ...(query.includeDisabled !== undefined
            ? { includeDisabled: query.includeDisabled }
            : {}),
        });
        return response.status(200).json(apiOk(users.map(toPublicUser)));
      } catch (error) {
        handleApiError(error, response);
        return;
      }
    },
  });

  router.get('/:id', {
    schema: {
      params: IdParamSchema,
      responses: {
        200: createSuccessEnvelopeSchema(PublicUserSchema),
        ...ERROR_RESPONSES_PROTECTED,
      },
    },
    openapi: {
      tags: ['Admin Users'],
      summary: 'Get user by id',
      operationId: 'adminGetUser',
      security: API_SECURITY,
    },
    handler(request, response) {
      try {
        const { id } = request.validated.params;
        const user = repositories.users.findById(id);
        if (user === null) {
          sendError(response, 404, 'USER_NOT_FOUND', `User "${id}" not found.`);
          return;
        }
        return response.status(200).json(apiOk(toPublicUser(user)));
      } catch (error) {
        handleApiError(error, response);
        return;
      }
    },
  });

  router.post('/', {
    schema: {
      body: CreateUserBodySchema,
      responses: {
        201: createSuccessEnvelopeSchema(PublicUserSchema),
        ...ERROR_RESPONSES_PROTECTED,
      },
    },
    openapi: {
      tags: ['Admin Users'],
      summary: 'Create user',
      operationId: 'adminCreateUser',
      security: API_SECURITY,
    },
    async handler(request, response) {
      try {
        const auth = getAuthContext(request);
        const body = request.validated.body;

        if (body.id !== undefined && repositories.users.findById(body.id, true) !== null) {
          sendError(response, 409, 'USER_CONFLICT', `User id "${body.id}" already exists.`);
          return;
        }
        if (repositories.users.findByUsername(body.username, true) !== null) {
          sendError(response, 409, 'USER_CONFLICT', `Username "${body.username}" already exists.`);
          return;
        }
        if (repositories.users.findByEmail(body.email, true) !== null) {
          sendError(response, 409, 'USER_CONFLICT', `Email "${body.email}" already exists.`);
          return;
        }

        const passwordHash = await hashPassword(body.password);

        const created = db.transaction(() => {
          const user = repositories.users.create({
            ...(body.id !== undefined ? { id: body.id } : {}),
            username: body.username,
            email: body.email,
            passwordHash,
            role: body.role,
            ...(body.disabled !== undefined ? { disabled: body.disabled } : {}),
          });
          recordAudit(repositories, {
            actorUserId: auth?.user.id ?? null,
            action: 'user.create',
            targetType: 'user',
            targetId: user.id,
            metadata: { username: user.username, email: user.email, role: user.role },
          });
          return user;
        });

        return response.status(201).json(apiOk(toPublicUser(created)));
      } catch (error) {
        if (isUniqueConstraintError(error)) {
          sendError(response, 409, 'USER_CONFLICT', 'Username or email already exists.');
          return;
        }
        handleApiError(error, response);
        return;
      }
    },
  });

  router.patch('/:id', {
    schema: {
      params: IdParamSchema,
      body: UpdateUserBodySchema,
      responses: {
        200: createSuccessEnvelopeSchema(PublicUserSchema),
        ...ERROR_RESPONSES_PROTECTED,
      },
    },
    openapi: {
      tags: ['Admin Users'],
      summary: 'Update user',
      operationId: 'adminUpdateUser',
      security: API_SECURITY,
    },
    async handler(request, response) {
      try {
        const auth = getAuthContext(request);
        const { id } = request.validated.params;
        const body = request.validated.body;

        const existing = repositories.users.findById(id);
        if (existing === null) {
          sendError(response, 404, 'USER_NOT_FOUND', `User "${id}" not found.`);
          return;
        }

        if (auth?.user.id === id) {
          if (body.disabled === true) {
            sendError(response, 400, 'CANNOT_DISABLE_SELF', 'You cannot disable your own account.');
            return;
          }
          if (body.role !== undefined && body.role !== 'admin') {
            sendError(
              response,
              400,
              'CANNOT_DEMOTE_SELF',
              'You cannot change your own admin role.',
            );
            return;
          }
        }

        if (body.username !== undefined && body.username !== existing.username) {
          const conflict = repositories.users.findByUsername(body.username, true);
          if (conflict !== null && conflict.id !== existing.id) {
            sendError(
              response,
              409,
              'USER_CONFLICT',
              `Username "${body.username}" already exists.`,
            );
            return;
          }
        }
        if (body.email !== undefined && body.email !== existing.email) {
          const conflict = repositories.users.findByEmail(body.email, true);
          if (conflict !== null && conflict.id !== existing.id) {
            sendError(response, 409, 'USER_CONFLICT', `Email "${body.email}" already exists.`);
            return;
          }
        }

        const passwordHash =
          body.password !== undefined ? await hashPassword(body.password) : undefined;

        const updateInput = {
          ...(body.username !== undefined ? { username: body.username } : {}),
          ...(body.email !== undefined ? { email: body.email } : {}),
          ...(passwordHash !== undefined ? { passwordHash } : {}),
          ...(body.role !== undefined ? { role: body.role } : {}),
          ...(body.disabled !== undefined ? { disabled: body.disabled } : {}),
        };

        const fields = Object.keys(updateInput).map((field) =>
          field === 'passwordHash' ? 'password' : field,
        );
        if (fields.length === 0) {
          return response.status(200).json(apiOk(toPublicUser(existing)));
        }

        const shouldRevokeSessions = body.disabled === true || passwordHash !== undefined;

        const updated = db.transaction(() => {
          const saved = repositories.users.update(id, updateInput);
          if (saved === null) {
            return null;
          }
          if (shouldRevokeSessions) {
            repositories.sessions.softDeleteByUserId(id);
          }
          recordAudit(repositories, {
            actorUserId: auth?.user.id ?? null,
            action: 'user.update',
            targetType: 'user',
            targetId: saved.id,
            metadata: { fields, sessionsRevoked: shouldRevokeSessions },
          });
          return saved;
        });

        if (updated === null) {
          sendError(response, 404, 'USER_NOT_FOUND', `User "${id}" not found.`);
          return;
        }

        return response.status(200).json(apiOk(toPublicUser(updated)));
      } catch (error) {
        if (isUniqueConstraintError(error)) {
          sendError(response, 409, 'USER_CONFLICT', 'Username or email already exists.');
          return;
        }
        handleApiError(error, response);
        return;
      }
    },
  });

  router.delete('/:id', {
    schema: {
      params: IdParamSchema,
      responses: {
        200: createSuccessEnvelopeSchema(DeletedResultSchema),
        ...ERROR_RESPONSES_PROTECTED,
      },
    },
    openapi: {
      tags: ['Admin Users'],
      summary: 'Delete user',
      operationId: 'adminDeleteUser',
      security: API_SECURITY,
    },
    handler(request, response) {
      try {
        const auth = getAuthContext(request);
        const { id } = request.validated.params;

        if (auth?.user.id === id) {
          sendError(response, 400, 'CANNOT_DELETE_SELF', 'You cannot delete your own account.');
          return;
        }

        const existing = repositories.users.findById(id);
        if (existing === null) {
          sendError(response, 404, 'USER_NOT_FOUND', `User "${id}" not found.`);
          return;
        }

        if (repositories.apps.list({ ownerId: id, includeDeleted: true }).length > 0) {
          sendError(
            response,
            409,
            'USER_HAS_APPS',
            'Cannot delete user while apps are owned by this user.',
          );
          return;
        }

        db.transaction(() => {
          repositories.sessions.softDeleteByUserId(id);
          repositories.users.hardDelete(id);
          recordAudit(repositories, {
            actorUserId: auth?.user.id ?? null,
            action: 'user.delete',
            targetType: 'user',
            targetId: id,
            metadata: { username: existing.username },
          });
        });

        return response.status(200).json(apiOk({ deleted: true }));
      } catch (error) {
        if (isForeignKeyConstraintError(error)) {
          sendError(response, 409, 'USER_IN_USE', 'User is still referenced by other records.');
          return;
        }
        handleApiError(error, response);
        return;
      }
    },
  });

  return router;
};
