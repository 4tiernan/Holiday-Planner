import Fastify, { type FastifyError, type FastifyServerOptions, type RouteOptions } from 'fastify';
import { eq, lt } from 'drizzle-orm';
import { ZodError } from 'zod';
import './types.ts';
import type { Config } from './config.ts';
import type { Db } from './db/index.ts';
import { auditLog, platformInvites, sessions, tripInvites, tripMembers, trips } from './db/schema.ts';
import { randomToken } from './lib/crypto.ts';
import { HttpError } from './lib/errors.ts';
import { FileStore } from './lib/files.ts';
import type { SafeFetchOptions } from './lib/safe-fetch.ts';
import { authRoutes } from './modules/auth.ts';
import { exportRoutes } from './modules/export.ts';
import { fileRoutes } from './modules/files.ts';
import { itineraryRoutes } from './modules/itinerary.ts';
import { moneyRoutes } from './modules/money.ts';
import { packingRoutes } from './modules/packing.ts';
import { photoRoutes } from './modules/photos.ts';
import { platformRoutes } from './modules/platform.ts';
import { extendTemporaryMembers, sharingRoutes } from './modules/sharing.ts';
import { tripRoutes } from './modules/trips.ts';
import { security } from './plugins/security.ts';
import { web } from './plugins/web.ts';
import { Cache, fetchJson as realFetchJson, type FetchJson } from './services/external.ts';
import { GeocodingService } from './services/geocoding.ts';
import { ItineraryService } from './services/itinerary.ts';
import { RatesService } from './services/rates.ts';
import { RoutingService } from './services/routing.ts';
import { TripEvents } from './services/trip-events.ts';
import { WeatherService } from './services/weather.ts';

const AUDIT_MS = 2 * 365 * 24 * 3_600_000;

export interface AppOptions {
  config: Config;
  db: Db;
  logger?: FastifyServerOptions['logger'];
  /** Lets the owner claim a fresh install; printed in the server log. */
  setupCode?: string;
  /** Used by tests to check every registered route. */
  onRoute?: (route: RouteOptions) => void;
  /** Replaced in tests so they never touch the network. */
  fetchJson?: FetchJson;
  safeFetchOverrides?: Partial<SafeFetchOptions>;
}

export async function buildApp({
  config, db, logger = false, setupCode = randomToken(12), onRoute, fetchJson = realFetchJson, safeFetchOverrides = {},
}: AppOptions) {
  const app = Fastify({ logger, bodyLimit: 64 * 1024, trustProxy: false, forceCloseConnections: true });
  app.decorate('db', db);
  app.decorate('cfg', config);
  const cache = new Cache(db);
  const tripEvents = new TripEvents();
  const routing = new RoutingService(cache, fetchJson, config.osrmUrl);
  app.decorate('files', new FileStore(config.dataDir));
  app.decorate('tripEvents', tripEvents);
  app.decorate('geocoding', new GeocodingService(cache, fetchJson, config.photonUrl));
  app.decorate('weather', new WeatherService(cache, fetchJson));
  app.decorate('rates', new RatesService(cache, fetchJson));
  app.decorate('itinerary', new ItineraryService(db, routing, tripEvents, (err) => app.log.warn({ err }, 'route lookup failed')));
  app.decorate('safeFetchOverrides', safeFetchOverrides);
  app.removeContentTypeParser('text/plain'); // JSON only

  app.setErrorHandler((err: FastifyError | HttpError | ZodError, req, reply) => {
    if (err instanceof ZodError) {
      const fields = Object.fromEntries(err.issues.map((i) => [i.path.join('.'), i.message]));
      return reply.code(400).send({ error: 'invalid_input', message: err.issues[0]?.message ?? 'Invalid input', fields });
    }
    if (err instanceof HttpError)
      return reply.code(err.statusCode).send({ error: err.code, message: err.message, ...err.extra });
    const status = err.statusCode ?? 500;
    if (status === 413) return reply.code(413).send({ error: 'too_large', message: 'That file is too large' });
    if (status === 429)
      return reply.code(429).send({ error: 'rate_limited', message: 'Too many requests. Please wait and try again' });
    if (status >= 400 && status < 500) return reply.code(status).send({ error: 'bad_request', message: 'Bad request' });
    req.log.error({ err }, 'unhandled error');
    return reply.code(500).send({ error: 'server_error', message: 'Something went wrong' });
  });
  app.setNotFoundHandler((_req, reply) => reply.code(404).send({ error: 'not_found', message: 'Not found' }));

  if (onRoute) app.addHook('onRoute', onRoute);
  await security(app);

  // Any successful change to a trip refreshes everyone who has it open.
  app.addHook('onResponse', async (req, reply) => {
    if (!req.trip || req.method === 'GET' || req.method === 'HEAD' || reply.statusCode >= 400) return;
    if (db.select({ id: trips.id }).from(trips).where(eq(trips.id, req.trip.id)).get()) extendTemporaryMembers(db, req.trip.id);
    tripEvents.changed(req.trip.id);
  });

  app.get('/api/health', { config: { public: true } }, async () => ({ status: 'ok' }));
  await app.register(authRoutes, { prefix: '/api/auth', setupCode });
  await app.register(platformRoutes, { prefix: '/api' });
  await app.register(tripRoutes, { prefix: '/api' });
  await app.register(sharingRoutes, { prefix: '/api' });
  await app.register(itineraryRoutes, { prefix: '/api' });
  for (const routes of [fileRoutes, moneyRoutes, packingRoutes, photoRoutes, exportRoutes]) await app.register(routes, { prefix: '/api' });
  await web(app);

  const prune = () => {
    const now = Date.now();
    for (const table of [sessions, tripInvites, platformInvites]) db.delete(table).where(lt(table.expiresAt, now)).run();
    // People keep their account when a temporary link's time is up, just not the trip.
    for (const m of db.delete(tripMembers).where(lt(tripMembers.expiresAt, now)).returning().all())
      db.insert(auditLog).values({ at: now, action: 'trip.access_ended', userId: m.userId, tripId: m.tripId, ip: 'system' }).run();
    db.delete(auditLog).where(lt(auditLog.at, Date.now() - AUDIT_MS)).run();
    cache.prune();
  };
  const timer = setInterval(prune, 3_600_000);
  timer.unref();
  app.addHook('onClose', () => clearInterval(timer));
  return app;
}
