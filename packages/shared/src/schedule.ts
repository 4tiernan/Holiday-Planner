import { addDays, formatDate, localDate, offsetMinutes, wallToUtc } from './time.ts';

export interface PlanDay { id: string; startTime: string }
export interface PlanStop {
  id: string;
  dayId: string;
  kind: 'stay' | 'visit';
  name: string;
  located: boolean;
  tz: string;
  nights: number;
  durationMin: number;
  /** Set = locked by the user. Locked times never move. */
  arriveAt: number | null;
  departAt: number | null;
}
export interface PlannedStop {
  arriveAt: number;
  departAt: number;
  /** Present when local clocks differ from the previous stop. */
  tzShift: { minutes: number; from: string | null } | null;
  warnings: string[];
}
export interface PlannedLeg {
  fromId: string;
  toId: string;
  dayId: string;
  /** Going back to where you are staying at the end of a day out, or to the start at the end of the trip. */
  isReturn: boolean;
  /** Set when the drive is shared evenly between these days, because nothing is planned between its two ends. */
  splitDays?: string[];
}
export interface Plan {
  dates: string[];
  /** Where each night is spent, by day. */
  stayIds: (string | null)[];
  stops: Map<string, PlannedStop>;
  legs: PlannedLeg[];
  /** When you set off from the trip's start, and get back to it. */
  leaveAt: number | null;
  backAt: number | null;
}
/** Stands in for a stop id in legs from or to the trip's start. */
export const START_ID = 'start';
export interface PlanStart { name: string; tz: string; returns: boolean }

const MIN = 60_000;

/**
 * Works out every time on the trip. `days` and the stops within a day must be in order.
 * - Waking up at a stay, you leave at the day's start time (or the stay's locked departure on the last day).
 * - From the trip's start, you leave at the day's start time, or whenever gets you to a fixed first stop on time.
 * - A drive that starts on an earlier day than it ends, with nowhere to sleep in between, is shared evenly between those days.
 * - Flexible stops follow on from the previous one plus travel; locked times win, and clashes become warnings.
 */
export function planTrip(
  startDate: string,
  days: PlanDay[],
  stops: PlanStop[],
  travelMin: (fromId: string, toId: string) => number,
  start?: PlanStart | null,
  canSplit: (fromId: string, toId: string) => boolean = () => false,
): Plan {
  const dates = days.map((_, i) => addDays(startDate, i));
  const dayIndex = new Map(days.map((d, i) => [d.id, i]));
  const stays = stops
    .filter((s) => s.kind === 'stay')
    .map((s) => ({ s, from: dayIndex.get(s.dayId)!, to: dayIndex.get(s.dayId)! + s.nights }));
  const nightAt = (i: number) => stays.findLast((x) => x.from <= i && i < x.to)?.s;

  const out = new Map<string, PlannedStop>();
  const legs: PlannedLeg[] = [];
  let prev: PlanStop | undefined;
  let place: PlanStop | undefined; // last stop with coordinates
  let ready = 0;
  let readyDay = 0; // the day `ready` falls in the plan
  let leaveAt: number | null = null;
  let backAt: number | null = null;

  days.forEach((day, i) => {
    const startOf = (tz: string) => wallToUtc(`${dates[i]}T${day.startTime}`, tz);
    const split = (from: string, to: string) =>
      readyDay < i && canSplit(from, to) ? days.slice(readyDay, i + 1).map((d) => d.id) : undefined;
    const woke = i > 0 ? nightAt(i - 1) : undefined;
    if (woke) {
      const checkout = i === dayIndex.get(woke.dayId)! + woke.nights;
      ready = checkout && woke.departAt !== null ? woke.departAt : startOf(woke.tz);
      readyDay = i;
      if (checkout) out.get(woke.id)!.departAt = ready;
      prev = woke;
      if (woke.located) place = woke;
    }
    const today = stops.filter((s) => s.dayId === day.id);
    const first = today[0];
    if (start && !prev && first) {
      const travel = first.located ? travelMin(START_ID, first.id) * MIN : 0;
      leaveAt = startOf(start.tz);
      readyDay = i;
      // With empty days before the first stop, a drive there starts on the trip's first day.
      if (i > 0 && first.located && canSplit(START_ID, first.id)) {
        leaveAt = wallToUtc(`${dates[0]}T${days[0]!.startTime}`, start.tz);
        readyDay = 0;
      } else if (first.arriveAt !== null) leaveAt = first.arriveAt - travel;
      else if (first.kind === 'visit' && first.departAt !== null)
        leaveAt = Math.min(leaveAt, first.departAt - first.durationMin * MIN - travel);
      prev = place = {
        id: START_ID, dayId: day.id, kind: 'visit', name: start.name, located: true, tz: start.tz, nights: 1, durationMin: 0, arriveAt: null, departAt: null,
      };
      out.set(START_ID, { arriveAt: leaveAt, departAt: leaveAt, tzShift: null, warnings: [] });
      ready = leaveAt;
    }

    today.forEach((s, n) => {
      const warnings: string[] = [];
      let earliest: number | undefined;
      if (prev) {
        earliest = ready;
        if (s.located && place && place.id !== s.id) {
          const splitDays = split(place.id, s.id);
          legs.push({ fromId: place.id, toId: s.id, dayId: day.id, isReturn: false, ...(splitDays && { splitDays }) });
          const travel = travelMin(place.id, s.id) * MIN;
          // A fixed arrival only clashes if driving non-stop would not make it.
          earliest = splitDays && s.arriveAt === null ? startOf(s.tz) + travel / splitDays.length : earliest + travel;
        }
      }
      let arriveAt: number;
      if (s.arriveAt !== null) {
        arriveAt = s.arriveAt;
        const onDate = localDate(arriveAt, s.tz);
        if (onDate !== dates[i]) warnings.push(`The fixed arrival is on ${formatDate(onDate)}, but this day is ${formatDate(dates[i]!)}`);
        else if (earliest !== undefined && earliest > arriveAt + MIN)
          warnings.push(`You would arrive about ${Math.round((earliest - arriveAt) / MIN)} min after the fixed time`);
      } else {
        const start = startOf(s.tz);
        // Not having slept anywhere (say, a night flight), keep the real landing time if it is today.
        arriveAt =
          earliest === undefined || (n === 0 && !woke && localDate(earliest, s.tz) < dates[i]!) ? start : earliest;
        if (localDate(arriveAt, s.tz) > dates[i]!) warnings.push('This does not fit: you would arrive after midnight');
      }

      if (s.kind === 'stay') {
        const other = stays.find((x) => x.s.id !== s.id && x.from < i + s.nights && i < x.to);
        if (other) warnings.push(`Overlaps with your stay at ${other.s.name}`);
      }
      const departAt =
        s.kind === 'stay'
          ? (s.departAt ?? wallToUtc(`${addDays(dates[i]!, s.nights)}T${days[i + s.nights]?.startTime ?? '09:00'}`, s.tz))
          : (s.departAt ?? arriveAt + s.durationMin * MIN);
      if (departAt < arriveAt) warnings.push('The departure is before the arrival');

      const before = prev && out.get(prev.id);
      const minutes = before ? offsetMinutes(arriveAt, s.tz) - offsetMinutes(before.arriveAt, prev!.tz) : 0;
      out.set(s.id, {
        arriveAt,
        departAt,
        tzShift: minutes ? { minutes, from: prev!.tz === s.tz ? null : prev!.name } : null,
        warnings,
      });
      ready = s.kind === 'stay' ? arriveAt : departAt;
      readyDay = i;
      prev = s;
      if (s.located) place = s;
    });

    const night = nightAt(i);
    if (night?.located && today.length && place && place.id !== night.id) {
      legs.push({ fromId: place.id, toId: night.id, dayId: day.id, isReturn: true });
      prev = place = night;
    }
    if (start?.returns && i === days.length - 1 && !night && place && place.id !== START_ID) {
      if (!today.length && !woke) ready = Math.max(ready, startOf(place.tz));
      const splitDays = split(place.id, START_ID);
      legs.push({ fromId: place.id, toId: START_ID, dayId: day.id, isReturn: true, ...(splitDays && { splitDays }) });
      const travel = travelMin(place.id, START_ID) * MIN;
      backAt = splitDays ? startOf(place.tz) + travel / splitDays.length : ready + travel;
    }
  });
  out.delete(START_ID);
  return { dates, stayIds: days.map((_, i) => nightAt(i)?.id ?? null), stops: out, legs, leaveAt, backAt };
}
