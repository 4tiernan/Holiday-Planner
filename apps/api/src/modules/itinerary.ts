import { and, eq, sql } from 'drizzle-orm';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { randomUUID } from 'node:crypto';
import { PassThrough } from 'node:stream';
import { z } from 'zod';
import {
  START_ID, bookingSchema, bookingStatusSchema, dayInsertSchema, dayUpdateSchema, legUpdateSchema, localDate, stopCreateSchema, stopMoveSchema,
  stopUpdateSchema, toLocalInput, tripStartSchema, wallToUtc, type Place, type Weather,
} from '@hp/shared';
import { bookings, days, images, legs, sessions, stops, tripMembers, trips } from '../db/schema.ts';
import { audit } from '../lib/audit.ts';
import { HttpError, notFound } from '../lib/errors.ts';
import { stillMember } from '../lib/membership.ts';
import { MAX_DAYS, defaultBooking, ensureDays, orderedDays, orderedStops, timezoneAt, type Tx } from '../services/itinerary.ts';

const MAX_STOPS = 500;
const conflict = () =>
  new HttpError(409, 'version_conflict', 'Someone else changed this while you were editing. Close it and open it again to see their version');

export async function itineraryRoutes(app: FastifyInstance) {
  const { db, itinerary, files } = app;
  const viewer = { config: { tripRole: 'viewer' } } as const;
  const editor = { config: { tripRole: 'editor' } } as const;
  const current = (req: FastifyRequest) => itinerary.load(req.trip.id, req.trip.role);

  const findStop = (tx: Tx, tripId: string, id: string) => {
    const row = tx.select().from(stops).where(and(eq(stops.id, id), eq(stops.tripId, tripId))).get();
    if (!row) throw notFound();
    return row;
  };
  const findDay = (tx: Tx, tripId: string, id: string) => {
    const all = orderedDays(tx, tripId);
    const index = all.findIndex((d) => d.id === id);
    if (index < 0) throw notFound();
    return { all, index, day: all[index]! };
  };
  /** Puts a stop at an index within a day and renumbers that day. */
  function place(tx: Tx, stopId: string, dayId: string, index: number) {
    const others = tx.select({ id: stops.id }).from(stops).where(eq(stops.dayId, dayId)).orderBy(stops.position).all()
      .map((s) => s.id).filter((id) => id !== stopId);
    others.splice(Math.min(index, others.length), 0, stopId);
    others.forEach((id, position) => tx.update(stops).set({ dayId, position }).where(eq(stops.id, id)).run());
  }

  app.get('/trips/:tripId/itinerary', viewer, async (req) => current(req));

  /** Where the trip sets off from, and whether it ends there too. */
  app.put('/trips/:tripId/start', editor, async (req) => {
    const { start, returnToStart, version } = tripStartSchema.parse(req.body);
    db.transaction((tx) => {
      const trip = tx.select().from(trips).where(eq(trips.id, req.trip.id)).get()!;
      if (trip.version !== version) throw conflict();
      const moved = start?.lat !== trip.start?.lat || start?.lng !== trip.start?.lng;
      tx.update(trips).set({
        start: start && { ...start, tz: timezoneAt(start) },
        returnToStart: Boolean(start) && returnToStart,
        ...(moved && { startLegs: [] }), // distances typed in for the old place
        version: version + 1, updatedAt: Date.now(),
      }).where(eq(trips.id, req.trip.id)).run();
    });
    audit(req, 'trip.start_updated', { tripId: req.trip.id });
    return current(req);
  });

  // --- days ------------------------------------------------------------------
  /** Unlocked stays that the day at `position` falls strictly inside of. */
  const staysAround = (tx: Tx, tripId: string, dayAt: Map<string, number>, position: number, inserting: boolean) =>
    orderedStops(tx, tripId).filter((s) => {
      if (s.kind !== 'stay' || s.arriveAt !== null || s.departAt !== null) return false;
      const from = dayAt.get(s.dayId)!;
      return from < position && position < from + s.nights + (inserting ? 0 : 1);
    });

  app.post('/trips/:tripId/days', editor, async (req, reply) => {
    const { position } = dayInsertSchema.parse(req.body);
    db.transaction((tx) => {
      const all = orderedDays(tx, req.trip.id);
      if (all.length >= MAX_DAYS) throw new HttpError(400, 'too_many_days', `A trip can have at most ${MAX_DAYS} days`);
      const at = Math.min(position, all.length);
      const dayAt = new Map(all.map((d, i) => [d.id, i]));
      for (const s of staysAround(tx, req.trip.id, dayAt, at, true))
        tx.update(stops).set({ nights: s.nights + 1, version: s.version + 1 }).where(eq(stops.id, s.id)).run();
      all.forEach((d, i) => i >= at && tx.update(days).set({ position: i + 1 }).where(eq(days.id, d.id)).run());
      tx.insert(days).values({ id: randomUUID(), tripId: req.trip.id, position: at }).run();
      ensureDays(tx, req.trip.id);
    });
    audit(req, 'day.inserted', { tripId: req.trip.id, detail: { position } });
    return reply.code(201).send(current(req));
  });

  app.patch('/trips/:tripId/days/:dayId', editor, async (req) => {
    const { dayId } = req.params as { dayId: string };
    const { version, ...changes } = dayUpdateSchema.parse(req.body);
    findDay(db, req.trip.id, dayId);
    const done = db.update(days).set({ ...changes, version: version + 1 })
      .where(and(eq(days.id, dayId), eq(days.tripId, req.trip.id), eq(days.version, version))).run();
    if (!done.changes) throw conflict();
    audit(req, 'day.updated', { tripId: req.trip.id, detail: { day: dayId } });
    return current(req);
  });

  app.delete('/trips/:tripId/days/:dayId', editor, async (req) => {
    const { dayId } = req.params as { dayId: string };
    db.transaction((tx) => {
      const { all, index } = findDay(tx, req.trip.id, dayId);
      if (all.length === 1) throw new HttpError(409, 'last_day', 'A trip needs at least one day');
      const everything = orderedStops(tx, req.trip.id);
      if (everything.some((s) => s.dayId === dayId))
        throw new HttpError(409, 'day_not_empty', 'Move or delete the stops on this day first');
      const dayAt = new Map(all.map((d, i) => [d.id, i]));
      for (const s of staysAround(tx, req.trip.id, dayAt, index, false))
        if (s.nights > 1 && index < dayAt.get(s.dayId)! + s.nights)
          tx.update(stops).set({ nights: s.nights - 1, version: s.version + 1 }).where(eq(stops.id, s.id)).run();
        else if (index === all.length - 1)
          throw new HttpError(409, 'checkout_day', `This is the check-out day for ${s.name}. Shorten that stay first`);
      tx.delete(days).where(eq(days.id, dayId)).run();
      all.forEach((d, i) => i > index && tx.update(days).set({ position: i - 1 }).where(eq(days.id, d.id)).run());
      ensureDays(tx, req.trip.id);
    });
    audit(req, 'day.deleted', { tripId: req.trip.id, detail: { day: dayId } });
    return current(req);
  });

  // --- stops -----------------------------------------------------------------
  app.post('/trips/:tripId/stops', editor, async (req, reply) => {
    const { dayId, index, fallbackTz, arriveLocal, departLocal, ...fields } = stopCreateSchema.parse(req.body);
    const id = randomUUID();
    db.transaction((tx) => {
      findDay(tx, req.trip.id, dayId);
      const all = orderedStops(tx, req.trip.id);
      if (all.length >= MAX_STOPS) throw new HttpError(400, 'too_many_stops', `A trip can have at most ${MAX_STOPS} stops`);
      const near = all.findLast((s) => s.dayId === dayId) ?? all.at(-1);
      const tz = fields.lat != null ? timezoneAt({ lat: fields.lat, lng: fields.lng! }) : (near?.tz ?? fallbackTz ?? 'UTC');
      tx.insert(stops).values({
        ...fields, id, tripId: req.trip.id, dayId, position: 0, tz, createdAt: Date.now(),
        arriveAt: arriveLocal ? wallToUtc(arriveLocal, tz) : null,
        departAt: departLocal ? wallToUtc(departLocal, tz) : null,
      }).run();
      place(tx, id, dayId, index ?? Infinity);
      ensureDays(tx, req.trip.id);
    });
    audit(req, 'stop.created', { tripId: req.trip.id, detail: { stop: id } });
    return reply.code(201).send({ id, itinerary: current(req) });
  });

  app.patch('/trips/:tripId/stops/:stopId', editor, async (req) => {
    const { stopId } = req.params as { stopId: string };
    const { version, arriveLocal, departLocal, ...fields } = stopUpdateSchema.parse(req.body);
    db.transaction((tx) => {
      const old = findStop(tx, req.trip.id, stopId);
      if (old.version !== version) throw conflict();
      const lat = fields.lat === undefined ? old.lat : fields.lat;
      const lng = fields.lng === undefined ? old.lng : fields.lng;
      const tz = lat !== null && (lat !== old.lat || lng !== old.lng) ? timezoneAt({ lat, lng: lng! }) : old.tz;
      // Locked times are what the ticket says locally, so they keep their clock time if the place changes.
      const locked = (local: string | null | undefined, was: number | null) => {
        if (local === null) return null;
        if (local !== undefined) return wallToUtc(local, tz);
        return was === null ? null : wallToUtc(toLocalInput(was, old.tz), tz);
      };
      tx.update(stops).set({
        ...fields, tz, version: version + 1,
        arriveAt: locked(arriveLocal, old.arriveAt),
        departAt: locked(departLocal, old.departAt),
      }).where(eq(stops.id, stopId)).run();
      ensureDays(tx, req.trip.id);
    });
    audit(req, 'stop.updated', { tripId: req.trip.id, detail: { stop: stopId } });
    return current(req);
  });

  app.post('/trips/:tripId/stops/:stopId/move', editor, async (req) => {
    const { stopId } = req.params as { stopId: string };
    const { dayId, index } = stopMoveSchema.parse(req.body);
    db.transaction((tx) => {
      findStop(tx, req.trip.id, stopId);
      findDay(tx, req.trip.id, dayId);
      place(tx, stopId, dayId, index);
      ensureDays(tx, req.trip.id);
    });
    audit(req, 'stop.moved', { tripId: req.trip.id, detail: { stop: stopId, day: dayId, index } });
    return current(req);
  });

  app.delete('/trips/:tripId/stops/:stopId', editor, async (req) => {
    const { stopId } = req.params as { stopId: string };
    findStop(db, req.trip.id, stopId);
    const covers = db.select({ id: images.id }).from(images).where(eq(images.stopId, stopId)).all();
    db.delete(stops).where(and(eq(stops.id, stopId), eq(stops.tripId, req.trip.id))).run();
    await files.removeImages(covers.map((c) => c.id));
    audit(req, 'stop.deleted', { tripId: req.trip.id, detail: { stop: stopId } });
    return current(req);
  });

  app.put('/trips/:tripId/stops/:stopId/booking', editor, async (req) => {
    const { stopId } = req.params as { stopId: string };
    const { version, ...booking } = bookingSchema.parse(req.body);
    db.transaction((tx) => {
      if (findStop(tx, req.trip.id, stopId).version !== version) throw conflict();
      tx.insert(bookings).values({ stopId, ...booking }).onConflictDoUpdate({ target: bookings.stopId, set: booking }).run();
      tx.update(stops).set({ version: sql`${stops.version} + 1` }).where(eq(stops.id, stopId)).run();
    });
    audit(req, 'booking.updated', { tripId: req.trip.id, detail: { stop: stopId, status: booking.status } });
    return current(req);
  });

  /** Just the status, so it can be changed offline and sent later. */
  app.patch('/trips/:tripId/stops/:stopId/booking', editor, async (req) => {
    const { stopId } = req.params as { stopId: string };
    const { status, from } = bookingStatusSchema.parse(req.body);
    db.transaction((tx) => {
      const stop = findStop(tx, req.trip.id, stopId);
      const now = tx.select().from(bookings).where(eq(bookings.stopId, stopId)).get()?.status ?? defaultBooking(stop.kind).status;
      if (now === status) return; // already done, perhaps by an earlier attempt
      if (now !== from) throw new HttpError(409, 'version_conflict', `Someone else already changed the booking for ${stop.name}`);
      tx.insert(bookings).values({ stopId, ...defaultBooking(stop.kind), status }).onConflictDoUpdate({ target: bookings.stopId, set: { status } }).run();
      tx.update(stops).set({ version: sql`${stops.version} + 1` }).where(eq(stops.id, stopId)).run();
    });
    audit(req, 'booking.status', { tripId: req.trip.id, detail: { stop: stopId, status } });
    return current(req);
  });

  app.put('/trips/:tripId/legs/:fromId/:toId', editor, async (req) => {
    const { fromId, toId } = req.params as { fromId: string; toId: string };
    const leg = legUpdateSchema.parse(req.body);
    if (fromId === toId) throw notFound();
    const trip = db.select().from(trips).where(eq(trips.id, req.trip.id)).get()!;
    for (const id of [fromId, toId])
      if (id === START_ID ? !trip.start : findStop(db, req.trip.id, id).lat === null) throw notFound();
    if (fromId === START_ID || toId === START_ID) {
      const other = trip.startLegs.filter((l) => (l.fromId === START_ID) !== (fromId === START_ID));
      db.update(trips).set({ startLegs: [...other, { fromId, toId, ...leg }] }).where(eq(trips.id, req.trip.id)).run();
    } else db.insert(legs).values({ tripId: req.trip.id, fromId, toId, ...leg })
      .onConflictDoUpdate({ target: [legs.fromId, legs.toId], set: leg }).run();
    audit(req, 'leg.updated', { tripId: req.trip.id, detail: { from: fromId, to: toId, mode: leg.mode } });
    return current(req);
  });

  // --- weather, search, live updates -------------------------------------------
  app.get('/trips/:tripId/weather', { config: { tripRole: 'viewer', rateLimit: { max: 60, timeWindow: '1 minute' } } },
    async (req): Promise<Record<string, Weather>> => {
      const located = current(req).stops.filter((s) => s.lat !== null);
      const results = await Promise.all(
        located.map((s) =>
          app.weather.forDate(s.lat!, s.lng!, s.tz, localDate(s.arriveAt, s.tz)).catch((err) => {
            req.log.warn({ err }, 'weather lookup failed');
            return null;
          }),
        ),
      );
      return Object.fromEntries(located.flatMap((s, i) => (results[i] ? [[s.id, results[i]]] : [])));
    });

  app.get('/geocode', { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } }, async (req): Promise<Place[]> => {
    const { q, lat, lng } = z.object({
      q: z.string().trim().min(2).max(200),
      lat: z.coerce.number().min(-90).max(90).optional(),
      lng: z.coerce.number().min(-180).max(180).optional(),
    }).parse(req.query);
    return app.geocoding.search(q, lat !== undefined && lng !== undefined ? { lat, lng } : undefined).catch((err) => {
      req.log.warn({ err }, 'place search failed');
      throw new HttpError(502, 'search_unavailable', 'Place search is not responding. Try again shortly');
    });
  });

  const streams = new Map<string, number>();
  app.get('/trips/:tripId/events', { ...viewer, exposeHeadRoute: false }, async (req, reply) => {
    const open = streams.get(req.userId) ?? 0;
    if (open >= 12) throw new HttpError(429, 'too_many_streams', 'Too many open pages');
    streams.set(req.userId, open + 1);

    const out = new PassThrough();
    const stillAllowed = () =>
      Boolean(
        db.select({ id: sessions.id }).from(sessions)
          .where(and(eq(sessions.id, req.sessionId), sql`${sessions.expiresAt} > ${Date.now()}`)).get() &&
        db.select({ r: tripMembers.role }).from(tripMembers)
          .where(and(eq(tripMembers.tripId, req.trip.id), eq(tripMembers.userId, req.userId), stillMember())).get(),
      );
    // Signing out or being removed from the trip also ends the stream.
    const send = (msg: string) => (stillAllowed() ? out.write(msg) : out.end());
    const unsubscribe = app.tripEvents.subscribe(req.trip.id, () => send('data: changed\n\n'));
    const beat = setInterval(() => send(': keep-alive\n\n'), 25_000);
    let closed = false;
    const close = () => {
      if (closed) return;
      closed = true;
      unsubscribe();
      clearInterval(beat);
      streams.set(req.userId, streams.get(req.userId)! - 1);
      out.destroy();
    };
    out.on('close', close).on('end', close);
    req.raw.on('close', close);
    out.write('retry: 5000\n\n');
    return reply.type('text/event-stream').header('x-accel-buffering', 'no').send(out);
  });
}
