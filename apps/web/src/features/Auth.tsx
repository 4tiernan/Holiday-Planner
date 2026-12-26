import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { User } from '@hp/shared';
import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router';
import { ApiError, api } from '../api.ts';
import { Button, ErrorText, Input } from '../components/ui.tsx';
import { UpdateWhenIdle } from '../offline/Banners.tsx';
import { signedIn } from '../offline/user.ts';

const INVITE_KEY = 'trip-invite';
const JOIN_KEY = 'platform-invite';
const pendingInvite = () => sessionStorage.getItem(INVITE_KEY);

export const formValues = (e: FormEvent<HTMLFormElement>) => {
  e.preventDefault();
  return Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>;
};

const Frame = ({ title, children }: { title: string; children: ReactNode }) => (
  <main className="mx-auto flex min-h-dvh max-w-sm flex-col justify-center gap-6 px-5 py-10">
    <UpdateWhenIdle />
    <div>
      <img src="/icon.svg" alt="" className="mb-5 size-14" />
      <h1 className="text-3xl font-bold">{title}</h1>
    </div>
    {children}
  </main>
);

export function Login() {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [needsCode, setNeedsCode] = useState(false);
  const login = useMutation({
    mutationFn: (v: Record<string, string>) => api<User>('POST', '/auth/login', v),
    onSuccess: async (user) => {
      await signedIn(qc, user);
      if (pendingInvite()) navigate('/invite');
    },
    onError: (e) => e instanceof ApiError && e.code === 'totp_required' && setNeedsCode(true),
  });
  const prompting = login.error instanceof ApiError && login.error.code === 'totp_required';
  return (
    <Frame title="Holiday Planner">
      <form className="space-y-4" onSubmit={(e) => login.mutate(formValues(e))}>
        <Input label="Email" name="email" type="email" autoComplete="username" required />
        <Input label="Password" name="password" type="password" autoComplete="current-password" required />
        {needsCode && (
          <Input label="Authenticator code" name="code" autoComplete="one-time-code" autoFocus required hint="Lost your phone? Enter one of your recovery codes instead" />
        )}
        {!prompting && <ErrorText error={login.error} />}
        <Button type="submit" className="w-full" disabled={login.isPending}>Sign in</Button>
      </form>
      <p className="text-sm text-soft">
        Have an invite? <Link to="/register" className="font-semibold text-brand underline">Create an account</Link>
      </p>
    </Frame>
  );
}

export function Register() {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const token = pendingInvite();
  const joinToken = sessionStorage.getItem(JOIN_KEY);
  const register = useMutation({
    mutationFn: ({ confirm: _, ...v }: Record<string, string>) =>
      api<User>('POST', '/auth/register', { ...v, ...(token && { tripInviteToken: token }), ...(joinToken && { platformInviteToken: joinToken }) }),
    onSuccess: async (user) => {
      sessionStorage.removeItem(INVITE_KEY); // registering already joined the trip
      sessionStorage.removeItem(JOIN_KEY);
      await signedIn(qc, user);
      navigate('/');
    },
  });
  const [mismatch, setMismatch] = useState(false);
  const f = register.error instanceof ApiError ? register.error.fields : {};
  return (
    <Frame title="Create your account">
      <form className="space-y-4" onSubmit={(e) => {
        const v = formValues(e);
        if (v.password !== v.confirm) {
          setMismatch(true);
          e.currentTarget.querySelector<HTMLInputElement>('[name=confirm]')?.focus();
          return;
        }
        register.mutate(v);
      }}>
        <Input label="Your name" name="displayName" autoComplete="name" required maxLength={60} error={f.displayName} />
        <Input label="Email" name="email" type="email" autoComplete="username" required hint={token || joinToken ? "Use the address you were invited with. You'll sign in with it" : "You'll sign in with this"} error={f.email} />
        <Input label="Password" name="password" type="password" autoComplete="new-password" required minLength={12} maxLength={128} hint="At least 12 characters" error={f.password} onChange={() => setMismatch(false)} />
        <Input label="Confirm password" name="confirm" type="password" autoComplete="new-password" required maxLength={128} error={mismatch ? "The passwords don't match" : undefined} onChange={() => setMismatch(false)} />
        {token ? (
          <p className="rounded-xl bg-tint p-3 text-sm">You'll join the trip you were invited to.</p>
        ) : !joinToken && (
          <Input label="Invite code" name="inviteCode" autoComplete="off" required />
        )}
        <ErrorText error={register.error} />
        <Button type="submit" className="w-full" disabled={register.isPending}>Create account</Button>
      </form>
      <p className="text-sm text-soft">
        Already registered? <Link to="/login" className="font-semibold text-brand underline">Sign in</Link>
      </p>
    </Frame>
  );
}

/** Where the admin's invite links lead. */
export function JoinPage({ user }: { user: User | null }) {
  const navigate = useNavigate();
  const [token] = useState(() => location.hash.slice(1));
  useEffect(() => {
    if (user || !token) return;
    sessionStorage.setItem(JOIN_KEY, token);
    navigate('/register', { replace: true });
  }, [user, token, navigate]);
  if (!user && token) return null;
  return (
    <Frame title={user ? 'You already have an account' : 'This invite link is incomplete'}>
      <p className="text-soft">{user ? `You're signed in as ${user.displayName}, so you don't need this link.` : 'Ask the person who sent it to copy the whole link again.'}</p>
      <Link to="/" className="font-semibold text-brand underline">{user ? 'Go to your trips' : 'Sign in'}</Link>
    </Frame>
  );
}

/** The token is in the URL fragment, which browsers never send to servers, so it stays out of logs. */
export function InvitePage({ user }: { user: User | null }) {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [token] = useState(() => location.hash.slice(1) || pendingInvite());
  useEffect(() => {
    if (token) sessionStorage.setItem(INVITE_KEY, token);
    if (location.hash) history.replaceState(history.state, '', '/invite');
  }, [token]);
  const done = () => sessionStorage.removeItem(INVITE_KEY);
  const accept = useMutation({
    mutationFn: () => api<{ tripId: string }>('POST', '/invites/accept', { token }),
    onSuccess: ({ tripId }) => {
      done();
      void qc.invalidateQueries({ queryKey: ['trips'] });
      navigate(`/trips/${tripId}`);
    },
  });
  if (!token)
    return (
      <Frame title="This invite link is incomplete">
        <p className="text-soft">Ask the person who sent it to copy the whole link again.</p>
        <Link to="/" className="font-semibold text-brand underline">Go to your trips</Link>
      </Frame>
    );
  return (
    <Frame title="You're invited on a trip">
      {user ? (
        <>
          <p className="text-soft">You're signed in as {user.displayName} ({user.email}).</p>
          <ErrorText error={accept.error} />
          <Button onClick={() => accept.mutate()} disabled={accept.isPending}>Join trip</Button>
          <Button kind="plain" onClick={() => { done(); navigate('/'); }}>Not now</Button>
        </>
      ) : (
        <>
          <Button onClick={() => navigate('/register')}>Create an account</Button>
          <Button kind="plain" onClick={() => navigate('/login')}>I already have an account</Button>
        </>
      )}
    </Frame>
  );
}
