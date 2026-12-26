import { MutationCache, QueryCache, QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import type { User } from '@hp/shared';
import { CircleUserRound, Luggage } from 'lucide-react';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Navigate, NavLink, Outlet, Route, Routes } from 'react-router';
import { ApiError, api, forgetUser } from './api.ts';
import { Button, ErrorText, Loading } from './components/ui.tsx';
import { Account } from './features/Account.tsx';
import { InvitePage, Login, Register } from './features/Auth.tsx';
import { TripPage } from './features/Trip.tsx';
import { Trips } from './features/Trips.tsx';
import './index.css';

// If the session ends anywhere, drop everything and show the login page.
const onError = (e: Error) => {
  if (e instanceof ApiError && e.code === 'unauthenticated' && queryClient.getQueryData(['me']))
    forgetUser(queryClient);
};
const queryClient = new QueryClient({
  queryCache: new QueryCache({ onError }),
  mutationCache: new MutationCache({ onError }),
  defaultOptions: { queries: { retry: (n, e) => n < 2 && !(e instanceof ApiError && e.status >= 400 && e.status < 500) } },
});

const useMe = () =>
  useQuery({
    queryKey: ['me'],
    staleTime: 5 * 60_000,
    queryFn: () =>
      api<User>('GET', '/auth/me').catch((e) => {
        if (e instanceof ApiError && e.status === 401) return null;
        throw e;
      }),
  });

const tab = ({ isActive }: { isActive: boolean }) =>
  `flex min-h-14 flex-1 flex-col items-center justify-center gap-0.5 text-xs font-medium sm:min-h-11 sm:flex-none sm:flex-row sm:gap-2 sm:rounded-xl sm:px-4 sm:text-sm ${isActive ? 'text-brand sm:bg-tint' : 'text-soft'}`;

function Shell({ user }: { user: User }) {
  return (
    <div className="min-h-dvh pb-20 sm:pb-8">
      <nav aria-label="Main" className="fixed inset-x-0 bottom-0 z-10 flex border-t border-line bg-card pb-[env(safe-area-inset-bottom)] sm:static sm:justify-center sm:gap-2 sm:border-t-0 sm:border-b sm:py-2">
        <NavLink to="/" end className={tab}><Luggage size={20} aria-hidden /> Trips</NavLink>
        <NavLink to="/account" className={tab}><CircleUserRound size={20} aria-hidden /> Account</NavLink>
      </nav>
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
      {user ? (
        <Route element={<Shell user={user} />}>
          <Route index element={<Trips />} />
          <Route path="trips/:tripId" element={<TripPage />} />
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

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <BrowserRouter><App /></BrowserRouter>
    </QueryClientProvider>
  </StrictMode>,
);
