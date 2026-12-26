import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { roleAtLeast, type Invite, type Member, type Participant, type Role, type Trip, type User } from '@hp/shared';
import { ArrowLeft, Check, Copy, Trash2, X } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate, useOutletContext, useParams } from 'react-router';
import { ApiError, api } from '../api.ts';
import { Button, Card, ErrorText, Input, Loading, Select, TextArea } from '../components/ui.tsx';
import { formValues } from './Auth.tsx';
import { formatDate } from './Trips.tsx';

const ROLE_LABEL: Record<Role, string> = { viewer: 'Can view', editor: 'Can edit', owner: 'Owner' };

export function TripPage() {
  const { tripId = '' } = useParams();
  const trip = useQuery({ queryKey: ['trips', tripId], queryFn: () => api<Trip>('GET', `/trips/${tripId}`) });
  if (trip.isPending) return <Loading />;
  if (!trip.data)
    return (
      <div className="space-y-3">
        <ErrorText error={trip.error instanceof ApiError && trip.error.status === 404 ? new Error("This trip doesn't exist, or you don't have access to it") : trip.error} />
        <Link to="/" className="font-semibold text-brand underline">Back to your trips</Link>
      </div>
    );
  const t = trip.data;
  return (
    <div className="space-y-5">
      <header>
        <Link to="/" className="mb-2 inline-flex min-h-11 items-center gap-1 text-sm font-medium text-soft"><ArrowLeft size={16} aria-hidden /> Trips</Link>
        <h1 className="text-3xl font-bold break-words">{t.name}</h1>
        <p className="text-soft">Starts {formatDate(t.startDate)}</p>
      </header>
      <Details key={t.id} trip={t} />
      <People trip={t} />
      <Participants trip={t} />
      {t.role === 'owner' && <DeleteTrip trip={t} />}
    </div>
  );
}

function Details({ trip }: { trip: Trip }) {
  const qc = useQueryClient();
  const canEdit = roleAtLeast(trip.role, 'editor');
  const [draft, setDraft] = useState(trip);
  const save = useMutation({
    mutationFn: () => {
      const { name, startDate, currency, notes, version } = draft;
      return api<Trip>('PATCH', `/trips/${trip.id}`, { name, startDate, currency, notes, version });
    },
    onSuccess: (t) => {
      setDraft(t);
      qc.setQueryData(['trips', trip.id], t);
      void qc.invalidateQueries({ queryKey: ['trips'], exact: true });
    },
  });
  const conflict = save.error instanceof ApiError && save.error.code === 'version_conflict';
  const loadLatest = async () => {
    const latest = await qc.fetchQuery({ queryKey: ['trips', trip.id], queryFn: () => api<Trip>('GET', `/trips/${trip.id}`), staleTime: 0 });
    setDraft(latest);
    save.reset();
  };
  const set = (patch: Partial<Trip>) => { setDraft({ ...draft, ...patch }); if (save.isSuccess) save.reset(); };
  if (!canEdit)
    return <Card title="Notes"><p className="whitespace-pre-wrap">{trip.notes || 'No notes yet.'}</p></Card>;
  return (
    <Card title="Trip details">
      <form className="grid gap-4 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
        <Input className="sm:col-span-2" label="Trip name" value={draft.name} onChange={(e) => set({ name: e.target.value })} required maxLength={120} />
        <Input label="First day" type="date" value={draft.startDate} onChange={(e) => set({ startDate: e.target.value })} required />
        <Input label="Trip currency" value={draft.currency} onChange={(e) => set({ currency: e.target.value })} required maxLength={3} />
        <div className="sm:col-span-2"><TextArea label="Notes" value={draft.notes} onChange={(notes) => set({ notes })} /></div>
        <div className="flex flex-wrap items-center gap-3 sm:col-span-2">
          <Button type="submit" disabled={save.isPending || conflict}>Save</Button>
          {save.isSuccess && <span role="status" className="flex items-center gap-1 text-sm text-brand"><Check size={16} aria-hidden /> Saved</span>}
          <ErrorText error={save.error} />
          {conflict && <Button kind="plain" onClick={loadLatest}>Discard mine and load theirs</Button>}
        </div>
      </form>
    </Card>
  );
}

function People({ trip }: { trip: Trip }) {
  const me = useOutletContext<User>();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const isOwner = trip.role === 'owner';
  const base = `/trips/${trip.id}`;
  const members = useQuery({ queryKey: ['trips', trip.id, 'members'], queryFn: () => api<Member[]>('GET', `${base}/members`) });
  const invites = useQuery({ queryKey: ['trips', trip.id, 'invites'], queryFn: () => api<Invite[]>('GET', `${base}/invites`), enabled: isOwner });
  const [link, setLink] = useState('');
  const [copied, setCopied] = useState(false);
  const refresh = () => qc.invalidateQueries({ queryKey: ['trips', trip.id] });

  const act = useMutation({
    mutationFn: ({ method, path, body }: { method: string; path: string; body?: unknown }) => api<unknown>(method, base + path, body),
    onSuccess: refresh,
  });
  const leave = useMutation({
    mutationFn: () => api('DELETE', `${base}/members/${me.id}`),
    onSuccess: () => { navigate('/'); void qc.invalidateQueries({ queryKey: ['trips'], exact: true }); },
  });
  const invite = useMutation({
    mutationFn: (role: string) => api<{ token: string }>('POST', `${base}/invites`, { role }),
    onSuccess: ({ token }) => { setLink(`${location.origin}/invite#${token}`); setCopied(false); void refresh(); },
  });

  return (
    <Card title="Shared with">
      <ul className="divide-y divide-line">
        {members.data?.map((m) => (
          <li key={m.userId} className="flex flex-wrap items-center gap-2 py-2">
            <div className="min-w-32 flex-1">
              <p className="font-medium">{m.displayName}{m.userId === me.id && ' (you)'}</p>
              <p className="text-sm text-soft">@{m.username}</p>
            </div>
            {isOwner && m.userId !== me.id ? (
              <>
                <Select label={`Access for ${m.displayName}`} value={m.role} onChange={(e) => act.mutate({ method: 'PATCH', path: `/members/${m.userId}`, body: { role: e.target.value } })}>
                  {Object.entries(ROLE_LABEL).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                </Select>
                <Button kind="danger" aria-label={`Remove ${m.displayName}`} className="px-3"
                  onClick={() => confirm(`Remove ${m.displayName} from this trip? All open invite links will also stop working.`) && act.mutate({ method: 'DELETE', path: `/members/${m.userId}` })}>
                  <X size={18} aria-hidden />
                </Button>
              </>
            ) : (
              <span className="text-sm text-soft">{ROLE_LABEL[m.role]}</span>
            )}
          </li>
        ))}
      </ul>
      <ErrorText error={members.error ?? act.error ?? leave.error ?? invite.error} />

      {isOwner ? (
        <div className="mt-4 space-y-4 border-t border-line pt-4">
          <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { const form = e.currentTarget; act.mutate({ method: 'POST', path: '/members', body: formValues(e) }, { onSuccess: () => form.reset() }); }}>
            <Input className="min-w-48 flex-1" label="Add someone with an account" name="identifier" placeholder="Email or username" autoCapitalize="none" required />
            <Select label="Access" name="role"><option value="viewer">Can view</option><option value="editor">Can edit</option></Select>
            <Button type="submit" disabled={act.isPending}>Add</Button>
          </form>
          <form className="flex flex-wrap items-center gap-2" onSubmit={(e) => invite.mutate(formValues(e).role ?? 'viewer')}>
            <p className="min-w-48 flex-1 text-sm">Or create a link that works for 7 days, including for people without an account.</p>
            <Select label="Link access" name="role"><option value="viewer">Can view</option><option value="editor">Can edit</option></Select>
            <Button type="submit" kind="plain" disabled={invite.isPending}>Create link</Button>
          </form>
          {link && (
            <div className="rounded-xl bg-tint p-3">
              <p className="mb-2 text-sm">Copy this now. For safety, it won't be shown again.</p>
              <div className="flex gap-2">
                <input readOnly aria-label="Invite link" value={link} onFocus={(e) => e.target.select()} className="min-h-11 min-w-0 flex-1 rounded-xl border border-line bg-card px-3 text-sm" />
                <Button onClick={() => navigator.clipboard.writeText(link).then(() => setCopied(true))}>
                  {copied ? <Check size={18} aria-hidden /> : <Copy size={18} aria-hidden />} {copied ? 'Copied' : 'Copy'}
                </Button>
              </div>
            </div>
          )}
          {invites.data?.map((i) => (
            <div key={i.id} className="flex items-center justify-between gap-3 text-sm">
              <span>{ROLE_LABEL[i.role]} link, expires {new Date(i.expiresAt).toLocaleDateString()}</span>
              <Button kind="danger" onClick={() => { setLink(''); act.mutate({ method: 'DELETE', path: `/invites/${i.id}` }); }}>Revoke</Button>
            </div>
          ))}
        </div>
      ) : (
        <Button kind="danger" className="mt-3" onClick={() => confirm('Leave this trip?') && leave.mutate()}>Leave trip</Button>
      )}
    </Card>
  );
}

function Participants({ trip }: { trip: Trip }) {
  const qc = useQueryClient();
  const canEdit = roleAtLeast(trip.role, 'editor');
  const key = ['trips', trip.id, 'participants'];
  const list = useQuery({ queryKey: key, queryFn: () => api<Participant[]>('GET', `/trips/${trip.id}/participants`) });
  const onSuccess = () => qc.invalidateQueries({ queryKey: key });
  const add = useMutation({ mutationFn: (v: Record<string, string>) => api('POST', `/trips/${trip.id}/participants`, v), onSuccess });
  const remove = useMutation({ mutationFn: (id: string) => api('DELETE', `/trips/${trip.id}/participants/${id}`), onSuccess });
  return (
    <Card title="Who's going">
      <p className="mb-3 text-sm text-soft">Costs can be split between these people. Kids and others don't need an account.</p>
      <ul className="flex flex-wrap gap-2">
        {list.data?.map((p) => (
          <li key={p.id} className="flex min-h-11 items-center gap-1 rounded-full bg-tint pl-4 pr-1 font-medium">
            <span className="pr-2">{p.name}</span>
            {canEdit && !p.userId && (
              <button type="button" aria-label={`Remove ${p.name}`} className="grid size-9 place-items-center rounded-full" onClick={() => confirm(`Remove ${p.name}?`) && remove.mutate(p.id)}><X size={16} aria-hidden /></button>
            )}
          </li>
        ))}
      </ul>
      {canEdit && (
        <form className="mt-4 flex items-end gap-2" onSubmit={(e) => { const form = e.currentTarget; add.mutate(formValues(e), { onSuccess: () => form.reset() }); }}>
          <Input className="flex-1" label="Add a person" name="name" required maxLength={60} />
          <Button type="submit" kind="plain" disabled={add.isPending}>Add</Button>
        </form>
      )}
      <ErrorText error={list.error ?? add.error ?? remove.error} />
    </Card>
  );
}

function DeleteTrip({ trip }: { trip: Trip }) {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const del = useMutation({
    mutationFn: () => api('DELETE', `/trips/${trip.id}`),
    onSuccess: () => { navigate('/'); void qc.invalidateQueries({ queryKey: ['trips'], exact: true }); },
  });
  return (
    <div>
      <Button kind="danger" disabled={del.isPending} onClick={() => confirm(`Delete "${trip.name}" for everyone? This can't be undone.`) && del.mutate()}>
        <Trash2 size={18} aria-hidden /> Delete trip
      </Button>
      <ErrorText error={del.error} />
    </div>
  );
}
