import { useQuery } from '@tanstack/react-query';
import { roleAtLeast, type Trip, type User } from '@hp/shared';
import { ArrowLeft, Backpack, CalendarCheck, FileText, Images, ListTree, Map as MapIcon, Menu, ReceiptText } from 'lucide-react';
import { useEffect } from 'react';
import { Link, NavLink, Outlet, useParams } from 'react-router';
import { ApiError } from '../api.ts';
import { ErrorText, Loading } from '../components/ui.tsx';
import { formatDate } from '../format.ts';
import { Banners } from '../offline/Banners.tsx';
import { load, useNet } from '../offline/net.ts';
import { documentPath, saveTrip } from '../offline/files.tsx';
import { deleteFile, filePaths, getSavedTrip } from '../offline/store.ts';
import { useDocuments, useLiveUpdates, type TripContext } from './data.ts';

/** Bottom bar on phones and tablets, pills beside the title on wide screens. */
const tab = ({ isActive }: { isActive: boolean }) =>
  `flex min-h-14 flex-1 flex-col items-center justify-center gap-0.5 text-xs font-medium lg:min-h-11 lg:flex-none lg:flex-row lg:gap-2 lg:rounded-xl lg:px-3.5 lg:text-sm ${isActive ? 'text-brand lg:bg-tint' : 'text-soft'}`;

export function TripLayout({ user }: { user: User }) {
  const { tripId = '' } = useParams();
  const trip = useQuery({ queryKey: ['trips', tripId], queryFn: () => load<Trip>(`/trips/${tripId}`) });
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
  useKeepSavedCopyFresh(trip.id);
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
        <nav aria-label="Trip" className="fixed inset-x-0 bottom-0 z-20 flex border-t border-line bg-card pb-[env(safe-area-inset-bottom)] lg:static lg:gap-1 lg:border-0 lg:pb-0">
          <NavLink to={`${base}/today`} className={tab}><CalendarCheck size={20} aria-hidden /> Today</NavLink>
          <NavLink to={base} end className={tab}><ListTree size={20} aria-hidden /> Itinerary</NavLink>
          <NavLink to={`${base}/map`} className={(s) => `${tab(s)} lg:hidden`}><MapIcon size={20} aria-hidden /> Map</NavLink>
          <NavLink to={`${base}/expenses`} className={tab}><ReceiptText size={20} aria-hidden /> Expenses</NavLink>
          <NavLink to={`${base}/packing`} className={tab}><Backpack size={20} aria-hidden /> Packing</NavLink>
          <NavLink to={`${base}/documents`} className={(s) => `${tab(s)} max-lg:hidden`}><FileText size={20} aria-hidden /> Documents</NavLink>
          <NavLink to={`${base}/memories`} className={(s) => `${tab(s)} max-lg:hidden`}><Images size={20} aria-hidden /> Memories</NavLink>
          <NavLink to={`${base}/more`} className={tab}><Menu size={20} aria-hidden /> More</NavLink>
        </nav>
      </header>
      <Banners />
      <main className="min-h-0 flex-1 overflow-y-auto pb-[calc(3.5rem+env(safe-area-inset-bottom))] lg:pb-0"><Outlet context={context} /></main>
    </div>
  );
}

function useKeepSavedCopyFresh(tripId: string) {
  const { online } = useNet();
  const docs = useDocuments(tripId).data;
  // A document deleted or hidden from this person should not stay readable on their device.
  useEffect(() => {
    if (!online || !docs) return;
    const allowed = new Set(docs.map((d) => documentPath(tripId, d.id)));
    void filePaths(`/trips/${tripId}/documents/`).then((saved) => Promise.all(saved.filter((p) => !allowed.has(p)).map(deleteFile))).catch(() => {});
  }, [online, docs, tripId]);
  // If the trip was saved for offline use, quietly pick up what is new.
  useEffect(() => {
    if (!online) return;
    void getSavedTrip(tripId).then((s) => s && saveTrip(tripId, () => {})).catch(() => {});
  }, [online, tripId]);
}
