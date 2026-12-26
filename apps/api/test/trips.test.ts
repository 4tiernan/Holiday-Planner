import { randomUUID } from 'node:crypto';
import sharp from 'sharp';
import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { auditLog, tripInvites, tripMembers, users } from '../src/db/schema.ts';
import { INVITE, PASSWORD, makeApp, type Client } from './helpers.ts';

let t: Awaited<ReturnType<typeof makeApp>>;
let owner: Client, editor: Client, viewer: Client, outsider: Client;
let trip: string;

beforeEach(async () => {
  t = await makeApp();
  [owner, editor, viewer, outsider] = (await Promise.all(['owner', 'editor', 'viewer', 'outsider'].map(t.user))) as [Client, Client, Client, Client];
  trip = (await owner.request('POST', '/trips', { name: 'NZ', startDate: '2027-01-10' })).json().id;
  for (const role of ['editor', 'viewer']) await owner.request('POST', `/trips/${trip}/members`, { email: `${role}@example.com`, role });
});

const newInvite = async (role = 'viewer', name = 'outsider') => (await owner.request('POST', `/trips/${trip}/invites`, { email: `${name}@example.com`, role })).json() as { id: string; token: string };

describe('permissions', () => {
  it('enforces the role matrix on every trip route', async () => {
    const invite = await newInvite();
    const participant = (await owner.request('POST', `/trips/${trip}/participants`, { name: 'Gran' })).json().id;
    const plan = (await owner.request('GET', `/trips/${trip}/itinerary`)).json();
    const day = plan.days[0].id;
    const at = { lat: -43.53, lng: 172.63 };
    const addStop = async (name: string) =>
      (await owner.request('POST', `/trips/${trip}/stops`, { dayId: day, kind: 'visit', name, ...at })).json().id as string;
    const [stop, stop2, spare] = [await addStop('A'), await addStop('B'), await addStop('C')];
    const blank = (await owner.request('POST', `/trips/${trip}/days`, { position: 1 })).json().days[1].id;
    const png = await sharp({ create: { width: 4, height: 4, channels: 3, background: 'red' } }).png().toBuffer();
    const cover = (await owner.request('PUT', `/trips/${trip}/stops/${stop}/cover`, png)).json().stops[0].coverId;
    const upload = async () =>
      (await owner.request('POST', `/trips/${trip}/documents?name=a.txt`, Buffer.from('hello'))).json().id as string;
    const [doc, doc2] = [await upload(), await upload()];
    const booking = { status: 'booked', reference: 'X', url: '', checkIn: '', checkOut: '', notes: '', version: 1 };
    const people = (await owner.request('GET', `/trips/${trip}/participants`)).json() as { id: string }[];
    const [p1, p2] = [people[0]!.id, people[1]!.id];
    const expense = {
      description: 'Lunch', category: 'food', amount: 3000, currency: 'AUD', rate: 1, paidBy: p1, date: '2027-01-10', stopId: null,
      splitMode: 'even', shares: [{ participantId: p1, amount: 0 }, { participantId: p2, amount: 0 }], estimate: false, editorsOnly: false,
    };
    const addExpense = async () => { const id = randomUUID(); await owner.request('POST', `/trips/${trip}/expenses`, { id, ...expense }); return id; };
    const [exp, exp2] = [await addExpense(), await addExpense()];
    const pay = { fromId: p2, toId: p1, amount: 500, date: '2027-01-11' };
    const payment = (await owner.request('POST', `/trips/${trip}/payments`, pay)).json().payments[0].id;
    const item = (await owner.request('POST', `/trips/${trip}/packing`, { name: 'Hats' })).json().id;
    const item2 = (await owner.request('POST', `/trips/${trip}/packing`, { name: 'Socks' })).json().id;
    const photo = (await owner.request('POST', `/trips/${trip}/photos`, png)).json().id;
    const photo2 = (await owner.request('POST', `/trips/${trip}/photos`, png)).json().id;
    const vehicle = { kind: 'fuel', consumption: 8, price: 1.9, publicPrice: 0, publicPct: 0, bufferPct: 10 };
    // [method, path, body, status for viewer, status for editor]
    const matrix: [string, string, unknown, number, number][] = [
      ['GET', '', undefined, 200, 200],
      ['PATCH', '', { version: 1, notes: 'hi' }, 403, 200],
      ['GET', '/members', undefined, 200, 200],
      ['POST', '/members', { email: 'outsider@example.com', role: 'viewer' }, 403, 403],
      ['PATCH', `/members/${viewer.id}`, { role: 'owner' }, 403, 403],
      ['DELETE', `/members/${owner.id}`, undefined, 403, 403],
      ['GET', '/contacts', undefined, 403, 403],
      ['GET', '/invites', undefined, 403, 403],
      ['POST', '/invites', { email: 'someone@example.com', role: 'editor' }, 403, 403],
      ['DELETE', `/invites/${invite.id}`, undefined, 403, 403],
      ['GET', '/participants', undefined, 200, 200],
      ['POST', '/participants', { name: 'Kid' }, 403, 201],
      ['PATCH', `/participants/${participant}`, { name: 'Nan' }, 403, 200],
      ['DELETE', `/participants/${participant}`, undefined, 403, 204],
      ['GET', '/itinerary', undefined, 200, 200],
      ['GET', '/weather', undefined, 200, 200],
      ['PUT', '/start', { start: null, returnToStart: false, version: 2 }, 403, 200],
      ['POST', '/days', { position: 1 }, 403, 201],
      ['PATCH', `/days/${day}`, { title: 'Go', version: 1 }, 403, 200],
      ['DELETE', `/days/${blank}`, undefined, 403, 200],
      ['POST', '/stops', { dayId: day, kind: 'visit', name: 'D' }, 403, 201],
      ['PATCH', `/stops/${stop}`, { name: 'AA', version: 1 }, 403, 200],
      ['POST', `/stops/${stop}/move`, { dayId: day, index: 1 }, 403, 200],
      ['PUT', `/stops/${stop2}/booking`, booking, 403, 200],
      ['PUT', `/legs/${stop}/${stop2}`, { mode: 'walk', distanceKm: null, durationMin: null }, 403, 200],
      ['PUT', `/stops/${stop2}/cover`, png, 403, 200],
      ['POST', `/stops/${stop2}/cover-from-url`, { url: 'http://127.0.0.1/x' }, 403, 422],
      ['GET', `/images/${cover}`, undefined, 200, 200],
      ['DELETE', `/stops/${stop}/cover`, undefined, 403, 200],
      ['DELETE', `/stops/${spare}`, undefined, 403, 200],
      ['GET', '/documents', undefined, 200, 200],
      ['POST', '/documents?name=b.txt', Buffer.from('hi'), 403, 201],
      ['PATCH', `/documents/${doc}`, { name: 'c' }, 403, 200],
      ['GET', `/documents/${doc}/content`, undefined, 200, 200],
      ['DELETE', `/documents/${doc2}`, undefined, 403, 204],
      ['PATCH', `/stops/${stop2}/booking`, { status: 'not_booked', from: 'booked' }, 403, 200],
      ['GET', '/expenses', undefined, 200, 200],
      ['POST', '/expenses', { id: randomUUID(), ...expense }, 403, 201],
      ['PUT', `/expenses/${exp}`, { ...expense, version: 1 }, 403, 200],
      ['DELETE', `/expenses/${exp2}`, undefined, 403, 200],
      ['POST', '/payments', pay, 403, 201],
      ['DELETE', `/payments/${payment}`, undefined, 403, 200],
      ['PUT', '/vehicle', vehicle, 403, 200],
      ['GET', '/packing', undefined, 200, 200],
      ['POST', '/packing', { name: 'Torch' }, 403, 201],
      ['PATCH', `/packing/${item}`, { done: true }, 403, 200],
      ['DELETE', `/packing/${item2}`, undefined, 403, 204],
      ['GET', '/photos', undefined, 200, 200],
      ['POST', '/photos', png, 403, 201],
      ['PATCH', `/photos/${photo}`, { caption: 'x' }, 403, 200],
      ['GET', `/photos/${photo}/content`, undefined, 200, 200],
      ['DELETE', `/photos/${photo2}`, undefined, 403, 204],
      ['GET', '/export', undefined, 200, 200],
      ['DELETE', '', undefined, 403, 403],
    ];
    // A new trip route must be added here before this suite passes.
    const covered = new Set(matrix.map(([m, p]) => `${m} ${p.split('?')[0]!.replace(/[0-9a-f-]{36}/g, ':id')}`));
    const registered = t.routes
      .filter((r) => r.url.includes(':tripId') && r.method !== 'HEAD')
      .map((r) => `${r.method} ${r.url.replace('/api/trips/:tripId', '').replace(/:\w+/g, ':id')}`);
    covered.add('GET /events'); // a stream that never ends; tested in itinerary.test.ts
    expect([...covered].sort()).toEqual([...new Set(registered)].sort());

    // Owning some other trip must not help: every id has to belong to the trip in the address.
    const own = (await outsider.request('POST', '/trips', { name: 'Mine', startDate: '2027-01-01' })).json().id;
    for (const [method, path, body] of matrix.filter(([, p]) => /[0-9a-f-]{36}/.test(p)))
      expect((await outsider.request(method, `/trips/${own}${path}`, body)).statusCode, `wrong trip ${method} ${path}`).toBe(404);
    // The same goes for ids sent inside a request.
    for (const [method, path, body, status] of [
      ['POST', '/stops', { dayId: day, kind: 'visit', name: 'x' }, 404],
      ['POST', '/packing', { name: 'x', assigneeId: p1 }, 400],
      ['POST', '/expenses', { id: randomUUID(), ...expense }, 400],
      ['POST', '/expenses', { ...expense, id: exp }, 409],
      ['POST', '/payments', pay, 400],
      ['POST', `/documents?name=b.txt&stopId=${stop}`, Buffer.from('hi'), 404],
      ['POST', `/photos?stopId=${stop}`, png, 404],
    ] as [string, string, unknown, number][])
      expect((await outsider.request(method, `/trips/${own}${path}`, body)).statusCode, `wrong id in ${method} ${path}`).toBe(status);

    for (const [method, path, body, asViewer, asEditor] of matrix) {
      const url = `/trips/${trip}${path}`;
      expect((await outsider.request(method, url, body)).statusCode, `outsider ${method} ${path}`).toBe(404);
      expect((await viewer.request(method, url, body)).statusCode, `viewer ${method} ${path}`).toBe(asViewer);
      expect((await editor.request(method, url, body)).statusCode, `editor ${method} ${path}`).toBe(asEditor);
    }
  });

  it('cannot reach child objects through a different trip', async () => {
    const own = (await outsider.request('POST', '/trips', { name: 'Mine', startDate: '2027-01-01' })).json().id;
    const invite = await newInvite();
    const [p] = (await owner.request('GET', `/trips/${trip}/participants`)).json();
    for (const [method, path, body] of [
      ['DELETE', `/invites/${invite.id}`],
      ['PATCH', `/participants/${p.id}`, { name: 'hacked' }],
      ['DELETE', `/participants/${p.id}`],
      ['PATCH', `/members/${viewer.id}`, { role: 'owner' }],
      ['DELETE', `/members/${viewer.id}`],
    ] as [string, string, unknown?][])
      expect((await outsider.request(method, `/trips/${own}${path}`, body)).statusCode, `${method} ${path}`).toBe(404);
    expect((await owner.request('GET', `/trips/${trip}/participants`)).json()[0].name).toBe('owner');
    expect((await outsider.request('GET', '/trips')).json().map((x: { id: string }) => x.id)).toEqual([own]);
  });

  it('does not expose emails to other members', async () => {
    expect((await viewer.request('GET', `/trips/${trip}/members`)).body).not.toContain('@example.com');
  });
});

describe('invite links', () => {
  it('join with the right role, never downgrade, and are stored hashed', async () => {
    const { token } = await newInvite('viewer');
    expect(JSON.stringify(t.db.select().from(tripInvites).all())).not.toContain(token);
    expect((await outsider.request('POST', '/invites/accept', { token })).json().tripId).toBe(trip);
    expect((await outsider.request('GET', `/trips/${trip}`)).json().role).toBe('viewer');
    // Made before they were added as an editor.
    t.db.update(tripInvites).set({ email: 'editor@example.com' }).run();
    await editor.request('POST', '/invites/accept', { token });
    expect((await editor.request('GET', `/trips/${trip}`)).json().role).toBe('editor');
  });

  it('can add someone for good before they have an account', async () => {
    const send = async (name: string) => (await owner.request('POST', `/trips/${trip}/invites`, { email: `${name}@example.com`, role: 'viewer', permanent: true })).json() as { token: string; expiresAt: number };
    const made = await send('new');
    expect(Math.abs(made.expiresAt - Date.now() - 30 * 86_400_000)).toBeLessThan(60_000);
    const c = t.client();
    await c.request('POST', '/auth/register', { email: 'new@example.com', displayName: 'New', password: PASSWORD, tripInviteToken: made.token });
    await outsider.request('POST', '/invites/accept', { token: (await send('outsider')).token });
    const members = (await owner.request('GET', `/trips/${trip}/members`)).json() as { displayName: string; expiresAt: number | null }[];
    for (const name of ['New', 'outsider']) expect(members.find((m) => m.displayName === name)?.expiresAt, name).toBeNull();
  });

  it('suggest every account to the admin, but only known people to other owners', async () => {
    const emails = async (c: Client, id: string) => (await c.request('GET', `/trips/${id}/contacts`)).json().map((x: { email: string }) => x.email);
    const create = async (c: Client) => (await c.request('POST', '/trips', { name: 'T', startDate: '2099-01-05', days: 2, currency: 'AUD' })).json().id as string;
    t.db.update(users).set({ isAdmin: false }).run();
    t.db.update(users).set({ isAdmin: true }).where(eq(users.id, owner.id)).run();
    expect(await emails(owner, trip)).toEqual(['outsider@example.com']); // the others are already on it

    const [first, second] = [await create(editor), await create(editor)];
    expect(await emails(editor, second)).toEqual([]); // sharing someone else's trip is not enough
    await editor.request('POST', `/trips/${first}/members`, { email: 'viewer@example.com', role: 'viewer' });
    expect(await emails(editor, second)).toEqual(['viewer@example.com']);
    expect(await emails(editor, first)).toEqual([]);
  });

  it('only work for the email address they were made for', async () => {
    const stranger = await t.user('stranger');
    const { token } = await newInvite('editor', ' OutSider');
    const accept = async (c: Client, link = token) => (await c.request('POST', '/invites/accept', { token: link })).statusCode;
    expect(await accept(stranger)).toBe(403);
    expect((await stranger.request('GET', `/trips/${trip}`)).statusCode).toBe(404);

    const reg = (email: string, tripInviteToken: string) => t.client().request('POST', '/auth/register', { email, displayName: 'New', password: PASSWORD, tripInviteToken });
    const denied = await reg('other@example.com', token);
    expect(denied.statusCode).toBe(403);
    expect(denied.json().error).toBe('wrong_email');
    expect(denied.body).not.toContain('outsider@');
    // The general invite code lets them register, but not onto the trip.
    const c = t.client();
    await c.request('POST', '/auth/register', { email: 'other@example.com', displayName: 'New', password: PASSWORD, tripInviteToken: token, inviteCode: INVITE });
    expect((await c.request('GET', '/trips')).json()).toEqual([]);

    // A second link for the same person replaces the first.
    const again = await newInvite('viewer');
    expect(await accept(outsider)).toBe(404);
    expect(await accept(outsider, again.token)).toBe(200);
    expect((await owner.request('POST', `/trips/${trip}/invites`, { email: 'outsider@example.com', role: 'editor' })).statusCode).toBe(409);
    expect((await owner.request('POST', `/trips/${trip}/invites`, { role: 'editor' })).statusCode).toBe(400);
  });

  it('stop working when revoked, expired, or when someone is removed', async () => {
    const accept = async (token: string) => (await outsider.request('POST', '/invites/accept', { token })).statusCode;
    const a = await newInvite();
    await owner.request('DELETE', `/trips/${trip}/invites/${a.id}`);
    expect(await accept(a.token)).toBe(404);
    const b = await newInvite();
    t.db.update(tripInvites).set({ expiresAt: Date.now() - 1 }).run();
    expect(await accept(b.token)).toBe(404);
    const c = await newInvite();
    await owner.request('DELETE', `/trips/${trip}/members/${viewer.id}`);
    expect((await viewer.request('GET', `/trips/${trip}`)).statusCode).toBe(404);
    expect(await accept(c.token)).toBe(404);
  });

  it('last until the end of the trip, or a week once it is over', async () => {
    const make = async (startDate: string, stop?: object) => {
      const id = (await owner.request('POST', '/trips', { name: 'T', startDate, days: 3, currency: 'AUD' })).json().id;
      const day = (await owner.request('GET', `/trips/${id}/itinerary`)).json().days[2].id;
      if (stop) await owner.request('POST', `/trips/${id}/stops`, { dayId: day, kind: 'visit', name: 'End', ...stop });
      return (await owner.request('POST', `/trips/${id}/invites`, { email: 'outsider@example.com', role: 'viewer' })).json().expiresAt as number;
    };
    expect(new Date(await make('2099-01-05', { lat: -43.53, lng: 172.63 })).toISOString()).toBe('2099-01-07T10:59:00.000Z');
    expect(new Date(await make('2099-01-05')).toISOString()).toBe('2099-01-07T23:59:00.000Z');
    expect(Math.abs((await make('2020-01-05')) - Date.now() - 7 * 86_400_000)).toBeLessThan(60_000);
  });

  it('cannot undo a lowered role, or outlive the owner who made them', async () => {
    const { token } = await newInvite('editor');
    t.db.update(tripInvites).set({ email: 'editor@example.com' }).run();
    await owner.request('PATCH', `/trips/${trip}/members/${editor.id}`, { role: 'viewer' });
    expect((await editor.request('POST', '/invites/accept', { token })).statusCode).toBe(404);
    expect((await editor.request('GET', `/trips/${trip}`)).json().role).toBe('viewer');

    await owner.request('PATCH', `/trips/${trip}/members/${viewer.id}`, { role: 'owner' });
    const kept = (await viewer.request('POST', `/trips/${trip}/invites`, { email: 'outsider@example.com', role: 'viewer' })).json().token;
    const mine = (await newInvite('editor', 'someone')).token;
    await owner.request('DELETE', `/trips/${trip}/members/${owner.id}`);
    expect((await owner.request('POST', '/invites/accept', { token: mine })).statusCode).toBe(404);
    expect((await outsider.request('POST', '/invites/accept', { token: kept })).statusCode).toBe(200);
  });

  it('end access to the trip, but not the account, when their time is up', async () => {
    const { token } = await newInvite('editor');
    await outsider.request('POST', '/invites/accept', { token });
    t.db.update(tripInvites).set({ email: 'viewer@example.com' }).run();
    await viewer.request('POST', '/invites/accept', { token }); // already on the trip for good
    t.db.update(tripInvites).set({ email: 'outsider@example.com' }).run();
    const members = async () => (await owner.request('GET', `/trips/${trip}/members`)).json() as { userId: string; expiresAt: number | null }[];
    const until = async (id: string) => (await members()).find((m) => m.userId === id)?.expiresAt;
    const end = (await until(outsider.id))!;
    expect(end).toBeGreaterThan(0);
    expect(await until(viewer.id)).toBeNull();

    // A longer trip means longer access.
    await owner.request('POST', `/trips/${trip}/days`, { position: 1 });
    await vi.waitFor(async () => expect(await until(outsider.id)).toBe(end + 86_400_000));

    t.db.update(tripMembers).set({ expiresAt: Date.now() - 1 }).where(eq(tripMembers.userId, outsider.id)).run();
    expect((await outsider.request('GET', `/trips/${trip}`)).statusCode).toBe(404);
    expect((await outsider.request('GET', `/trips/${trip}/itinerary`)).statusCode).toBe(404);
    expect((await outsider.request('GET', '/trips')).json().map((x: { id: string }) => x.id)).not.toContain(trip);
    expect((await outsider.request('GET', '/auth/me')).statusCode).toBe(200);
    expect(await until(outsider.id)).toBeUndefined();
    expect((await owner.request('PATCH', `/trips/${trip}/members/${outsider.id}`, { permanent: true })).statusCode).toBe(404);

    // The owner can have them back, and can let someone stay for good.
    await outsider.request('POST', '/invites/accept', { token });
    expect((await editor.request('PATCH', `/trips/${trip}/members/${outsider.id}`, { permanent: true })).statusCode).toBe(403);
    await owner.request('PATCH', `/trips/${trip}/members/${outsider.id}`, { permanent: true });
    expect(await until(outsider.id)).toBeNull();
  });

  it('let a new person register without the general invite code', async () => {
    const { token } = await newInvite('editor', 'new');
    const c = t.client();
    const res = await c.request('POST', '/auth/register', {
      email: 'new@example.com', displayName: 'New', password: PASSWORD, tripInviteToken: token,
    });
    expect(res.statusCode).toBe(201);
    expect((await c.request('GET', `/trips/${trip}`)).json().role).toBe('editor');
  });
});

describe('trips', () => {
  it('rejects stale edits instead of overwriting', async () => {
    expect((await owner.request('PATCH', `/trips/${trip}`, { version: 1, name: 'First' })).json().version).toBe(2);
    const stale = await editor.request('PATCH', `/trips/${trip}`, { version: 1, name: 'Second' });
    expect(stale.statusCode).toBe(409);
    expect(stale.json().current.name).toBe('First');
  });

  it('always keeps an owner', async () => {
    const me = `/trips/${trip}/members/${owner.id}`;
    expect((await owner.request('DELETE', me)).statusCode).toBe(409);
    expect((await owner.request('PATCH', me, { role: 'viewer' })).statusCode).toBe(409);
    await owner.request('PATCH', `/trips/${trip}/members/${editor.id}`, { role: 'owner' });
    expect((await owner.request('DELETE', me)).statusCode).toBe(204);
  });

  it('validates input and ignores unknown fields', async () => {
    expect((await owner.request('POST', '/trips', { name: '', startDate: '2027-01-10' })).statusCode).toBe(400);
    expect((await owner.request('POST', '/trips', { name: 'x', startDate: '2027-02-30' })).statusCode).toBe(400);
    const made = (await owner.request('POST', '/trips', { name: 'x', startDate: '2027-02-01', id: 'mine', version: 99 })).json();
    expect(made.id).not.toBe('mine');
    expect(made.version).toBe(1);
  });

  it('deletes everything with the trip but keeps the audit log', async () => {
    await newInvite();
    expect((await owner.request('DELETE', `/trips/${trip}`)).statusCode).toBe(204);
    expect((await owner.request('GET', `/trips/${trip}`)).statusCode).toBe(404);
    expect(t.db.select().from(tripInvites).all()).toHaveLength(0);
    expect(t.db.select().from(auditLog).all().map((r) => r.action)).toContain('trip.deleted');
  });
});
