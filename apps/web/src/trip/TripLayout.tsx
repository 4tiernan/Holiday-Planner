import { useQuery } from '@tanstack/react-query';
import { roleAtLeast, type Trip, type User } from '@hp/shared';
import { ArrowLeft, FileText, ListTree, Map as MapIcon, Settings2 } from 'lucide-react';
import { Link, NavLink, Outlet, useParams } from 'react-router';
import { ApiError, api } from '../api.ts';
import { ErrorText, Loading, tab } from '../components/ui.tsx';
import { formatDate } from '../format.ts';
import { useLiveUpdates, type TripContext } from './data.ts';

export function TripLayout({ user }: { user: User }) {
  const { tripId = '' } = useParams();
  const trip = useQuery({ queryKey: ['trips', tripId], queryFn: () => api<Trip>('GET', `/trips/${tripId}`) });
  if (trip.isPending) return <Loading />;
  // Also covers losing access while the page is open.
  if (!trip.data || (trip.error instanceof ApiError && trip.error.status === 404))
    return (
      <main className="mx-auto max-w-3xl space-y-3 p-6">
        <ErrorText error={trip.error instanceof ApiError && trip.error.status === 404 ? new Error("This trip doesn't exist, or you don't have access to it") : trip.error} />
        <Link to="/" className="font-semibold text-brand underline">Back to your trips</Link>
      </main>
    );
  return <Loaded key={tripId} trip={trip.data} user={user} />;
}

function Loaded({ trip, user }: { trip: Trip; user: User }) {
  useLiveUpdates(trip.id);
  const base = `/trips/${trip.id}`;
  const context: TripContext = { trip, user, canEdit: roleAtLeast(trip.role, 'editor') };
  return (
    <div className="flex h-dvh flex-col">
      <header className="flex items-center gap-1 border-b border-line bg-card py-1.5 pr-3 pl-1 sm:gap-3 sm:pl-3">
        <Link to="/" aria-label="All trips" className="grid size-11 shrink-0 place-items-center rounded-full"><ArrowLeft size={20} aria-hidden /></Link>
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-lg leading-tight font-bold">{trip.name}</h1>
          <p className="truncate text-xs text-soft">From {formatDate(trip.startDate)}{trip.role === 'viewer' && ' · View only'}</p>
        </div>
        <nav aria-label="Trip" className="fixed inset-x-0 bottom-0 z-20 flex border-t border-line bg-card pb-[env(safe-area-inset-bottom)] sm:static sm:gap-1 sm:border-0 sm:pb-0">
          <NavLink to={base} end className={tab}><ListTree size={20} aria-hidden /> Itinerary</NavLink>
          <NavLink to={`${base}/map`} className={(s) => `${tab(s)} lg:hidden`}><MapIcon size={20} aria-hidden /> Map</NavLink>
          <NavLink to={`${base}/documents`} className={tab}><FileText size={20} aria-hidden /> Documents</NavLink>
          <NavLink to={`${base}/more`} className={tab}><Settings2 size={20} aria-hidden /> More</NavLink>
        </nav>
      </header>
      <main className="min-h-0 flex-1 overflow-y-auto pb-[calc(3.5rem+env(safe-area-inset-bottom))] sm:pb-0"><Outlet context={context} /></main>
    </div>
  );
}
