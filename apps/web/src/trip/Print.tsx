import { useQuery } from '@tanstack/react-query';
import { START_ID, addDays, dayName, formatDuration, legsOn, type DayLeg, localDate, tzLabel, type Itinerary, type Trip } from '@hp/shared';
import { ArrowLeft, Printer } from 'lucide-react';
import { Suspense, lazy, useState } from 'react';
import { Link, useParams } from 'react-router';
import { Button, ErrorText, Loading } from '../components/ui.tsx';
import { formatDate, formatKm, formatShift, formatTime } from '../format.ts';
import { load } from '../offline/net.ts';
import { legEnd, useItinerary } from './data.ts';
import { MODE_INFO } from './modes.tsx';

const PrintMap = lazy(() => import('./PrintMap.tsx'));

export function PrintPage() {
  const { tripId = '', view } = useParams();
  const trip = useQuery({ queryKey: ['trips', tripId], queryFn: () => load<Trip>(`/trips/${tripId}`) });
  const it = useItinerary(tripId);
  const isMap = view === 'map';
  const [ready, setReady] = useState(false);
  if (!trip.data || !it.data) return trip.error || it.error ? <div className="p-6"><ErrorText error={trip.error ?? it.error} /></div> : <Loading />;
  return (
    <div className="print-sheet min-h-dvh">
      <div className="flex items-center gap-3 border-b border-line p-3 print:hidden">
        <Link to={`/trips/${tripId}/more`} aria-label="Back to the trip" className="grid size-11 place-items-center"><ArrowLeft size={20} aria-hidden /></Link>
        <p className="flex-1 text-sm">{isMap ? 'Choose landscape when you print.' : 'Prints in black and white too.'}</p>
        <Button disabled={isMap && !ready} onClick={() => window.print()}><Printer size={18} aria-hidden /> Print</Button>
      </div>
      <main className={`mx-auto p-6 print:max-w-none print:p-0 ${isMap ? 'max-w-5xl' : 'max-w-3xl'}`}>
        <h1 className="text-2xl font-bold">{trip.data.name}</h1>
        <p className="mb-3 text-sm">{formatDate(it.data.days[0]!.date)} to {formatDate(it.data.days.at(-1)!.date)}</p>
        {isMap ? <MapSheet it={it.data} onReady={() => setReady(true)} /> : <ItinerarySheet it={it.data} trip={trip.data} />}
      </main>
    </div>
  );
}

function MapSheet({ it, onReady }: { it: Itinerary; onReady: () => void }) {
  if (!it.stops.some((s) => s.lat !== null)) return <p>Add stops with a location to print a map.</p>;
  return (
    <>
      <Suspense fallback={<Loading />}><PrintMap itinerary={it} onReady={onReady} /></Suspense>
      <ol className="mt-3 columns-2 gap-6 text-xs sm:columns-3 print:columns-4">
        {it.stops.map((s) => <li key={s.id} className="break-inside-avoid py-0.5"><b>Day {s.number}</b> {s.name} <span className="text-soft">{formatDate(localDate(s.arriveAt, s.tz), false)}{s.kind === 'stay' && `, ${s.nights} night${s.nights > 1 ? 's' : ''}`}</span></li>)}
      </ol>
    </>
  );
}

function ItinerarySheet({ it, trip }: { it: Itinerary; trip: Trip }) {
  const { start } = it;
  return (
    <>
      {start && <p className="text-sm">Starts from <b>{start.name}</b>{start.address && `, ${start.address}`}{start.leaveAt !== null && `. Leave ${formatTime(start.leaveAt, start.tz)}`}</p>}
      {it.days.map((d, i) => {
        const stops = it.stops.filter((s) => s.dayId === d.id);
        const legs = legsOn(it, d.id);
        const back = legs.find((l) => l.leg.isReturn && l.arrives);
        const onTheWay = legs.filter((l) => !l.arrives);
        const stay = it.stops.find((s) => s.id === d.stayId);
        const leaving = it.stops.filter((s) => s.kind === 'stay' && addDays(localDate(s.arriveAt, s.tz), s.nights) === d.date);
        const travel = (l: DayLeg) => `${MODE_INFO[l.leg.mode].label} ${formatKm(l.distanceKm)}, ${formatDuration(l.durationMin)}${l.of > 1 ? ` (day ${l.part} of ${l.of})` : ''}`;
        return (
          <section key={d.id} className="mt-5">
            <h2 className="break-after-avoid border-b-2 border-ink pb-1 text-lg font-bold">{dayName(it, d, i)} <span className="text-sm font-normal">{formatDate(d.date)}</span></h2>
            {d.notes && <p className="mt-1 text-sm whitespace-pre-wrap">{d.notes}</p>}
            {leaving.map((s) => <p key={s.id} className="py-1 text-sm">Check out of <b>{s.name}</b>{s.booking.checkOut && ` by ${s.booking.checkOut}`}</p>)}
            {stops.map((s) => {
              const leg = legs.find((l) => l.leg.toId === s.id && !l.leg.isReturn && l.arrives);
              const b = s.booking;
              return (
                <article key={s.id} className="grid break-inside-avoid grid-cols-[6.5rem_1fr] gap-x-3 border-b border-line py-2 text-sm">
                  <div className="font-semibold tabular-nums">{formatTime(s.arriveAt, s.tz)}{s.kind === 'visit' && s.departAt > s.arriveAt && <span className="block font-normal">to {formatTime(s.departAt, s.tz)}</span>}</div>
                  <div>
                    {leg && <p className="text-xs">{travel(leg)}</p>}
                    <p className="font-semibold">{s.name}{s.kind === 'stay' && ` (${s.nights} night${s.nights > 1 ? 's' : ''}, leave ${formatDate(addDays(d.date, s.nights), false)})`}</p>
                    {s.address && <p>{s.address}</p>}
                    {s.tzShift && <p className="text-xs">Local time is {tzLabel(s.arriveAt, s.tz)}: {formatShift(s.tzShift.minutes)}{s.tzShift.from ? ` from ${s.tzShift.from}` : ', clocks change'}</p>}
                    {(b.status !== 'not_needed' || b.reference || b.bookedUnder) && (
                      <p>{b.status === 'booked' ? <b>Booked{b.reference && `: ${b.reference}`}</b> : b.status === 'not_booked' ? 'Not booked yet' : b.reference}{b.bookedUnder && ` · Booked under ${b.bookedUnder}`}{b.checkIn && ` · Check in from ${b.checkIn}`}{b.checkOut && ` · Check out by ${b.checkOut}`}</p>
                    )}
                    {b.notes && <p className="whitespace-pre-wrap">{b.notes}</p>}
                    {s.notes && <p className="whitespace-pre-wrap">{s.notes}</p>}
                  </div>
                </article>
              );
            })}
            {onTheWay.map((l) => <p key={l.leg.toId} className="py-1 text-xs">Towards {legEnd(it, l.leg.toId)?.name}: {travel(l)}</p>)}
            {back && <p className="py-1 text-xs">Back to {legEnd(it, back.leg.toId)?.name}: {travel(back)}{back.leg.toId === START_ID && start?.backAt != null && `, arriving ${formatDate(localDate(start.backAt, start.tz), false)} ${formatTime(start.backAt, start.tz)}`}</p>}
            {stay && stay.dayId !== d.id && <p className="py-1 text-sm">Staying at <b>{stay.name}</b></p>}
            {!stops.length && !stay && !leaving.length && !legs.length && <p className="py-2 text-sm">Nothing planned</p>}
          </section>
        );
      })}
      <section className="mt-6 break-inside-avoid border-2 border-ink p-3 text-sm">
        <h2 className="text-lg font-bold">Emergency and notes</h2>
        {trip.emergencyInfo && <p className="mt-1 whitespace-pre-wrap">{trip.emergencyInfo}</p>}
        {trip.notes && <p className="mt-2 whitespace-pre-wrap">{trip.notes}</p>}
        {Array.from({ length: 5 }, (_, n) => <div key={n} className="h-8 border-b border-line" />)}
      </section>
    </>
  );
}
