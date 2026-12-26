import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { SessionInfo, User } from '@hp/shared';
import { useState } from 'react';
import { useOutletContext } from 'react-router';
import { api } from '../api.ts';
import { Button, Card, ErrorText, Input, Loading } from '../components/ui.tsx';
import { discardMine, myQueue, useNet } from '../offline/net.ts';
import { forgetUser } from '../offline/user.ts';
import { formValues } from './Auth.tsx';

export function Account() {
  const user = useOutletContext<User>();
  const qc = useQueryClient();
  const logout = useMutation({
    mutationFn: () => api('POST', '/auth/logout'),
    onSuccess: () => forgetUser(qc),
  });
  const waiting = myQueue(useNet().queue).length;
  const signOut = async () => {
    if (waiting && !confirm(`${waiting} offline change${waiting > 1 ? 's' : ''} haven't been saved to the server yet and will be lost. Sign out anyway?`)) return;
    logout.mutate(undefined, { onSuccess: () => void discardMine() });
  };
  return (
    <div className="space-y-5">
      <header className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-3xl font-bold break-words">{user.displayName}</h1>
          <p className="truncate text-soft">@{user.username} · {user.email}</p>
        </div>
        <Button kind="plain" onClick={() => void signOut()}>Sign out</Button>
      </header>
      <ErrorText error={logout.error} />
      <TwoFactor user={user} />
      <Password />
      <Sessions />
    </div>
  );
}

function TwoFactor({ user }: { user: User }) {
  const qc = useQueryClient();
  const [codes, setCodes] = useState<string[]>();
  const refresh = () => { void qc.invalidateQueries({ queryKey: ['me'] }); void qc.invalidateQueries({ queryKey: ['sessions'] }); };
  const setup = useMutation({ mutationFn: (v: object) => api<{ secret: string; qr: string }>('POST', '/auth/totp/setup', v) });
  const enable = useMutation({
    mutationFn: (v: object) => api<{ recoveryCodes: string[] }>('POST', '/auth/totp/enable', v),
    onSuccess: (r) => { setCodes(r.recoveryCodes); setup.reset(); refresh(); },
  });
  const disable = useMutation({ mutationFn: (v: object) => api('POST', '/auth/totp/disable', v), onSuccess: refresh });

  if (codes)
    return (
      <Card title="Save your recovery codes">
        <p className="mb-3 text-sm">Each code signs you in once if you lose your phone. They won't be shown again.</p>
        <pre className="mb-3 overflow-x-auto rounded-xl bg-tint p-3 text-sm leading-7">{codes.join('\n')}</pre>
        <div className="flex gap-2">
          <Button kind="plain" onClick={() => navigator.clipboard.writeText(codes.join('\n'))}>Copy</Button>
          <Button onClick={() => setCodes(undefined)}>I've saved them</Button>
        </div>
      </Card>
    );
  return (
    <Card title="Two-factor sign-in">
      {user.totpEnabled ? (
        <form className="space-y-3" onSubmit={(e) => disable.mutate(formValues(e))}>
          <p className="text-sm text-soft">On. You'll be asked for an authenticator code when you sign in.</p>
          <Input label="Password" name="password" type="password" autoComplete="current-password" required />
          <Button type="submit" kind="danger" disabled={disable.isPending}>Turn off</Button>
          <ErrorText error={disable.error} />
        </form>
      ) : setup.data ? (
        <form className="space-y-3" onSubmit={(e) => enable.mutate(formValues(e))}>
          <p className="text-sm">Scan this with your authenticator app, then enter the code it shows.</p>
          <img src={setup.data.qr} alt="QR code for your authenticator app" width={240} height={240} className="rounded-xl" />
          <p className="text-sm text-soft">Can't scan it? Enter this key: <code className="break-all text-ink">{setup.data.secret}</code></p>
          <Input label="6-digit code" name="code" inputMode="numeric" autoComplete="one-time-code" required pattern="\d{6}" maxLength={6} />
          <Button type="submit" disabled={enable.isPending}>Turn on</Button>
          <ErrorText error={enable.error} />
        </form>
      ) : (
        <form className="space-y-3" onSubmit={(e) => setup.mutate(formValues(e))}>
          <p className="text-sm text-soft">Protects your account even if someone learns your password.</p>
          <Input label="Confirm your password" name="password" type="password" autoComplete="current-password" required />
          <Button type="submit" disabled={setup.isPending}>Set up</Button>
          <ErrorText error={setup.error} />
        </form>
      )}
    </Card>
  );
}

function Password() {
  const qc = useQueryClient();
  const change = useMutation({
    mutationFn: (v: object) => api('POST', '/auth/password', v),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['sessions'] }),
  });
  return (
    <Card title="Change password">
      <form className="space-y-3" onSubmit={(e) => { const form = e.currentTarget; change.mutate(formValues(e), { onSuccess: () => form.reset() }); }}>
        <Input label="Current password" name="currentPassword" type="password" autoComplete="current-password" required />
        <Input label="New password" name="newPassword" type="password" autoComplete="new-password" minLength={12} maxLength={128} required hint="At least 12 characters. Your other devices will be signed out" />
        <Button type="submit" disabled={change.isPending}>Change password</Button>
        {change.isSuccess && <p role="status" className="text-sm text-brand">Password changed</p>}
        <ErrorText error={change.error} />
      </form>
    </Card>
  );
}

function Sessions() {
  const qc = useQueryClient();
  const list = useQuery({ queryKey: ['sessions'], queryFn: () => api<SessionInfo[]>('GET', '/auth/sessions') });
  const revoke = useMutation({
    mutationFn: (id: string) => api('DELETE', `/auth/sessions/${id}`),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['sessions'] }),
  });
  return (
    <Card title="Signed-in devices">
      {list.isPending && <Loading />}
      <ul className="divide-y divide-line">
        {list.data?.map((s) => (
          <li key={s.id} className="flex items-center justify-between gap-3 py-3">
            <div className="min-w-0">
              <p className="font-medium">{device(s.userAgent)}{s.current && ' (this device)'}</p>
              <p className="truncate text-sm text-soft">{s.ip} · last active {new Date(s.lastSeenAt).toLocaleString()}</p>
            </div>
            {!s.current && <Button kind="danger" onClick={() => revoke.mutate(s.id)}>Sign out</Button>}
          </li>
        ))}
      </ul>
      <ErrorText error={list.error ?? revoke.error} />
    </Card>
  );
}

function device(ua: string) {
  const os = /iPhone|iPad|Android|Windows|Mac OS|Linux/.exec(ua)?.[0]?.replace('Mac OS', 'Mac') ?? 'Unknown device';
  const browser = /Edg|Firefox|Chrome|Safari/.exec(ua)?.[0]?.replace('Edg', 'Edge');
  return browser ? `${browser} on ${os}` : os;
}
