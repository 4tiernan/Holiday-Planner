import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { allocate, convert, estimateFuel, parseMoney, tally, type Money } from '@hp/shared';
import { makeApp } from './helpers.ts';

describe('money maths', () => {
  it('splits without losing or inventing a cent', () => {
    expect(allocate(1000, [1, 1, 1])).toEqual([334, 333, 333]);
    expect(allocate(1, [1, 1])).toEqual([1, 0]);
    expect(allocate(999, [0, 50, 50])).toEqual([0, 500, 499]);
    for (let i = 0; i < 500; i++) {
      const total = Math.floor(Math.random() * 1e9);
      const parts = allocate(total, Array.from({ length: 1 + (i % 12) }, () => 1 + Math.floor(Math.random() * 1e6)));
      expect(parts.reduce((a, b) => a + b, 0)).toBe(total);
      expect(Math.min(...parts)).toBeGreaterThanOrEqual(0);
    }
  });
  it('reads and converts amounts in currencies with different decimals', () => {
    expect(parseMoney('12.5', 'AUD')).toBe(1250);
    expect(parseMoney('1,234.56', 'AUD')).toBe(123456);
    expect(parseMoney('12,50', 'EUR')).toBe(1250);
    expect(parseMoney('0.29', 'AUD')).toBe(29);
    expect(parseMoney('1500', 'JPY')).toBe(1500);
    expect(parseMoney('15.5', 'JPY')).toBeNull();
    for (const bad of ['', 'abc', '-5', '1.234', '1e9']) expect(parseMoney(bad, 'AUD'), bad).toBeNull();
    expect(convert(1500, 'JPY', 'AUD', 0.0094)).toBe(1410);
    expect(convert(10_000, 'NZD', 'AUD', 0.92)).toBe(9200);
  });
  it('works out who owes whom, leaving estimates out', () => {
    const e = (homeAmount: number, paidBy: string, ids: string[], estimate = false) =>
      ({ homeAmount, paidBy, category: 'food', estimate, shares: ids.map((participantId) => ({ participantId, amount: 1 })) });
    const t = tally(['a', 'b', 'c'], [e(9000, 'a', ['a', 'b', 'c']), e(3000, 'b', ['b', 'c']), e(60_000, 'a', ['a', 'b', 'c'], true)], []);
    expect(t).toMatchObject({ total: 72_000, estimated: 60_000 });
    expect(t.people.a).toEqual({ paid: 9000, share: 23_000, balance: 6000 });
    expect(t.transfers).toEqual([{ fromId: 'c', toId: 'a', amount: 4500 }, { fromId: 'b', toId: 'a', amount: 1500 }]);
    expect(tally(['a', 'b', 'c'], [e(9000, 'a', ['a', 'b', 'c'])], [{ fromId: 'b', toId: 'a', amount: 3000 }, { fromId: 'c', toId: 'a', amount: 3000 }]).transfers).toEqual([]);
  });
  it('always settles everyone to zero', () => {
    const ids = ['a', 'b', 'c', 'd', 'e'];
    for (let n = 0; n < 200; n++) {
      const ex = Array.from({ length: 12 }, () => ({
        homeAmount: Math.floor(Math.random() * 1e5), paidBy: ids[Math.floor(Math.random() * 5)]!, category: 'x', estimate: false,
        shares: ids.filter(() => Math.random() > 0.4).concat('a').filter((v, i, l) => l.indexOf(v) === i).map((participantId) => ({ participantId, amount: 1 })),
      }));
      const t = tally(ids, ex, []);
      expect(t.transfers.length).toBeLessThan(5);
      expect(Object.values(tally(ids, ex, t.transfers).people).every((p) => p.balance === 0)).toBe(true);
    }
  });
  it('estimates fuel and charging', () => {
    const base = { consumption: 8, price: 2, publicPrice: 0, publicPct: 0, bufferPct: 10 };
    expect(estimateFuel({ kind: 'fuel', ...base }, 1000, 'AUD')).toMatchObject({ units: 88, cost: 17_600 });
    const ev = estimateFuel({ kind: 'ev', consumption: 18, price: 0.3, publicPrice: 0.7, publicPct: 75, bufferPct: 0 }, 500, 'AUD');
    expect(ev.price).toBeCloseTo(0.6);
    expect(ev.cost).toBe(5400);
  });
});

async function setup() {
  const t = await makeApp({}, { fetchJson: async (url) => {
    if (url.includes('frankfurter') && url.includes('base=NZD')) return { rates: { AUD: 0.92 } };
    throw new Error('offline');
  } });
  const [alice, bob] = [await t.user('alice'), await t.user('bob')];
  const trip = (await alice.request('POST', '/trips', { name: 'NZ', startDate: '2027-01-10' })).json().id;
  await alice.request('POST', `/trips/${trip}/members`, { email: 'bob@example.com', role: 'viewer' });
  const base = `/trips/${trip}`;
  await alice.request('POST', `${base}/participants`, { name: 'Gran' });
  const people = (await alice.request('GET', `${base}/participants`)).json() as { id: string; name: string }[];
  const [a, b, gran] = people.map((p) => p.id) as [string, string, string];
  const expense = (o: object = {}) => ({
    id: randomUUID(), description: 'Dinner', category: 'food', amount: 10_000, currency: 'NZD', rate: 0.92, paidBy: a, date: '2027-01-10',
    stopId: null, splitMode: 'even', shares: [a, b, gran].map((participantId) => ({ participantId, amount: 0 })), estimate: false, editorsOnly: false, ...o,
  });
  return { ...t, alice, bob, base, a, b, gran, expense };
}

describe('expenses', () => {
  it('converts and splits on the server, and is safe to send twice', async () => {
    const { alice, base, expense } = await setup();
    const e = expense();
    for (let i = 0; i < 2; i++) expect((await alice.request('POST', `${base}/expenses`, e)).statusCode).toBe(201);
    const { expenses } = (await alice.request('GET', `${base}/expenses`)).json() as Money;
    expect(expenses).toHaveLength(1);
    expect(expenses[0]).toMatchObject({ homeAmount: 9200, shares: [{ amount: 3334 }, { amount: 3333 }, { amount: 3333 }] });
    // In the trip's own currency any other rate is ignored.
    const own = (await alice.request('POST', `${base}/expenses`, expense({ currency: 'AUD', rate: 5 }))).json() as Money;
    expect(own.expenses.find((x) => x.currency === 'AUD')).toMatchObject({ rate: 1, homeAmount: 10_000 });
  });

  it("cannot reuse another trip's id, people or stops", async () => {
    const { alice, base, expense, user, a } = await setup();
    const e = expense();
    await alice.request('POST', `${base}/expenses`, e);
    const eve = await user('eve');
    const mine = `/trips/${(await eve.request('POST', '/trips', { name: 'E', startDate: '2027-01-01' })).json().id}`;
    const me = (await eve.request('GET', `${mine}/participants`)).json()[0].id;
    const solo = { paidBy: me, shares: [{ participantId: me, amount: 0 }] };
    expect((await eve.request('POST', `${mine}/expenses`, { ...e, ...solo })).statusCode).toBe(409);
    expect((await eve.request('POST', `${mine}/expenses`, expense())).statusCode).toBe(400);
    expect((await eve.request('POST', `${mine}/expenses`, expense({ ...solo, stopId: randomUUID() }))).statusCode).toBe(400);
    expect((await eve.request('PUT', `${mine}/expenses/${e.id}`, { ...expense(solo), version: 1 })).statusCode).toBe(404);
    expect((await eve.request('DELETE', `${mine}/expenses/${e.id}`)).statusCode).toBe(404);
    expect((await eve.request('POST', `${mine}/payments`, { fromId: a, toId: me, amount: 5, date: '2027-01-01' })).statusCode).toBe(400);
  });

  it('checks custom splits, versions and currency codes', async () => {
    const { alice, base, expense, a, b } = await setup();
    const custom = (x: number, y: number) => ({ splitMode: 'custom', shares: [{ participantId: a, amount: x }, { participantId: b, amount: y }] });
    expect((await alice.request('POST', `${base}/expenses`, expense(custom(5000, 4000)))).statusCode).toBe(400);
    const e = expense(custom(7000, 3000));
    expect((await alice.request('POST', `${base}/expenses`, e)).statusCode).toBe(201);
    expect((await alice.request('POST', `${base}/expenses`, expense({ currency: 'ZZZ' }))).statusCode).toBe(400);
    expect((await alice.request('POST', `${base}/expenses`, expense({ shares: [{ participantId: a, amount: 1 }, { participantId: a, amount: 1 }] }))).statusCode).toBe(400);
    expect((await alice.request('PUT', `${base}/expenses/${e.id}`, { ...e, version: 1 })).statusCode).toBe(200);
    expect((await alice.request('PUT', `${base}/expenses/${e.id}`, { ...e, version: 1 })).statusCode).toBe(409);
  });

  it('hides "editors only" expenses, and protects people and currency in use', async () => {
    const { alice, bob, base, expense, gran } = await setup();
    await alice.request('POST', `${base}/expenses`, expense({ description: 'Surprise gift', editorsOnly: true }));
    expect((await bob.request('GET', `${base}/expenses`)).body).not.toContain('Surprise');
    expect((await alice.request('DELETE', `${base}/participants/${gran}`)).json().error).toBe('has_expenses');
    expect((await alice.request('PATCH', base, { version: 1, currency: 'NZD' })).json().error).toBe('currency_in_use');
    expect((await alice.request('PATCH', base, { version: 1, currency: 'AUD', emergencyInfo: 'Call 111' })).json().emergencyInfo).toBe('Call 111');
    expect((await alice.request('DELETE', base)).statusCode).toBe(204);
  });

  it('suggests rates, or nothing when unavailable', async () => {
    const { alice } = await setup();
    const rate = async (from: string) => (await alice.request('GET', `/rates?from=${from}&to=AUD&date=2026-12-01`)).json().rate;
    expect([await rate('NZD'), await rate('AUD'), await rate('VUV')]).toEqual([0.92, 1, null]);
  });
});
