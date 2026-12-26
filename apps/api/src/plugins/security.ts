import cookie from '@fastify/cookie';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import { and, eq, gt } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { roleAtLeast } from '@hp/shared';
import { sessions, tripMembers } from '../db/schema.ts';
import { stillMember } from '../lib/membership.ts';
import { clientIpResolver, rateKey } from '../lib/client-ip.ts';
import { sha256 } from '../lib/crypto.ts';
import { HttpError, notFound } from '../lib/errors.ts';

export const cookieName = (secure: boolean) => (secure ? '__Host-hp_session' : 'hp_session');
const MAP_TILES = 'https://tiles.openfreemap.org';
const SAFE = new Set(['GET', 'HEAD', 'OPTIONS']);

/** Runs on the root instance so the hooks cover every route, including ones added later. */
export async function security(app: FastifyInstance) {
  const { cfg, db } = app;
  const resolveIp = clientIpResolver(cfg.trustedProxies);

  app.decorateRequest('clientIp', '');
  app.decorateRequest('userId', '');
  app.decorateRequest('sessionId', '');
  app.decorateRequest('trip', null as never);

  // Fail at startup if somebody adds a trip route without saying who may use it.
  app.addHook('onRoute', (r) => {
    if (r.url.includes(':tripId') && !r.config?.tripRole)
      throw new Error(`Route ${String(r.method)} ${r.url} needs config.tripRole`);
  });

  app.addHook('onRequest', async (req, reply) => {
    req.clientIp = resolveIp(req.socket.remoteAddress, req.headers['cf-connecting-ip']);
    if (req.url.startsWith('/api')) reply.header('cache-control', 'no-store');
  });

  await app.register(helmet, {
    contentSecurityPolicy: {
      useDefaults: false,
      directives: {
        defaultSrc: ["'none'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'"],
        imgSrc: ["'self'", 'data:', 'blob:', MAP_TILES],
        fontSrc: ["'self'"],
        connectSrc: ["'self'", MAP_TILES],
        manifestSrc: ["'self'"],
        workerSrc: ["'self'"],
        baseUri: ["'none'"],
        formAction: ["'self'"],
        frameAncestors: ["'none'"],
      },
    },
    frameguard: { action: 'deny' },
    referrerPolicy: { policy: 'no-referrer' },
    hsts: cfg.secureCookies ? { maxAge: 31_536_000, includeSubDomains: false } : false,
  });
  await app.register(cookie);
  await app.register(rateLimit, {
    max: 300,
    timeWindow: '1 minute',
    keyGenerator: (req) => rateKey(req.clientIp),
  });

  app.addHook('onRequest', async (req) => {
    // CSRF: browsers always send Origin on state-changing requests.
    if (!SAFE.has(req.method) && !cfg.origins.includes(req.headers.origin ?? ''))
      throw new HttpError(403, 'bad_origin', 'Request blocked: unexpected origin');

    if (req.routeOptions.config.public) return;

    const token = req.cookies[cookieName(cfg.secureCookies)];
    const now = Date.now();
    const session =
      token &&
      db
        .select()
        .from(sessions)
        .where(and(eq(sessions.tokenHash, sha256(token)), gt(sessions.expiresAt, now)))
        .get();
    if (!session) throw new HttpError(401, 'unauthenticated', 'Please sign in');
    req.userId = session.userId;
    req.sessionId = session.id;
    if (now - session.lastSeenAt > 5 * 60_000)
      db.update(sessions).set({ lastSeenAt: now, ip: req.clientIp }).where(eq(sessions.id, session.id)).run();

    const need = req.routeOptions.config.tripRole;
    if (need) {
      const { tripId } = req.params as { tripId: string };
      const member = db
        .select({ role: tripMembers.role })
        .from(tripMembers)
        .where(and(eq(tripMembers.tripId, tripId), eq(tripMembers.userId, req.userId), stillMember()))
        .get();
      if (!member) throw notFound(); // never reveals whether the trip exists
      if (!roleAtLeast(member.role, need))
        throw new HttpError(403, 'forbidden', 'You do not have permission to do that');
      req.trip = { id: tripId, role: member.role };
    }
  });
}
