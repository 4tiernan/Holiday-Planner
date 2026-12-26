import { MODES, estimateLeg, formatDuration, type Day, type Itinerary, type Leg, type Mode, type Point } from '@hp/shared';
import { useState } from 'react';
import { Sheet } from '../components/Sheet.tsx';
import { Button, ErrorText, Input, TextArea } from '../components/ui.tsx';
import { formatDate, formatKm } from '../format.ts';
import { legEnd, useChange, useTrip } from './data.ts';
import { MODE_INFO } from './modes.tsx';

export function DaySheet({ itinerary, day, onClose }: { itinerary: Itinerary; day: Day; onClose: () => void }) {
  const { trip } = useTrip();
  // Fixed when opened, so someone else's change in the meantime is reported instead of overwritten.
  const [draft, setDraft] = useState(day);
  const save = useChange(trip.id);
  const remove = useChange(trip.id);
  const index = itinerary.days.findIndex((d) => d.id === day.id);
  const empty = !itinerary.stops.some((s) => s.dayId === day.id);
  return (
    <Sheet title={`Day ${index + 1}, ${formatDate(day.date)}`} onClose={onClose}>
      <form className="space-y-4" onSubmit={(e) => {
        e.preventDefault();
        const { title, notes, startTime, version } = draft;
        save.mutate({ method: 'PATCH', path: `/days/${day.id}`, body: { title, notes, startTime, version } }, { onSuccess: onClose });
      }}>
        <Input label="Title" value={draft.title} maxLength={120} placeholder="Drive to the lakes" hint="Leave empty to use the name of where you're staying" onChange={(e) => setDraft({ ...draft, title: e.target.value })} />
        <Input label="Day starts at" type="time" required value={draft.startTime} hint="When you set off. Flexible stops are timed from here" onChange={(e) => setDraft({ ...draft, startTime: e.target.value })} />
        <TextArea label="Notes" value={draft.notes} onChange={(notes) => setDraft({ ...draft, notes })} />
        <ErrorText error={save.error ?? remove.error} />
        <div className="flex flex-wrap justify-between gap-2">
          <Button type="submit" disabled={save.isPending}>Save</Button>
          <Button kind="danger" disabled={!empty || remove.isPending || itinerary.days.length === 1} onClick={() => remove.mutate({ method: 'DELETE', path: `/days/${day.id}` }, { onSuccess: onClose })}>Delete day</Button>
        </div>
        {!empty && <p className="text-sm text-soft">To delete this day, first move or delete its stops.</p>}
      </form>
    </Sheet>
  );
}

const numberOrNull = (s: string) => (s.trim() === '' ? null : Number(s));

export function LegSheet({ itinerary, leg, onClose }: { itinerary: Itinerary; leg: Leg; onClose: () => void }) {
  const { trip } = useTrip();
  const [from, to] = [leg.fromId, leg.toId].map((id) => legEnd(itinerary, id));
  const [mode, setMode] = useState<Mode>(leg.mode);
  const [km, setKm] = useState(leg.manualDistanceKm?.toString() ?? '');
  const [hours, setHours] = useState(leg.manualDurationMin === null ? '' : String(Math.floor(leg.manualDurationMin / 60)));
  const [mins, setMins] = useState(leg.manualDurationMin === null ? '' : String(leg.manualDurationMin % 60));
  const save = useChange(trip.id);
  if (!from || !to) return null;
  const auto = mode === leg.mode && leg.source !== 'manual' ? leg : estimateLeg(mode, from as Point, to as Point);
  return (
    <Sheet title={`${from.name} to ${to.name}`} onClose={onClose}>
      <form className="space-y-5" onSubmit={(e) => {
        e.preventDefault();
        const durationMin = hours.trim() || mins.trim() ? Number(hours) * 60 + Number(mins) : null;
        save.mutate({ method: 'PUT', path: `/legs/${leg.fromId}/${leg.toId}`, body: { mode, distanceKm: numberOrNull(km), durationMin } }, { onSuccess: onClose });
      }}>
        <fieldset>
          <legend className="mb-2 text-sm font-medium">How you'll travel</legend>
          <div className="grid grid-cols-3 gap-2 sm:grid-cols-5">
            {MODES.map((m) => {
              const { icon: Icon, label } = MODE_INFO[m];
              return (
                <label key={m} className={`flex min-h-16 cursor-pointer flex-col items-center justify-center gap-1 rounded-xl border p-2 text-center text-xs font-medium has-focus-visible:outline-2 ${mode === m ? 'border-brand bg-tint' : 'border-line'}`}>
                  <input type="radio" name="mode" value={m} checked={mode === m} onChange={() => setMode(m)} className="sr-only" />
                  <Icon size={20} aria-hidden /> {label}
                </label>
              );
            })}
          </div>
        </fieldset>
        <p className="text-sm text-soft">
          About {formatKm(auto.distanceKm)}, {formatDuration(auto.durationMin)}.{' '}
          {mode === 'drive' ? 'Driving routes come from OpenStreetMap data and ignore traffic.' : mode === 'walk' ? 'This is a rough estimate.' : 'If both stops have fixed times, the travel time comes from those.'}
        </p>
        <fieldset>
          <legend className="mb-2 text-sm font-medium">Enter your own figures (optional)</legend>
          <div className="grid grid-cols-3 gap-3">
            <Input label="Distance (km)" type="number" min={0} max={45000} step="any" inputMode="decimal" value={km} onChange={(e) => setKm(e.target.value)} />
            <Input label="Hours" type="number" min={0} max={336} inputMode="numeric" value={hours} onChange={(e) => setHours(e.target.value)} />
            <Input label="Minutes" type="number" min={0} max={59} inputMode="numeric" value={mins} onChange={(e) => setMins(e.target.value)} />
          </div>
          <p className="mt-1 text-sm text-soft">For flights with a layover, enter the total time.</p>
        </fieldset>
        <ErrorText error={save.error} />
        <Button type="submit" disabled={save.isPending}>Save</Button>
      </form>
    </Sheet>
  );
}
