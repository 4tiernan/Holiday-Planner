import Fastify, { type FastifyError, type FastifyServerOptions, type RouteOptions } from 'fastify';
import { lt } from 'drizzle-orm';
import { ZodError } from 'zod';
import './types.ts';
import type { Config } from './config.ts';
import type { Db } from './db/index.ts';
import { sessions } from './db/schema.ts';
import { randomToken } from './lib/crypto.ts';
import { HttpError } from './lib/errors.ts';
import { authRoutes } from './modules/auth.ts';
import { sharingRoutes } from './modules/sharing.ts';
import { tripRoutes } from './modules/trips.ts';
import { security } from './plugins/security.ts';
import { web } from './plugins/web.ts';

export interface AppOptions {
  config: Config;
  db: Db;
  logger?: FastifyServerOptions['logger'];
  /** Lets the owner claim a fresh install; printed in the server log. */
  setupCode?: string;
  /** Used by tests to check every registered route. */
  onRoute?: (route: RouteOptions) => void;
}

export async function buildApp({ config, db, logger = false, setupCode = randomToken(12), onRoute }: AppOptions) {
  const app = Fastify({ logger, bodyLimit: 64 * 1024, trustProxy: false });
  app.decorate('db', db);
  app.decorate('cfg', config);
  app.removeContentTypeParser('text/plain'); // JSON only

  app.setErrorHandler((err: FastifyError | HttpError | ZodError, req, reply) => {
    if (err instanceof ZodError) {
      const fields = Object.fromEntries(err.issues.map((i) => [i.path.join('.'), i.message]));
      return reply.code(400).send({ error: 'invalid_input', message: err.issues[0]?.message ?? 'Invalid input', fields });
    }
    if (err instanceof HttpError)
      return reply.code(err.statusCode).send({ error: err.code, message: err.message, ...err.extra });
    const status = err.statusCode ?? 500;
    if (status === 429)
      return reply.code(429).send({ error: 'rate_limited', message: 'Too many requests. Please wait and try again' });
    if (status >= 400 && status < 500) return reply.code(status).send({ error: 'bad_request', message: 'Bad request' });
    req.log.error({ err }, 'unhandled error');
    return reply.code(500).send({ error: 'server_error', message: 'Something went wrong' });
  });
  app.setNotFoundHandler((_req, reply) => reply.code(404).send({ error: 'not_found', message: 'Not found' }));

  if (onRoute) app.addHook('onRoute', onRoute);
  await security(app);

  app.get('/api/health', { config: { public: true } }, async () => ({ status: 'ok' }));
  await app.register(authRoutes, { prefix: '/api/auth', setupCode });
  await app.register(tripRoutes, { prefix: '/api' });
  await app.register(sharingRoutes, { prefix: '/api' });
  await web(app);

  const prune = () => db.delete(sessions).where(lt(sessions.expiresAt, Date.now())).run();
  const timer = setInterval(prune, 3_600_000);
  timer.unref();
  app.addHook('onClose', () => clearInterval(timer));
  return app;
}
