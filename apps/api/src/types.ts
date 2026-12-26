import type { Role } from '@hp/shared';
import type { Config } from './config.ts';
import type { Db } from './db/index.ts';

declare module 'fastify' {
  interface FastifyContextConfig {
    /** Reachable without a session. Everything else is denied by default. */
    public?: boolean;
    /** Minimum trip role. Mandatory on every route containing :tripId. */
    tripRole?: Role;
  }
  interface FastifyRequest {
    clientIp: string;
    userId: string;
    sessionId: string;
    trip: { id: string; role: Role };
  }
  interface FastifyInstance {
    db: Db;
    cfg: Config;
  }
}
