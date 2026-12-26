import { useQuery } from '@tanstack/react-query';
import { START_ID, addDays, formatDuration, legsOn, localDate, tzLabel, type Day, type DayLeg, type Itinerary, type Mode, type Stop, type Trip } from '@hp/shared';
import { BedDouble } from 'lucide-react';
import { Suspense, lazy, type ReactNode } from 'react';
import { useParams } from 'react-router';
import { ErrorText, Loading } from '../components/ui.tsx';
import { formatDate, formatKm, formatShift, formatTime } from '../format.ts';
import { load } from '../offline/net.ts';
import { legEnd, useItinerary } from './data.ts';
import { MODE_INFO } from './modes.tsx';
import { Paper } from './Paper.tsx';

const PrintMap = lazy(() => import('./PrintMap.tsx'));

export function PrintPage() {
  const { tripId = '', view } = useParams();
  const trip = useQuery({ queryKey: ['trips', tripId], queryFn: () => load<Trip>(`/trips/${tripId}`) });
  const it = useItinerary(tripId);
  if (!trip.data || !it.data) return trip.error || it.error ? <div className="p-6"><ErrorText error={trip.error ?? it.error} /></div> : <Loading />;
  if (view !== 'map') return <Paper trip={trip.data} it={it.data} kind="itinerary"><ItinerarySheet it={it.data} trip={trip.data} /></Paper>;
  if (!it.data.stops.some((s) => s.lat !== null)) return <Paper trip={trip.data} it={it.data} kind="map"><p>Add stops with a location to print a map.</p></Paper>;
  return <Suspense fallback={<Loading />}><PrintMap trip={trip.data} itinerary={it.data} /></Suspense>;
}

/** "14:00", as typed into a booking, the way other times are shown. */
const clockTime = (t: string) => formatTime(Date.parse(`2000-01-01T${t}:00Z`), 'UTC');
const nights = (s: Stop) => `${s.nights} night${s.nights > 1 ? 's' : ''}`;
const distance = (km: number, min: number) => `${formatKm(km)}, ${formatDuration(min)}`;

/** One line of a day: a time on the left, what happens on the right. */
const Row = ({ time, children }: { time?: ReactNode; children: ReactNode }) => (
  <div className="grid break-inside-avoid grid-cols-[19mm_1fr] gap-x-[3mm] py-[1mm]">
    <div className="font-semibold tabular-nums">{time}</div>
    <div className="min-w-0 break-words">{children}</div>
  </div>
);

function Travel({ l, children }: { l: DayLeg; children?: ReactNode }) {
  if (Math.round(l.durationMin) < 1) return null;
  const { icon: Icon, label } = MODE_INFO[l.leg.mode];
  return <Row><span className="text-[8.5pt] text-soft"><Icon size={12} className="mr-1 inline-block align-[-2px]" aria-hidden />{label} {distance(l.distanceKm, l.durationMin)}{l.of > 1 && ` (day ${l.part} of ${l.of})`}{children}</span></Row>;
}

function BookingLines({ stop }: { stop: Stop }) {
  const b = stop.booking;
  const facts = [b.reference, b.bookedUnder && `under ${b.bookedUnder}`, b.checkIn && `check in from ${clockTime(b.checkIn)}`, b.checkOut && `check out by ${clockTime(b.checkOut)}`].filter(Boolean);
  const tag = 'mr-1.5 inline-block rounded-[2pt] border px-1 text-[7.5pt] leading-[1.35] font-bold';
  return (
    <>
      {(b.status !== 'not_needed' || facts.length > 0) && (
        <p>
          {b.status === 'booked' && <span className={`${tag} border-brand bg-brand text-white`}>Booked</span>}
          {b.status === 'not_booked' && <span className={`${tag} border-ink`}>Not booked yet</span>}
          {facts.map((f, i) => <span key={i}>{i > 0 && ' · '}{i === 0 && b.reference ? <b>{f}</b> : f}</span>)}
        </p>
      )}
      {b.notes && <p className="whitespace-pre-wrap">{b.notes}</p>}
    </>
  );
}

function ItinerarySheet({ it, trip }: { it: Itinerary; trip: Trip }) {
  return (
    <>
      {trip.emergencyInfo && (
        <section className="mb-[4mm] break-inside-avoid rounded-[2pt] border border-ink px-[3mm] py-[2mm]">
          <h2 className="font-bold">Emergency information</h2>
          <p className="whitespace-pre-wrap">{trip.emergencyInfo}</p>
        </section>
      )}
      {trip.notes && (
        <section className="mb-[4mm]">
          <h2 className="font-bold">Trip notes</h2>
          <p className="whitespace-pre-wrap">{trip.notes}</p>
        </section>
      )}
      {it.days.length > 2 && <Overview it={it} />}
      {it.days.map((d, i) => <DayBlock key={d.id} it={it} day={d} index={i} />)}
      <section className="mt-[2mm] break-inside-avoid border-t border-ink pt-[2mm]">
        <h2 className="text-[11.5pt] font-bold">Notes</h2>
        {Array.from({ length: 3 }, (_, n) => <div key={n} className="h-[8mm] border-b border-line" />)}
      </section>
    </>
  );
}

const goesHome = (it: Itinerary, d: Day) => legsOn(it, d.id).some((l) => l.arrives && l.leg.toId === START_ID);

function Overview({ it }: { it: Itinerary }) {
  return (
    <table className="mb-[5mm] w-full border-collapse text-left text-[9pt]">
      <caption className="mb-[1mm] text-left text-[11.5pt] font-bold">At a glance</caption>
      <thead><tr className="border-b border-ink">{['Day', 'Date', 'Overnight', 'Travel'].map((h) => <th key={h} className="py-[0.8mm] pr-[3mm] font-semibold">{h}</th>)}</tr></thead>
      <tbody>
        {it.days.map((d, i) => {
          const stay = it.stops.find((s) => s.id === d.stayId);
          const byMode = new Map<Mode, { km: number; min: number }>();
          for (const l of legsOn(it, d.id)) {
            const sum = byMode.get(l.leg.mode) ?? { km: 0, min: 0 };
            byMode.set(l.leg.mode, { km: sum.km + l.distanceKm, min: sum.min + l.durationMin });
          }
          return (
            <tr key={d.id} className="break-inside-avoid border-b border-line align-top">
              <td className="w-[11mm] py-[0.8mm] font-bold tabular-nums">{i + 1}</td>
              <td className="w-[25mm] py-[0.8mm] pr-[3mm] whitespace-nowrap">{formatDate(d.date, false)}</td>
              <td className="py-[0.8mm] pr-[3mm]">{stay?.name ?? (goesHome(it, d) ? `Back at ${it.start?.name}` : '–')}</td>
              <td className="w-[58mm] py-[0.8mm]">{[...byMode].filter(([, t]) => t.min >= 1).map(([m, t]) => `${MODE_INFO[m].label} ${distance(t.km, t.min)}`).join('; ') || '–'}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

function DayBlock({ it, day, index }: { it: Itinerary; day: Day; index: number }) {
  const { start } = it;
  const stops = it.stops.filter((s) => s.dayId === day.id);
  const legs = legsOn(it, day.id);
  const back = legs.find((l) => l.leg.isReturn && l.arrives);
  const stay = it.stops.find((s) => s.id === day.stayId);
  const leaving = it.stops.filter((s) => s.kind === 'stay' && addDays(localDate(s.arriveAt, s.tz), s.nights) === day.date);
  const empty = !stops.length && !leaving.length && !legs.length;
  const name = day.title || stay?.name || (goesHome(it, day) ? `Back to ${start?.name}` : index === it.days.length - 1 ? 'Last day' : 'No overnight stop yet');
  return (
    // A day stays on one page, unless it's so long that moving it would leave a big gap.
    <section className={`grid grid-cols-[24mm_1fr] gap-x-[3mm] border-t border-ink pt-[2mm] pb-[4mm] ${stops.length <= 8 ? 'break-inside-avoid' : ''}`}>
      <div>
        <h2 className="text-[13pt] leading-tight font-bold">Day {index + 1}</h2>
        <p className="text-[9pt]">{formatDate(day.date, false)}</p>
      </div>
      <div className="min-w-0">
        <h3 className="break-after-avoid text-[11.5pt] leading-tight font-bold">
          {!day.title && stay && <BedDouble size={15} className="mr-1.5 inline-block align-[-2px] text-brand" aria-label="Overnight at" />}{name}
        </h3>
        {day.title && stay && stay.dayId !== day.id && <p>Overnight at {stay.name}</p>}
        {day.notes && <p className="mt-[1mm] whitespace-pre-wrap">{day.notes}</p>}
        <div className="mt-[1mm]">
          {leaving.map((s) => <Row key={s.id} time={s.booking.checkOut && clockTime(s.booking.checkOut)}>Check out of {s.name}{s.booking.checkOut && ' by this time'}</Row>)}
          {index === 0 && start && start.leaveAt !== null && <Row time={formatTime(start.leaveAt, start.tz)}>Leave {start.name}{start.address && `, ${start.address}`}</Row>}
          {stops.map((s) => {
            const leg = legs.find((l) => l.leg.toId === s.id && !l.leg.isReturn && l.arrives);
            return (
              <div key={s.id} className="break-inside-avoid">
                {leg && <Travel l={leg} />}
                <Row time={<>{formatTime(s.arriveAt, s.tz)}{s.kind === 'visit' && s.departAt > s.arriveAt && <span className="block text-[8.5pt] font-normal text-soft">to {formatTime(s.departAt, s.tz)}</span>}</>}>
                  <p><b>{s.name}</b>{s.kind === 'stay' && ` · ${nights(s)}, until ${formatDate(addDays(day.date, s.nights), false)}`}</p>
                  {s.address && <p className="text-soft">{s.address}</p>}
                  {s.tzShift && <p>Local time is {tzLabel(s.arriveAt, s.tz)}: {formatShift(s.tzShift.minutes)}{s.tzShift.from ? ` from ${s.tzShift.from}` : ', clocks change'}</p>}
                  <BookingLines stop={s} />
                  {s.notes && <p className="whitespace-pre-wrap">{s.notes}</p>}
                </Row>
              </div>
            );
          })}
          {legs.filter((l) => !l.arrives).map((l) => <Travel key={l.leg.toId} l={l}> towards {legEnd(it, l.leg.toId)?.name}</Travel>)}
          {back && <Travel l={back}> back to {legEnd(it, back.leg.toId)?.name}</Travel>}
          {back?.leg.toId === START_ID && start?.backAt != null && <Row time={formatTime(start.backAt, start.tz)}>Back at {start.name}{localDate(start.backAt, start.tz) !== day.date && `, ${formatDate(localDate(start.backAt, start.tz), false)}`}</Row>}
          {empty && <p className="py-[1mm] text-soft">Nothing planned{stay ? '' : ' yet'}</p>}
        </div>
      </div>
    </section>
  );
}
