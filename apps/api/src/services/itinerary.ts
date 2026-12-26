import tzLookup from '@photostructure/tz-lookup';
import { and, asc, count, eq } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import {
  START_ID, defaultMode, estimateLeg, planTrip, roleAtLeast,
  type Booking, type Itinerary, type Leg, type Mode, type Point, type Role,
} from '@hp/shared';
import type { Db } from '../db/index.ts';
import { bookings, days, documents, images, legs, stops, trips } from '../db/schema.ts';
import type { RoutingService } from './routing.ts';
import type { TripEvents } from './trip-events.ts';

export type Tx = Pick<Db, 'select' | 'insert' | 'update' | 'delete'>;
export const MAX_DAYS = 366;
/** Shorter drives are left whole: nobody spreads an hour's drive over three days. */
const SPLIT_ABOVE_MIN = 180;
/** Places to sleep start as "not booked"; everything else is assumed not to need it. */
export const defaultBooking = (kind: 'stay' | 'visit'): Booking => ({
  status: kind === 'stay' ? 'not_booked' : 'not_needed', reference: '', bookedUnder: '', url: '', checkIn: '', checkOut: '', notes: '',
});

export const timezoneAt = (p: Point) => tzLookup(p.lat, p.lng);
export const orderedDays = (db: Tx, tripId: string) =>
  db.select().from(days).where(eq(days.tripId, tripId)).orderBy(asc(days.position)).all();

export function orderedStops(db: Tx, tripId: string) {
  return db
    .select({ stop: stops })
    .from(stops)
    .innerJoin(days, eq(days.id, stops.dayId))
    .where(eq(stops.tripId, tripId))
    .orderBy(asc(days.position), asc(stops.position))
    .all()
    .map((r) => r.stop);
}

/** Every stay needs its check-out day to exist. */
export function ensureDays(db: Tx, tripId: string) {
  const all = orderedDays(db, tripId);
  const at = new Map(all.map((d, i) => [d.id, i]));
  const stays = orderedStops(db, tripId).filter((s) => s.kind === 'stay');
  const need = Math.min(MAX_DAYS, Math.max(1, ...stays.map((s) => at.get(s.dayId)! + s.nights + 1)));
  for (let position = all.length; position < need; position++)
    db.insert(days).values({ id: randomUUID(), tripId, position }).run();
}

/** The parts of a stop, or of the trip's start, that travel depends on. */
type End = Pick<typeof stops.$inferSelect, 'lat' | 'lng' | 'arriveAt' | 'departAt'>;
type SavedLeg = Pick<typeof legs.$inferSelect, 'mode' | 'distanceKm' | 'durationMin'>;

export class ItineraryService {
  constructor(
    private readonly db: Db,
    private readonly routing: RoutingService,
    private readonly events: TripEvents,
    private readonly onRouteError: (e: unknown) => void,
  ) {}

  load(tripId: string, role: Role): Itinerary {
    const { db } = this;
    const trip = db.select().from(trips).where(eq(trips.id, tripId)).get()!;
    const dayRows = orderedDays(db, tripId);
    const stopRows = orderedStops(db, tripId);
    const dayNumber = new Map(dayRows.map((d, i) => [d.id, i + 1]));
    const { start } = trip;
    const byId = new Map<string, End>(stopRows.map((s) => [s.id, s]));
    if (start) byId.set(START_ID, { lat: start.lat, lng: start.lng, arriveAt: null, departAt: null });
    const saved = new Map<string, SavedLeg>(
      db.select().from(legs).where(eq(legs.tripId, tripId)).all().map((l) => [`${l.fromId}>${l.toId}`, l]),
    );
    for (const l of trip.startLegs) saved.set(`${l.fromId}>${l.toId}`, l);
    const booked = new Map(
      db.select({ b: bookings }).from(bookings).innerJoin(stops, eq(stops.id, bookings.stopId))
        .where(eq(stops.tripId, tripId)).all().map(({ b: { stopId, ...b } }) => [stopId, b]),
    );
    const covers = new Map(db.select().from(images).where(eq(images.tripId, tripId)).all().map((i) => [i.stopId, i.id]));
    const docCounts = new Map(
      db.select({ stopId: documents.stopId, n: count() }).from(documents)
        .where(and(eq(documents.tripId, tripId), roleAtLeast(role, 'editor') ? undefined : eq(documents.editorsOnly, false)))
        .groupBy(documents.stopId).all().map((r) => [r.stopId, r.n]),
    );

    const travel = new Map<string, Omit<Leg, 'fromId' | 'toId' | 'dayId' | 'isReturn'>>();
    const leg = (fromId: string, toId: string) => {
      const key = `${fromId}>${toId}`;
      let t = travel.get(key);
      if (!t) travel.set(key, (t = this.travel(byId.get(fromId)!, byId.get(toId)!, saved.get(key))));
      return t;
    };
    const plan = planTrip(
      trip.startDate,
      dayRows,
      stopRows.map((s) => ({ ...s, located: s.lat !== null })),
      (a, b) => leg(a, b).durationMin,
      start && { ...start, returns: trip.returnToStart },
      (a, b) => leg(a, b).mode === 'drive' && leg(a, b).durationMin > SPLIT_ABOVE_MIN,
    );
    const planned: Leg[] = plan.legs.map((l) => ({ ...l, ...leg(l.fromId, l.toId) }));
    this.fetchMissing(tripId, planned, byId);

    return {
      start: start && { ...start, returns: trip.returnToStart, leaveAt: plan.leaveAt, backAt: plan.backAt },
      days: dayRows.map((d, i) => ({
        id: d.id, title: d.title, notes: d.notes, startTime: d.startTime, version: d.version,
        date: plan.dates[i]!, stayId: plan.stayIds[i]!,
      })),
      stops: stopRows.map((s) => ({
        id: s.id, dayId: s.dayId, number: dayNumber.get(s.dayId)!, kind: s.kind, name: s.name, address: s.address, lat: s.lat, lng: s.lng,
        tz: s.tz, nights: s.nights, durationMin: s.durationMin, notes: s.notes, version: s.version,
        arriveLocked: s.arriveAt !== null, departLocked: s.departAt !== null,
        ...plan.stops.get(s.id)!,
        booking: booked.get(s.id) ?? defaultBooking(s.kind),
        coverId: covers.get(s.id) ?? null,
        documentCount: docCounts.get(s.id) ?? 0,
      })),
      legs: planned,
    };
  }

  private travel(
    from: End,
    to: End,
    saved: SavedLeg | undefined,
  ) {
    const [a, b] = [from as Point, to as Point];
    const mode: Mode = saved?.mode ?? defaultMode(a, b);
    let base = { ...estimateLeg(mode, a, b), polyline: null as string | null };
    let source: Leg['source'] = 'estimate';
    if (mode === 'drive') {
      const route = this.routing.cached(a, b);
      if (!route) source = this.routing.shouldFetch(a, b) ? 'pending' : 'estimate';
      else if ('none' in route) source = 'none';
      else {
        base = { ...route };
        source = 'route';
      }
    } else if (mode !== 'walk' && from.departAt !== null && to.arriveAt !== null && to.arriveAt > from.departAt) {
      // Both ends are fixed (a ticket), so the real travel time is known, timezones included.
      base.durationMin = (to.arriveAt - from.departAt) / 60_000;
      source = 'schedule';
    }
    const manualDistanceKm = saved?.distanceKm ?? null;
    const manualDurationMin = saved?.durationMin ?? null;
    if (manualDistanceKm !== null || manualDurationMin !== null) source = 'manual';
    return {
      mode, source, manualDistanceKm, manualDurationMin, polyline: base.polyline,
      distanceKm: manualDistanceKm ?? base.distanceKm,
      durationMin: manualDurationMin ?? base.durationMin,
    };
  }

  /** Routes arrive in the background, then open pages are told to refresh. */
  private fetchMissing(tripId: string, planned: Leg[], byId: Map<string, End>) {
    for (const l of planned) {
      const [a, b] = [byId.get(l.fromId) as Point, byId.get(l.toId) as Point];
      if (l.mode !== 'drive' || this.routing.cached(a, b) || !this.routing.shouldFetch(a, b)) continue;
      const key = `${tripId}|${a.lng},${a.lat};${b.lng},${b.lat}`;
      if (this.fetching.has(key)) continue;
      this.fetching.add(key);
      void this.routing
        .fetch(a, b)
        .catch(this.onRouteError)
        .finally(() => {
          this.fetching.delete(key);
          this.events.changed(tripId);
        });
    }
  }
  private readonly fetching = new Set<string>();
}
