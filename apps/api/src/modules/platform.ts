import { and, asc, eq, gt } from 'drizzle-orm';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { randomUUID } from 'node:crypto';
import { platformInviteCreateSchema, type PlatformInvite } from '@hp/shared';
import type { Db } from '../db/index.ts';
import { platformInvites, users } from '../db/schema.ts';
import { audit } from '../lib/audit.ts';
import { randomToken, sha256 } from '../lib/crypto.ts';
import { HttpError, notFound } from '../lib/errors.ts';

const INVITE_MS = 7 * 86_400_000;

export const findPlatformInvite = (db: Pick<Db, 'select'>, token: string) =>
  db.select().from(platformInvites)
    .where(and(eq(platformInvites.tokenHash, sha256(token)), gt(platformInvites.expiresAt, Date.now()))).get();

/** Invitations to create an account, without sharing any trip. Only for the admin. */
export async function platformRoutes(app: FastifyInstance) {
  const { db } = app;
  const assertAdmin = (req: FastifyRequest) => {
    if (!db.select({ is: users.isAdmin }).from(users).where(eq(users.id, req.userId)).get()?.is)
      throw new HttpError(403, 'forbidden', 'Only the admin can invite people to Holiday Planner');
  };

  app.get('/platform-invites', async (req): Promise<PlatformInvite[]> => {
    assertAdmin(req);
    return db.select({ id: platformInvites.id, email: platformInvites.email, createdAt: platformInvites.createdAt, expiresAt: platformInvites.expiresAt })
      .from(platformInvites).where(gt(platformInvites.expiresAt, Date.now())).orderBy(asc(platformInvites.createdAt)).all();
  });

  app.post('/platform-invites', { config: { rateLimit: { max: 30, timeWindow: '1 hour' } } }, async (req, reply) => {
    assertAdmin(req);
    const { email } = platformInviteCreateSchema.parse(req.body);
    if (db.select({ id: users.id }).from(users).where(eq(users.email, email)).get())
      throw new HttpError(409, 'account_exists', 'There is already an account with that email');
    const token = randomToken();
    const now = Date.now();
    const row = { id: randomUUID(), email, createdAt: now, expiresAt: now + INVITE_MS };
    db.transaction((tx) => {
      // A new link for the same person replaces the old one.
      tx.delete(platformInvites).where(eq(platformInvites.email, email)).run();
      tx.insert(platformInvites).values({ ...row, tokenHash: sha256(token), createdBy: req.userId }).run();
    });
    audit(req, 'platform.invite_created', { detail: { invite: row.id } });
    return reply.code(201).send({ ...row, token });
  });

  app.delete('/platform-invites/:inviteId', async (req, reply) => {
    assertAdmin(req);
    const { inviteId } = req.params as { inviteId: string };
    if (!db.delete(platformInvites).where(eq(platformInvites.id, inviteId)).run().changes) throw notFound();
    audit(req, 'platform.invite_revoked', { detail: { invite: inviteId } });
    return reply.code(204).send();
  });
}
