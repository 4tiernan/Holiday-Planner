import { BOOKING_STATUSES, MAX_IMAGE_UPLOAD_BYTES, addDays, toLocalInput, tzLabel, type Booking, type Itinerary, type Stop } from '@hp/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ExternalLink, ImagePlus, MapPin, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { api, upload } from '../api.ts';
import { Sheet } from '../components/Sheet.tsx';
import { Button, ErrorText, Input, Select, TextArea, DateBox } from '../components/ui.tsx';
import { formatDate } from '../format.ts';
import { useChange, useDocuments, useTrip } from './data.ts';
import { DocumentList, UploadDocuments } from './Documents.tsx';
import { act, useNet } from '../offline/net.ts';
import { CachedImage } from '../offline/files.tsx';
import { StopPhotos } from './Memories.tsx';
import { StopCosts } from './Money.tsx';
import { PlaceSearch } from './PlaceSearch.tsx';

const TABS = { details: 'Details', booking: 'Booking', files: 'Files', costs: 'Costs', photo: 'Photos' } as const;
type Tab = keyof typeof TABS;

export function StopSheet({ itinerary, stop, dayId, onClose }: { itinerary: Itinerary; stop?: Stop; dayId?: string; onClose: () => void }) {
  const { canEdit } = useTrip();
  const [tab, setTab] = useState<Tab>('details');
  // The version this form is based on. Moves on only with our own saves, so other people's edits show as a conflict.
  const [version, setVersion] = useState(stop?.version ?? 1);
  const saved = (it: Itinerary) => setVersion(it.stops.find((s) => s.id === stop?.id)?.version ?? version);
  return (
    <Sheet title={stop ? stop.name : 'Add a stop'} onClose={onClose}>
      {stop && (
        <div role="tablist" className="-mt-1 mb-4 flex gap-1 overflow-x-auto">
          {(Object.keys(TABS) as Tab[]).map((t) => (
            <button key={t} type="button" role="tab" aria-selected={tab === t} onClick={() => setTab(t)} className={`min-h-10 shrink-0 rounded-full px-3 text-sm font-semibold sm:px-4 ${tab === t ? 'bg-brand text-brand-ink' : 'text-soft'}`}>
              {TABS[t]}{t === 'files' && stop.documentCount > 0 && ` (${stop.documentCount})`}
            </button>
          ))}
        </div>
      )}
      <div hidden={tab !== 'details'}><DetailsForm itinerary={itinerary} stop={stop} dayId={stop?.dayId ?? dayId!} version={version} onSaved={saved} onClose={onClose} /></div>
      {stop && <div hidden={tab !== 'booking'}><BookingForm stop={stop} version={version} onSaved={saved} readOnly={!canEdit} />
        <section className="mt-6 border-t border-line pt-5">
          <h3 className="mb-1 font-semibold">Confirmation and documents</h3>
          {canEdit && <p className="mb-3 text-sm text-soft">To add a confirmation email, print it to PDF or take a screenshot, then upload that. These are also under Files.</p>}
          <StopDocuments stop={stop} />
        </section>
      </div>}
      {stop && tab === 'files' && <StopDocuments stop={stop} />}
      {stop && tab === 'costs' && <StopCosts stop={stop} />}
      {stop && tab === 'photo' && <><Picture stop={stop} /><h3 className="mt-6 mb-3 font-semibold">Photos from this stop</h3><StopPhotos stop={stop} /></>}
    </Sheet>
  );
}

function DetailsForm({ itinerary, stop, dayId, version, onSaved, onClose }: {
  itinerary: Itinerary; stop?: Stop; dayId: string; version: number; onSaved: (it: Itinerary) => void; onClose: () => void;
}) {
  const { trip, canEdit } = useTrip();
  const [d, setD] = useState(() => ({
    kind: stop?.kind ?? ('stay' as const), name: stop?.name ?? '', address: stop?.address ?? '', lat: stop?.lat ?? null, lng: stop?.lng ?? null,
    nights: stop?.nights ?? 1, durationMin: stop?.durationMin ?? 60, notes: stop?.notes ?? '', dayId,
    arriveLocal: stop?.arriveLocked ? toLocalInput(stop.arriveAt, stop.tz) : null,
    departLocal: stop?.departLocked ? toLocalInput(stop.departAt, stop.tz) : null,
  }));
  const set = (patch: Partial<Omit<typeof d, 'kind'>> & { kind?: 'stay' | 'visit' }) => setD((old) => ({ ...old, ...patch }) as typeof d);
  const [finding, setFinding] = useState(!stop);

  const save = useChange<void>(trip.id, async () => {
    const { dayId: toDay, ...body } = d;
    if (!stop) {
      const fallbackTz = Intl.DateTimeFormat().resolvedOptions().timeZone;
      return (await api<{ itinerary: Itinerary }>('POST', `/trips/${trip.id}/stops`, { ...body, dayId: toDay, fallbackTz })).itinerary;
    }
    let it = await api<Itinerary>('PATCH', `/trips/${trip.id}/stops/${stop.id}`, { ...body, version });
    if (toDay !== stop.dayId) it = await api<Itinerary>('POST', `/trips/${trip.id}/stops/${stop.id}/move`, { dayId: toDay, index: 9999 });
    return it;
  });
  const remove = useChange(trip.id);
  const day = itinerary.days.find((x) => x.id === d.dayId) ?? itinerary.days[0]!;
  const arriveGuess = stop ? toLocalInput(stop.arriveAt, stop.tz) : `${day.date}T10:00`;
  const departGuess = stop ? toLocalInput(stop.departAt, stop.tz) : d.kind === 'stay' ? `${addDays(day.date, d.nights)}T10:00` : `${day.date}T11:00`;

  return (
    <form onSubmit={(e) => { e.preventDefault(); save.mutate(undefined, { onSuccess: (it) => { onSaved(it); onClose(); } }); }}>
      <fieldset disabled={!canEdit} className="space-y-4">
        <div className="grid grid-cols-2 gap-2">
          {(['stay', 'visit'] as const).map((k) => (
            <label key={k} className={`grid min-h-11 cursor-pointer place-items-center rounded-xl border text-sm font-semibold has-focus-visible:outline-2 ${d.kind === k ? 'border-brand bg-tint' : 'border-line'}`}>
              <input type="radio" name="kind" checked={d.kind === k} onChange={() => set({ kind: k })} className="sr-only" />{k === 'stay' ? 'Overnight stay' : 'Day stop'}
            </label>
          ))}
        </div>
        {finding && canEdit ? (
          <PlaceSearch near={itinerary.start} onPick={(p) => { set({ lat: p.lat, lng: p.lng, address: p.detail, name: d.name || p.name }); setFinding(false); }} />
        ) : (
          <div className="flex items-center gap-2 rounded-xl bg-bg p-3 text-sm">
            <MapPin size={16} className="shrink-0 text-soft" aria-hidden />
            <span className="min-w-0 flex-1">{d.lat === null ? 'No location set' : d.address || `${d.lat.toFixed(4)}, ${d.lng?.toFixed(4)}`}</span>
            {canEdit && <Button kind="plain" onClick={() => setFinding(true)}>{d.lat === null ? 'Set' : 'Change'}</Button>}
          </div>
        )}
        <Input label="Name" value={d.name} required maxLength={160} onChange={(e) => set({ name: e.target.value })} />
        <div className="grid grid-cols-[2fr_1fr] sm:grid-cols-2 gap-3">
          <div>
            <span className="mb-1 block text-sm font-medium">Day</span>
            <Select label="Day" value={d.dayId} onChange={(e) => set({ dayId: e.target.value })} className="w-full">
              {itinerary.days.map((x, i) => <option key={x.id} value={x.id}>Day {i + 1}, {formatDate(x.date)}</option>)}
            </Select>
          </div>
          {d.kind === 'stay'
            ? <Input label="Nights" type="number" min={1} max={60} required value={d.nights} onChange={(e) => set({ nights: e.target.valueAsNumber || 1 })} />
            : <Input label="Minutes there" type="number" min={0} max={2880} required value={d.durationMin} onChange={(e) => set({ durationMin: e.target.valueAsNumber || 0 })} />}
        </div>
        <LockedTime label="Fixed arrival time" value={d.arriveLocal} guess={arriveGuess} onChange={(arriveLocal) => set({ arriveLocal })} />
        <LockedTime label="Fixed departure time" value={d.departLocal} guess={departGuess} onChange={(departLocal) => set({ departLocal })} />
        <p className="text-sm text-soft">
          Times are local to this stop{stop && ` (${tzLabel(stop.arriveAt, stop.tz)})`}. Fixed times, like flights, stay put when the plan changes. Everything else is worked out for you.
        </p>
        <TextArea label="Notes" value={d.notes} onChange={(notes) => set({ notes })} />
      </fieldset>
      <div className="mt-4"><ErrorText error={save.error ?? remove.error} /></div>
      {canEdit && (
        <div className="mt-2 flex flex-wrap justify-between gap-2">
          <Button type="submit" disabled={save.isPending}>{stop ? 'Save' : 'Add stop'}</Button>
          {stop && (
            <Button kind="danger" disabled={remove.isPending} onClick={() => confirm(`Delete ${stop.name}? Its booking details will be lost. Any documents stay under the trip's Documents.`) && remove.mutate({ method: 'DELETE', path: `/stops/${stop.id}` }, { onSuccess: onClose })}>
              <Trash2 size={17} aria-hidden /> Delete
            </Button>
          )}
        </div>
      )}
    </form>
  );
}

function LockedTime({ label, value, guess, onChange }: { label: string; value: string | null; guess: string; onChange: (v: string | null) => void }) {
  const [date = '', time = ''] = value?.split('T') ?? [];
  return (
    <div>
      <label className="flex min-h-11 items-center gap-3 text-sm font-medium">
        <input type="checkbox" checked={value !== null} onChange={(e) => onChange(e.target.checked ? guess : null)} className="size-5 accent-brand" /> {label}
      </label>
      {value !== null && (
        <div className="grid grid-cols-2 gap-2">
          <DateBox aria-label={`${label}: date`} value={date} onChange={(d) => onChange(`${d}T${time}`)} />
          <input type="time" aria-label={`${label}: time`} required value={time} onChange={(e) => onChange(`${date}T${e.target.value}`)} className="min-h-11 w-full rounded-xl border border-line bg-bg px-3 text-base" />
        </div>
      )}
    </div>
  );
}

function BookingForm({ stop, version, onSaved, readOnly }: { stop: Stop; version: number; onSaved: (it: Itinerary) => void; readOnly: boolean }) {
  const { trip } = useTrip();
  const [b, setB] = useState<Booking>(stop.booking);
  const { online } = useNet();
  const qc = useQueryClient();
  const save = useChange(trip.id);
  // Only the status can be changed without a connection. It is sent later if need be.
  const status = useMutation({
    mutationFn: () => act({ tripId: trip.id, kind: 'booking', method: 'PATCH', path: `/trips/${trip.id}/stops/${stop.id}/booking`, body: { status: b.status, from: stop.booking.status } }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['trips', trip.id] }),
  });
  const set = (patch: Partial<Booking>) => { setB({ ...b, ...patch }); if (save.isSuccess) save.reset(); };
  const labels = { booked: 'Booked', not_booked: 'Not booked', not_needed: 'No booking needed' };
  return (
    <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); if (!online) return status.mutate(); save.mutate({ method: 'PUT', path: `/stops/${stop.id}/booking`, body: { ...b, version } }, { onSuccess: onSaved }); }}>
      <fieldset disabled={readOnly} className="space-y-4">
        <div>
          <span className="mb-1 block text-sm font-medium">Status</span>
          <Select label="Status" className="w-full" value={b.status} onChange={(e) => set({ status: e.target.value as Booking['status'] })}>
            {BOOKING_STATUSES.map((s) => <option key={s} value={s}>{labels[s]}</option>)}
          </Select>
        </div>
      </fieldset>
      <fieldset disabled={readOnly || !online} className="space-y-4">
        <Input label="Confirmation number" value={b.reference} maxLength={120} autoComplete="off" onChange={(e) => set({ reference: e.target.value })} />
        <Input label="Booked under" value={b.bookedUnder} maxLength={120} autoComplete="off" placeholder="Name on the booking" onChange={(e) => set({ bookedUnder: e.target.value })} />
        <div className="grid grid-cols-2 gap-3">
          <Input label="Check-in from" type="time" value={b.checkIn} onChange={(e) => set({ checkIn: e.target.value })} />
          <Input label="Check-out by" type="time" value={b.checkOut} onChange={(e) => set({ checkOut: e.target.value })} />
        </div>
        <Input label="Booking website" type="url" value={b.url} maxLength={2000} placeholder="https://" onChange={(e) => set({ url: e.target.value })} />
        <TextArea label="Booking notes" value={b.notes} onChange={(notes) => set({ notes })} />
      </fieldset>
      {stop.booking.url && <a href={stop.booking.url} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center gap-2 font-semibold text-brand underline">Open booking website <ExternalLink size={16} aria-hidden /></a>}
      {!online && !readOnly && <p className="text-sm text-soft">You're offline, so only the status can be changed. It will sync later.</p>}
      <ErrorText error={save.error ?? status.error} />
      {!readOnly && (
        <div className="flex items-center gap-3">
          <Button type="submit" disabled={save.isPending || status.isPending}>Save booking</Button>
          {(save.isSuccess || status.isSuccess) && <span role="status" className="text-sm text-brand">Saved</span>}
        </div>
      )}
    </form>
  );
}

function StopDocuments({ stop }: { stop: Stop }) {
  const { trip, canEdit } = useTrip();
  const docs = useDocuments(trip.id);
  const mine = docs.data?.filter((d) => d.stopId === stop.id) ?? [];
  return (
    <div className="space-y-4">
      {canEdit && <UploadDocuments stopId={stop.id} />}
      <ErrorText error={docs.error} />
      {docs.data && mine.length === 0 && <p className="text-sm text-soft">No documents for this stop yet.</p>}
      <DocumentList documents={mine} />
    </div>
  );
}

function Picture({ stop }: { stop: Stop }) {
  const { trip, canEdit } = useTrip();
  const [url, setUrl] = useState('');
  const path = `/trips/${trip.id}/stops/${stop.id}/cover`;
  const change = useChange<File | string | null>(trip.id, (v) => {
    if (v === null) return api<Itinerary>('DELETE', path);
    if (typeof v === 'string') return api<Itinerary>('POST', `${path}-from-url`, { url: v });
    if (v.size > MAX_IMAGE_UPLOAD_BYTES) throw new Error('Pictures can be up to 20 MB');
    return upload<Itinerary>('PUT', path, v);
  });
  return (
    <div className="space-y-4">
      {stop.coverId ? <CachedImage path={`/trips/${trip.id}/images/${stop.coverId}?size=full`} alt={stop.name} className="max-h-80 w-full rounded-2xl object-cover" /> : <p className="text-sm text-soft">No cover picture yet.</p>}
      {canEdit && (
        <>
          <form className="flex items-end gap-2" onSubmit={(e) => { e.preventDefault(); change.mutate(url, { onSuccess: () => setUrl('') }); }}>
            <Input className="flex-1" label="Get a picture from a website" type="url" required placeholder="Paste a page or image address" value={url} onChange={(e) => setUrl(e.target.value)} />
            <Button type="submit" disabled={change.isPending}>Get</Button>
          </form>
          <div className="flex flex-wrap gap-2">
            <label className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-xl border border-line px-4 font-semibold has-focus-visible:outline-2">
              <ImagePlus size={18} aria-hidden /> Upload a picture
              <input type="file" accept="image/jpeg,image/png,image/webp" className="sr-only" onChange={(e) => { const f = e.target.files?.[0]; if (f) change.mutate(f); e.target.value = ''; }} />
            </label>
            {stop.coverId && <Button kind="danger" onClick={() => change.mutate(null)}>Remove</Button>}
          </div>
          {change.isPending && <p role="status" className="text-sm text-soft">Working on it…</p>}
          <ErrorText error={change.error} />
        </>
      )}
    </div>
  );
}
