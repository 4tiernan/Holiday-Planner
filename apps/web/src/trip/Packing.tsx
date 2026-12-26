import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { PackingItem } from '@hp/shared';
import { Trash2 } from 'lucide-react';
import { useState } from 'react';
import { api } from '../api.ts';
import { Button, ErrorText, Loading, Select } from '../components/ui.tsx';
import { act } from '../offline/net.ts';
import { usePacking, useParticipants, useTrip } from './data.ts';

export function PackingView() {
  const { trip, canEdit } = useTrip();
  const qc = useQueryClient();
  const list = usePacking(trip.id);
  const people = useParticipants(trip.id).data ?? [];
  const [who, setWho] = useState('all');
  const [name, setName] = useState('');
  const base = `/trips/${trip.id}/packing`;
  const key = ['trips', trip.id, 'packing'];
  const onSuccess = () => qc.invalidateQueries({ queryKey: key });
  const change = useMutation({ mutationFn: ({ method, path = '', body }: { method: string; path?: string; body?: unknown }) => api<unknown>(method, base + path, body), onSuccess });
  const tick = useMutation({
    mutationFn: (i: PackingItem) => act({ tripId: trip.id, kind: 'packing', method: 'PATCH', path: `${base}/${i.id}`, body: { done: !i.done } }),
    onMutate: async (i) => {
      await qc.cancelQueries({ queryKey: key });
      qc.setQueryData<PackingItem[]>(key, (old) => old?.map((x) => (x.id === i.id ? { ...x, done: !i.done } : x)));
    },
    onSettled: onSuccess, // on failure this puts the real state back
  });
  if (!list.data) return list.error ? <div className="p-6"><ErrorText error={list.error} /></div> : <Loading />;
  const shown = list.data.filter((i) => who === 'all' || (who === 'none' ? !i.assigneeId : i.assigneeId === who));
  const done = shown.filter((i) => i.done).length;
  return (
    <div className="mx-auto max-w-3xl space-y-4 px-4 py-5">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div><h2 className="text-2xl font-bold">Packing list</h2><p className="text-sm text-soft">{done} of {shown.length} packed</p></div>
        <Select label="Show items for" value={who} onChange={(e) => setWho(e.target.value)}>
          <option value="all">Everything</option><option value="none">Shared items</option>{people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </Select>
      </header>
      {canEdit && (
        <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); if (name.trim()) change.mutate({ method: 'POST', body: { name, assigneeId: who === 'all' || who === 'none' ? null : who } }, { onSuccess: () => setName('') }); }}>
          <input aria-label="Add an item" value={name} maxLength={120} placeholder="Add an item" onChange={(e) => setName(e.target.value)} className="min-h-11 min-w-0 flex-1 rounded-xl border border-line bg-card px-3 text-base" />
          <Button type="submit" disabled={change.isPending}>Add</Button>
        </form>
      )}
      <ErrorText error={change.error ?? tick.error} />
      {shown.length === 0 && <p className="rounded-2xl border border-dashed border-line p-8 text-center text-soft">Nothing here yet.</p>}
      <ul className="divide-y divide-line rounded-2xl border border-line bg-card empty:hidden">
        {[...shown].sort((a, b) => Number(a.done) - Number(b.done)).map((i) => (
          <li key={i.id} className="flex items-center gap-2 pl-4">
            <label className={`flex min-h-12 min-w-0 flex-1 items-center gap-3 ${i.done ? 'text-soft line-through' : ''}`}>
              <input type="checkbox" className="size-6 shrink-0 accent-brand" checked={i.done} disabled={!canEdit} onChange={() => tick.mutate(i)} /><span className="min-w-0 break-words">{i.name}</span>
            </label>
            {canEdit ? (
              <>
                <select aria-label={`Who packs ${i.name}`} value={i.assigneeId ?? ''} onChange={(e) => change.mutate({ method: 'PATCH', path: `/${i.id}`, body: { assigneeId: e.target.value || null } })} className="min-h-11 max-w-28 rounded-xl bg-card text-sm text-soft">
                  <option value="">Shared</option>{people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                </select>
                <button type="button" aria-label={`Delete ${i.name}`} onClick={() => change.mutate({ method: 'DELETE', path: `/${i.id}` })} className="grid size-11 place-items-center text-soft"><Trash2 size={17} aria-hidden /></button>
              </>
            ) : <span className="pr-4 text-sm text-soft">{people.find((p) => p.id === i.assigneeId)?.name}</span>}
          </li>
        ))}
      </ul>
    </div>
  );
}
