import { allocate, convert, type Expense, type ExpenseInput, type Itinerary, type PackingItem } from '@hp/shared';
import { useSyncExternalStore } from 'react';
import { ApiError, api } from '../api.ts';
import { db, forgetTrip, forgetTripsExcept, getData, putData, type Queued } from './store.ts';

// ------------------------------------------------------------------ connection
interface Status { online: boolean; cachedAt: number | null; queue: Queued[] }
let status: Status = { online: true, cachedAt: null, queue: [] };
const listeners = new Set<() => void>();
function update(patch: Partial<Status>) {
  status = { ...status, ...patch };
  listeners.forEach((fn) => fn());
}
const subscribe = (fn: () => void) => { listeners.add(fn); return () => void listeners.delete(fn); };
export const useNet = () => useSyncExternalStore(subscribe, () => status);

const isOffline = (e: unknown) => e instanceof ApiError && e.code === 'offline';

let refresh = (_tripId?: string) => {};
/** Called once at startup with how to refetch what is on screen. */
export function startNet(refetch: (tripId?: string) => void) {
  refresh = refetch;
  window.addEventListener('offline', () => update({ online: false }));
  window.addEventListener('online', () => void probe());
  setInterval(() => void (!status.online && document.visibilityState === 'visible' && probe()), 15_000);
}
async function probe() {
  try {
    await api('GET', '/health', undefined, AbortSignal.timeout(8_000));
  } catch {
    return;
  }
  wentOnline();
}
function wentOnline() {
  if (status.online) return;
  update({ online: true, cachedAt: null });
  void flush();
  refresh();
}

/** Reads from the server and keeps a copy; without a connection, reads the copy. */
export async function load<T>(path: string, timeoutMs = 12_000): Promise<T> {
  await ready;
  try {
    const value = await api<T>('GET', path, undefined, AbortSignal.timeout(timeoutMs));
    wentOnline();
    await putData(path, value).catch(() => {}); // storage being full must not break the app
    if (path === '/trips') await forgetTripsExcept((value as { id: string }[]).map((t) => t.id)).catch(() => {});
    return overlay(path, value);
  } catch (e) {
    const tripId = /^\/trips\/([\w-]+)$/.exec(path)?.[1];
    if (tripId && e instanceof ApiError && e.status === 404) await forgetTrip(tripId);
    if (!isOffline(e)) throw e;
    const saved = await getData(path);
    if (!saved) throw e;
    update({ online: false, cachedAt: Math.min(status.cachedAt ?? Infinity, saved.at) });
    return overlay(path, saved.value as T);
  }
}

// ------------------------------------------------------------------ outbox
let userId: string | null = null;
const ready = (async () => {
  try {
    update({ queue: (await (await db()).getAll('outbox')).sort((a, b) => a.at - b.at) });
  } catch {
    // Private browsing in some browsers has no storage: the app still works online.
  }
})();

/** Changes are only ever sent as the person who made them. */
export function setNetUser(id: string | null) {
  userId = id;
  if (id) void ready.then(flush);
}
export const myQueue = (queue: Queued[]) => queue.filter((q) => q.userId === userId);

async function save(q: Queued) {
  await (await db()).put('outbox', q);
  update({ queue: [...status.queue.filter((x) => x.id !== q.id), q].sort((a, b) => a.at - b.at) });
}
export async function discard(id: string) {
  await (await db()).delete('outbox', id);
  update({ queue: status.queue.filter((x) => x.id !== id) });
}
export async function discardMine() {
  for (const q of myQueue(status.queue)) await discard(q.id);
}

type Action = Pick<Queued, 'tripId' | 'kind' | 'method' | 'path' | 'body' | 'home'>;

/** Sends a change now, or queues it when there is no connection. */
export async function act(a: Action): Promise<'sent' | 'queued'> {
  await ready;
  const waiting = status.queue.find((q) => q.path === a.path && q.kind === a.kind && q.kind !== 'expense' && q.userId === userId);
  if (!waiting) {
    try {
      await api(a.method, a.path, a.body, AbortSignal.timeout(12_000)); // safe to repeat if the answer was lost
      return 'sent';
    } catch (e) {
      if (!isOffline(e) || !userId) throw e;
      update({ online: false });
    }
  }
  if (waiting) {
    // Changed again before the first change was sent: one combined change, compared with the original.
    const body = a.kind === 'booking' ? { ...a.body, from: waiting.body.from } : a.body;
    if (a.kind === 'booking' && body.from === a.body.status) await discard(waiting.id);
    else await save({ ...waiting, body, error: undefined });
  } else await save({ ...a, id: crypto.randomUUID(), userId: userId!, at: Date.now() });
  if (status.online) void flush();
  return 'queued';
}

export async function flush() {
  // One tab at a time, so nothing is sent twice.
  const run = async () => {
    const trips = new Set<string>();
    for (const q of myQueue(status.queue).filter((x) => !x.error)) {
      try {
        await api(q.method, q.path, q.body, AbortSignal.timeout(20_000));
        if (status.queue.find((x) => x.id === q.id)?.body === q.body) await discard(q.id);
        trips.add(q.tripId);
      } catch (e) {
        if (!(e instanceof ApiError) || e.code === 'offline' || e.status === 401 || e.status === 429 || e.status >= 500) break;
        // Refused for good, such as a conflict or lost access. Tell the person instead of retrying forever.
        await save({ ...q, error: e.message });
        trips.add(q.tripId);
      }
    }
    trips.forEach((t) => refresh(t));
  };
  await (navigator.locks ? navigator.locks.request('hp-outbox', run) : run());
}

/** Shows waiting changes as if they had already been saved. */
function overlay<T>(path: string, value: T): T {
  for (const q of myQueue(status.queue).filter((x) => !x.error)) {
    if (q.kind === 'packing' && path === `/trips/${q.tripId}/packing`)
      value = (value as PackingItem[]).map((i) => (q.path.endsWith(i.id) ? { ...i, done: q.body.done as boolean } : i)) as T;
    if (q.kind === 'booking' && path === `/trips/${q.tripId}/itinerary`) {
      const it = value as Itinerary;
      value = { ...it, stops: it.stops.map((s) => (q.path.includes(s.id) ? { ...s, booking: { ...s.booking, status: q.body.status } } : s)) } as T;
    }
    if (q.kind === 'expense' && path === `/trips/${q.tripId}/expenses`) {
      const money = value as { expenses: Expense[] };
      const e = q.body as unknown as ExpenseInput;
      if (money.expenses.some((x) => x.id === e.id)) continue;
      const even = allocate(e.amount, e.shares.map(() => 1));
      const shares = e.splitMode === 'even' ? e.shares.map((s, i) => ({ ...s, amount: even[i]! })) : e.shares;
      value = { ...money, expenses: [{ ...e, shares, homeAmount: convert(e.amount, e.currency, q.home!, e.rate), version: 0, createdAt: q.at, pending: true }, ...money.expenses] } as T;
    }
  }
  return value;
}
