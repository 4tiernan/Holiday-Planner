import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { roleAtLeast, type Contact, type Invite, type Member, type Participant, type Role, type Trip } from '@hp/shared';
import { Check, CircleUserRound, FileArchive, FileText, Images, Map as MapIcon, Printer, Trash2, X, type LucideIcon } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { ApiError, api } from '../api.ts';
import { InviteLink } from '../components/InviteLink.tsx';
import { Button, Card, ErrorText, Input, Select, TextArea } from '../components/ui.tsx';
import { formValues } from './Auth.tsx';
import { load } from '../offline/net.ts';
import { OfflineCard } from '../offline/OfflineCard.tsx';
import { useTrip } from '../trip/data.ts';

const longDate = (ms: number) => new Date(ms).toLocaleDateString(undefined, { dateStyle: 'long' });
const ROLE_LABEL: Record<Role, string> = { viewer: 'Can view', editor: 'Can edit', owner: 'Owner' };

export function MoreView() {
  const { trip } = useTrip();
  return (
    <div className="mx-auto max-w-3xl space-y-5 px-4 py-5">
      <TripLinks trip={trip} />
      <OfflineCard tripId={trip.id} />
      <Details key={trip.id} trip={trip} />
      <People trip={trip} />
      <Participants trip={trip} />
      {trip.role === 'owner' && <DeleteTrip trip={trip} />}
    </div>
  );
}

function TripLinks({ trip }: { trip: Trip }) {
  const base = `/trips/${trip.id}`;
  const look = 'flex min-h-16 items-center gap-3 rounded-2xl border border-line bg-card px-4 font-semibold transition hover:border-brand';
  const links: [string, string, LucideIcon][] = [
    ['Documents', `${base}/documents`, FileText], ['Memories', `${base}/memories`, Images],
    ['Print itinerary', `${base}/print/itinerary`, Printer], ['Print map', `${base}/print/map`, MapIcon],
  ];
  return (
    <nav aria-label="More for this trip" className="grid gap-3 sm:grid-cols-2">
      {links.map(([label, to, Icon]) => <Link key={to} to={to} className={look}><Icon size={20} className="text-brand" aria-hidden /> {label}</Link>)}
      <a href={`/api${base}/export`} className={`${look} sm:col-span-2`}>
        <FileArchive size={20} className="shrink-0 text-brand" aria-hidden />
        <span>Export trip archive<span className="block text-sm font-normal text-soft">A ZIP with photos, documents and a summary you can open in any browser</span></span>
      </a>
    </nav>
  );
}

function Details({ trip }: { trip: Trip }) {
  const qc = useQueryClient();
  const canEdit = roleAtLeast(trip.role, 'editor');
  const [draft, setDraft] = useState(trip);
  const save = useMutation({
    mutationFn: () => {
      const { name, startDate, currency, notes, emergencyInfo, version } = draft;
      return api<Trip>('PATCH', `/trips/${trip.id}`, { name, startDate, currency, notes, emergencyInfo, version });
    },
    onSuccess: (t) => {
      setDraft(t);
      qc.setQueryData(['trips', trip.id], t);
      void qc.invalidateQueries({ queryKey: ['trips'], exact: true });
      void qc.invalidateQueries({ queryKey: ['trips', trip.id, 'itinerary'] });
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
    return (
      <>
        <Card title="Notes"><p className="whitespace-pre-wrap">{trip.notes || 'No notes yet.'}</p></Card>
        {trip.emergencyInfo && <Card title="Emergency information"><p className="whitespace-pre-wrap">{trip.emergencyInfo}</p></Card>}
      </>
    );
  return (
    <Card title="Trip details">
      <form className="grid gap-4 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
        <Input className="sm:col-span-2" label="Trip name" value={draft.name} onChange={(e) => set({ name: e.target.value })} required maxLength={120} />
        <Input label="First day" type="date" value={draft.startDate} onChange={(e) => set({ startDate: e.target.value })} required />
        <Input label="Trip currency" value={draft.currency} onChange={(e) => set({ currency: e.target.value })} required maxLength={3} />
        <div className="sm:col-span-2"><TextArea label="Notes" value={draft.notes} onChange={(notes) => set({ notes })} /></div>
        <div className="sm:col-span-2"><TextArea label="Emergency information" value={draft.emergencyInfo} onChange={(emergencyInfo) => set({ emergencyInfo })} /><p className="mt-1 text-sm text-soft">Insurance, doctors, contacts back home. Everyone on the trip can see it, and it's printed with the itinerary</p></div>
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
  const { user: me } = useTrip();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const isOwner = trip.role === 'owner';
  const base = `/trips/${trip.id}`;
  const members = useQuery({ queryKey: ['trips', trip.id, 'members'], queryFn: () => load<Member[]>(`${base}/members`) });
  const invites = useQuery({ queryKey: ['trips', trip.id, 'invites'], queryFn: () => api<Invite[]>('GET', `${base}/invites`), enabled: isOwner });
  const contacts = useQuery({ queryKey: ['trips', trip.id, 'contacts'], queryFn: () => api<Contact[]>('GET', `${base}/contacts`), enabled: isOwner });
  const [email, setEmail] = useState('');
  const typed = email.trim().toLowerCase();
  // Gone once a whole address is in the box.
  const suggested = typed && !contacts.data?.some((c) => c.email === typed)
    ? contacts.data?.filter((c) => c.email.includes(typed) || c.displayName.toLowerCase().includes(typed)).slice(0, 6) : undefined;
  const [made, setMade] = useState<{ link: string; email: string; expiresAt: number; permanent: boolean }>();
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
    mutationFn: (v: Record<string, string | boolean>) => api<{ token: string; expiresAt: number }>('POST', `${base}/invites`, v),
    onSuccess: ({ token, expiresAt }, v) => { setMade({ link: `${location.origin}/invite#${token}`, email: String(v.email).trim(), expiresAt, permanent: v.permanent === true }); void refresh(); },
  });

  return (
    <Card title="Shared with">
      <ul className="divide-y divide-line">
        {members.data?.map((m) => (
          <li key={m.userId} className="flex flex-wrap items-center gap-2 py-2">
            <div className="min-w-32 flex-1">
              <p className="font-medium">{m.displayName}{m.userId === me.id && ' (you)'}</p>
              {m.expiresAt !== null && <p className="text-sm text-soft">On this trip until {longDate(m.expiresAt)}</p>}
            </div>
            {isOwner && m.userId !== me.id ? (
              <>
                <Select label={`Access for ${m.displayName}`} value={m.role} onChange={(e) => act.mutate({ method: 'PATCH', path: `/members/${m.userId}`, body: { role: e.target.value } })}>
                  {Object.entries(ROLE_LABEL).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                </Select>
                {m.expiresAt !== null && (
                  <Button kind="plain" aria-label={`Keep ${m.displayName} on this trip after it ends`} onClick={() => act.mutate({ method: 'PATCH', path: `/members/${m.userId}`, body: { permanent: true } })}>Keep</Button>
                )}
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
          <form className="space-y-2" onSubmit={(e) => {
            const form = e.currentTarget;
            const temporary = (e.nativeEvent as SubmitEvent).submitter?.id === 'temporary';
            const body = formValues(e);
            const done = { onSuccess: () => { form.reset(); setEmail(''); } };
            act.reset(); invite.reset(); setMade(undefined);
            if (temporary) invite.mutate(body, done);
            else act.mutate({ method: 'POST', path: '/members', body }, {
              ...done,
              // No account yet: they get a link that makes one and puts them on the trip for good.
              onError: (err) => { if (err instanceof ApiError && err.code === 'no_such_user') { act.reset(); invite.mutate({ ...body, permanent: true }, done); } },
            });
          }}>
            <div className="flex flex-wrap items-start gap-2">
              <div className="min-w-full flex-1 space-y-2 sm:min-w-48">
                <Input label="Invite someone" name="email" type="email" placeholder="Their name or email" autoComplete="off" required value={email} onChange={(e) => setEmail(e.target.value)} />
                {suggested && suggested.length > 0 && (
                  <ul aria-label="People with an account" className="divide-y divide-line rounded-xl border border-line">
                    {suggested.map((c) => (
                      <li key={c.email}>
                        <button type="button" onClick={() => setEmail(c.email)} className="flex min-h-11 w-full items-start gap-2 px-3 py-2 text-left">
                          <CircleUserRound size={16} className="mt-1 shrink-0 text-soft" aria-hidden />
                          <span className="min-w-0"><span className="block font-medium break-words">{c.displayName}</span><span className="block text-sm break-all text-soft">{c.email}</span></span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
              <Select label="Access" name="role" className="sm:mt-6"><option value="viewer">Can view</option><option value="editor">Can edit</option></Select>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button type="submit" disabled={act.isPending}>Add</Button>
              <Button type="submit" id="temporary" kind="plain" disabled={invite.isPending}>Create temporary link</Button>
            </div>
            <p className="text-sm text-soft"><strong>Add</strong> lasts until you remove them. If they don't have an account yet, you get a link to send them. With a <strong>temporary link</strong>, they can see the trip until it ends, and keep their account afterwards.</p>
          </form>
          {made && <InviteLink link={made.link} email={made.email} from={me.displayName} subject={`Join our trip: ${trip.name}`} intro={`I've shared our trip "${trip.name}" with you. Open this link to join:`}
            note={`You can create an account there if you don't have one. The link works until ${longDate(made.expiresAt)}${made.permanent ? '' : ', and so does your access to the trip'}.`} />}
          {invites.data?.map((i) => (
            <div key={i.id} className="flex items-center justify-between gap-3 text-sm">
              <span className="min-w-0 break-words">{i.permanent ? 'Invite' : 'Temporary link'} for {i.email} ({ROLE_LABEL[i.role].toLowerCase()}), expires {new Date(i.expiresAt).toLocaleDateString()}</span>
              <Button kind="danger" onClick={() => { setMade(undefined); act.mutate({ method: 'DELETE', path: `/invites/${i.id}` }); }}>Revoke</Button>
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
  const list = useQuery({ queryKey: key, queryFn: () => load<Participant[]>(`/trips/${trip.id}/participants`) });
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
