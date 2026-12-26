import {
  DndContext, DragOverlay, KeyboardSensor, MouseSensor, TouchSensor, closestCorners, useDroppable, useSensor, useSensors,
  type DragEndEvent, type DragOverEvent,
} from '@dnd-kit/core';
import { SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { addDays, formatDuration, localDate, tzLabel, type Day, type Itinerary, type Leg, type Stop, type Weather } from '@hp/shared';
import {
  AlertTriangle, BedDouble, Cloud, CloudFog, CloudLightning, CloudRain, CloudSnow, Clock, GripVertical, House, Lock, MapPin, Paperclip, Pencil, Plus, Sun, X,
  type LucideIcon,
} from 'lucide-react';
import { Suspense, lazy, useEffect, useState } from 'react';
import { Button, ErrorText, Loading } from '../components/ui.tsx';
import { WEATHER_LABEL, formatDate, formatKm, formatShift, formatTime } from '../format.ts';
import { CachedImage } from '../offline/files.tsx';
import { legEnd, useChange, useIsDesktop, useItinerary, useTrip, useWeather } from './data.ts';
import { DaySheet, LegSheet } from './DayAndLegSheets.tsx';
import { MODE_INFO } from './modes.tsx';
import { StartSheet } from './StartSheet.tsx';
import { StopSheet } from './StopSheet.tsx';

const TripMap = lazy(() => import('./TripMap.tsx'));
type Open = { kind: 'stop'; id: string } | { kind: 'new'; dayId: string } | { kind: 'day'; id: string } | { kind: 'leg'; leg: Leg } | { kind: 'start' } | null;

export function PlanView({ show }: { show: 'list' | 'map' }) {
  const { trip, canEdit } = useTrip();
  const query = useItinerary(trip.id);
  const weather = useWeather(trip.id, query.data);
  const desktop = useIsDesktop();
  const [selected, setSelected] = useState<string | null>(null);
  const [open, setOpen] = useState<Open>(null);

  const it = query.data;
  if (!it) return query.isPending ? <Loading /> : <div className="p-6"><ErrorText error={query.error} /></div>;
  const stop = it.stops.find((s) => s.id === selected);

  const map = (
    <Suspense fallback={<Loading />}>
      <TripMap itinerary={it} selectedId={selected} onSelect={(id) => {
        setSelected(id);
        document.getElementById(`stop-${id}`)?.scrollIntoView({ block: 'center', behavior: 'smooth' });
      }} />
    </Suspense>
  );
  return (
    <div className="h-full lg:grid lg:grid-cols-[minmax(26rem,34rem)_1fr]">
      {(desktop || show === 'list') && (
        <div className="lg:h-full lg:overflow-y-auto">
          <DayList it={it} weather={weather} selected={selected} onOpen={setOpen}
            onSelect={(id) => { setSelected(id); if (!desktop) setOpen({ kind: 'stop', id }); }} />
        </div>
      )}
      {(desktop || show === 'map') && (
        <div className="relative h-full">
          {map}
          {!desktop && stop && (
            <button type="button" onClick={() => setOpen({ kind: 'stop', id: stop.id })} className="absolute inset-x-3 bottom-11 rounded-2xl border border-line bg-card p-4 text-left shadow-lg">
              <span className="block font-semibold">{stop.number}. {stop.name}</span>
              <span className="text-sm text-soft">{formatDate(localDate(stop.arriveAt, stop.tz), false)}, {formatTime(stop.arriveAt, stop.tz)} · Tap for details</span>
            </button>
          )}
        </div>
      )}
      {open?.kind === 'stop' && it.stops.some((s) => s.id === open.id) && (
        <StopSheet key={open.id} itinerary={it} stop={it.stops.find((s) => s.id === open.id)!} onClose={() => setOpen(null)} />
      )}
      {open?.kind === 'new' && canEdit && <StopSheet itinerary={it} dayId={open.dayId} onClose={() => setOpen(null)} />}
      {open?.kind === 'day' && it.days.some((d) => d.id === open.id) && (
        <DaySheet itinerary={it} day={it.days.find((d) => d.id === open.id)!} onClose={() => setOpen(null)} />
      )}
      {open?.kind === 'start' && canEdit && <StartSheet start={it.start} onClose={() => setOpen(null)} />}
      {open?.kind === 'leg' && <LegSheet itinerary={it} leg={open.leg} onClose={() => setOpen(null)} />}
    </div>
  );
}

const orderOf = (it: Itinerary) =>
  Object.fromEntries(it.days.map((d) => [d.id, it.stops.filter((s) => s.dayId === d.id).map((s) => s.id)])) as Record<string, string[]>;

function DayList({ it, weather, selected, onOpen, onSelect }: {
  it: Itinerary; weather?: Record<string, Weather>; selected: string | null; onOpen: (o: Open) => void; onSelect: (id: string) => void;
}) {
  const { trip, canEdit } = useTrip();
  const [order, setOrder] = useState(() => orderOf(it));
  const [dragging, setDragging] = useState<string | null>(null);
  const [notice, setNotice] = useState('');
  const change = useChange(trip.id);
  // Follow the server, except mid-drag or while a move is being saved.
  useEffect(() => { if (!dragging && !change.isPending) setOrder(orderOf(it)); }, [it, dragging, change.isPending]);

  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 150, tolerance: 8 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  const byId = new Map(it.stops.map((s) => [s.id, s]));
  const dayOf = (id: string) => (order[id] ? id : Object.keys(order).find((d) => order[d]!.includes(id)));

  const target = (e: DragOverEvent | DragEndEvent) => {
    const id = String(e.active.id);
    const over = e.over && String(e.over.id);
    const [from, to] = [dayOf(id), over ? dayOf(over) : undefined];
    if (!from || !to || !over) return null;
    const list = order[to]!;
    return { id, from, to, index: over === to ? list.length : list.indexOf(over) };
  };
  const place = ({ id, from, to, index }: { id: string; from: string; to: string; index: number }) => {
    const next = { ...order, [from]: order[from]!.filter((x) => x !== id) };
    next[to] = [...next[to]!];
    next[to].splice(index, 0, id);
    return next;
  };
  const onDragOver = (e: DragOverEvent) => {
    const t = target(e);
    if (t && t.from !== t.to) setOrder(place(t));
  };
  const onDragEnd = (e: DragEndEvent) => {
    const t = target(e);
    const next = t ? place(t) : order;
    const id = String(e.active.id);
    const dayId = Object.keys(next).find((d) => next[d]!.includes(id))!;
    const index = next[dayId]!.indexOf(id);
    const s = byId.get(id);
    setOrder(next);
    setDragging(null);
    if (!s || (s.dayId === dayId && orderOf(it)[dayId]!.indexOf(id) === index)) return;
    change.mutate({ method: 'POST', path: `/stops/${id}/move`, body: { dayId, index } });
    setNotice(s.booking.status === 'booked' && s.dayId !== dayId
      ? `${s.name} is booked. Moving it here doesn't change the booking itself, so check the date with them.` : '');
  };

  const insertDay = (position: number) => {
    const around = it.stops.filter((s) => {
      const from = it.days.findIndex((d) => d.id === s.dayId);
      return s.kind === 'stay' && from < position && position < from + s.nights;
    });
    change.mutate({ method: 'POST', path: '/days', body: { position } }, {
      onSuccess: () => setNotice(around.flatMap((s) =>
        s.arriveLocked || s.departLocked ? [`${s.name} has fixed times, so its number of nights didn't change.`]
        : s.booking.status === 'booked' ? [`${s.name} is now ${s.nights + 1} nights in this plan, but your booking hasn't changed. Check with them.`]
        : []).join(' ')),
    });
  };
  const km = it.legs.filter((l) => l.mode === 'drive').reduce((t, l) => t + l.distanceKm, 0);
  return (
    <div className="px-4 py-4">
      {(km > 0 || it.stops.length === 0) && (
        <p className="mb-3 text-sm text-soft">
          {km > 0 ? `${formatKm(km)} of driving in total` : canEdit ? 'Add your first stop to a day to start the plan.' : 'Nothing planned yet.'}
        </p>
      )}
      {notice && (
        <div role="status" className="mb-3 flex items-start gap-2 rounded-xl bg-warn-tint p-3 text-sm text-warn">
          <AlertTriangle size={18} className="mt-0.5 shrink-0" aria-hidden /><span className="flex-1">{notice}</span>
          <button type="button" aria-label="Dismiss" onClick={() => setNotice('')}><X size={18} aria-hidden /></button>
        </div>
      )}
      <ErrorText error={change.error} />
      <StartRow it={it} onOpen={onOpen} />
      <DndContext sensors={sensors} collisionDetection={closestCorners} onDragStart={(e) => setDragging(String(e.active.id))}
        onDragOver={onDragOver} onDragEnd={onDragEnd} onDragCancel={() => { setDragging(null); setOrder(orderOf(it)); }}>
        {it.days.map((day, i) => (
          <div key={day.id}>
            {canEdit && i > 0 && <InsertDay onClick={() => insertDay(i)} disabled={change.isPending} />}
            <DaySection day={day} index={i} it={it} ids={order[day.id] ?? []} byId={byId} weather={weather} selected={selected} onOpen={onOpen} onSelect={onSelect} />
          </div>
        ))}
        <DragOverlay>{dragging && byId.has(dragging) ? <div className="rounded-2xl border-2 border-brand bg-card p-4 font-semibold shadow-xl">{byId.get(dragging)!.name}</div> : null}</DragOverlay>
      </DndContext>
      {it.start?.backAt != null && (
        <p className="mt-2 flex items-center gap-3 rounded-2xl border border-line bg-card p-3">
          <House size={20} className="shrink-0 text-brand" aria-hidden />
          <span className="min-w-0"><span className="block font-semibold break-words">Back at {it.start.name}</span><span className="block text-sm text-soft">{formatDate(localDate(it.start.backAt, it.start.tz), false)}, {formatTime(it.start.backAt, it.start.tz)}</span></span>
        </p>
      )}
      {canEdit && <Button kind="plain" className="mt-5 w-full" disabled={change.isPending} onClick={() => insertDay(it.days.length)}><Plus size={18} aria-hidden /> Add a day at the end</Button>}
    </div>
  );
}

function StartRow({ it, onOpen }: { it: Itinerary; onOpen: (o: Open) => void }) {
  const { canEdit } = useTrip();
  const s = it.start;
  if (!s) return canEdit ? <Button kind="plain" className="mb-2 w-full border-dashed" onClick={() => onOpen({ kind: 'start' })}><House size={18} aria-hidden /> Set where you start from</Button> : null;
  return (
    <button type="button" disabled={!canEdit} onClick={() => onOpen({ kind: 'start' })} aria-label={`Start: ${s.name}`} className="mb-2 flex w-full items-center gap-3 rounded-2xl border border-line bg-card p-3 text-left">
      <House size={20} className="shrink-0 text-brand" aria-hidden />
      <span className="min-w-0 flex-1">
        <span className="block font-semibold break-words">Start: {s.name}</span>
        <span className="block text-sm text-soft">{s.leaveAt === null ? 'Add a stop to see when to leave' : `Leave ${formatDate(localDate(s.leaveAt, s.tz), false)}, ${formatTime(s.leaveAt, s.tz)}`}</span>
      </span>
      {canEdit && <Pencil size={16} className="shrink-0 text-soft" aria-hidden />}
    </button>
  );
}

const InsertDay = (p: { onClick: () => void; disabled: boolean }) => (
  <button type="button" {...p} className="group my-1 flex min-h-9 w-full items-center gap-3 text-xs font-medium text-soft hover:text-brand">
    <span className="h-px flex-1 bg-line" /><span className="flex items-center gap-1"><Plus size={14} aria-hidden /> Insert day</span><span className="h-px flex-1 bg-line" />
  </button>
);

function DaySection({ day, index, it, ids, byId, weather, selected, onOpen, onSelect }: {
  day: Day; index: number; it: Itinerary; ids: string[]; byId: Map<string, Stop>; weather?: Record<string, Weather>;
  selected: string | null; onOpen: (o: Open) => void; onSelect: (id: string) => void;
}) {
  const { canEdit } = useTrip();
  const { setNodeRef } = useDroppable({ id: day.id });
  const legs = it.legs.filter((l) => l.dayId === day.id);
  const back = legs.find((l) => l.isReturn);
  const stay = it.stops.find((s) => s.id === day.stayId);
  return (
    <section ref={setNodeRef} aria-label={`Day ${index + 1}`} className="py-2">
      <header className="mb-2 flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <h2 className="text-xl font-bold">Day {index + 1}{day.title && <span className="font-semibold"> · {day.title}</span>}</h2>
          <p className="text-sm text-soft">{formatDate(day.date)}</p>
          {day.notes && <p className="mt-1 text-sm whitespace-pre-wrap">{day.notes}</p>}
        </div>
        {canEdit && <button type="button" aria-label={`Edit day ${index + 1}`} onClick={() => onOpen({ kind: 'day', id: day.id })} className="grid size-11 place-items-center rounded-full text-soft"><Pencil size={17} aria-hidden /></button>}
      </header>
      <SortableContext items={ids} strategy={verticalListSortingStrategy}>
        <ol className="space-y-2">
          {ids.map((id) => {
            const s = byId.get(id);
            if (!s) return null;
            return (
              <SortableStop key={id} stop={s} leg={legs.find((l) => l.toId === id && !l.isReturn)} weather={weather?.[id]} selected={selected === id}
                onOpen={onOpen} onSelect={onSelect} />
            );
          })}
        </ol>
      </SortableContext>
      {back && <LegRow leg={back} label={`Back to ${legEnd(it, back.toId)?.name}`} onOpen={onOpen} />}
      {stay && stay.dayId !== day.id && <p className="mt-2 flex items-center gap-2 text-sm text-soft"><BedDouble size={16} aria-hidden /> Staying at {stay.name}</p>}
      {canEdit && <Button kind="plain" className="mt-2 w-full border-dashed" onClick={() => onOpen({ kind: 'new', dayId: day.id })}><Plus size={18} aria-hidden /> Add stop</Button>}
    </section>
  );
}

const SOURCE_NOTE: Record<Leg['source'], string> = {
  route: '', manual: '', schedule: '', pending: ' · finding route…', none: ' · no road route found, choose another way to travel', estimate: ' (estimate)',
};
function LegRow({ leg, label, onOpen }: { leg: Leg; label?: string; onOpen: (o: Open) => void }) {
  const { canEdit } = useTrip();
  const info = MODE_INFO[leg.mode];
  const text = `${label ? `${label}: ` : ''}${formatKm(leg.distanceKm)} · ${formatDuration(leg.durationMin)}${SOURCE_NOTE[leg.source]}`;
  return (
    <button type="button" disabled={!canEdit} onClick={() => onOpen({ kind: 'leg', leg })} aria-label={`${info.label}, ${text}`}
      className={`flex min-h-10 w-full items-center gap-2 pl-4 text-left text-sm ${leg.source === 'none' ? 'text-warn' : 'text-soft'}`}>
      <info.icon size={16} aria-hidden /> {text}
    </button>
  );
}

function SortableStop({ stop, leg, weather, selected, onOpen, onSelect }: {
  stop: Stop; leg?: Leg; weather?: Weather; selected: boolean; onOpen: (o: Open) => void; onSelect: (id: string) => void;
}) {
  const { canEdit } = useTrip();
  const { setNodeRef, setActivatorNodeRef, attributes, listeners, transform, transition, isDragging } = useSortable({ id: stop.id, disabled: !canEdit });
  return (
    <li ref={setNodeRef} id={`stop-${stop.id}`} style={{ transform: CSS.Translate.toString(transform), transition }} className={isDragging ? 'opacity-40' : ''}>
      {leg && <LegRow leg={leg} onOpen={onOpen} />}
      <article className={`flex rounded-2xl border bg-card ${selected ? 'border-brand ring-2 ring-brand' : 'border-line'}`}>
        <button type="button" onClick={() => onSelect(stop.id)} aria-pressed={selected} className="min-w-0 flex-1 p-3 text-left">
          <StopSummary stop={stop} weather={weather} />
        </button>
        <div className="flex flex-col">
          {canEdit && (
            <button type="button" ref={setActivatorNodeRef} {...attributes} {...listeners} aria-label={`Move ${stop.name}`} className="grid size-11 cursor-grab touch-none place-items-center text-soft"><GripVertical size={18} aria-hidden /></button>
          )}
          <button type="button" aria-label={`Details for ${stop.name}`} onClick={() => onOpen({ kind: 'stop', id: stop.id })} className="hidden size-11 place-items-center text-soft lg:grid"><Pencil size={16} aria-hidden /></button>
        </div>
      </article>
    </li>
  );
}

const BOOKING = { booked: ['Booked', 'bg-tint text-brand'], not_booked: ['Not booked', 'bg-warn-tint text-warn'], not_needed: ['No booking needed', 'bg-bg text-soft'] } as const;
const WEATHER_ICON: Record<Weather['kind'], LucideIcon> = { clear: Sun, cloud: Cloud, fog: CloudFog, rain: CloudRain, snow: CloudSnow, storm: CloudLightning };
const chip = 'inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-medium';

function StopSummary({ stop: s, weather: w }: { stop: Stop; weather?: Weather }) {
  const { trip } = useTrip();
  const date = localDate(s.arriveAt, s.tz);
  const [status, look] = BOOKING[s.booking.status];
  const Icon = w && WEATHER_ICON[w.kind];
  return (
    <>
      <span className="flex gap-3">
        <span className="min-w-0 flex-1">
          <span className="flex items-start gap-2">
            <span className={`mt-0.5 inline-flex h-6 min-w-6 shrink-0 items-center justify-center gap-0.5 px-1.5 text-xs font-bold text-white ${s.kind === 'stay' ? 'rounded-md bg-[#b45309]' : 'rounded-full bg-[#40575a]'}`}>
              {s.kind === 'stay' && <BedDouble size={12} aria-label="Overnight stay" />}{s.number}
            </span>
            <span className="text-base leading-snug font-semibold break-words">{s.name}</span>
          </span>
          <span className="mt-1 flex items-center gap-x-1.5 text-sm">
            {s.arriveLocked ? <Lock size={13} aria-label="Fixed time" /> : <Clock size={13} className="text-soft" aria-hidden />}
            <span className="min-w-0 max-w-[calc(100%-1.5rem)]">
              {s.kind === 'stay'
                ? <>Arrive {formatTime(s.arriveAt, s.tz)} · {s.nights} night{s.nights > 1 && 's'}, leave {formatDate(addDays(date, s.nights), false)}</>
                : s.arriveAt === s.departAt ? <>{s.departLocked && 'Leave '}{formatTime(s.arriveAt, s.tz)}</>
                : <>{formatTime(s.arriveAt, s.tz)} – {formatTime(s.departAt, s.tz)}</>}
            </span>
            {s.kind === 'visit' && s.departLocked && <Lock size={13} aria-label="Fixed departure" />}
          </span>
          {s.lat === null && <span className="mt-0.5 flex items-center gap-1 text-sm text-soft"><MapPin size={13} aria-hidden /> No location set</span>}
        </span>
        {s.coverId && <CachedImage path={`/trips/${trip.id}/images/${s.coverId}?size=thumb`} alt="" loading="lazy" className="size-18 shrink-0 rounded-xl object-cover" />}
      </span>
      <span className="mt-2 flex flex-wrap gap-1.5">
        <span className={`${chip} ${look}`}>{status}{s.booking.status === 'booked' && s.booking.reference && ` · ${s.booking.reference}`}</span>
        {w && Icon && (
          <span className={`${chip} bg-bg`}>
            <Icon size={14} aria-label={WEATHER_LABEL[w.kind]} /> {Math.round(w.min)}–{Math.round(w.max)}°C
            {w.rainChance !== null && ` · ${Math.round(w.rainChance)}% rain`}{w.source === 'average' && <span className="text-soft"> · Historical Avg</span>}
          </span>
        )}
        {s.tzShift && <span className={`${chip} bg-tint text-ink`}><Clock size={13} aria-hidden /> {tzLabel(s.arriveAt, s.tz)} ({formatShift(s.tzShift.minutes)}{s.tzShift.from ? ` from ${s.tzShift.from}` : ', clocks change'})</span>}
        {s.documentCount > 0 && <span className={`${chip} bg-bg`}><Paperclip size={13} aria-hidden /> {s.documentCount} document{s.documentCount > 1 && 's'}</span>}
      </span>
      {s.warnings.map((m) => <span key={m} className="mt-2 flex items-start gap-1.5 text-sm text-warn"><AlertTriangle size={16} className="mt-0.5 shrink-0" aria-hidden /> {m}</span>)}
    </>
  );
}
