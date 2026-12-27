import { describe, expect, it } from 'vitest';
import {
  dayName, decodePolyline, distanceKm, formatDate, formatDaysDuration, greatCircle, legsOn, localDate, localTime, offsetMinutes, parseDate, planTrip, toLocalInput, tripToday, tzLabel, wallToUtc, type Itinerary, type Leg, type PlanStart, type PlanStop, type Stop,
} from '@hp/shared';

const BNE = 'Australia/Brisbane', SYD = 'Australia/Sydney', AKL = 'Pacific/Auckland', LAX = 'America/Los_Angeles';

describe('timezones', () => {
  it('converts wall time both ways, including DST changes', () => {
    expect(new Date(wallToUtc('2027-01-10T09:00', AKL)).toISOString()).toBe('2027-01-09T20:00:00.000Z');
    expect(new Date(wallToUtc('2027-07-10T09:00', AKL)).toISOString()).toBe('2027-07-09T21:00:00.000Z');
    expect(new Date(wallToUtc('2027-01-10T09:00', 'Asia/Kathmandu')).toISOString()).toBe('2027-01-10T03:15:00.000Z');
    // Sydney 2027-04-04: 02:30 happens twice. The first one is still daylight time.
    expect(offsetMinutes(wallToUtc('2027-04-04T02:30', SYD), SYD)).toBe(660);
    // Sydney 2027-10-03: 02:30 does not exist and becomes 03:30.
    expect(toLocalInput(wallToUtc('2027-10-03T02:30', SYD), SYD)).toBe('2027-10-03T03:30');
    for (const tz of [BNE, SYD, AKL, LAX, 'Pacific/Apia', 'Asia/Kolkata'])
      for (const d of ['2027-01-15T00:00', '2027-06-30T23:59'])
        expect(toLocalInput(wallToUtc(d, tz), tz)).toBe(d);
  });
  it('labels zones', () => {
    expect(tzLabel(wallToUtc('2027-01-10T09:00', SYD), SYD)).toBe('AEDT UTC+11');
    expect(tzLabel(wallToUtc('2027-07-10T09:00', SYD), SYD)).toBe('AEST UTC+10');
    expect(tzLabel(wallToUtc('2027-01-10T09:00', AKL), AKL)).toBe('NZDT UTC+13');
    expect(tzLabel(wallToUtc('2027-01-10T09:00', 'Asia/Kathmandu'), 'Asia/Kathmandu')).toMatch(/UTC\+5:45$/);
  });
});

describe('dates', () => {
  it('shows and reads dd/mm/yyyy', () => {
    expect(formatDate('2027-04-03')).toBe('03/04/2027');
    expect(parseDate('03/04/2027')).toBe('2027-04-03');
    expect(parseDate('3/4/2027')).toBe('2027-04-03');
    expect(parseDate('29/02/2028')).toBe('2028-02-29');
    for (const bad of ['', '29/02/2027', '31/04/2027', '04/13/2027', '00/01/2027', '03/04/27', '03/04/202', '2027-04-03']) expect(parseDate(bad)).toBeNull();
  });
});

describe('geography', () => {
  it('measures and draws great circles across the date line without jumping', () => {
    const [akl, lax] = [{ lat: -37.0, lng: 174.8 }, { lat: 33.9, lng: -118.4 }];
    expect(distanceKm(akl, lax)).toBeGreaterThan(10_300);
    expect(distanceKm(akl, lax)).toBeLessThan(10_600);
    const line = greatCircle(akl, lax);
    for (let i = 1; i < line.length; i++) expect(Math.abs(line[i]![0] - line[i - 1]![0])).toBeLessThan(10);
    expect(line.at(-1)![0]).toBeCloseTo(-118.4 + 360, 3);
  });
  it('decodes polylines', () => {
    expect(decodePolyline('_p~iF~ps|U_ulLnnqC_mqNvxq`@')).toEqual([[-120.2, 38.5], [-120.95, 40.7], [-126.453, 43.252]]);
  });
});

const stop = (id: string, dayId: string, o: Partial<PlanStop> = {}): PlanStop => ({
  id, dayId, kind: 'visit', name: id, located: true, tz: AKL, nights: 1, durationMin: 60, arriveAt: null, departAt: null, ...o,
});
const days = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `d${i + 1}`, startTime: '09:00' }));
const plan = (n: number, stops: PlanStop[], travel: Record<string, number> = {}) =>
  planTrip('2027-01-10', days(n), stops, (a, b) => travel[`${a}>${b}`] ?? 30);

describe('schedule', () => {
  it('chains flexible stops and leaves a stay the next morning', () => {
    const p = plan(2, [stop('a', 'd1'), stop('hotel', 'd1', { kind: 'stay' }), stop('b', 'd2')], { 'a>hotel': 90, 'hotel>b': 45 });
    const t = (id: string) => toLocalInput(p.stops.get(id)!.arriveAt, AKL);
    expect(t('a')).toBe('2027-01-10T09:00');
    expect(t('hotel')).toBe('2027-01-10T11:30');
    expect(toLocalInput(p.stops.get('hotel')!.departAt, AKL)).toBe('2027-01-11T09:00');
    expect(t('b')).toBe('2027-01-11T09:45');
    expect(p.stayIds).toEqual(['hotel', null]);
  });

  it('returns to a multi-night stay after each day out', () => {
    const p = plan(3, [stop('hotel', 'd1', { kind: 'stay', nights: 2 }), stop('walk', 'd2'), stop('next', 'd3')]);
    expect(p.legs.map((l) => `${l.dayId} ${l.fromId}>${l.toId}${l.isReturn ? ' return' : ''}`)).toEqual([
      'd2 hotel>walk', 'd2 walk>hotel return', 'd3 hotel>next',
    ]);
  });

  it('never moves locked times, and warns about clashes', () => {
    const locked = wallToUtc('2027-01-10T10:00', AKL);
    const p = plan(2, [stop('a', 'd1', { durationMin: 120 }), stop('tour', 'd1', { arriveAt: locked })]);
    expect(p.stops.get('tour')!.arriveAt).toBe(locked);
    expect(p.stops.get('tour')!.warnings[0]).toContain('90 min after');
    const moved = plan(2, [stop('tour', 'd2', { arriveAt: locked })]);
    expect(moved.stops.get('tour')!.warnings[0]).toContain('fixed arrival is on 10/01/2027, but this day is 11/01/2027');
  });

  it('gets flights across timezones right', () => {
    // Brisbane 10:00 to Auckland 16:15 local is 3 h 15 min in the air.
    const p = plan(1, [
      stop('BNE', 'd1', { tz: BNE, departAt: wallToUtc('2027-01-10T10:00', BNE) }),
      stop('AKL', 'd1', { arriveAt: wallToUtc('2027-01-10T16:15', AKL) }),
    ], { 'BNE>AKL': 195 });
    expect((p.stops.get('AKL')!.arriveAt - p.stops.get('BNE')!.departAt) / 60_000).toBe(195);
    expect(p.stops.get('AKL')!.warnings).toEqual([]);
    expect(p.stops.get('AKL')!.tzShift).toEqual({ minutes: 180, from: 'BNE' });
  });

  it('keeps the landing time after a night flight', () => {
    const p = plan(2, [
      stop('from', 'd1', { departAt: wallToUtc('2027-01-10T23:00', AKL) }), stop('to', 'd2', { tz: SYD }), stop('later', 'd2', { tz: SYD }),
    ], { 'from>to': 480 });
    expect(localTime(p.stops.get('to')!.arriveAt, SYD)).toBe('05:00');
    expect(localDate(p.stops.get('to')!.arriveAt, SYD)).toBe('2027-01-11');
  });

  it('flags clock changes during a stay, overlapping stays and days that run past midnight', () => {
    const dst = planTrip('2027-04-03', days(2), [stop('h', 'd1', { kind: 'stay', tz: SYD }), stop('x', 'd2', { tz: SYD })], () => 0);
    expect(dst.stops.get('x')!.tzShift).toEqual({ minutes: -60, from: null });
    const over = plan(4, [stop('h1', 'd1', { kind: 'stay', nights: 3 }), stop('h2', 'd2', { kind: 'stay' })]);
    expect(over.stops.get('h2')!.warnings.join()).toContain('Overlaps with your stay at h1');
    const late = plan(1, [stop('a', 'd1', { durationMin: 800 }), stop('b', 'd1')], { 'a>b': 200 });
    expect(late.stops.get('b')!.warnings.join()).toContain('after midnight');
  });

  it('sets off from the start and comes back to it', () => {
    const home = { name: 'Home', tz: AKL, returns: true };
    const travel = (a: string, b: string) => (a === 'start' || b === 'start' ? 90 : 30);
    const at = (ms: number | null) => toLocalInput(ms!, AKL);
    const p = planTrip('2027-01-10', days(3), [stop('a', 'd1'), stop('hotel', 'd1', { kind: 'stay', nights: 2 })], travel, home);
    expect(at(p.leaveAt)).toBe('2027-01-10T09:00');
    expect(at(p.stops.get('a')!.arriveAt)).toBe('2027-01-10T10:30');
    expect(p.legs.map((l) => `${l.dayId} ${l.fromId}>${l.toId}`)).toEqual(['d1 start>a', 'd1 a>hotel', 'd3 hotel>start']);
    expect(at(p.backAt)).toBe('2027-01-12T10:30');
    expect([...p.stops.keys()]).toEqual(['a', 'hotel']);

    // A ticket decides when to leave; an hour is kept at an airport with only a departure time.
    const early = planTrip('2027-01-10', days(1), [stop('tour', 'd1', { arriveAt: wallToUtc('2027-01-10T07:00', AKL) })], travel, home);
    expect(at(early.leaveAt)).toBe('2027-01-10T05:30');
    expect(early.stops.get('tour')!.warnings).toEqual([]);
    const flight = planTrip('2027-01-10', days(1), [stop('airport', 'd1', { departAt: wallToUtc('2027-01-10T09:00', AKL) })], travel, { ...home, returns: false });
    expect(at(flight.leaveAt)).toBe('2027-01-10T06:30');
    expect(flight.stops.get('airport')!.warnings).toEqual([]);
    expect(flight.backAt).toBeNull();
    expect(planTrip('2027-01-10', days(2), [], travel, home)).toMatchObject({ legs: [], leaveAt: null, backAt: null });
  });

  it('routes past stops that have no location', () => {
    const p = plan(1, [stop('a', 'd1'), stop('lunch', 'd1', { located: false }), stop('b', 'd1')], { 'a>b': 60 });
    expect(p.legs).toHaveLength(1);
    expect(localTime(p.stops.get('b')!.arriveAt, AKL)).toBe('12:00');
  });
});

it('names days after their title, or where the night is spent', () => {
  const stops = [{ id: 's', name: 'Tekapo Lodge' }] as Stop[];
  expect(dayName({ stops }, { title: '', stayId: 's' }, 1)).toBe('Day 2 - Tekapo Lodge');
  expect(dayName({ stops }, { title: 'Lakes', stayId: 's' }, 1)).toBe('Day 2 - Lakes');
  expect(dayName({ stops }, { title: '', stayId: null }, 3)).toBe('Day 4');
});

it('splits long totals into days, hours and minutes', () => {
  expect([344, 1439.6, 1784, 2881].map(formatDaysDuration)).toEqual(['5 h 44 min', '1 day', '1 day 5 h 44 min', '2 days 1 min']);
});

describe('drives over several days', () => {
  const at = (ms: number | null) => toLocalInput(ms!, AKL);
  const drive = (n: number, stops: PlanStop[], min: number, start?: PlanStart) => planTrip('2027-01-10', days(n), stops, () => min, start, () => true);

  it('shares a drive between the days with nothing planned', () => {
    const p = drive(4, [stop('a', 'd1'), stop('b', 'd4')], 960);
    expect(p.legs).toEqual([{ fromId: 'a', toId: 'b', dayId: 'd4', isReturn: false, splitDays: ['d1', 'd2', 'd3', 'd4'] }]);
    expect(at(p.stops.get('b')!.arriveAt)).toBe('2027-01-13T13:00');
  });

  it('counts from check-out, and leaves a drive that starts the same morning alone', () => {
    const hotel = stop('hotel', 'd1', { kind: 'stay' });
    expect(drive(4, [hotel, stop('b', 'd4')], 600).legs[0]!.splitDays).toEqual(['d2', 'd3', 'd4']);
    expect(drive(2, [hotel, stop('b', 'd2')], 600).legs[0]!.splitDays).toBeUndefined();
  });

  it('sets off on day 1 and shares the way home too', () => {
    const p = drive(5, [stop('a', 'd3')], 540, { name: 'Home', tz: AKL, returns: true });
    expect(at(p.leaveAt)).toBe('2027-01-10T09:00');
    expect(p.legs.map((l) => l.splitDays)).toEqual([['d1', 'd2', 'd3'], ['d3', 'd4', 'd5']]);
    expect(at(p.stops.get('a')!.arriveAt)).toBe('2027-01-12T12:00');
    expect(at(p.backAt)).toBe('2027-01-14T12:00');
  });

  it('only warns about a fixed arrival that driving non-stop would miss', () => {
    const fixed = stop('b', 'd2', { arriveAt: wallToUtc('2027-01-11T09:00', AKL) });
    expect(drive(2, [stop('a', 'd1'), fixed], 600).stops.get('b')!.warnings).toEqual([]);
    expect(drive(2, [stop('a', 'd1'), fixed], 1500).stops.get('b')!.warnings[0]).toMatch(/after the fixed time/);
  });

  it('gives each day its share', () => {
    const leg = { fromId: 'a', toId: 'b', dayId: 'd2', isReturn: false, splitDays: ['d1', 'd2'], distanceKm: 300, durationMin: 240 } as Leg;
    expect(legsOn({ legs: [leg] }, 'd1')).toMatchObject([{ part: 1, of: 2, arrives: false, distanceKm: 150, durationMin: 120 }]);
    expect(legsOn({ legs: [leg] }, 'd2')).toMatchObject([{ part: 2, arrives: true }]);
    expect(legsOn({ legs: [leg] }, 'd3')).toEqual([]);
  });
});

describe('today on a trip', () => {
  const days = ['2027-01-10', '2027-01-11', '2027-01-12'].map((date, i) => ({ id: `d${i + 1}`, date }));
  const at = (t: string, tz: string) => wallToUtc(t, tz);
  const it_ = (stops: { arriveAt: number; tz: string }[], start: { tz: string } | null = null) => ({ days, stops, legs: [], start }) as unknown as Itinerary;

  it('follows the place the travellers have reached, not the device', () => {
    const trip = it_([{ arriveAt: at('2027-01-10T09:00', AKL), tz: AKL }, { arriveAt: at('2027-01-11T12:00', LAX), tz: LAX }], { tz: BNE });
    // Still at home in Brisbane: 22:30 on the 9th, though it is already the 10th in Auckland.
    expect(tripToday(trip, at('2027-01-09T22:30', BNE), AKL)).toEqual({ date: '2027-01-09', index: -1 });
    expect(tripToday(trip, at('2027-01-10T23:30', AKL), LAX)).toEqual({ date: '2027-01-10', index: 0 });
    // 20:00 on the 11th in Los Angeles is the 12th in Brisbane.
    expect(tripToday(trip, at('2027-01-11T20:00', LAX), BNE)).toEqual({ date: '2027-01-11', index: 1 });
    expect(tripToday(trip, at('2027-01-13T00:01', LAX), BNE)).toEqual({ date: '2027-01-13', index: -1 });
  });
  it('uses the device when the trip has no places', () => {
    expect(tripToday(it_([]), at('2027-01-11T00:10', SYD), SYD).index).toBe(1);
    expect(tripToday(it_([]), at('2027-01-11T00:10', SYD), LAX).index).toBe(0);
  });
});
