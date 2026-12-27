import { START_ID, addDays, dayName, daysBetween, formatDuration, legsOn, localDate, tripToday, type DayLeg, type Itinerary, type Stop, type TripDocument, type Weather } from '@hp/shared';
import { AlertTriangle, BedDouble, Check, Copy, ExternalLink, House, LogOut, Navigation, Pencil } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { ErrorText, Loading } from '../components/ui.tsx';
import { formatClock, formatDate, formatKm, formatTime } from '../format.ts';
import { legEnd, useDocuments, useItinerary, useTrip, useWeather } from './data.ts';
import { DocumentList } from './Documents.tsx';
import { MODE_INFO } from './modes.tsx';
import { BOOKING, WeatherChip, chip } from './Plan.tsx';
import { StopSheet } from './StopSheet.tsx';

/** The current time, kept fresh while the page is open and when coming back to it. */
function useNow() {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const tick = () => setNow(Date.now());
    const timer = setInterval(tick, 30_000);
    document.addEventListener('visibilitychange', tick);
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', tick); };
  }, []);
  return now;
}

export function TodayView() {
  const { trip } = useTrip();
  const query = useItinerary(trip.id);
  const weather = useWeather(trip.id, query.data);
  const documents = useDocuments(trip.id).data ?? [];
  const now = useNow();
  const [open, setOpen] = useState<string | null>(null);
  const it = query.data;
  if (!it) return query.isPending ? <Loading /> : <div className="p-6"><ErrorText error={query.error} /></div>;

  const { date, index } = tripToday(it, now, Intl.DateTimeFormat().resolvedOptions().timeZone);
  const [first, last] = [it.days[0]!, it.days.at(-1)!];
  const wait = daysBetween(date, first.date);
  const opened = it.stops.find((s) => s.id === open);
  const day = { it, weather, documents, now, onOpen: setOpen };
  return (
    <div className="mx-auto max-w-3xl space-y-6 px-4 py-5">
      {date > last.date ? (
        <header>
          <h2 className="text-2xl font-bold">This trip has finished</h2>
          <p className="mt-1 text-soft">It ended on {formatDate(last.date)}. <Link to={`/trips/${trip.id}/memories`} className="font-semibold text-brand underline">See the memories</Link></p>
        </header>
      ) : index < 0 ? (
        <>
          <header>
            <h2 className="text-2xl font-bold">{wait === 1 ? 'Your trip starts tomorrow' : `${wait} days to go`}</h2>
            <p className="mt-1 text-soft">From {formatDate(first.date)}, this page shows what's on each day. Here's the first one.</p>
          </header>
          <Agenda {...day} index={0} />
        </>
      ) : (
        <>
          <Agenda {...day} index={index} today />
          {index + 1 < it.days.length && <Tomorrow it={it} index={index + 1} />}
        </>
      )}
      {trip.emergencyInfo && (
        <section className="rounded-2xl border border-line bg-card p-4">
          <h3 className="font-semibold">Emergency information</h3>
          <p className="mt-1 text-sm break-words whitespace-pre-wrap">{trip.emergencyInfo}</p>
        </section>
      )}
      {opened && <StopSheet key={opened.id} itinerary={it} stop={opened} onClose={() => setOpen(null)} />}
    </div>
  );
}

const leavingOn = (it: Itinerary, date: string) =>
  it.stops.filter((s) => s.kind === 'stay' && addDays(localDate(s.arriveAt, s.tz), s.nights) === date);

function Agenda({ it, weather, documents, now, index, today = false, onOpen }: {
  it: Itinerary; weather?: Record<string, Weather>; documents: TripDocument[]; now: number; index: number; today?: boolean; onOpen: (id: string) => void;
}) {
  const day = it.days[index]!;
  const { start } = it;
  const stops = it.stops.filter((s) => s.dayId === day.id);
  const legs = legsOn(it, day.id);
  const back = legs.find((l) => l.leg.isReturn && l.arrives);
  const leaving = leavingOn(it, day.date);
  const stay = it.stops.find((s) => s.id === day.stayId);
  const tonight = stay && stay.dayId !== day.id ? stay : undefined;
  const next = today ? stops.find((s) => s.arriveAt > now) : undefined;
  const card = (s: Stop) => ({ stop: s, weather: weather?.[s.id], documents: documents.filter((d) => d.stopId === s.id), onOpen: () => onOpen(s.id) });
  return (
    <section aria-label={today ? 'Today' : `Day ${index + 1}`} className="space-y-3">
      <header>
        <p className="text-sm font-semibold text-brand">{today && 'Today, '}{formatDate(day.date)}</p>
        <h2 className="text-2xl font-bold break-words">{dayName(it, day, index)}</h2>
        {day.notes && <p className="mt-1 break-words whitespace-pre-wrap">{day.notes}</p>}
      </header>
      {leaving.map((s) => (
        <article key={s.id} aria-label={`Check out of ${s.name}`} className="rounded-2xl border border-line bg-card p-4">
          <p className="flex items-center gap-2 font-semibold"><LogOut size={17} className="shrink-0 text-soft" aria-hidden /><span className="min-w-0 break-words">Check out of {s.name}{s.booking.checkOut && ` by ${formatClock(s.booking.checkOut)}`}</span></p>
          {s.booking.reference && <Reference value={s.booking.reference} />}
        </article>
      ))}
      {index === 0 && start && start.leaveAt !== null && <Home>Leave {start.name} at {formatTime(start.leaveAt, start.tz)}</Home>}
      {stops.map((s) => {
        const leg = legs.find((l) => l.leg.toId === s.id && !l.leg.isReturn && l.arrives);
        const here = today && s.kind === 'visit' && s.arriveAt <= now && now < s.departAt;
        return (
          <div key={s.id} className="space-y-3">
            {leg && <Travel l={leg} leaveAt={leg.of === 1 ? s.arriveAt - leg.durationMin * 60_000 : undefined} tz={legEnd(it, leg.leg.fromId)?.tz ?? s.tz} />}
            <StopCard {...card(s)} flag={here ? 'Now' : s === next ? 'Next' : undefined} />
          </div>
        );
      })}
      {legs.filter((l) => !l.arrives).map((l) => <Travel key={l.leg.toId} l={l} towards={`Towards ${legEnd(it, l.leg.toId)?.name}`} />)}
      {back && <Travel l={back} towards={`Back to ${legEnd(it, back.leg.toId)?.name}`} />}
      {back?.leg.toId === START_ID && start?.backAt != null && <Home>Back at {start.name}, {localDate(start.backAt, start.tz) !== day.date && `${formatDate(localDate(start.backAt, start.tz))} `}{formatTime(start.backAt, start.tz)}</Home>}
      {!stops.length && !legs.length && <p className="rounded-2xl border border-dashed border-line p-6 text-center text-soft">Nothing planned{index === 0 || leaving.length || tonight ? '' : ' yet'}. A free day.</p>}
      {tonight && <><h3 className="pt-2 font-semibold">Where you're staying</h3><StopCard {...card(tonight)} staying /></>}
      {!stay && index < it.days.length - 1 && <p className="flex items-center gap-2 rounded-2xl border border-dashed border-warn p-4 text-sm font-medium text-warn"><BedDouble size={17} aria-hidden /> No overnight stop yet</p>}
    </section>
  );
}

const Home = ({ children }: { children: ReactNode }) => (
  <p className="flex items-center gap-3 rounded-2xl border border-line bg-card p-4 font-semibold"><House size={18} className="shrink-0 text-brand" aria-hidden /><span className="min-w-0 break-words">{children}</span></p>
);

function Travel({ l, towards, leaveAt, tz }: { l: DayLeg; towards?: string; leaveAt?: number; tz?: string }) {
  if (Math.round(l.durationMin) < 1) return null;
  const { icon: Icon, label } = MODE_INFO[l.leg.mode];
  return (
    <p className="flex items-center gap-2 pl-4 text-sm text-soft">
      <Icon size={16} className="shrink-0" aria-hidden />
      <span>{towards && `${towards}: `}{label} {formatKm(l.distanceKm)}, {formatDuration(l.durationMin)}{l.of > 1 && ` (day ${l.part} of ${l.of})`}{leaveAt !== undefined && tz && `, leave about ${formatTime(leaveAt, tz)}`}</span>
    </p>
  );
}

function Reference({ value }: { value: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <p className="mt-2 flex items-center gap-2">
      <span className="min-w-0"><span className="block text-xs text-soft">Confirmation number</span><span className="block text-lg leading-tight font-bold break-all">{value}</span></span>
      <button type="button" aria-label={`Copy ${value}`} onClick={() => void navigator.clipboard.writeText(value).then(() => { setCopied(true); setTimeout(() => setCopied(false), 2000); })}
        className="grid size-11 shrink-0 place-items-center rounded-full text-brand hover:bg-tint">{copied ? <Check size={18} aria-hidden /> : <Copy size={18} aria-hidden />}</button>
      <span role="status" className="text-sm text-brand">{copied && 'Copied'}</span>
    </p>
  );
}

const link = 'inline-flex min-h-11 items-center gap-2 rounded-xl border border-line px-3 text-sm font-semibold hover:bg-tint';

function StopCard({ stop: s, weather, documents, flag, staying = false, onOpen }: {
  stop: Stop; weather?: Weather; documents: TripDocument[]; flag?: 'Now' | 'Next'; staying?: boolean; onOpen: () => void;
}) {
  const { canEdit } = useTrip();
  const b = s.booking;
  const [status, look] = BOOKING[b.status];
  const until = addDays(localDate(s.arriveAt, s.tz), s.nights);
  const facts = [
    ['Booked under', b.bookedUnder],
    ['Check in from', !staying && b.checkIn && formatClock(b.checkIn)],
    ['Check out by', b.checkOut && `${formatClock(b.checkOut)}, ${formatDate(until)}`],
  ].filter((f): f is [string, string] => Boolean(f[1]));
  return (
    <article aria-label={s.name} className={`rounded-2xl border bg-card p-4 ${flag ? 'border-brand ring-1 ring-brand' : 'border-line'}`}>
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <p className="flex flex-wrap items-center gap-x-2 text-sm font-semibold">
            {flag && <span className="rounded-full bg-brand px-2 py-0.5 text-xs text-brand-ink">{flag}</span>}
            {staying ? `Until ${formatDate(until)}` : s.kind === 'visit' && s.departAt > s.arriveAt ? `${formatTime(s.arriveAt, s.tz)} – ${formatTime(s.departAt, s.tz)}` : `Arrive ${formatTime(s.arriveAt, s.tz)}`}
          </p>
          <h3 className="flex items-start gap-2 text-lg leading-snug font-bold">{s.kind === 'stay' && <BedDouble size={18} className="mt-1 shrink-0 text-[#b45309]" aria-label="Overnight stay" />}<span className="min-w-0 break-words">{s.name}</span></h3>
          {s.address && <p className="text-sm break-words text-soft">{s.address}</p>}
        </div>
        <button type="button" aria-label={`${canEdit ? 'Edit' : 'Details for'} ${s.name}`} onClick={onOpen} className="-mt-1 -mr-1 grid size-11 shrink-0 place-items-center rounded-full text-soft hover:bg-tint">{canEdit ? <Pencil size={17} aria-hidden /> : <ExternalLink size={17} aria-hidden />}</button>
      </div>
      <p className="mt-2 flex flex-wrap gap-1.5 empty:hidden">
        {b.status !== 'not_needed' && <span className={`${chip} ${look}`}>{status}</span>}
        {/* The forecast is for the day of arrival. */}
        {weather && !staying && <WeatherChip weather={weather} />}
      </p>
      {b.reference && <Reference value={b.reference} />}
      {facts.length > 0 && <dl className="mt-2 flex flex-wrap gap-x-6 gap-y-2">{facts.map(([k, v]) => <div key={k} className="min-w-0"><dt className="text-xs text-soft">{k}</dt><dd className="font-medium break-words">{v}</dd></div>)}</dl>}
      {b.notes && <p className="mt-2 text-sm break-words whitespace-pre-wrap">{b.notes}</p>}
      {s.notes && <p className="mt-2 text-sm break-words whitespace-pre-wrap">{s.notes}</p>}
      {s.warnings.map((m) => <p key={m} className="mt-2 flex items-start gap-1.5 text-sm text-warn"><AlertTriangle size={16} className="mt-0.5 shrink-0" aria-hidden /> {m}</p>)}
      {documents.length > 0 && <div className="mt-2 border-t border-line pt-1"><DocumentList documents={documents} readOnly /></div>}
      {(s.lat !== null || b.url) && (
        <div className="mt-3 flex flex-wrap gap-2">
          {s.lat !== null && <a href={`https://www.google.com/maps/dir/?api=1&destination=${s.lat},${s.lng}`} target="_blank" rel="noopener noreferrer" className={link}><Navigation size={16} aria-hidden /> Directions</a>}
          {b.url && <a href={b.url} target="_blank" rel="noopener noreferrer" className={link}><ExternalLink size={16} aria-hidden /> Booking website</a>}
        </div>
      )}
    </article>
  );
}

function Tomorrow({ it, index }: { it: Itinerary; index: number }) {
  const day = it.days[index]!;
  const stops = it.stops.filter((s) => s.dayId === day.id);
  const drives = legsOn(it, day.id).filter((l) => l.leg.mode === 'drive');
  const lines = [
    ...leavingOn(it, day.date).map((s) => `Check out of ${s.name}${s.booking.checkOut ? ` by ${formatClock(s.booking.checkOut)}` : ''}`),
    drives.length > 0 && `Drive ${formatKm(drives.reduce((t, l) => t + l.distanceKm, 0))}, ${formatDuration(drives.reduce((t, l) => t + l.durationMin, 0))}`,
    ...stops.map((s) => `${formatTime(s.arriveAt, s.tz)} ${s.name}${s.booking.status === 'not_booked' ? ' (not booked yet)' : ''}`),
  ].filter(Boolean);
  return (
    <section aria-label="Tomorrow" className="rounded-2xl border border-line bg-card p-4">
      <p className="text-sm font-semibold text-brand">Tomorrow, {formatDate(day.date)}</p>
      <h3 className="font-semibold break-words">{dayName(it, day, index)}</h3>
      <ul className="mt-1 space-y-0.5 text-sm text-soft">{lines.length ? lines.map((l, i) => <li key={i} className="break-words">{l}</li>) : <li>Nothing planned</li>}</ul>
    </section>
  );
}
