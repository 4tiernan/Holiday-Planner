import { count } from 'drizzle-orm';
import { join } from 'node:path';
import { buildApp } from './app.ts';
import { loadConfig } from './config.ts';
import { openDb } from './db/index.ts';
import { users } from './db/schema.ts';
import { randomToken } from './lib/crypto.ts';

const config = loadConfig();
const { db, sqlite } = openDb(join(config.dataDir, 'planner.db'));
const setupCode = randomToken(12);
const app = await buildApp({
  config, db, setupCode,
  logger: {
    level: config.logLevel,
    // The part after "?" holds place searches and document names, which don't belong in a log.
    serializers: { req: (r) => ({ method: r.method, url: r.url.split('?')[0], remoteAddress: r.socket?.remoteAddress }) },
  },
});

await app.listen({ host: config.host, port: config.port });
if (db.select({ n: count() }).from(users).get()!.n === 0)
  app.log.warn(`No accounts yet. Create the first one with this invite code: ${config.inviteCode ? '(your REGISTRATION_INVITE_CODE)' : setupCode}`);
if (config.production && !config.trustedProxies.length)
  app.log.warn('TRUSTED_PROXY_IPS is empty: all visitors through the tunnel will share one rate limit');

for (const signal of ['SIGTERM', 'SIGINT'] as const)
  process.once(signal, async () => {
    await app.close();
    sqlite.close();
    process.exit(0);
  });
