import { and, count, desc, eq } from 'drizzle-orm';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import {
  MAX_DOCUMENT_BYTES, MAX_IMAGE_UPLOAD_BYTES, documentUpdateSchema, imageUrlSchema, roleAtLeast, type TripDocument,
} from '@hp/shared';
import { documents, images, stops } from '../db/schema.ts';
import { audit } from '../lib/audit.ts';
import { HttpError, notFound } from '../lib/errors.ts';
import { checkDocument, sniffImage } from '../lib/files.ts';
import { findOgImage, safeFetch } from '../lib/safe-fetch.ts';

const MAX_REMOTE_BYTES = 5 * 1024 * 1024;
const MAX_DOCUMENTS = 500;

export async function fileRoutes(app: FastifyInstance) {
  const { db, files, itinerary } = app;
  const uploads = { max: 60, timeWindow: '10 minutes' };

  // Raw bytes, only within this module. Buffered after the session, role and origin checks have passed.
  app.addContentTypeParser('application/octet-stream', { parseAs: 'buffer' }, (_req, body, done) => done(null, body));
  const bytes = (req: FastifyRequest) => {
    if (!Buffer.isBuffer(req.body) || !req.body.length) throw new HttpError(400, 'empty_file', 'That file is empty');
    return req.body;
  };
  const assertStop = (tripId: string, stopId: string) => {
    if (!db.select({ id: stops.id }).from(stops).where(and(eq(stops.id, stopId), eq(stops.tripId, tripId))).get()) throw notFound();
  };

  // --- cover pictures ----------------------------------------------------------
  async function setCover(req: FastifyRequest, stopId: string, data: Buffer) {
    const id = await files.saveCover(data);
    let old: { id: string }[];
    try {
      old = db.transaction((tx) => {
        // The stop may have been deleted while the picture was being processed.
        if (!tx.select().from(stops).where(and(eq(stops.id, stopId), eq(stops.tripId, req.trip.id))).get()) throw notFound();
        const gone = tx.delete(images).where(eq(images.stopId, stopId)).returning({ id: images.id }).all();
        tx.insert(images).values({ id, tripId: req.trip.id, stopId, createdAt: Date.now() }).run();
        return gone;
      });
    } catch (e) {
      await files.removeImages([id]);
      throw e;
    }
    await files.removeImages(old.map((i) => i.id));
    audit(req, 'stop.cover_set', { tripId: req.trip.id, detail: { stop: stopId } });
    return itinerary.load(req.trip.id, req.trip.role);
  }

  app.put('/trips/:tripId/stops/:stopId/cover',
    { bodyLimit: MAX_IMAGE_UPLOAD_BYTES, config: { tripRole: 'editor', rateLimit: uploads } },
    async (req) => {
      const { stopId } = req.params as { stopId: string };
      assertStop(req.trip.id, stopId);
      return setCover(req, stopId, bytes(req));
    });

  app.post('/trips/:tripId/stops/:stopId/cover-from-url',
    { config: { tripRole: 'editor', rateLimit: { max: 20, timeWindow: '10 minutes' } } },
    async (req) => {
      const { stopId } = req.params as { stopId: string };
      const { url } = imageUrlSchema.parse(req.body);
      assertStop(req.trip.id, stopId);
      let picture: Buffer | undefined;
      try {
        let got = await safeFetch(url, { maxBytes: MAX_REMOTE_BYTES, ...app.safeFetchOverrides });
        if (!sniffImage(got.body) && got.contentType.includes('html')) {
          const og = findOgImage(got.body.toString('utf8'), got.url);
          if (og) got = await safeFetch(og, { maxBytes: MAX_REMOTE_BYTES, ...app.safeFetchOverrides });
        }
        if (sniffImage(got.body)) picture = got.body;
      } catch (err) {
        req.log.info({ err }, 'image fetch failed');
      }
      // One message for every failure, so this cannot be used to probe what exists on a network.
      if (!picture)
        throw new HttpError(422, 'no_picture', "Couldn't get a picture from that address. Try a direct image link, or save the picture and upload it");
      return setCover(req, stopId, picture);
    });

  app.delete('/trips/:tripId/stops/:stopId/cover', { config: { tripRole: 'editor' } }, async (req) => {
    const { stopId } = req.params as { stopId: string };
    assertStop(req.trip.id, stopId);
    const gone = db.delete(images).where(and(eq(images.stopId, stopId), eq(images.tripId, req.trip.id))).returning({ id: images.id }).all();
    await files.removeImages(gone.map((i) => i.id));
    audit(req, 'stop.cover_removed', { tripId: req.trip.id, detail: { stop: stopId } });
    return itinerary.load(req.trip.id, req.trip.role);
  });

  app.get('/trips/:tripId/images/:imageId', { config: { tripRole: 'viewer' } }, async (req, reply) => {
    const { imageId } = req.params as { imageId: string };
    const { size } = z.object({ size: z.enum(['thumb', 'full']).default('full') }).parse(req.query);
    const row = db.select().from(images).where(and(eq(images.id, imageId), eq(images.tripId, req.trip.id))).get();
    if (!row) throw notFound();
    // The browser may keep it but must check with us, and so pass the permission check, each time.
    const etag = `"${row.id}-${size}"`;
    reply.header('cache-control', 'private, no-cache').header('etag', etag);
    if (req.headers['if-none-match'] === etag) return reply.code(304).send();
    return reply.type('image/webp').send(files.open(files.imagePath(row.id, size === 'thumb')));
  });

  // --- documents ---------------------------------------------------------------
  const shape = {
    id: documents.id, stopId: documents.stopId, name: documents.name, mime: documents.mime, size: documents.size,
    editorsOnly: documents.editorsOnly, createdAt: documents.createdAt,
  };
  /** Viewers get the same 404 for a hidden document as for one that does not exist. */
  const visible = (req: FastifyRequest, id?: string) =>
    and(
      eq(documents.tripId, req.trip.id),
      id === undefined ? undefined : eq(documents.id, id),
      roleAtLeast(req.trip.role, 'editor') ? undefined : eq(documents.editorsOnly, false),
    );

  app.get('/trips/:tripId/documents', { config: { tripRole: 'viewer' } }, async (req): Promise<TripDocument[]> =>
    db.select(shape).from(documents).where(visible(req)).orderBy(desc(documents.createdAt)).all());

  app.post('/trips/:tripId/documents',
    { bodyLimit: MAX_DOCUMENT_BYTES, config: { tripRole: 'editor', rateLimit: uploads } },
    async (req, reply) => {
      const q = z.object({ name: z.string().min(1).max(300), stopId: z.uuid().optional(), editorsOnly: z.enum(['true', 'false']).default('false') }).parse(req.query);
      if (q.stopId) assertStop(req.trip.id, q.stopId);
      if (db.select({ n: count() }).from(documents).where(eq(documents.tripId, req.trip.id)).get()!.n >= MAX_DOCUMENTS)
        throw new HttpError(400, 'too_many_documents', `A trip can have at most ${MAX_DOCUMENTS} documents`);
      const name = cleanName(q.name);
      const data = bytes(req);
      const mime = await checkDocument(name, data);
      const id = await files.saveDocument(data);
      let row: TripDocument;
      try {
        row = db.insert(documents).values({
          id, tripId: req.trip.id, stopId: q.stopId ?? null, name, mime, size: data.length,
          editorsOnly: q.editorsOnly === 'true', uploadedBy: req.userId, createdAt: Date.now(),
        }).returning(shape).get();
      } catch (e) {
        await files.removeDocuments([id]);
        throw e;
      }
      audit(req, 'document.uploaded', { tripId: req.trip.id, detail: { document: id, mime, size: data.length } });
      return reply.code(201).send(row);
    });

  app.patch('/trips/:tripId/documents/:documentId', { config: { tripRole: 'editor' } }, async (req) => {
    const { documentId } = req.params as { documentId: string };
    const changes = documentUpdateSchema.parse(req.body);
    if (changes.stopId) assertStop(req.trip.id, changes.stopId);
    const old = db.select().from(documents).where(visible(req, documentId)).get();
    if (!old) throw notFound();
    if (changes.name !== undefined) {
      // Renaming cannot change the file type.
      const ext = /\.[a-z0-9]+$/i.exec(old.name)![0];
      const name = cleanName(changes.name);
      changes.name = name.toLowerCase().endsWith(ext.toLowerCase()) ? name : name + ext;
    }
    if (Object.keys(changes).length) db.update(documents).set(changes).where(visible(req, documentId)).run();
    audit(req, 'document.updated', { tripId: req.trip.id, detail: { document: documentId, fields: Object.keys(changes) } });
    return db.select(shape).from(documents).where(visible(req, documentId)).get();
  });

  app.delete('/trips/:tripId/documents/:documentId', { config: { tripRole: 'editor' } }, async (req, reply) => {
    const { documentId } = req.params as { documentId: string };
    if (!db.delete(documents).where(visible(req, documentId)).run().changes) throw notFound();
    await files.removeDocuments([documentId]);
    audit(req, 'document.deleted', { tripId: req.trip.id, detail: { document: documentId } });
    return reply.code(204).send();
  });

  app.get('/trips/:tripId/documents/:documentId/content', { config: { tripRole: 'viewer' } }, async (req, reply: FastifyReply) => {
    const { documentId } = req.params as { documentId: string };
    const row = db.select().from(documents).where(visible(req, documentId)).get();
    if (!row) throw notFound();
    const ascii = row.name.replace(/[^\x20-\x7e]|["\\%]/g, '_');
    const utf8 = encodeURIComponent(row.name).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
    return reply
      .type(row.mime === 'text/plain' ? 'text/plain; charset=utf-8' : row.mime)
      // Always a download. The in-app preview draws the bytes itself.
      .header('content-disposition', `attachment; filename="${ascii}"; filename*=UTF-8''${utf8}`)
      .header('content-length', row.size)
      .send(files.open(files.documentPath(row.id)));
  });
}

/** Drops folders, control characters and invisible direction marks that can disguise an extension. */
function cleanName(name: string) {
  const base = name.split(/[\\/]/).at(-1)!.replace(/[\0-\x1f\x7f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, '').trim();
  if (!base) throw new HttpError(400, 'bad_name', 'Enter a file name');
  return base.length <= 160 ? base : base.slice(0, 120) + base.slice(-10);
}
