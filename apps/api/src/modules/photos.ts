import { and, asc, eq, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { MAX_PHOTO_BYTES, localDate, photoUpdateSchema, wallToUtc, type Photo } from '@hp/shared';
import { photos, stops } from '../db/schema.ts';
import { audit } from '../lib/audit.ts';
import { HttpError, notFound } from '../lib/errors.ts';

const MAX_PHOTOS = 5000;
export const photoShape = {
  id: photos.id, stopId: photos.stopId, caption: photos.caption, width: photos.width, height: photos.height,
  takenAt: photos.takenAt, createdAt: photos.createdAt,
};

export async function photoRoutes(app: FastifyInstance) {
  const { db, files, itinerary } = app;
  const where = (tripId: string, id: string) => and(eq(photos.tripId, tripId), eq(photos.id, id));
  const findStop = (tripId: string, id: string) => {
    const s = db.select().from(stops).where(and(eq(stops.id, id), eq(stops.tripId, tripId))).get();
    if (!s) throw notFound();
    return s;
  };

  app.addContentTypeParser('application/octet-stream', { parseAs: 'buffer' }, (_req, body, done) => done(null, body));

  app.get('/trips/:tripId/photos', { config: { tripRole: 'viewer' } }, async (req): Promise<Photo[]> =>
    db.select(photoShape).from(photos).where(eq(photos.tripId, req.trip.id))
      .orderBy(asc(sql`coalesce(${photos.takenAt}, ${photos.createdAt})`)).all());

  app.post('/trips/:tripId/photos',
    { bodyLimit: MAX_PHOTO_BYTES, config: { tripRole: 'editor', rateLimit: { max: 300, timeWindow: '10 minutes' } } },
    async (req, reply) => {
      const { stopId } = z.object({ stopId: z.uuid().optional() }).parse(req.query);
      const stop = stopId ? findStop(req.trip.id, stopId) : undefined;
      if (!Buffer.isBuffer(req.body) || !req.body.length) throw new HttpError(400, 'empty_file', 'That file is empty');
      if (db.select({ n: sql<number>`count(*)` }).from(photos).where(eq(photos.tripId, req.trip.id)).get()!.n >= MAX_PHOTOS)
        throw new HttpError(400, 'too_many_photos', `A trip can have at most ${MAX_PHOTOS} photos`);
      const saved = await files.savePhoto(req.body);
      let row: Photo;
      try {
        const plan = itinerary.load(req.trip.id, req.trip.role);
        // Cameras do not record a timezone, so use that of wherever the photo's day was spent.
        const day = saved.taken && plan.days.findLast((d) => d.date <= saved.taken!.slice(0, 10));
        const near = stop ?? plan.stops.findLast((s) => day && localDate(s.arriveAt, s.tz) <= day.date) ?? plan.stops[0];
        row = db.insert(photos).values({
          id: saved.id, tripId: req.trip.id, stopId: stopId ?? null, width: saved.width, height: saved.height,
          takenAt: saved.taken ? wallToUtc(saved.taken, near?.tz ?? 'UTC') : null, uploadedBy: req.userId, createdAt: Date.now(),
        }).returning(photoShape).get();
      } catch (e) {
        await files.removePhotos([saved.id]);
        throw e;
      }
      audit(req, 'photo.uploaded', { tripId: req.trip.id, detail: { photo: row.id } });
      return reply.code(201).send(row);
    });

  app.patch('/trips/:tripId/photos/:photoId', { config: { tripRole: 'editor' } }, async (req) => {
    const { photoId } = req.params as { photoId: string };
    const changes = photoUpdateSchema.parse(req.body);
    if (changes.stopId) findStop(req.trip.id, changes.stopId);
    if (!Object.keys(changes).length) throw new HttpError(400, 'invalid_input', 'Nothing to change');
    const row = db.update(photos).set(changes).where(where(req.trip.id, photoId)).returning(photoShape).get();
    if (!row) throw notFound();
    audit(req, 'photo.updated', { tripId: req.trip.id, detail: { photo: photoId } });
    return row;
  });

  app.delete('/trips/:tripId/photos/:photoId', { config: { tripRole: 'editor' } }, async (req, reply) => {
    const { photoId } = req.params as { photoId: string };
    if (!db.delete(photos).where(where(req.trip.id, photoId)).run().changes) throw notFound();
    await files.removePhotos([photoId]);
    audit(req, 'photo.deleted', { tripId: req.trip.id, detail: { photo: photoId } });
    return reply.code(204).send();
  });

  app.get('/trips/:tripId/photos/:photoId/content', { config: { tripRole: 'viewer', rateLimit: { max: 1500, timeWindow: '1 minute' } } }, async (req, reply) => {
    const { photoId } = req.params as { photoId: string };
    const { size } = z.object({ size: z.enum(['thumb', 'full']).default('full') }).parse(req.query);
    const row = db.select().from(photos).where(where(req.trip.id, photoId)).get();
    if (!row) throw notFound();
    const etag = `"${row.id}-${size}"`;
    reply.header('cache-control', 'private, no-cache').header('etag', etag);
    if (req.headers['if-none-match'] === etag) return reply.code(304).send();
    return reply.type(size === 'thumb' ? 'image/webp' : 'image/jpeg').send(files.open(files.photoPath(row.id, size === 'thumb')));
  });
}
