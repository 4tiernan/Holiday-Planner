import {
  DndContext, DragOverlay, KeyboardSensor, MouseSensor, TouchSensor, closestCorners, useDroppable, useSensor, useSensors,
  type DragEndEvent, type DragOverEvent,
} from '@dnd-kit/core';
import { SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { addDays, dayName, formatDaysDuration, formatDuration, legsOn, localDate, tzLabel, type Day, type DayLeg, type Itinerary, type Leg, type Stop, type Weather } from '@hp/shared';
import {
  AlertTriangle, BedDouble, ChevronDown, ChevronRight, Cloud, CloudFog, CloudLightning, CloudRain, CloudSnow, Clock, GripVertical, House, Lock, MapPin, Paperclip, Pencil, Plus, Sun, X,
  type LucideIcon,
} from 'lucide-react';
import { Suspense, lazy, useEffect, useState, type Dispatch, type SetStateAction } from 'react';
import { flushSync } from 'react-dom';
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
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());

  const it = query.data;
  if (!it) return query.isPending ? <Loading /> : <div className="p-6"><ErrorText error={query.error} /></div>;
  const stop = it.stops.find((s) => s.id === selected);

  const map = (
    <Suspense fallback={<Loading />}>
      <TripMap itinerary={it} selectedId={selected} onSelect={(id) => {
        // The stop only exists on the page once its day is unfolded.
        flushSync(() => {
          setSelected(id);
          setExpanded((old) => new Set(old).add(it.stops.find((s) => s.id === id)!.dayId));
        });
        document.getElementById(`stop-${id}`)?.scrollIntoView({ block: 'center', behavior: 'smooth' });
      }} />
    </Suspense>
  );
  return (
    <div className="h-full lg:grid lg:grid-cols-[minmax(26rem,34rem)_1fr]">
      {(desktop || show === 'list') && (
        <div className="lg:h-full lg:overflow-y-auto">
          <DayList it={it} weather={weather} selected={selected} onOpen={setOpen} expanded={expanded} setExpanded={setExpanded}
            onSelect={(id) => { setSelected(id); if (!desktop) setOpen({ kind: 'stop', id }); }} />
        </div>
      )}
      {(desktop || show === 'map') && (
        <div className="relative h-full">
          {map}
          {!desktop && stop && (
            <button type="button" onClick={() => setOpen({ kind: 'stop', id: stop.id })} className="absolute inset-x-3 bottom-11 rounded-2xl border border-line bg-card p-4 text-left shadow-lg">
              <span className="block font-semibold">Day {stop.number}: {stop.name}</span>
              <span className="text-sm text-soft">{formatDate(localDate(stop.arriveAt, stop.tz))}, {formatTime(stop.arriveAt, stop.tz)} · Tap for details</span>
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

function DayList({ it, weather, selected, onOpen, onSelect, expanded, setExpanded }: {
  it: Itinerary; weather?: Record<string, Weather>; selected: string | null; onOpen: (o: Open) => void; onSelect: (id: string) => void;
  /** Days are folded to one row unless they are in here. */
  expanded: ReadonlySet<string>; setExpanded: Dispatch<SetStateAction<ReadonlySet<string>>>;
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
    setExpanded((old) => new Set(old).add(dayId)); // shows where it landed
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
  const allOpen = it.days.every((d) => expanded.has(d.id));
  const toggle = (id: string) => setExpanded((old) => { const next = new Set(old); if (!next.delete(id)) next.add(id); return next; });
  const drives = it.legs.filter((l) => l.mode === 'drive');
  const km = drives.reduce((t, l) => t + l.distanceKm, 0);
  const driveMin = drives.reduce((t, l) => t + l.durationMin, 0);
  return (
    <div className="px-4 py-4">
      <div className="mb-1 flex min-h-10 items-center justify-between gap-3 text-sm text-soft">
        <p>
          {it.stops.length > 0 && km === 0 ? '' : km > 0 ? `${formatKm(km)}, ${formatDaysDuration(driveMin)} of driving in total` : canEdit ? 'Add your first stop to a day to start the plan.' : 'Nothing planned yet.'}
        </p>
        <button type="button" className={`${rowButton} shrink-0`} onClick={() => setExpanded(new Set(allOpen ? [] : it.days.map((d) => d.id)))}>{allOpen ? 'Collapse all' : 'Expand all'}</button>
      </div>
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
          <DaySection key={day.id} day={day} index={i} it={it} ids={order[day.id] ?? []} byId={byId} weather={weather} selected={selected} onOpen={onOpen} onSelect={onSelect}
            open={expanded.has(day.id)} onToggle={() => toggle(day.id)}
            dropping={dragging !== null && Boolean(order[day.id]?.includes(dragging))} onInsertAfter={i < it.days.length - 1 ? () => insertDay(i + 1) : undefined} busy={change.isPending} />
        ))}
        <DragOverlay>{dragging && byId.has(dragging) ? <div className="rounded-2xl border-2 border-brand bg-card p-4 font-semibold shadow-xl">{byId.get(dragging)!.name}</div> : null}</DragOverlay>
      </DndContext>
      {it.start?.backAt != null && (
        <p className="mt-2 flex items-center gap-3 rounded-2xl border border-line bg-card p-3">
          <House size={20} className="shrink-0 text-brand" aria-hidden />
          <span className="min-w-0"><span className="block font-semibold break-words">Back at {it.start.name}</span><span className="block text-sm text-soft">{formatDate(localDate(it.start.backAt, it.start.tz))}, {formatTime(it.start.backAt, it.start.tz)}</span></span>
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
        <span className="block text-sm text-soft">{s.leaveAt === null ? 'Add a stop to see when to leave' : `Leave ${formatDate(localDate(s.leaveAt, s.tz))}, ${formatTime(s.leaveAt, s.tz)}`}</span>
      </span>
      {canEdit && <Pencil size={16} className="shrink-0 text-soft" aria-hidden />}
    </button>
  );
}

const rowButton = 'flex min-h-10 items-center gap-1.5 rounded-xl px-2 text-sm font-semibold hover:bg-tint disabled:opacity-50';

function DaySection({ day, index, it, ids, byId, weather, selected, onOpen, onSelect, onInsertAfter, busy, open, onToggle, dropping }: {
  day: Day; index: number; it: Itinerary; ids: string[]; byId: Map<string, Stop>; weather?: Record<string, Weather>;
  selected: string | null; onOpen: (o: Open) => void; onSelect: (id: string) => void; onInsertAfter?: () => void; busy: boolean;
  open: boolean; onToggle: () => void; dropping: boolean;
}) {
  const { canEdit } = useTrip();
  const { setNodeRef } = useDroppable({ id: day.id });
  const legs = legsOn(it, day.id);
  const back = legs.find((l) => l.leg.isReturn && l.arrives);
  const onTheWay = legs.filter((l) => !l.arrives);
  const stay = it.stops.find((s) => s.id === day.stayId);
  const name = dayName(it, day, index);
  // Nobody needs a bed on the last day.
  const noStay = !stay && index < it.days.length - 1 && <span className={`${chip} shrink-0 border border-dashed border-warn text-warn`}><BedDouble size={13} aria-hidden /><span className="max-sm:hidden">No overnight stop yet</span><span className="sm:hidden">No stay yet</span></span>;
  if (!open) {
    const stops = ids.flatMap((id) => byId.get(id) ?? []);
    const drives = legs.filter((l) => l.leg.mode === 'drive');
    const warnings = stops.reduce((n, s) => n + s.warnings.length, 0);
    const summary = [
      formatDate(day.date),
      drives.length > 0 && `${formatKm(drives.reduce((t, l) => t + l.distanceKm, 0))}, ${formatDuration(drives.reduce((t, l) => t + l.durationMin, 0))}`,
      stops.length > 0 ? `${stops.length} stop${stops.length > 1 ? 's' : ''}` : onTheWay[0] ? `Towards ${legEnd(it, onTheWay[0].leg.toId)?.name}` : back ? `Back to ${legEnd(it, back.leg.toId)?.name}` : !stay && 'Nothing planned',
    ].filter(Boolean).join(' · ');
    return (
      <section ref={setNodeRef} aria-label={`Day ${index + 1}`} className={`relative flex items-center gap-2 border-t border-line py-1 ${dropping ? 'rounded-xl bg-tint ring-2 ring-brand' : ''}`}>
        <ChevronRight size={18} className="shrink-0 text-soft" aria-hidden />
        <div className="min-w-0 flex-1">
          {/* The button's ::after makes the whole row clickable. */}
          <h2 className="truncate leading-snug font-semibold"><button type="button" aria-expanded={false} onClick={onToggle} className="after:absolute after:inset-0">{name}</button></h2>
          <p className="truncate text-sm leading-snug text-soft">{summary}</p>
        </div>
        {noStay}
        {stops.some((s) => s.booking.status === 'not_booked') && <span className={`${chip} shrink-0 bg-warn-tint text-warn`}>Not booked</span>}
        {warnings > 0 && <AlertTriangle size={17} className="shrink-0 text-warn" aria-label={`${warnings} warning${warnings > 1 ? 's' : ''}`} />}
        {canEdit && <button type="button" aria-label={`Add a stop to day ${index + 1}`} onClick={() => onOpen({ kind: 'new', dayId: day.id })} className="relative z-10 grid size-10 shrink-0 place-items-center rounded-full text-brand hover:bg-tint"><Plus size={18} aria-hidden /></button>}
      </section>
    );
  }
  return (
    <section ref={setNodeRef} aria-label={`Day ${index + 1}`} className="border-t border-line py-2">
      <header className="relative mb-1 flex items-start gap-2">
        <ChevronDown size={18} className="mt-1 shrink-0 text-soft" aria-hidden />
        <div className="min-w-0 flex-1">
          <h2 className="text-lg leading-snug font-bold break-words">
            <button type="button" aria-expanded onClick={onToggle} className="text-left after:absolute after:inset-0">{name}</button>
          </h2>
          <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-soft">{formatDate(day.date)}{noStay}</p>
          {day.notes && <p className="text-sm whitespace-pre-wrap">{day.notes}</p>}
        </div>
        {canEdit && <button type="button" aria-label={`Edit day ${index + 1}`} onClick={() => onOpen({ kind: 'day', id: day.id })} className="relative z-10 grid size-11 place-items-center rounded-full text-soft"><Pencil size={17} aria-hidden /></button>}
      </header>
      <SortableContext items={ids} strategy={verticalListSortingStrategy}>
        <ol className="space-y-1.5">
          {ids.map((id) => {
            const s = byId.get(id);
            if (!s) return null;
            return (
              <SortableStop key={id} stop={s} leg={legs.find((l) => l.leg.toId === id && !l.leg.isReturn && l.arrives)} weather={weather?.[id]} selected={selected === id}
                onOpen={onOpen} onSelect={onSelect} />
            );
          })}
        </ol>
      </SortableContext>
      {onTheWay.map((l) => <LegRow key={l.leg.toId} leg={l} label={`Towards ${legEnd(it, l.leg.toId)?.name}`} onOpen={onOpen} />)}
      {back && <LegRow leg={back} label={`Back to ${legEnd(it, back.leg.toId)?.name}`} onOpen={onOpen} />}
      {/* The heading already says so, unless the day has its own title. */}
      {stay && stay.dayId !== day.id && day.title && <p className="mt-1 flex items-center gap-2 text-sm text-soft"><BedDouble size={16} aria-hidden /> Staying at {stay.name}</p>}
      {canEdit && (
        <div className="mt-1 flex justify-between">
          <button type="button" className={`${rowButton} text-brand`} onClick={() => onOpen({ kind: 'new', dayId: day.id })}><Plus size={16} aria-hidden /> Add stop</button>
          {onInsertAfter && <button type="button" className={`${rowButton} text-soft`} disabled={busy} onClick={onInsertAfter}><Plus size={16} aria-hidden /> Insert day</button>}
        </div>
      )}
    </section>
  );
}

const SOURCE_NOTE: Record<Leg['source'], string> = {
  route: '', manual: '', schedule: '', pending: ' · finding route…', none: ' · no road route found, choose another way to travel', estimate: ' (estimate)',
};
function LegRow({ leg: { leg, part, of, distanceKm, durationMin }, label, onOpen }: { leg: DayLeg; label?: string; onOpen: (o: Open) => void }) {
  const { canEdit } = useTrip();
  const info = MODE_INFO[leg.mode];
  const text = `${label ? `${label}: ` : ''}${formatKm(distanceKm)} · ${formatDuration(durationMin)}${of > 1 ? ` · day ${part} of ${of}` : ''}${SOURCE_NOTE[leg.source]}`;
  return (
    <button type="button" disabled={!canEdit} onClick={() => onOpen({ kind: 'leg', leg })} aria-label={`${info.label}, ${text}`}
      className={`flex min-h-8 w-full items-center gap-2 pl-4 text-left text-sm ${leg.source === 'none' ? 'text-warn' : 'text-soft'}`}>
      <info.icon size={16} aria-hidden /> {text}
    </button>
  );
}

function SortableStop({ stop, leg, weather, selected, onOpen, onSelect }: {
  stop: Stop; leg?: DayLeg; weather?: Weather; selected: boolean; onOpen: (o: Open) => void; onSelect: (id: string) => void;
}) {
  const { canEdit } = useTrip();
  const { setNodeRef, setActivatorNodeRef, attributes, listeners, transform, transition, isDragging } = useSortable({ id: stop.id, disabled: !canEdit });
  return (
    <li ref={setNodeRef} id={`stop-${stop.id}`} style={{ transform: CSS.Translate.toString(transform), transition }} className={isDragging ? 'opacity-40' : ''}>
      {leg && <LegRow leg={leg} onOpen={onOpen} />}
      <article className={`flex rounded-2xl border bg-card ${selected ? 'border-brand ring-2 ring-brand' : 'border-line'}`}>
        <button type="button" onClick={() => onSelect(stop.id)} aria-pressed={selected} className="min-w-0 flex-1 px-3 py-2 text-left">
          <StopSummary stop={stop} weather={weather} />
        </button>
        <div className="flex flex-col lg:flex-row">
          {canEdit && (
            <button type="button" ref={setActivatorNodeRef} {...attributes} {...listeners} aria-label={`Move ${stop.name}`} className="grid size-11 cursor-grab touch-none place-items-center text-soft"><GripVertical size={18} aria-hidden /></button>
          )}
          <button type="button" aria-label={`Details for ${stop.name}`} onClick={() => onOpen({ kind: 'stop', id: stop.id })} className="hidden size-11 place-items-center text-soft lg:grid"><Pencil size={16} aria-hidden /></button>
        </div>
      </article>
    </li>
  );
}

export const BOOKING = { booked: ['Booked', 'bg-tint text-brand'], not_booked: ['Not booked', 'bg-warn-tint text-warn'], not_needed: ['No booking needed', 'bg-bg text-soft'] } as const;
const WEATHER_ICON: Record<Weather['kind'], LucideIcon> = { clear: Sun, cloud: Cloud, fog: CloudFog, rain: CloudRain, snow: CloudSnow, storm: CloudLightning };
export const chip = 'inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-medium';

export function WeatherChip({ weather: w }: { weather: Weather }) {
  const Icon = WEATHER_ICON[w.kind];
  return (
    <span className={`${chip} bg-bg`}>
      <Icon size={14} aria-label={WEATHER_LABEL[w.kind]} /> {Math.round(w.min)}–{Math.round(w.max)}°C
      {w.rainChance !== null && ` · ${Math.round(w.rainChance)}% rain`}{w.source === 'average' && <span className="text-soft"> · Historical Avg</span>}
    </span>
  );
}

function StopSummary({ stop: s, weather: w }: { stop: Stop; weather?: Weather }) {
  const { trip } = useTrip();
  const date = localDate(s.arriveAt, s.tz);
  const [status, look] = BOOKING[s.booking.status];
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
          <span className="mt-0.5 flex items-center gap-x-1.5 text-sm">
            {s.arriveLocked ? <Lock size={13} aria-label="Fixed time" /> : <Clock size={13} className="text-soft" aria-hidden />}
            <span className="min-w-0 max-w-[calc(100%-1.5rem)]">
              {s.kind === 'stay'
                ? <>Arrive {formatTime(s.arriveAt, s.tz)} · {s.nights} night{s.nights > 1 && 's'}, leave {formatDate(addDays(date, s.nights))}</>
                : s.arriveAt === s.departAt ? <>{s.departLocked && 'Leave '}{formatTime(s.arriveAt, s.tz)}</>
                : <>{formatTime(s.arriveAt, s.tz)} – {formatTime(s.departAt, s.tz)}</>}
            </span>
            {s.kind === 'visit' && s.departLocked && <Lock size={13} aria-label="Fixed departure" />}
          </span>
          {s.lat === null && <span className="mt-0.5 flex items-center gap-1 text-sm text-soft"><MapPin size={13} aria-hidden /> No location set</span>}
        </span>
        {s.coverId && <CachedImage path={`/trips/${trip.id}/images/${s.coverId}?size=thumb`} alt="" loading="lazy" className="size-14 shrink-0 rounded-xl object-cover" />}
      </span>
      <span className="mt-1.5 flex flex-wrap gap-1.5 empty:hidden">
        {s.booking.status !== 'not_needed' && <span className={`${chip} ${look}`}>{status}{s.booking.status === 'booked' && s.booking.reference && ` · ${s.booking.reference}`}</span>}
        {w && <WeatherChip weather={w} />}
        {s.tzShift && <span className={`${chip} bg-tint text-ink`}><Clock size={13} aria-hidden /> {tzLabel(s.arriveAt, s.tz)} ({formatShift(s.tzShift.minutes)}{s.tzShift.from ? ` from ${s.tzShift.from}` : ', clocks change'})</span>}
        {s.documentCount > 0 && <span className={`${chip} bg-bg`}><Paperclip size={13} aria-hidden /> {s.documentCount} document{s.documentCount > 1 && 's'}</span>}
      </span>
      {s.warnings.map((m) => <span key={m} className="mt-1 flex items-start gap-1.5 text-sm text-warn"><AlertTriangle size={16} className="mt-0.5 shrink-0" aria-hidden /> {m}</span>)}
    </>
  );
}
