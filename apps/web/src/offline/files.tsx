import type { Itinerary, Photo, TripDocument } from '@hp/shared';
import { useEffect, useState, type ImgHTMLAttributes } from 'react';
import { load, useNet } from './net.ts';
import { deleteFile, filePaths, getFile, getSavedTrip, onStoreChange, putFile, putSavedTrip, type SavedTrip } from './store.ts';

/** A file from the server, or this device's copy when there is no connection. */
export async function readFile(path: string, signal?: AbortSignal): Promise<Blob> {
  const saved = await getFile(path);
  if (saved) return saved; // files never change under the same address
  const res = await fetch(`/api${path}`, { signal }).catch(() => null);
  if (!res) throw new Error("You're offline and this file isn't saved on this device");
  if (!res.ok) throw new Error("This file isn't available any more");
  return res.blob();
}

/** An image that still shows offline if it was saved. */
export function CachedImage({ path, alt, ...p }: ImgHTMLAttributes<HTMLImageElement> & { path: string; alt: string }) {
  const { online } = useNet();
  const [failed, setFailed] = useState(false);
  const [local, setLocal] = useState<string>();
  const useLocal = !online || failed;
  useEffect(() => {
    if (!useLocal) return;
    let url: string | undefined;
    let gone = false;
    void getFile(path).then((b) => { if (b && !gone) setLocal((url = URL.createObjectURL(b))); });
    return () => { gone = true; setLocal(undefined); if (url) URL.revokeObjectURL(url); };
  }, [path, useLocal]);
  if (useLocal && !local) return <span role="img" aria-label={alt || undefined} className={`${p.className ?? ''} inline-block bg-line`} />;
  return <img {...p} alt={alt} src={useLocal ? local : `/api${path}`} onError={() => setFailed(true)} />;
}

export function useSavedFiles(prefix: string) {
  const [paths, setPaths] = useState<Set<string>>(new Set());
  useEffect(() => {
    const read = () => void filePaths(prefix).then((k) => setPaths(new Set(k)), () => {});
    read();
    return onStoreChange(read);
  }, [prefix]);
  return paths;
}
export function useSavedTrip(tripId: string) {
  const [info, setInfo] = useState<SavedTrip>();
  useEffect(() => {
    const read = () => void getSavedTrip(tripId).then(setInfo, () => {});
    read();
    return onStoreChange(read);
  }, [tripId]);
  return info;
}

export const documentPath = (tripId: string, id: string) => `/trips/${tripId}/documents/${id}/content`;
export const toggleSaved = async (path: string, saved: boolean) => (saved ? deleteFile(path) : putFile(path, await readFile(path)));

/** Saves everything needed to use a trip without a connection. */
export async function saveTrip(tripId: string, onProgress: (done: number, total: number) => void) {
  const base = `/trips/${tripId}`;
  await navigator.storage?.persist?.().catch(() => false); // asks the browser not to clear it when space is short
  const [itinerary, docs, photos] = await Promise.all([
    load<Itinerary>(`${base}/itinerary`),
    load<TripDocument[]>(`${base}/documents`),
    load<Photo[]>(`${base}/photos`),
    Promise.all(['', '/members', '/participants', '/expenses', '/packing'].map((p) => load(base + p))),
    load(`${base}/weather`, 90_000).catch(() => null),
    load('/trips'),
  ]);

  const wanted = [
    ...docs.map((d) => documentPath(tripId, d.id)),
    ...itinerary.stops.flatMap((s) => (s.coverId ? [`${base}/images/${s.coverId}?size=thumb`, `${base}/images/${s.coverId}?size=full`] : [])),
    ...photos.map((p) => `${base}/photos/${p.id}/content?size=thumb`),
  ];
  const have = new Set(await filePaths(`${base}/`));
  for (const old of have) if (!wanted.includes(old)) await deleteFile(old);

  let [next, done, failed] = [0, 0, 0];
  onProgress(0, wanted.length);
  await Promise.all(Array.from({ length: 4 }, async () => {
    while (next < wanted.length) {
      const path = wanted[next++]!;
      if (!have.has(path))
        try {
          await putFile(path, await readFile(path));
        } catch (e) {
          if ((e as Error).name === 'QuotaExceededError') throw new Error('This device is out of storage space');
          failed++;
        }
      onProgress(++done, wanted.length);
    }
  }));
  if (failed) throw new Error(`${failed} file${failed > 1 ? 's' : ''} couldn't be saved. Try again with a better connection`);
  let bytes = 0;
  for (const p of wanted) bytes += (await getFile(p))?.size ?? 0;
  await putSavedTrip(tripId, { at: Date.now(), files: wanted.length, bytes });
}
