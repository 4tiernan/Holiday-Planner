import fastifyStatic from '@fastify/static';
import type { FastifyInstance } from 'fastify';
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { notFound } from '../lib/errors.ts';

/** Serves the built app shell. It is public because the login page needs it, and holds no user data. */
export async function web(app: FastifyInstance) {
  const root = app.cfg.webDir;
  if (!existsSync(join(root, 'index.html'))) return;
  // An exact list of built files: anything else falls through to index.html, so paths cannot escape.
  const files = new Set(
    readdirSync(root, { recursive: true, withFileTypes: true })
      .filter((f) => f.isFile())
      .map((f) => join(f.parentPath, f.name).slice(root.length + 1).replaceAll('\\', '/')),
  );
  await app.register(fastifyStatic, { root, serve: false, cacheControl: false });

  app.get('/*', { config: { public: true, rateLimit: { max: 1200, timeWindow: '1 minute' } } }, (req, reply) => {
    const path = (req.params as { '*': string })['*'];
    if (path === 'api' || path.startsWith('api/')) throw notFound();
    if (files.has(path) && path !== 'index.html') {
      reply.header('cache-control', path.startsWith('assets/') ? 'public, max-age=31536000, immutable' : 'no-cache');
      return reply.sendFile(path);
    }
    if (path.startsWith('assets/')) throw notFound();
    reply.header('cache-control', 'no-cache');
    return reply.sendFile('index.html');
  });
}
