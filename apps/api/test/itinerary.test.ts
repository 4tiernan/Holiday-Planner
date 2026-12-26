import { describe, expect, it, vi } from 'vitest';
import { localTime, toLocalInput, type Itinerary, type Weather } from '@hp/shared';
import { Cache } from '../src/services/external.ts';
import { WeatherService } from '../src/services/weather.ts';
import { makeApp } from './helpers.ts';

const CHC = { lat: -43.5321, lng: 172.6362 }, TEK = { lat: -44.004, lng: 170.477 }, SYDNEY = { lat: -33.946, lng: 151.177 };
const osrm = vi.fn(async (url: string) => {
  if (url.includes('/route/')) return { code: 'Ok', routes: [{ distance: 226_000, duration: 10_800, geometry: '_p~iF~ps|U_ulLnnqC' }] };
  throw new Error('unexpected');
});

async function setup(days = 3) {
  const t = await makeApp({}, { fetchJson: osrm });
  const u = await t.user('alice');
  const trip = (await u.request('POST', '/trips', { name: 'NZ', startDate: '2027-01-10', days })).json().id;
  const base = `/trips/${trip}`;
  const load = async () => (await u.request('GET', `${base}/itinerary`)).json() as Itinerary;
  const add = async (day: number, name: string, extra: object = {}) => {
    const r = await u.request('POST', `${base}/stops`, { dayId: (await load()).days[day]!.id, kind: 'visit', name, ...extra });
    expect(r.statusCode, r.body).toBe(201);
    return r.json().id as string;
  };
  return { ...t, u, trip, base, load, add };
}
const names = (i: Itinerary) => i.days.map((d) => i.stops.filter((s) => s.dayId === d.id).map((s) => s.name).join(','));

describe('itinerary', () => {
  it('detects the timezone and fills in real routes in the background', async () => {
    const { add, load } = await setup();
    await add(0, 'Christchurch', CHC);
    await add(0, 'Tekapo', TEK);
    expect((await load()).legs[0]).toMatchObject({ mode: 'drive' });
    await vi.waitFor(async () => expect((await load()).legs[0]!.source).toBe('route'));
    const i = await load();
    expect(i.stops[0]!.tz).toBe('Pacific/Auckland');
    expect(i.legs[0]).toMatchObject({ distanceKm: 226, durationMin: 180 });
    expect(localTime(i.stops[1]!.arriveAt, i.stops[1]!.tz)).toBe('13:00');
  });

  it('adds travel from the start and back, with its own figures', async () => {
    const { add, u, base, load } = await setup(1);
    const id = await add(0, 'Tekapo', TEK);
    const put = (version: number, start: object | null = { name: 'Home', address: '', ...CHC }) => u.request('PUT', `${base}/start`, { start, returnToStart: true, version });
    const i = (await put(1)).json() as Itinerary;
    expect(i.start).toMatchObject({ name: 'Home', tz: 'Pacific/Auckland', returns: true });
    expect(i.legs.map((l) => `${l.fromId}>${l.toId}`)).toEqual([`start>${id}`, `${id}>start`]);
    await vi.waitFor(async () => expect((await load()).legs.map((l) => l.source)).toEqual(['route', 'route']), 5000); // fetched one a second
    expect((await put(1)).statusCode).toBe(409);

    const leg = (from: string, to: string, mode: string) => u.request('PUT', `${base}/legs/${from}/${to}`, { mode, distanceKm: null, durationMin: 50 });
    await leg('start', id, 'train');
    await leg(id, 'start', 'fly');
    expect((await leg(id, 'start', 'ferry')).json().legs.map((l: { mode: string }) => l.mode)).toEqual(['train', 'ferry']);
    expect((await leg('start', 'start', 'walk')).statusCode).toBe(404);
    // Figures for the old place are dropped when the start moves.
    expect(((await put(2, { name: 'Sydney', address: '', ...SYDNEY })).json() as Itinerary).legs[0]).toMatchObject({ mode: 'fly', manualDurationMin: null });
    expect((await put(3, null)).json()).toMatchObject({ start: null, legs: [] });
    expect((await leg('start', id, 'walk')).statusCode).toBe(404);
  });

  it('uses ticket times for flights, and manual values over everything', async () => {
    const { add, load, u, base } = await setup();
    const a = await add(0, 'SYD', { ...SYDNEY, departLocal: '2027-01-10T09:00' });
    const b = await add(0, 'CHC', { ...CHC, arriveLocal: '2027-01-10T14:10' });
    expect((await load()).legs[0]).toMatchObject({ mode: 'fly', source: 'schedule', durationMin: 190 });
    await u.request('PUT', `${base}/legs/${a}/${b}`, { mode: 'fly', distanceKm: null, durationMin: 200 });
    expect((await load()).legs[0]).toMatchObject({ source: 'manual', durationMin: 200 });
  });

  it('keeps the clock time of a locked stop when its place changes', async () => {
    const { add, load, u, base } = await setup();
    const id = await add(0, 'Dinner', { ...SYDNEY, arriveLocal: '2027-01-10T19:00' });
    await u.request('PATCH', `${base}/stops/${id}`, { version: 1, ...CHC });
    const s = (await load()).stops[0]!;
    expect(s.tz).toBe('Pacific/Auckland');
    expect(toLocalInput(s.arriveAt, s.tz)).toBe('2027-01-10T19:00');
  });

  it('moves stops within and across days', async () => {
    const { add, load, u, base } = await setup();
    const [a] = [await add(0, 'A'), await add(0, 'B'), await add(1, 'C')];
    const { days } = await load();
    const move = (dayId: string, index: number) => u.request('POST', `${base}/stops/${a}/move`, { dayId, index });
    expect(names((await move(days[0]!.id, 1)).json())).toEqual(['B,A', 'C', '']);
    expect(names((await move(days[1]!.id, 0)).json())).toEqual(['B', 'A,C', '']);
    expect(names((await move(days[2]!.id, 99)).json())).toEqual(['B', 'C', 'A']);
  });

  it('inserts days, extends stays around them unless locked, and shifts dates', async () => {
    const { add, u, base, load } = await setup(4);
    await add(0, 'Hotel', { ...CHC, kind: 'stay', nights: 2 });
    await add(2, 'Later');
    let i = (await u.request('POST', `${base}/days`, { position: 1 })).json() as Itinerary;
    expect(i.stops[0]!.nights).toBe(3);
    expect(names(i)).toEqual(['Hotel', '', '', 'Later', '']);
    expect(i.days.map((d) => d.date)).toEqual(['2027-01-10', '2027-01-11', '2027-01-12', '2027-01-13', '2027-01-14']);
    i = (await u.request('DELETE', `${base}/days/${i.days[1]!.id}`)).json();
    expect(i.stops[0]!.nights).toBe(2);
    // Between the last night and check-out is not the middle of a stay.
    i = (await u.request('POST', `${base}/days`, { position: 2 })).json();
    expect(i.stops[0]!.nights).toBe(2);
    await u.request('PATCH', `${base}/stops/${i.stops[0]!.id}`, { version: i.stops[0]!.version, arriveLocal: '2027-01-10T15:00' });
    await u.request('POST', `${base}/days`, { position: 1 });
    expect((await load()).stops[0]!.nights).toBe(2);
  });

  it('adds the days a stay needs and refuses to delete days in use', async () => {
    const { add, u, base, load } = await setup(1);
    await add(0, 'Hotel', { ...CHC, kind: 'stay', nights: 3 });
    const { days } = await load();
    expect(days).toHaveLength(4);
    expect((await u.request('DELETE', `${base}/days/${days[0]!.id}`)).json().error).toBe('day_not_empty');
    expect((await u.request('DELETE', `${base}/days/${days[3]!.id}`)).json().error).toBe('checkout_day');
  });

  it('rejects stale edits, bad input and dangerous booking links', async () => {
    const { add, u, base } = await setup();
    const id = await add(0, 'A');
    const patch = (body: object) => u.request('PATCH', `${base}/stops/${id}`, body);
    expect((await patch({ version: 1, name: 'B' })).statusCode).toBe(200);
    expect((await patch({ version: 1, name: 'C' })).statusCode).toBe(409);
    expect((await patch({ version: 2, lat: 5 })).statusCode).toBe(400);
    expect((await patch({ version: 2, arriveLocal: '2027-13-40T10:00' })).statusCode).toBe(400);
    const booking = { status: 'booked', reference: '', checkIn: '', checkOut: '', notes: '', version: 2 };
    for (const url of ['javascript:alert(1)', 'data:text/html,x', 'example.com'])
      expect((await u.request('PUT', `${base}/stops/${id}/booking`, { ...booking, url })).statusCode, url).toBe(400);
    const ok = await u.request('PUT', `${base}/stops/${id}/booking`, { ...booking, url: 'https://hotel.test/1' });
    expect(ok.json().stops[0]).toMatchObject({ version: 3, booking: { status: 'booked', url: 'https://hotel.test/1', bookedUnder: '' } });
    const named = await u.request('PUT', `${base}/stops/${id}/booking`, { ...booking, url: '', bookedUnder: ' Sam Nguyen ', version: 3 });
    expect(named.json().stops[0].booking.bookedUnder).toBe('Sam Nguyen');
    // A page from before the field existed does not send it.
    const old = await u.request('PUT', `${base}/stops/${id}/booking`, { ...booking, url: '', version: 4 });
    expect(old.json().stops[0].booking.bookedUnder).toBe('Sam Nguyen');
  });

  it("cannot mix in another trip's days or stops", async () => {
    const { add, u, base, user, load } = await setup();
    const mine = await add(0, 'Mine', CHC);
    const b = await user('bob');
    const other = (await b.request('POST', '/trips', { name: 'B', startDate: '2027-01-01' })).json().id;
    const day = ((await b.request('GET', `/trips/${other}/itinerary`)).json() as Itinerary).days[0]!.id;
    const theirs = (await b.request('POST', `/trips/${other}/stops`, { dayId: day, kind: 'visit', name: 'Theirs', ...CHC })).json().id;
    for (const [m, p, body] of [
      ['POST', '/stops', { dayId: day, kind: 'visit', name: 'x' }],
      ['POST', `/stops/${mine}/move`, { dayId: day, index: 0 }],
      ['POST', `/stops/${theirs}/move`, { dayId: (await load()).days[0]!.id, index: 0 }],
      ['PATCH', `/stops/${theirs}`, { version: 1, name: 'x' }],
      ['DELETE', `/stops/${theirs}`, undefined],
      ['PATCH', `/days/${day}`, { version: 1, title: 'x' }],
      ['DELETE', `/days/${day}`, undefined],
      ['PUT', `/legs/${mine}/${theirs}`, { mode: 'fly', distanceKm: null, durationMin: null }],
      ['POST', `/documents?name=a.txt&stopId=${theirs}`, Buffer.from('x')],
      ['PUT', `/stops/${theirs}/cover`, Buffer.from('x')],
      ['POST', `/stops/${theirs}/cover-from-url`, { url: 'https://example.com' }],
    ] as [string, string, unknown][])
      expect((await u.request(m, base + p, body)).statusCode, `${m} ${p}`).toBe(404);
  });

  it('streams changes to members and stops when they are removed', async () => {
    const { app, u, base, user } = await setup();
    const b = await user('bob');
    await u.request('POST', `${base}/members`, { email: 'bob@example.com', role: 'viewer' });
    const address = await app.listen({ port: 0, host: '127.0.0.1' });
    expect((await fetch(`${address}/api${base}/events`)).status).toBe(401);
    const res = await fetch(`${address}/api${base}/events`, { headers: { cookie: b.cookie } });
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    const reader = res.body!.pipeThrough(new TextDecoderStream()).getReader();
    const until = async (text: string) => {
      for (let seen = ''; !seen.includes(text); ) {
        const { value, done } = await reader.read();
        if (done) return 'closed';
        seen += value;
      }
      return 'seen';
    };
    await until('retry');
    await u.request('POST', `${base}/days`, { position: 0 });
    expect(await until('changed')).toBe('seen');
    await u.request('DELETE', `${base}/members/${b.id}`);
    expect(await until('never sent')).toBe('closed');
    await app.close();
  });
});

describe('weather', () => {
  const now = Date.parse('2026-12-26T00:00:00Z');
  const daily = (time: string[], n: object = {}) => ({
    daily: { time, weather_code: time.map(() => 61), temperature_2m_max: time.map(() => 20), temperature_2m_min: time.map(() => 10), ...n },
  });
  it('uses the forecast when close, and a labelled ten-year average beyond it', async () => {
    const { db } = await makeApp();
    const urls: string[] = [];
    const svc = new WeatherService(new Cache(db), async (url) => {
      urls.push(url);
      if (url.includes('archive')) return daily(['a', 'b'], { precipitation_sum: [5, 0] });
      return daily(['2026-12-28'], { precipitation_probability_max: [70] });
    });
    const at = (date: string): Promise<Weather | null> => svc.forDate(-43.53, 172.63, 'Pacific/Auckland', date, now);
    expect(await at('2026-12-28')).toEqual({ source: 'forecast', kind: 'rain', min: 10, max: 20, rainChance: 70 });
    expect(await at('2027-06-15')).toEqual({ source: 'average', kind: 'rain', min: 10, max: 20, rainChance: 50 });
    const archive = urls.filter((u) => u.includes('archive'));
    expect(archive).toHaveLength(10);
    expect(archive[0]).toContain('start_date=2025-06-12&end_date=2025-06-18');
    const before = urls.length;
    await at('2027-06-15');
    expect(urls).toHaveLength(before); // cached
    expect(await at('2028-02-29')).not.toBeNull();
  });
});

it('searches near the start, but only shares a rough location', async () => {
  const urls: string[] = [];
  const t = await makeApp({}, { fetchJson: async (url) => { urls.push(url); return { features: [] }; } });
  const u = await t.user('seeker');
  expect((await u.request('GET', '/geocode?q=Holiday%20Inn&lat=-27.4567&lng=153.0234')).json()).toEqual([]);
  await u.request('GET', '/geocode?q=Holiday%20Inn');
  expect(urls[0]).toContain('&lat=-27.5&lon=153.0');
  expect(urls[1]).not.toContain('lat=');
  expect((await u.request('GET', '/geocode?q=Holiday%20Inn&lat=95&lng=0')).statusCode).toBe(400);
});
