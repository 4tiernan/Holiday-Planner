import { useQueryClient } from '@tanstack/react-query';
import type { ItineraryStart } from '@hp/shared';
import { MapPin } from 'lucide-react';
import { useState } from 'react';
import { Sheet } from '../components/Sheet.tsx';
import { Button, ErrorText, Input } from '../components/ui.tsx';
import { useChange, useTrip } from './data.ts';
import { PlaceSearch } from './PlaceSearch.tsx';

export function StartSheet({ start, onClose }: { start: ItineraryStart | null; onClose: () => void }) {
  const { trip } = useTrip();
  const qc = useQueryClient();
  const [version] = useState(trip.version); // fixed when opened, so someone else's change shows as a conflict
  const [place, setPlace] = useState(start && { name: start.name, address: start.address, lat: start.lat, lng: start.lng });
  const [returns, setReturns] = useState(start?.returns ?? true);
  const [finding, setFinding] = useState(!start);
  const save = useChange(trip.id);
  const send = (body: { start: typeof place; returnToStart: boolean }) =>
    save.mutate({ method: 'PUT', path: '/start', body: { ...body, version } }, {
      onSuccess: () => { void qc.invalidateQueries({ queryKey: ['trips', trip.id], exact: true }); onClose(); },
    });
  return (
    <Sheet title="Where you start from" onClose={onClose}>
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); if (place) send({ start: place, returnToStart: returns }); }}>
        {finding || !place ? (
          <PlaceSearch autoFocus onPick={(p) => { setPlace({ name: p.name, address: p.detail, lat: p.lat, lng: p.lng }); setFinding(false); }} />
        ) : (
          <>
            <div className="flex items-center gap-2 rounded-xl bg-bg p-3 text-sm">
              <MapPin size={16} className="shrink-0 text-soft" aria-hidden />
              <span className="min-w-0 flex-1">{place.address || `${place.lat.toFixed(4)}, ${place.lng.toFixed(4)}`}</span>
              <Button kind="plain" onClick={() => setFinding(true)}>Change</Button>
            </div>
            <Input label="Name" value={place.name} required maxLength={160} hint="Such as Home" onChange={(e) => setPlace({ ...place, name: e.target.value })} />
          </>
        )}
        <label className="flex min-h-11 items-center gap-3"><input type="checkbox" className="size-5 accent-brand" checked={returns} onChange={(e) => setReturns(e.target.checked)} /> Come back here at the end of the trip</label>
        <p className="text-sm text-soft">Everyone on the trip can see this place, and it's included when you print or export. A nearby town works if you'd rather not use your address.</p>
        <ErrorText error={save.error} />
        <div className="flex justify-between gap-2">
          <Button type="submit" disabled={!place || finding || save.isPending}>Save</Button>
          {start && <Button kind="danger" disabled={save.isPending} onClick={() => send({ start: null, returnToStart: false })}>Remove</Button>}
        </div>
      </form>
    </Sheet>
  );
}
