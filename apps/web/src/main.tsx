import { MutationCache, QueryCache, QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import type { User } from '@hp/shared';
import { CircleUserRound, Luggage } from 'lucide-react';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Navigate, NavLink, Outlet, Route, Routes } from 'react-router';
import { ApiError } from './api.ts';
import { Button, ErrorText, Loading, tab } from './components/ui.tsx';
import { Account } from './features/Account.tsx';
import { InvitePage, JoinPage, Login, Register } from './features/Auth.tsx';
import { MoreView } from './features/Trip.tsx';
import { Trips } from './features/Trips.tsx';
import { Banners, registerServiceWorker } from './offline/Banners.tsx';
import { startNet } from './offline/net.ts';
import { forgetUser, loadMe } from './offline/user.ts';
import { DocumentsView } from './trip/Documents.tsx';
import { MemoriesView } from './trip/Memories.tsx';
import { MoneyView } from './trip/Money.tsx';
import { PackingView } from './trip/Packing.tsx';
import { PrintPage } from './trip/Print.tsx';
import { TodayView } from './trip/Today.tsx';
import { PlanView } from './trip/Plan.tsx';
import { TripLayout } from './trip/TripLayout.tsx';
import './index.css';

// If the session ends anywhere, drop everything and show the login page.
const onError = (e: Error) => {
  if (e instanceof ApiError && e.code === 'unauthenticated' && queryClient.getQueryData(['me']))
    forgetUser(queryClient);
};
const queryClient = new QueryClient({
  queryCache: new QueryCache({ onError }),
  mutationCache: new MutationCache({ onError }),
  // We handle being offline ourselves, so requests must always run rather than wait for a connection.
  defaultOptions: { mutations: { networkMode: 'always' }, queries: { networkMode: 'always', retry: (n, e) => n < 2 && !(e instanceof ApiError && (e.code === 'offline' || (e.status >= 400 && e.status < 500))) } },
});

const useMe = () =>
  useQuery({
    queryKey: ['me'],
    staleTime: 5 * 60_000,
    queryFn: loadMe,
  });

function Shell({ user }: { user: User }) {
  return (
    <div className="min-h-dvh pb-20 sm:pb-8">
      <nav aria-label="Main" className="fixed inset-x-0 bottom-0 z-10 flex border-t border-line bg-card pb-[env(safe-area-inset-bottom)] sm:static sm:justify-center sm:gap-2 sm:border-t-0 sm:border-b sm:py-2">
        <NavLink to="/" end className={tab}><Luggage size={20} aria-hidden /> Trips</NavLink>
        <NavLink to="/account" className={tab}><CircleUserRound size={20} aria-hidden /> Account</NavLink>
      </nav>
      <Banners />
      <main className="mx-auto max-w-3xl px-4 pt-6"><Outlet context={user} /></main>
    </div>
  );
}

function App() {
  const me = useMe();
  if (me.isPending) return <Loading />;
  if (me.isError)
    return (
      <main className="mx-auto max-w-sm space-y-3 p-8 text-center">
        <ErrorText error={me.error} />
        <Button onClick={() => me.refetch()}>Try again</Button>
      </main>
    );
  const user = me.data;
  return (
    <Routes>
      <Route path="/invite" element={<InvitePage user={user} />} />
      <Route path="/join" element={<JoinPage user={user} />} />
      {user && <Route path="/trips/:tripId/print/:view" element={<PrintPage />} />}
      {user && (
        <Route path="/trips/:tripId" element={<TripLayout user={user} />}>
          <Route index element={<PlanView show="list" />} />
          <Route path="today" element={<TodayView />} />
          <Route path="map" element={<PlanView show="map" />} />
          <Route path="documents" element={<DocumentsView />} />
          <Route path="expenses" element={<MoneyView />} />
          <Route path="packing" element={<PackingView />} />
          <Route path="memories" element={<MemoriesView />} />
          <Route path="more" element={<MoreView />} />
        </Route>
      )}
      {user ? (
        <Route element={<Shell user={user} />}>
          <Route index element={<Trips />} />
          <Route path="account" element={<Account />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Route>
      ) : (
        <>
          <Route path="/register" element={<Register />} />
          <Route path="*" element={<Login />} />
        </>
      )}
    </Routes>
  );
}

startNet((tripId) => void queryClient.invalidateQueries(tripId ? { queryKey: ['trips', tripId] } : undefined));
registerServiceWorker();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <BrowserRouter><App /></BrowserRouter>
    </QueryClientProvider>
  </StrictMode>,
);
