import { useMutation, useQueryClient } from '@tanstack/react-query';
import { MAX_PHOTO_BYTES, type Photo, type Stop } from '@hp/shared';
import { ChevronLeft, ChevronRight, ImagePlus, Trash2 } from 'lucide-react';
import { Suspense, lazy, useState } from 'react';
import { api, upload } from '../api.ts';
import { Sheet } from '../components/Sheet.tsx';
import { Button, ErrorText, Loading, Select } from '../components/ui.tsx';
import { formatDate, formatTime } from '../format.ts';
import { CachedImage } from '../offline/files.tsx';
import { useItinerary, usePhotos, useTrip } from './data.ts';

const TripMap = lazy(() => import('./TripMap.tsx'));

export function MemoriesView() {
  const { trip, canEdit } = useTrip();
  const it = useItinerary(trip.id).data;
  const photos = usePhotos(trip.id);
  if (!it || !photos.data) return photos.error ? <div className="p-6"><ErrorText error={photos.error} /></div> : <Loading />;
  const at = (id: string | null) => photos.data.filter((p) => p.stopId === id);
  const loose = at(null);
  return (
    <div className="mx-auto max-w-5xl px-4 py-5">
      <h2 className="text-3xl font-bold">Memory book</h2>
      <p className="mb-4 text-soft">{formatDate(it.days[0]!.date)} to {formatDate(it.days.at(-1)!.date)} · {photos.data.length} photo{photos.data.length === 1 ? '' : 's'}</p>
      {it.stops.some((s) => s.lat !== null) && <div className="h-72 overflow-hidden rounded-2xl border border-line sm:h-96"><Suspense fallback={<Loading />}><TripMap itinerary={it} selectedId={null} onSelect={(id) => document.getElementById(`memory-${id}`)?.scrollIntoView({ behavior: 'smooth' })} /></Suspense></div>}
      {it.days.map((d, i) => {
        const stops = it.stops.filter((s) => s.dayId === d.id && (canEdit || s.notes || at(s.id).length));
        if (!stops.length) return null;
        return (
          <section key={d.id} className="mt-10">
            <h2 className="border-b border-line pb-2 text-2xl font-bold">Day {i + 1}{d.title && ` · ${d.title}`} <span className="text-base font-normal text-soft">{formatDate(d.date, false)}</span></h2>
            {d.notes && <p className="mt-3 whitespace-pre-wrap">{d.notes}</p>}
            {stops.map((s) => (
              <article key={s.id} id={`memory-${s.id}`} className="scroll-mt-4 pt-5">
                <h3 className="text-lg font-semibold">{s.name}</h3>
                {s.notes && <p className="mt-1 mb-2 max-w-prose whitespace-pre-wrap">{s.notes}</p>}
                <div className="mt-2"><Gallery photos={at(s.id)} stops={it.stops} stopId={s.id} /></div>
              </article>
            ))}
          </section>
        );
      })}
      {(loose.length > 0 || canEdit) && <section className="mt-10"><h2 className="mb-3 border-b border-line pb-2 text-2xl font-bold">More photos</h2><Gallery photos={loose} stops={it.stops} /></section>}
    </div>
  );
}

export function StopPhotos({ stop }: { stop: Stop }) {
  const { trip } = useTrip();
  const photos = usePhotos(trip.id).data ?? [];
  const stops = useItinerary(trip.id).data?.stops ?? [stop];
  return <Gallery photos={photos.filter((p) => p.stopId === stop.id)} stops={stops} stopId={stop.id} />;
}

function Gallery({ photos, stops, stopId }: { photos: Photo[]; stops: Stop[]; stopId?: string }) {
  const { trip, canEdit } = useTrip();
  const qc = useQueryClient();
  const [open, setOpen] = useState<string>();
  const [progress, setProgress] = useState('');
  const add = useMutation({
    mutationFn: async (files: File[]) => {
      const failed: string[] = [];
      for (const [i, f] of files.entries()) {
        setProgress(`Uploading ${i + 1} of ${files.length}…`);
        try {
          if (f.size > MAX_PHOTO_BYTES) throw new Error('photos can be up to 30 MB');
          await upload<Photo>('POST', `/trips/${trip.id}/photos${stopId ? `?stopId=${stopId}` : ''}`, f);
        } catch (e) {
          failed.push(`${f.name}: ${(e as Error).message}`);
        }
      }
      if (failed.length) throw new Error(failed.join('. '));
    },
    onSettled: () => { setProgress(''); void qc.invalidateQueries({ queryKey: ['trips', trip.id, 'photos'] }); },
  });
  const index = photos.findIndex((p) => p.id === open);
  const input = <input type="file" multiple disabled={add.isPending} accept="image/jpeg,image/png,image/webp" className="sr-only" onChange={(e) => { const f = [...(e.target.files ?? [])]; if (f.length) add.mutate(f); e.target.value = ''; }} />;
  return (
    <>
      {photos.length === 0 && canEdit && (
        <label className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-xl border border-dashed border-line px-4 text-sm font-medium text-soft hover:border-brand has-focus-visible:outline-2">
          <ImagePlus size={18} aria-hidden /> {progress || 'Add photos'}{input}
        </label>
      )}
      <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
        {photos.map((p) => (
          <li key={p.id}>
            <button type="button" onClick={() => setOpen(p.id)} className="block w-full text-left">
              <CachedImage path={`/trips/${trip.id}/photos/${p.id}/content?size=thumb`} alt={p.caption || 'Trip photo'} loading="lazy" className="aspect-4/3 w-full rounded-xl object-cover" />
              {p.caption && <span className="mt-1 block text-sm">{p.caption}</span>}
            </button>
          </li>
        ))}
        {canEdit && photos.length > 0 && (
          <li>
            <label className="grid aspect-4/3 cursor-pointer place-content-center place-items-center gap-1 rounded-xl border border-dashed border-line text-sm font-medium text-soft hover:border-brand has-focus-visible:outline-2">
              <ImagePlus size={22} aria-hidden /> {progress || 'Add photos'}
              {input}
            </label>
          </li>
        )}
      </ul>
      <div className="mt-2"><ErrorText error={add.error} /></div>
      {index >= 0 && <Viewer key={open} photo={photos[index]!} stops={stops} onClose={() => setOpen(undefined)} previous={photos[index - 1]?.id} next={photos[index + 1]?.id} go={setOpen} />}
    </>
  );
}

function Viewer({ photo, stops, onClose, previous, next, go }: { photo: Photo; stops: Stop[]; onClose: () => void; previous?: string; next?: string; go: (id: string) => void }) {
  const { trip, canEdit } = useTrip();
  const qc = useQueryClient();
  const [caption, setCaption] = useState(photo.caption);
  const base = `/trips/${trip.id}/photos/${photo.id}`;
  const change = useMutation({
    mutationFn: ({ method, body }: { method: string; body?: unknown }) => api<unknown>(method, base, body),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['trips', trip.id, 'photos'] }),
  });
  const tz = stops.find((s) => s.id === photo.stopId)?.tz ?? stops[0]?.tz ?? 'UTC';
  const arrow = 'grid size-11 place-items-center rounded-full border border-line disabled:opacity-30';
  return (
    <Sheet title={photo.takenAt ? `${new Date(photo.takenAt).toLocaleDateString(undefined, { dateStyle: 'medium', timeZone: tz })}, ${formatTime(photo.takenAt, tz)}` : 'Photo'} onClose={onClose} wide>
      <CachedImageFull base={base} photo={photo} />
      <div className="mt-3 flex items-center gap-2">
        <button type="button" aria-label="Previous photo" disabled={!previous} onClick={() => go(previous!)} className={arrow}><ChevronLeft size={20} aria-hidden /></button>
        <button type="button" aria-label="Next photo" disabled={!next} onClick={() => go(next!)} className={arrow}><ChevronRight size={20} aria-hidden /></button>
        <a href={`/api${base}/content`} download={`photo-${photo.id.slice(0, 8)}.jpg`} className="ml-auto font-semibold text-brand underline">Download</a>
      </div>
      {canEdit ? (
        <form className="mt-4 space-y-3" onSubmit={(e) => { e.preventDefault(); change.mutate({ method: 'PATCH', body: { caption } }); }}>
          <div className="flex gap-2">
            <input aria-label="Caption" value={caption} maxLength={500} placeholder="Add a caption" onChange={(e) => setCaption(e.target.value)} className="min-h-11 min-w-0 flex-1 rounded-xl border border-line bg-bg px-3" />
            <Button type="submit" disabled={change.isPending || caption === photo.caption}>Save</Button>
          </div>
          <div className="flex flex-wrap justify-between gap-2">
            <Select label="Stop" value={photo.stopId ?? ''} onChange={(e) => change.mutate({ method: 'PATCH', body: { stopId: e.target.value || null } }, { onSuccess: onClose })} className="max-w-60"><option value="">Not at a stop</option>{stops.map((s) => <option key={s.id} value={s.id}>{s.number}. {s.name}</option>)}</Select>
            <Button kind="danger" onClick={() => confirm('Delete this photo for everyone?') && change.mutate({ method: 'DELETE' }, { onSuccess: onClose })}><Trash2 size={17} aria-hidden /> Delete</Button>
          </div>
          <ErrorText error={change.error} />
        </form>
      ) : photo.caption && <p className="mt-3">{photo.caption}</p>}
    </Sheet>
  );
}

/** Only small versions are saved for offline use, so fall back to those. */
function CachedImageFull({ base, photo }: { base: string; photo: Photo }) {
  const [small, setSmall] = useState(false);
  const look = 'mx-auto max-h-[62dvh] w-auto max-w-full rounded-xl object-contain';
  return small
    ? <CachedImage path={`${base}/content?size=thumb`} alt={photo.caption || 'Trip photo'} className={look} />
    : <img src={`/api${base}/content`} width={photo.width} height={photo.height} alt={photo.caption || 'Trip photo'} onError={() => setSmall(true)} className={look} />;
}
