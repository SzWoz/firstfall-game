import Fastify, { type FastifyError, type FastifyInstance } from 'fastify';
import type { ApiError } from '@firstfall/protocol';
import { createAuth, type Auth } from './auth/auth';
import { registerAuthRoutes, requireUser } from './auth/plugin';
import type { Db } from './db/client';
import type { Env } from './env';
import { registerGameRoutes } from './games/routes';

export interface AppDeps {
  env: Env;
  db: Db;
}

export interface App {
  app: FastifyInstance;
  auth: Auth;
}

/** Builds the Fastify app without listening, so tests can use app.inject(). */
export async function buildApp({ env, db }: AppDeps): Promise<App> {
  const app = Fastify({
    logger: { level: env.LOG_LEVEL },
    bodyLimit: 1024 * 1024,
  });
  const auth = createAuth(db, env);

  app.setErrorHandler((err: FastifyError, request, reply) => {
    const status = err.statusCode ?? 500;
    if (status >= 500) request.log.error(err);
    const body: ApiError = {
      error: status >= 500 ? 'Internal server error.' : err.message,
      code: status === 400 ? 'bad_request' : 'internal',
    };
    return reply.status(status).send(body);
  });

  app.get('/api/health', async () => ({ ok: true }));
  registerAuthRoutes(app, auth);

  app.get('/api/me', { preHandler: requireUser(auth) }, async (request) => ({
    user: request.user,
  }));
  registerGameRoutes(app, { db, auth });

  return { app, auth };
}
