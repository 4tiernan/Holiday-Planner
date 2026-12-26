import { and, asc, eq, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { randomUUID } from 'node:crypto';
import { tripCreateSchema, tripUpdateSchema, type Trip } from '@hp/shared';
import { days, documents, images, stops, tripMembers, trips, users } from '../db/schema.ts';
import { audit } from '../lib/audit.ts';
import { HttpError } from '../lib/errors.ts';
import { joinTrip } from './sharing.ts';

export async function tripRoutes(app: FastifyInstance) {
  const { db } = app;

  const tripsFor = (userId: string, tripId?: string): Trip[] =>
    db
      .select({
        id: trips.id,
        name: trips.name,
        startDate: trips.startDate,
        currency: trips.currency,
        notes: trips.notes,
        version: trips.version,
        role: tripMembers.role,
      })
      .from(trips)
      .innerJoin(tripMembers, eq(tripMembers.tripId, trips.id))
      .where(and(eq(tripMembers.userId, userId), tripId ? eq(trips.id, tripId) : undefined))
      .orderBy(asc(trips.startDate))
      .all();

  app.get('/trips', async (req) => tripsFor(req.userId));

  app.post('/trips', async (req, reply) => {
    const { days: dayCount, ...body } = tripCreateSchema.parse(req.body);
    const id = randomUUID();
    const now = Date.now();
    db.transaction((tx) => {
      const user = tx.select().from(users).where(eq(users.id, req.userId)).get()!;
      tx.insert(trips).values({ id, ...body, createdAt: now, updatedAt: now }).run();
      joinTrip(tx, id, user, 'owner');
      tx.insert(days)
        .values(Array.from({ length: dayCount }, (_, position) => ({ id: randomUUID(), tripId: id, position })))
        .run();
    });
    audit(req, 'trip.created', { tripId: id });
    return reply.code(201).send(tripsFor(req.userId, id)[0]);
  });

  app.get('/trips/:tripId', { config: { tripRole: 'viewer' } }, async (req) => tripsFor(req.userId, req.trip.id)[0]);

  app.patch('/trips/:tripId', { config: { tripRole: 'editor' } }, async (req) => {
    const { version, ...changes } = tripUpdateSchema.parse(req.body);
    const done = db
      .update(trips)
      .set({ ...changes, version: sql`${trips.version} + 1`, updatedAt: Date.now() })
      .where(and(eq(trips.id, req.trip.id), eq(trips.version, version)))
      .run();
    const current = tripsFor(req.userId, req.trip.id)[0];
    if (!done.changes)
      throw new HttpError(409, 'version_conflict', 'Someone else changed this trip while you were editing', { current });
    audit(req, 'trip.updated', { tripId: req.trip.id, detail: { fields: Object.keys(changes) } });
    return current;
  });

  app.delete('/trips/:tripId', { config: { tripRole: 'owner' } }, async (req, reply) => {
    const covers = db.select({ id: images.id }).from(images).where(eq(images.tripId, req.trip.id)).all();
    const docs = db.select({ id: documents.id }).from(documents).where(eq(documents.tripId, req.trip.id)).all();
    db.transaction((tx) => {
      tx.delete(stops).where(eq(stops.tripId, req.trip.id)).run(); // before the days they belong to
      tx.delete(trips).where(eq(trips.id, req.trip.id)).run();
    });
    await app.files.removeImages(covers.map((i) => i.id));
    await app.files.removeDocuments(docs.map((d) => d.id));
    audit(req, 'trip.deleted', { tripId: req.trip.id });
    return reply.code(204).send();
  });
}
