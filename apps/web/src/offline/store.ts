import { openDB, type DBSchema } from 'idb';
import type { User } from '@hp/shared';

/** A change made without a connection, waiting to be sent. */
export interface Queued {
  id: string;
  userId: string;
  tripId: string;
  kind: 'packing' | 'booking' | 'expense';
  method: string;
  path: string;
  body: Record<string, unknown>;
  /** Trip currency, so an expense can be shown before the server has converted it. */
  home?: string;
  at: number;
  error?: string;
}
export interface SavedTrip { at: number; files: number; bytes: number }
interface Schema extends DBSchema {
  /** Server answers by API path. */
  data: { key: string; value: { value: unknown; at: number } };
  /** Documents and pictures by API path. */
  files: { key: string; value: Blob };
  outbox: { key: string; value: Queued };
  meta: { key: string; value: unknown };
}

const open = () =>
  openDB<Schema>('holiday-planner', 1, {
    upgrade(db) {
      db.createObjectStore('data');
      db.createObjectStore('files');
      db.createObjectStore('outbox', { keyPath: 'id' });
      db.createObjectStore('meta');
    },
  });
let promise: ReturnType<typeof open> | undefined;
export const db = () => (promise ??= open());

/** Nothing is written while signed out, so a slow answer cannot refill storage after it was cleared. */
let owner: string | null = null;

const under = (prefix: string) => IDBKeyRange.bound(prefix, `${prefix}\uffff`);

export async function clearSaved() {
  owner = null;
  const d = await db();
  const tx = d.transaction(['data', 'files', 'meta'], 'readwrite');
  await Promise.all([tx.objectStore('data').clear(), tx.objectStore('files').clear(), tx.objectStore('meta').clear(), tx.done]);
  if ('caches' in window) await caches.delete('tiles-v1'); // map areas viewed
  changed();
}

export async function setOwner(user: User) {
  const previous = (await (await db()).get('meta', 'user')) as User | undefined;
  if (previous && previous.id !== user.id) await clearSaved();
  owner = user.id;
  await (await db()).put('meta', user, 'user');
}
export async function savedUser() {
  const user = ((await (await db()).get('meta', 'user')) as User | undefined) ?? null;
  owner = user?.id ?? null;
  return user;
}

export async function putData(path: string, value: unknown) {
  if (owner) await (await db()).put('data', { value, at: Date.now() }, path);
}
export const getData = async (path: string) => (await db()).get('data', path);

export async function putFile(path: string, blob: Blob) {
  if (owner) await (await db()).put('files', blob, path);
  changed();
}
export const getFile = async (path: string) => (await db()).get('files', path);
export async function deleteFile(path: string) {
  await (await db()).delete('files', path);
  changed();
}
export const filePaths = async (prefix: string) => (await db()).getAllKeys('files', under(prefix));

/** Used when a trip is deleted or no longer shared with this person. */
export async function forgetTrip(tripId: string) {
  const d = await db();
  await d.delete('data', `/trips/${tripId}`);
  await d.delete('data', under(`/trips/${tripId}/`));
  await d.delete('files', under(`/trips/${tripId}/`));
  await d.delete('meta', `trip:${tripId}`);
  changed();
}
/** Someone removed from a trip should not keep reading it offline. */
export async function forgetTripsExcept(ids: string[]) {
  const d = await db();
  const keys = [...(await d.getAllKeys('data', under('/trips/'))), ...(await d.getAllKeys('files', under('/trips/')))];
  const gone = new Set(keys.map((k) => k.split('/')[2]!).filter((id) => !ids.includes(id)));
  for (const id of gone) await forgetTrip(id);
}
export const getSavedTrip = async (tripId: string) => (await (await db()).get('meta', `trip:${tripId}`)) as SavedTrip | undefined;
export async function putSavedTrip(tripId: string, info: SavedTrip) {
  if (owner) await (await db()).put('meta', info, `trip:${tripId}`);
  changed();
}

const listeners = new Set<() => void>();
const changed = () => listeners.forEach((fn) => fn());
export const onStoreChange = (fn: () => void) => { listeners.add(fn); return () => void listeners.delete(fn); };
