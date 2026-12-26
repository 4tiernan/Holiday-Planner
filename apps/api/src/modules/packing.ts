import { and, asc, eq, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { randomUUID } from 'node:crypto';
import { packingCreateSchema, packingUpdateSchema, type PackingItem } from '@hp/shared';
import { packingItems, participants } from '../db/schema.ts';
import { audit } from '../lib/audit.ts';
import { HttpError, notFound } from '../lib/errors.ts';

export async function packingRoutes(app: FastifyInstance) {
  const { db } = app;
  const editor = { config: { tripRole: 'editor' } } as const;
  const shape = {
    id: packingItems.id, name: packingItems.name, assigneeId: packingItems.assigneeId, done: packingItems.done,
    // Nobody's own item is the group's, such as after its owner was taken off the trip.
    shared: sql<boolean>`(${packingItems.shared} OR ${packingItems.assigneeId} IS NULL)`.mapWith(Boolean),
  };
  const where = (tripId: string, id: string) => and(eq(packingItems.tripId, tripId), eq(packingItems.id, id));
  const assertPerson = (tripId: string, id: string | null | undefined) => {
    if (id && !db.select().from(participants).where(and(eq(participants.id, id), eq(participants.tripId, tripId))).get())
      throw new HttpError(400, 'unknown_person', 'That person is no longer on the trip');
  };

  app.get('/trips/:tripId/packing', { config: { tripRole: 'viewer' } }, async (req): Promise<PackingItem[]> =>
    db.select(shape).from(packingItems).where(eq(packingItems.tripId, req.trip.id)).orderBy(asc(packingItems.createdAt), asc(packingItems.id)).all());

  app.post('/trips/:tripId/packing', editor, async (req, reply) => {
    const body = packingCreateSchema.parse(req.body);
    assertPerson(req.trip.id, body.assigneeId);
    if (db.select({ n: sql<number>`count(*)` }).from(packingItems).where(eq(packingItems.tripId, req.trip.id)).get()!.n >= 1000)
      throw new HttpError(400, 'too_many_items', 'A packing list can have at most 1000 items');
    const row = db.insert(packingItems).values({ id: randomUUID(), tripId: req.trip.id, ...body, createdAt: Date.now() }).returning(shape).get();
    audit(req, 'packing.added', { tripId: req.trip.id, detail: { item: row.id } });
    return reply.code(201).send(row);
  });

  app.patch('/trips/:tripId/packing/:itemId', editor, async (req) => {
    const { itemId } = req.params as { itemId: string };
    const changes = packingUpdateSchema.parse(req.body);
    assertPerson(req.trip.id, changes.assigneeId);
    if (!Object.keys(changes).length) throw new HttpError(400, 'invalid_input', 'Nothing to change');
    const row = db.update(packingItems).set(changes).where(where(req.trip.id, itemId)).returning(shape).get();
    if (!row) throw notFound();
    audit(req, 'packing.updated', { tripId: req.trip.id, detail: { item: itemId, ...('done' in changes && { done: changes.done }) } });
    return row;
  });

  app.delete('/trips/:tripId/packing/:itemId', editor, async (req, reply) => {
    const { itemId } = req.params as { itemId: string };
    if (!db.delete(packingItems).where(where(req.trip.id, itemId)).run().changes) throw notFound();
    audit(req, 'packing.deleted', { tripId: req.trip.id, detail: { item: itemId } });
    return reply.code(204).send();
  });
}
