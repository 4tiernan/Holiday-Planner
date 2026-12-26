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
  const nameOf = (id: string | null) => people.find((p) => p.id === id)?.name;
  // Someone's list is their own things plus the shared ones they are bringing.
  const shown = list.data.filter((i) => who === 'all' || (who === 'shared' ? i.shared : i.assigneeId === who));
  const groups = [
    { title: 'Shared items', hint: 'One for the whole group', items: shown.filter((i) => i.shared) },
    { title: "People's own items", hint: '', items: shown.filter((i) => !i.shared) },
  ].filter((g) => g.items.length);
  // In the menu: "shared:" plus who brings it, or "own:" plus whose it is.
  const assign = (value: string) => { const [kind, id] = value.split(':'); return { shared: kind === 'shared', assigneeId: id || null }; };
  const done = shown.filter((i) => i.done).length;
  return (
    <div className="mx-auto max-w-3xl space-y-4 px-4 py-5">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div><h2 className="text-2xl font-bold">Packing list</h2><p className="text-sm text-soft">{done} of {shown.length} packed</p></div>
        <Select label="Show items for" value={who} onChange={(e) => setWho(e.target.value)}>
          <option value="all">Everything</option><option value="shared">Shared items</option>{people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </Select>
      </header>
      {canEdit && (
        <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); if (name.trim()) change.mutate({ method: 'POST', body: { name, ...assign(who === 'all' || who === 'shared' ? 'shared:' : `own:${who}`) } }, { onSuccess: () => setName('') }); }}>
          <input aria-label="Add an item" value={name} maxLength={120} placeholder="Add an item" onChange={(e) => setName(e.target.value)} className="min-h-11 min-w-0 flex-1 rounded-xl border border-line bg-card px-3 text-base" />
          <Button type="submit" disabled={change.isPending}>Add</Button>
        </form>
      )}
      <ErrorText error={change.error ?? tick.error} />
      {shown.length === 0 && <p className="rounded-2xl border border-dashed border-line p-8 text-center text-soft">Nothing here yet.</p>}
      {groups.map((g) => (
        <section key={g.title}>
          <h3 className="mb-2 font-semibold">{g.title}{g.hint && <span className="text-sm font-normal text-soft"> · {g.hint}</span>}</h3>
          <ul className="divide-y divide-line rounded-2xl border border-line bg-card">
            {[...g.items].sort((a, b) => Number(a.done) - Number(b.done)).map((i) => (
              <li key={i.id} className="flex flex-wrap items-center gap-x-2 pl-4">
                <label className={`flex min-h-12 min-w-0 grow basis-36 items-center gap-3 ${i.done ? 'text-soft line-through' : ''}`}>
                  <input type="checkbox" className="size-6 shrink-0 accent-brand" checked={i.done} disabled={!canEdit} onChange={() => tick.mutate(i)} /><span className="min-w-0 break-words">{i.name}</span>
                </label>
                {canEdit ? (
                  // Goes on a line of its own when a long name needs the room.
                  <div className="ml-auto flex min-w-0 max-w-full items-center gap-2">
                    <select aria-label={i.shared ? `Who brings ${i.name}` : `Whose ${i.name}`} value={`${i.shared ? 'shared' : 'own'}:${i.assigneeId ?? ''}`} onChange={(e) => change.mutate({ method: 'PATCH', path: `/${i.id}`, body: assign(e.target.value) })}
                      className={`min-h-11 min-w-0 rounded-xl bg-card text-sm ${i.assigneeId ? 'text-ink' : 'text-soft'}`}>
                      <optgroup label="Shared, brought by">
                        <option value="shared:">Who brings it?</option>{people.map((p) => <option key={p.id} value={`shared:${p.id}`}>{p.name} brings it</option>)}
                      </optgroup>
                      <optgroup label="Someone's own">{people.map((p) => <option key={p.id} value={`own:${p.id}`}>{p.name}'s own</option>)}</optgroup>
                    </select>
                    <button type="button" aria-label={`Delete ${i.name}`} onClick={() => change.mutate({ method: 'DELETE', path: `/${i.id}` })} className="grid size-11 place-items-center text-soft"><Trash2 size={17} aria-hidden /></button>
                  </div>
                ) : <span className="shrink-0 pr-4 text-sm text-soft">{i.assigneeId ? (i.shared ? `${nameOf(i.assigneeId)} brings it` : `${nameOf(i.assigneeId)}'s own`) : 'Nobody yet'}</span>}
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
