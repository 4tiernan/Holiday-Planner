import { and, asc, count, eq, gt, or, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { randomUUID } from 'node:crypto';
import {
  inviteAcceptSchema,
  inviteCreateSchema,
  memberAddSchema,
  memberUpdateSchema,
  participantSchema,
  roleAtLeast,
  type Invite,
  type Member,
  type Participant,
  type Role,
} from '@hp/shared';
import type { Db } from '../db/index.ts';
import { participants, tripInvites, tripMembers, users } from '../db/schema.ts';
import { audit } from '../lib/audit.ts';
import { randomToken, sha256 } from '../lib/crypto.ts';
import { HttpError, notFound } from '../lib/errors.ts';

type Tx = Pick<Db, 'select' | 'insert' | 'update' | 'delete'>;

export const findInvite = (db: Tx, token: string) =>
  db
    .select()
    .from(tripInvites)
    .where(and(eq(tripInvites.tokenHash, sha256(token)), gt(tripInvites.expiresAt, Date.now())))
    .get();

/** Adds a member and their cost-splitting participant. Never lowers an existing role. */
export function joinTrip(db: Tx, tripId: string, user: { id: string; displayName: string }, role: Role) {
  const where = and(eq(tripMembers.tripId, tripId), eq(tripMembers.userId, user.id));
  const existing = db.select().from(tripMembers).where(where).get();
  if (!existing) db.insert(tripMembers).values({ tripId, userId: user.id, role, createdAt: Date.now() }).run();
  else if (!roleAtLeast(existing.role, role)) db.update(tripMembers).set({ role }).where(where).run();
  db.insert(participants)
    .values({ id: randomUUID(), tripId, userId: user.id, name: user.displayName, createdAt: Date.now() })
    .onConflictDoNothing()
    .run();
}

export async function sharingRoutes(app: FastifyInstance) {
  const { db } = app;
  const viewer = { config: { tripRole: 'viewer' } } as const;
  const editor = { config: { tripRole: 'editor' } } as const;
  const owner = { config: { tripRole: 'owner' } } as const;

  // --- members -------------------------------------------------------------
  const listMembers = (tripId: string): Member[] =>
    db
      .select({
        userId: users.id,
        username: users.username,
        displayName: users.displayName,
        role: tripMembers.role,
      })
      .from(tripMembers)
      .innerJoin(users, eq(users.id, tripMembers.userId))
      .where(eq(tripMembers.tripId, tripId))
      .orderBy(asc(tripMembers.createdAt))
      .all();

  const memberWhere = (tripId: string, userId: string) =>
    and(eq(tripMembers.tripId, tripId), eq(tripMembers.userId, userId));

  function assertNotLastOwner(tx: Tx, tripId: string, userId: string) {
    const target = tx.select().from(tripMembers).where(memberWhere(tripId, userId)).get();
    if (!target) throw notFound();
    const owners = tx
      .select({ n: count() })
      .from(tripMembers)
      .where(and(eq(tripMembers.tripId, tripId), eq(tripMembers.role, 'owner')))
      .get()!.n;
    if (target.role === 'owner' && owners === 1)
      throw new HttpError(409, 'last_owner', 'A trip needs at least one owner. Make someone else an owner first');
  }

  app.get('/trips/:tripId/members', viewer, async (req) => listMembers(req.trip.id));

  app.post(
    '/trips/:tripId/members',
    { config: { tripRole: 'owner', rateLimit: { max: 20, timeWindow: '10 minutes' } } },
    async (req, reply) => {
      const { identifier, role } = memberAddSchema.parse(req.body);
      const user = db
        .select()
        .from(users)
        .where(or(eq(users.email, identifier), eq(users.username, identifier)))
        .get();
      if (!user) throw new HttpError(404, 'no_such_user', 'No account with that email or username. Send an invite link instead');
      if (db.select().from(tripMembers).where(memberWhere(req.trip.id, user.id)).get())
        throw new HttpError(409, 'already_member', 'That person is already on this trip');
      db.transaction((tx) => joinTrip(tx, req.trip.id, user, role));
      audit(req, 'trip.member_added', { tripId: req.trip.id, detail: { member: user.id, role } });
      return reply.code(201).send(listMembers(req.trip.id));
    },
  );

  app.patch('/trips/:tripId/members/:userId', owner, async (req) => {
    const { userId } = req.params as { userId: string };
    const { role } = memberUpdateSchema.parse(req.body);
    db.transaction((tx) => {
      if (role !== 'owner') assertNotLastOwner(tx, req.trip.id, userId);
      const before = tx.select().from(tripMembers).where(memberWhere(req.trip.id, userId)).get();
      // Otherwise an old link could give someone back the access that was just taken away.
      if (before && !roleAtLeast(role, before.role)) tx.delete(tripInvites).where(eq(tripInvites.tripId, req.trip.id)).run();
      const done = tx.update(tripMembers).set({ role }).where(memberWhere(req.trip.id, userId)).run();
      if (!done.changes) throw notFound();
    });
    audit(req, 'trip.member_role', { tripId: req.trip.id, detail: { member: userId, role } });
    return listMembers(req.trip.id);
  });

  // Owners can remove anyone; everybody else can only leave.
  app.delete('/trips/:tripId/members/:userId', viewer, async (req, reply) => {
    const { userId } = req.params as { userId: string };
    const leaving = userId === req.userId;
    if (!leaving && req.trip.role !== 'owner')
      throw new HttpError(403, 'forbidden', 'You do not have permission to do that');
    db.transaction((tx) => {
      assertNotLastOwner(tx, req.trip.id, userId);
      tx.delete(tripMembers).where(memberWhere(req.trip.id, userId)).run();
      // Otherwise a removed person could walk straight back in with an old link.
      tx.delete(tripInvites).where(and(eq(tripInvites.tripId, req.trip.id), leaving ? eq(tripInvites.createdBy, userId) : undefined)).run();
    });
    audit(req, leaving ? 'trip.left' : 'trip.member_removed', { tripId: req.trip.id, detail: { member: userId } });
    return reply.code(204).send();
  });

  // --- invite links --------------------------------------------------------
  app.get('/trips/:tripId/invites', owner, async (req): Promise<Invite[]> =>
    db
      .select({
        id: tripInvites.id,
        role: tripInvites.role,
        createdAt: tripInvites.createdAt,
        expiresAt: tripInvites.expiresAt,
      })
      .from(tripInvites)
      .where(and(eq(tripInvites.tripId, req.trip.id), gt(tripInvites.expiresAt, Date.now())))
      .orderBy(asc(tripInvites.createdAt))
      .all(),
  );

  app.post('/trips/:tripId/invites', owner, async (req, reply) => {
    const { role, expiresInDays } = inviteCreateSchema.parse(req.body);
    const token = randomToken();
    const id = randomUUID();
    const now = Date.now();
    db.insert(tripInvites)
      .values({
        id,
        tripId: req.trip.id,
        tokenHash: sha256(token),
        role,
        createdBy: req.userId,
        createdAt: now,
        expiresAt: now + expiresInDays * 86_400_000,
      })
      .run();
    audit(req, 'trip.invite_created', { tripId: req.trip.id, detail: { invite: id, role } });
    // The only time the token is ever available; the database keeps just its hash.
    return reply.code(201).send({ id, token });
  });

  app.delete('/trips/:tripId/invites/:inviteId', owner, async (req, reply) => {
    const { inviteId } = req.params as { inviteId: string };
    const gone = db
      .delete(tripInvites)
      .where(and(eq(tripInvites.id, inviteId), eq(tripInvites.tripId, req.trip.id)))
      .run();
    if (!gone.changes) throw notFound();
    audit(req, 'trip.invite_revoked', { tripId: req.trip.id, detail: { invite: inviteId } });
    return reply.code(204).send();
  });

  app.post('/invites/accept', { config: { rateLimit: { max: 20, timeWindow: '10 minutes' } } }, async (req) => {
    const { token } = inviteAcceptSchema.parse(req.body);
    const tripId = db.transaction((tx) => {
      const invite = findInvite(tx, token);
      if (!invite) throw new HttpError(404, 'invalid_invite', 'This invite link has expired or been revoked');
      const user = tx.select().from(users).where(eq(users.id, req.userId)).get()!;
      joinTrip(tx, invite.tripId, user, invite.role);
      return invite.tripId;
    });
    audit(req, 'trip.invite_accepted', { tripId });
    return { tripId };
  });

  // --- participants (people costs are split between) -------------------------
  const participantWhere = (tripId: string, id: string) =>
    and(eq(participants.tripId, tripId), eq(participants.id, id));
  const shape = { id: participants.id, name: participants.name, userId: participants.userId };

  app.get('/trips/:tripId/participants', viewer, async (req): Promise<Participant[]> =>
    db.select(shape).from(participants).where(eq(participants.tripId, req.trip.id)).orderBy(asc(participants.createdAt)).all(),
  );

  app.post('/trips/:tripId/participants', editor, async (req, reply) => {
    const { name } = participantSchema.parse(req.body);
    const row = db
      .insert(participants)
      .values({ id: randomUUID(), tripId: req.trip.id, name, createdAt: Date.now() })
      .returning(shape)
      .get();
    audit(req, 'trip.participant_added', { tripId: req.trip.id, detail: { participant: row.id } });
    return reply.code(201).send(row);
  });

  app.patch('/trips/:tripId/participants/:participantId', editor, async (req) => {
    const { participantId } = req.params as { participantId: string };
    const { name } = participantSchema.parse(req.body);
    const row = db
      .update(participants)
      .set({ name })
      .where(participantWhere(req.trip.id, participantId))
      .returning(shape)
      .get();
    if (!row) throw notFound();
    audit(req, 'trip.participant_updated', { tripId: req.trip.id, detail: { participant: participantId } });
    return row;
  });

  app.delete('/trips/:tripId/participants/:participantId', editor, async (req, reply) => {
    const { participantId } = req.params as { participantId: string };
    db.transaction((tx) => {
      const person = tx.select().from(participants).where(participantWhere(req.trip.id, participantId)).get();
      if (!person) throw notFound();
      const used = tx.get<{ n: number }>(sql`SELECT
        EXISTS (SELECT 1 FROM expenses WHERE paid_by = ${participantId})
        OR EXISTS (SELECT 1 FROM expense_shares WHERE participant_id = ${participantId})
        OR EXISTS (SELECT 1 FROM payments WHERE from_id = ${participantId} OR to_id = ${participantId}) AS n`);
      if (used?.n) throw new HttpError(409, 'has_expenses', `${person.name} is part of some expenses. Change or delete those first`);
      tx.delete(participants).where(participantWhere(req.trip.id, participantId)).run();
    });
    audit(req, 'trip.participant_removed', { tripId: req.trip.id, detail: { participant: participantId } });
    return reply.code(204).send();
  });
}
