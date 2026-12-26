import type { FastifyRequest } from 'fastify';
import { auditLog } from '../db/schema.ts';

export function audit(
  req: FastifyRequest,
  action: string,
  opts: { tripId?: string; userId?: string; detail?: Record<string, unknown> } = {},
) {
  const row = {
    action,
    userId: opts.userId ?? (req.userId || null),
    tripId: opts.tripId ?? null,
    ip: req.clientIp,
    detail: opts.detail ?? null,
  };
  req.server.db.insert(auditLog).values({ at: Date.now(), ...row }).run();
  req.log.info({ audit: row }, action);
}
