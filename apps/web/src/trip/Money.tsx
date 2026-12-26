import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  CATEGORIES, convert, estimateFuel, formatMoney, parseMoney, tally, toDecimal,
  type Category, type Expense, type Money, type Participant, type Stop, type Trip, type Vehicle,
} from '@hp/shared';
import { ArrowRight, Fuel, Plus, Trash2 } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { api } from '../api.ts';
import { Sheet } from '../components/Sheet.tsx';
import { Button, Card, ErrorText, Input, Loading, Select } from '../components/ui.tsx';
import { formatDate, formatKm } from '../format.ts';
import { act } from '../offline/net.ts';
import { useItinerary, useMoney, useParticipants, useTrip } from './data.ts';

const LABEL: Record<Category, string> = { stay: 'Accommodation', food: 'Food', transport: 'Transport', fuel: 'Fuel and charging', activities: 'Activities', shopping: 'Shopping', other: 'Other' };
const today = () => {
  const d = new Date();
  return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
};

function useMoneyChange() {
  const { trip } = useTrip();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ method, path, body }: { method: string; path: string; body?: unknown }) => api<Money>(method, `/trips/${trip.id}${path}`, body),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['trips', trip.id, 'expenses'] }),
  });
}

export function MoneyView() {
  const { trip, user, canEdit } = useTrip();
  const money = useMoney(trip.id);
  const people = useParticipants(trip.id).data;
  const stops = useItinerary(trip.id).data?.stops ?? [];
  const [open, setOpen] = useState<Expense | 'new'>();
  const change = useMoneyChange();
  const t = useMemo(
    () => (money.data && people && known(money.data, people) ? tally(people.map((p) => p.id), money.data.expenses, money.data.payments) : undefined),
    [money.data, people],
  );
  if (!money.data || !people || !t) return money.error ? <div className="p-6"><ErrorText error={money.error} /></div> : <Loading />;

  const name = (id: string) => people.find((p) => p.id === id)?.name ?? 'Someone';
  const cash = (n: number) => formatMoney(n, trip.currency);
  const me = people.find((p) => p.userId === user.id);
  const mine = me ? t.people[me.id]!.balance : 0;
  const dates = [...new Set(money.data.expenses.map((e) => e.date))];
  return (
    <div className="mx-auto max-w-3xl space-y-5 px-4 py-5">
      <header className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-3xl font-bold">{cash(t.total)}</h2>
          <p className="text-sm text-soft">Trip total{t.estimated > 0 && `, including ${cash(t.estimated)} of estimates`}</p>
          {mine !== 0 && <p className="mt-1 font-medium">{mine > 0 ? `You're owed ${cash(mine)}` : `You owe ${cash(-mine)}`}</p>}
        </div>
        {canEdit && <Button onClick={() => setOpen('new')}><Plus size={18} aria-hidden /> Add expense</Button>}
      </header>
      <ErrorText error={change.error} />

      {money.data.expenses.length > 0 && (
        <Card title="Who owes whom">
          {t.transfers.length === 0 ? <p className="text-sm text-soft">Everyone is square.</p> : (
            <ul className="divide-y divide-line">
              {t.transfers.map((x) => (
                <li key={x.fromId + x.toId} className="flex flex-wrap items-center gap-x-2 py-2">
                  <span className="font-medium">{name(x.fromId)}</span><ArrowRight size={16} className="text-soft" aria-label="owes" /><span className="flex-1 font-medium">{name(x.toId)}</span>
                  <span className="font-semibold tabular-nums">{cash(x.amount)}</span>
                  {canEdit && <Button kind="plain" disabled={change.isPending} onClick={() => confirm(`Record that ${name(x.fromId)} paid ${name(x.toId)} ${cash(x.amount)}?`) && change.mutate({ method: 'POST', path: '/payments', body: { ...x, date: today() } })}>Mark as paid</Button>}
                </li>
              ))}
            </ul>
          )}
          <table className="mt-4 w-full text-sm tabular-nums">
            <thead><tr className="text-left text-soft"><th className="py-1 font-medium">Person</th><th className="text-right font-medium">Paid</th><th className="text-right font-medium">Share of trip</th></tr></thead>
            <tbody>{people.map((p) => <tr key={p.id} className="border-t border-line"><td className="py-2">{p.name}</td><td className="text-right">{cash(t.people[p.id]!.paid)}</td><td className="text-right">{cash(t.people[p.id]!.share)}</td></tr>)}</tbody>
          </table>
          {t.estimated > 0 && <p className="mt-2 text-sm text-soft">Estimates count towards shares, but nobody owes them until they're paid.</p>}
          {!canEdit && <p className="mt-2 text-sm text-soft">Totals cover the expenses you can see.</p>}
          {money.data.payments.length > 0 && (
            <ul className="mt-3 border-t border-line pt-2 text-sm">
              {money.data.payments.map((p) => (
                <li key={p.id} className="flex items-center gap-2"><span className="flex-1">{name(p.fromId)} paid {name(p.toId)} {cash(p.amount)}, {formatDate(p.date, false)}</span>
                  {canEdit && <button type="button" aria-label="Delete this payment" className="grid size-11 place-items-center text-soft" onClick={() => confirm('Delete this payment?') && change.mutate({ method: 'DELETE', path: `/payments/${p.id}` })}><Trash2 size={16} aria-hidden /></button>}
                </li>
              ))}
            </ul>
          )}
        </Card>
      )}

      <FuelCard money={money.data} people={people} meId={me?.id} />

      {Object.keys(t.byCategory).length > 1 && (
        <Card title="By category">
          <dl className="space-y-1 text-sm">{Object.entries(t.byCategory).sort((a, b) => b[1] - a[1]).map(([c, n]) => <div key={c} className="flex justify-between"><dt>{LABEL[c as Category]}</dt><dd className="tabular-nums">{cash(n)}</dd></div>)}</dl>
        </Card>
      )}

      {money.data.expenses.length === 0 && <p className="rounded-2xl border border-dashed border-line p-8 text-center text-soft">No expenses yet. Add what people pay and this works out who owes whom.</p>}
      {dates.map((d) => (
        <Card key={d} title={formatDate(d)}><ExpenseList expenses={money.data.expenses.filter((e) => e.date === d)} name={name} stops={stops} trip={trip} onOpen={setOpen} /></Card>
      ))}
      {open && <ExpenseSheet key={open === 'new' ? 'new' : open.id} expense={open === 'new' ? undefined : open} people={people} stops={stops} meId={me?.id} onClose={() => setOpen(undefined)} />}
    </div>
  );
}

/** Lists refresh separately, so for a moment an expense can mention someone not loaded yet. */
const known = (m: Money, people: Participant[]) => {
  const ids = new Set(people.map((p) => p.id));
  return m.expenses.every((e) => ids.has(e.paidBy) && e.shares.every((s) => ids.has(s.participantId))) && m.payments.every((p) => ids.has(p.fromId) && ids.has(p.toId));
};

function ExpenseList({ expenses, name, stops, trip, onOpen }: { expenses: Expense[]; name: (id: string) => string; stops: Stop[]; trip: Trip; onOpen: (e: Expense) => void }) {
  return (
    <ul className="divide-y divide-line">
      {expenses.map((e) => {
        const stop = stops.find((s) => s.id === e.stopId);
        return (
          <li key={e.id}>
            <button type="button" disabled={e.pending} onClick={() => onOpen(e)} className="flex min-h-14 w-full items-center gap-3 py-2 text-left">
              <span className="min-w-0 flex-1">
                <span className="block font-medium break-words">{e.description}</span>
                <span className="block text-sm text-soft">{[e.estimate ? 'Estimate' : `Paid by ${name(e.paidBy)}`, LABEL[e.category], stop?.name, e.editorsOnly && 'Editors only', e.pending && 'Waiting to sync'].filter(Boolean).join(' · ')}</span>
              </span>
              <span className="text-right tabular-nums"><span className="block font-semibold">{formatMoney(e.homeAmount, trip.currency)}</span>{e.currency !== trip.currency && <span className="block text-sm text-soft">{e.currency} {toDecimal(e.amount, e.currency)}</span>}</span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

export function StopCosts({ stop }: { stop: Stop }) {
  const { trip, user, canEdit } = useTrip();
  const money = useMoney(trip.id);
  const people = useParticipants(trip.id).data ?? [];
  const [open, setOpen] = useState<Expense | 'new'>();
  const mine = money.data?.expenses.filter((e) => e.stopId === stop.id) ?? [];
  return (
    <div className="space-y-4">
      {canEdit && <Button onClick={() => setOpen('new')}><Plus size={18} aria-hidden /> Add expense</Button>}
      <ErrorText error={money.error} />
      {money.data && mine.length === 0 && <p className="text-sm text-soft">No costs for this stop yet.</p>}
      <ExpenseList expenses={mine} name={(id) => people.find((p) => p.id === id)?.name ?? 'Someone'} stops={[]} trip={trip} onOpen={setOpen} />
      {open && people.length > 0 && <ExpenseSheet expense={open === 'new' ? undefined : open} stopId={stop.id} people={people} stops={[stop]} meId={people.find((p) => p.userId === user.id)?.id} onClose={() => setOpen(undefined)} />}
    </div>
  );
}

const currencies = Intl.supportedValuesOf('currency');

function ExpenseSheet({ expense, stopId, people, stops, meId, onClose }: { expense?: Expense; stopId?: string; people: Participant[]; stops: Stop[]; meId?: string; onClose: () => void }) {
  const { trip, canEdit } = useTrip();
  const qc = useQueryClient();
  const [id] = useState(() => expense?.id ?? crypto.randomUUID());
  const [d, setD] = useState(() => ({
    description: expense?.description ?? '', category: expense?.category ?? ('food' as Category), amount: expense ? toDecimal(expense.amount, expense.currency) : '',
    currency: expense?.currency ?? trip.currency, rate: expense ? String(expense.rate) : '', paidBy: expense?.paidBy ?? meId ?? people[0]!.id,
    date: expense?.date ?? today(), stopId: expense?.stopId ?? stopId ?? '', splitMode: expense?.splitMode ?? ('even' as const),
    estimate: expense?.estimate ?? false, editorsOnly: expense?.editorsOnly ?? false,
  }));
  const [among, setAmong] = useState(() => new Set(expense ? expense.shares.map((s) => s.participantId) : people.map((p) => p.id)));
  const [custom, setCustom] = useState<Record<string, string>>(() => Object.fromEntries(expense?.shares.map((s) => [s.participantId, toDecimal(s.amount, expense.currency)]) ?? []));
  const [problem, setProblem] = useState('');
  const set = (patch: Partial<Record<keyof typeof d, unknown>>) => { setD((o) => ({ ...o, ...patch }) as typeof d); setProblem(''); };

  const foreign = d.currency !== trip.currency;
  const suggested = useQuery({
    queryKey: ['rate', d.currency, trip.currency, d.date], enabled: foreign && canEdit && /^\d{4}-/.test(d.date), staleTime: 3_600_000, retry: false,
    queryFn: () => api<{ rate: number | null }>('GET', `/rates?from=${d.currency}&to=${trip.currency}&date=${d.date}`),
  });
  const [typedRate, setTypedRate] = useState(Boolean(expense));
  useEffect(() => { if (!typedRate && foreign) setD((o) => ({ ...o, rate: suggested.data?.rate ? String(suggested.data.rate) : '' })); }, [suggested.data, typedRate, foreign]);

  const amount = parseMoney(d.amount, d.currency);
  const rate = foreign ? Number(d.rate) : 1;
  const customTotal = people.reduce((t, p) => t + (among.has(p.id) ? (parseMoney(custom[p.id] || '0', d.currency) ?? 0) : 0), 0);

  const save = useMutation({
    mutationFn: async () => {
      const shares = people.filter((p) => among.has(p.id)).map((p) => ({ participantId: p.id, amount: d.splitMode === 'custom' ? (parseMoney(custom[p.id] || '0', d.currency) ?? 0) : 0 }));
      const body = { ...d, amount, rate, stopId: d.stopId || null, shares: d.splitMode === 'custom' ? shares.filter((s) => s.amount > 0) : shares };
      if (expense) await api('PUT', `/trips/${trip.id}/expenses/${id}`, { ...body, version: expense.version });
      else await act({ tripId: trip.id, kind: 'expense', method: 'POST', path: `/trips/${trip.id}/expenses`, body: { id, ...body }, home: trip.currency });
    },
    onSuccess: async () => { await qc.invalidateQueries({ queryKey: ['trips', trip.id, 'expenses'] }); onClose(); },
  });
  const remove = useMoneyChange();
  const submit = () => {
    if (!amount) return setProblem(`Enter an amount in ${d.currency}`);
    if (!(rate > 0)) return setProblem('Enter the exchange rate');
    if (!among.size) return setProblem('Choose who shares this');
    if (d.splitMode === 'custom' && customTotal !== amount) return setProblem(`The split adds up to ${toDecimal(customTotal, d.currency)}, not ${toDecimal(amount, d.currency)}`);
    save.mutate();
  };
  const field = (label: string, child: React.ReactNode) => <div><span className="mb-1 block text-sm font-medium">{label}</span>{child}</div>;
  return (
    <Sheet title={expense ? expense.description : 'Add expense'} onClose={onClose}>
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); submit(); }}>
        <fieldset disabled={!canEdit} className="space-y-4">
          <div className="grid grid-cols-[1fr_7rem] items-end gap-3">
            <Input label="Amount" inputMode="decimal" required autoFocus={!expense} value={d.amount} placeholder="0.00" onChange={(e) => set({ amount: e.target.value })} />
            <Select label="Currency" value={d.currency} onChange={(e) => { setTypedRate(false); set({ currency: e.target.value, rate: '' }); }}>
              <option>{trip.currency}</option>{currencies.filter((c) => c !== trip.currency).map((c) => <option key={c}>{c}</option>)}
            </Select>
          </div>
          {foreign && (
            <Input label={`1 ${d.currency} in ${trip.currency}`} inputMode="decimal" required value={d.rate}
              hint={amount && rate > 0 ? `${formatMoney(convert(amount, d.currency, trip.currency, rate), trip.currency)}. ${typedRate ? '' : 'Suggested from European Central Bank rates. Change it if your card charged something else'}` : suggested.isFetching ? 'Looking up the rate…' : 'No suggested rate for this currency. Enter it yourself'}
              onChange={(e) => { setTypedRate(true); set({ rate: e.target.value.replace(',', '.') }); }} />
          )}
          <Input label="What for" required maxLength={160} value={d.description} placeholder="Dinner in Tekapo" onChange={(e) => set({ description: e.target.value })} />
          <div className="grid grid-cols-2 gap-3">
            {field('Paid by', <Select label="Paid by" className="w-full" value={d.paidBy} onChange={(e) => set({ paidBy: e.target.value })}>{people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</Select>)}
            <Input label="Date" type="date" required value={d.date} onChange={(e) => set({ date: e.target.value })} />
            {field('Category', <Select label="Category" className="w-full" value={d.category} onChange={(e) => set({ category: e.target.value })}>{CATEGORIES.map((c) => <option key={c} value={c}>{LABEL[c]}</option>)}</Select>)}
            {field('Stop', <Select label="Stop" className="w-full" value={d.stopId} onChange={(e) => set({ stopId: e.target.value })}><option value="">None</option>{stops.map((s) => <option key={s.id} value={s.id}>Day {s.number}: {s.name}</option>)}</Select>)}
          </div>
          <fieldset>
            <legend className="mb-1 flex w-full items-center text-sm font-medium">Split between</legend>
            <label className="flex min-h-11 items-center gap-3 text-sm"><input type="checkbox" className="size-5 accent-brand" checked={d.splitMode === 'custom'} onChange={(e) => set({ splitMode: e.target.checked ? 'custom' : 'even' })} /> Enter different amounts</label>
            {people.map((p) => (
              <div key={p.id} className="flex min-h-12 items-center gap-3 border-t border-line">
                <label className="flex min-h-11 flex-1 items-center gap-3"><input type="checkbox" className="size-5 accent-brand" checked={among.has(p.id)} onChange={(e) => { const n = new Set(among); if (e.target.checked) n.add(p.id); else n.delete(p.id); setAmong(n); setProblem(''); }} /> {p.name}</label>
                {d.splitMode === 'custom' && among.has(p.id) && <input inputMode="decimal" aria-label={`${p.name}'s share`} value={custom[p.id] ?? ''} placeholder="0.00" onChange={(e) => { setCustom({ ...custom, [p.id]: e.target.value }); setProblem(''); }} className="min-h-10 w-28 rounded-xl border border-line bg-bg px-3 text-right" />}
              </div>
            ))}
          </fieldset>
          <div>
            <label className="flex min-h-11 items-center gap-3 text-sm"><input type="checkbox" className="size-5 accent-brand" checked={d.estimate} onChange={(e) => set({ estimate: e.target.checked })} /> This is an estimate, not paid yet</label>
            <label className="flex min-h-11 items-center gap-3 text-sm"><input type="checkbox" className="size-5 accent-brand" checked={d.editorsOnly} onChange={(e) => set({ editorsOnly: e.target.checked })} /> Hide from people who can only view</label>
          </div>
        </fieldset>
        {problem && <p role="alert" className="text-sm font-medium text-danger">{problem}</p>}
        <ErrorText error={save.error ?? remove.error} />
        {canEdit && (
          <div className="flex justify-between gap-2">
            <Button type="submit" disabled={save.isPending}>Save</Button>
            {expense && <Button kind="danger" disabled={remove.isPending} onClick={() => confirm(`Delete ${expense.description}?`) && remove.mutate({ method: 'DELETE', path: `/expenses/${id}` }, { onSuccess: onClose })}><Trash2 size={17} aria-hidden /> Delete</Button>}
          </div>
        )}
      </form>
    </Sheet>
  );
}

const ESTIMATE_NAMES = { fuel: 'Estimated fuel', ev: 'Estimated charging' };

function FuelCard({ money, people, meId }: { money: Money; people: Participant[]; meId?: string }) {
  const { trip, canEdit } = useTrip();
  const itinerary = useItinerary(trip.id).data;
  const change = useMoneyChange();
  const [editing, setEditing] = useState(false);
  const routeKm = itinerary?.legs.filter((l) => l.mode === 'drive').reduce((t, l) => t + l.distanceKm, 0) ?? 0;
  const v = money.vehicle;
  const f = v && estimateFuel(v, routeKm, trip.currency);
  const logged = money.expenses.find((e) => e.category === 'fuel' && e.estimate && !e.pending);
  const paid = money.expenses.filter((e) => e.category === 'fuel' && !e.estimate).reduce((t, e) => t + e.homeAmount, 0);
  const log = () => {
    if (!v || !f) return;
    const base = logged ?? { rate: 1, paidBy: meId ?? people[0]!.id, date: trip.startDate, stopId: null, splitMode: 'even' as const, shares: people.map((p) => ({ participantId: p.id, amount: 0 })), editorsOnly: false };
    const body = {
      description: logged && !Object.values(ESTIMATE_NAMES).includes(logged.description) ? logged.description : ESTIMATE_NAMES[v.kind], category: 'fuel', amount: f.cost, currency: trip.currency, rate: 1, paidBy: base.paidBy, date: base.date,
      stopId: base.stopId, splitMode: 'even', shares: base.shares, estimate: true, editorsOnly: base.editorsOnly,
    };
    change.mutate(logged ? { method: 'PUT', path: `/expenses/${logged.id}`, body: { ...body, version: logged.version } } : { method: 'POST', path: '/expenses', body: { ...body, id: crypto.randomUUID() } });
  };
  if (!v && !canEdit) return null;
  return (
    <Card title="Fuel and charging">
      {!v || !f ? <p className="mb-3 text-sm text-soft">Enter your car's details to estimate the cost of {formatKm(routeKm)} of driving.</p> : (
        <>
          <p className="text-2xl font-bold">{formatMoney(f.cost, trip.currency)}</p>
          <p className="mb-3 text-sm text-soft">{formatKm(f.km)}{v.bufferPct > 0 && ` including ${v.bufferPct}% extra`}, about {Math.round(f.units)} {v.kind === 'ev' ? 'kWh' : 'litres'} at {trip.currency} {f.price.toFixed(2)} each</p>
        </>
      )}
      {paid > 0 && <p className="mb-3 text-sm">Paid so far: <b>{formatMoney(paid, trip.currency)}</b>{f && ' (the estimate covers the whole trip)'}</p>}
      {canEdit && (
        <div className="flex flex-wrap gap-2">
          {f && (logged || !paid) && f.cost > 0 && logged?.amount !== f.cost && <Button disabled={change.isPending} onClick={log}><Fuel size={18} aria-hidden /> {logged ? 'Update the estimate in expenses' : 'Add to expenses'}</Button>}
          {f && logged?.amount === f.cost && <span className="self-center text-sm text-brand">In your expenses. Open it there to enter the real cost.</span>}
          <Button kind="plain" onClick={() => setEditing(true)}>{v ? 'Edit car' : 'Add car'}</Button>
        </div>
      )}
      <ErrorText error={change.error} />
      {editing && <VehicleSheet vehicle={v} onClose={() => setEditing(false)} />}
    </Card>
  );
}

function VehicleSheet({ vehicle, onClose }: { vehicle: Vehicle | null; onClose: () => void }) {
  const { trip } = useTrip();
  const [v, setV] = useState(() => {
    const x = vehicle ?? { kind: 'fuel' as const, consumption: 8, price: 0, publicPrice: 0, publicPct: 100, bufferPct: 10 };
    return { kind: x.kind, consumption: String(x.consumption), price: x.price ? String(x.price) : '', publicPrice: x.publicPrice ? String(x.publicPrice) : '', publicPct: String(x.publicPct), bufferPct: String(x.bufferPct) };
  });
  const save = useMoneyChange();
  const num = (label: string, key: 'consumption' | 'price' | 'publicPrice' | 'publicPct' | 'bufferPct', hint?: string, max?: number) =>
    <Input label={label} type="number" min={0} max={max} step="any" inputMode="decimal" required value={v[key]} hint={hint} onChange={(e) => setV({ ...v, [key]: e.target.value })} />;
  return (
    <Sheet title="Your car" onClose={onClose}>
      <form className="space-y-4" onSubmit={(e) => {
        e.preventDefault();
        const n = Object.fromEntries((['consumption', 'price', 'publicPrice', 'publicPct', 'bufferPct'] as const).map((k) => [k, Number(v[k] || 0)]));
        save.mutate({ method: 'PUT', path: '/vehicle', body: { kind: v.kind, ...n } }, { onSuccess: onClose });
      }}>
        <div className="grid grid-cols-2 gap-2">
          {(['fuel', 'ev'] as const).map((k) => (
            <label key={k} className={`grid min-h-11 cursor-pointer place-items-center rounded-xl border text-sm font-semibold has-focus-visible:outline-2 ${v.kind === k ? 'border-brand bg-tint' : 'border-line'}`}>
              <input type="radio" name="kind" className="sr-only" checked={v.kind === k} onChange={() => setV({ ...v, kind: k, consumption: k === 'ev' ? '18' : '8' })} />{k === 'ev' ? 'Electric' : 'Petrol or diesel'}
            </label>
          ))}
        </div>
        {num(v.kind === 'ev' ? 'kWh per 100 km' : 'Litres per 100 km', 'consumption', undefined, 200)}
        {v.kind === 'fuel' ? num(`Price per litre (${trip.currency})`, 'price') : (
          <>
            <div className="grid grid-cols-2 gap-3">{num(`Home price per kWh (${trip.currency})`, 'price')}{num(`Public price per kWh (${trip.currency})`, 'publicPrice')}</div>
            {num('Charging done at public chargers (%)', 'publicPct', undefined, 100)}
          </>
        )}
        {num('Extra driving (%)', 'bufferPct', 'For detours and getting around town', 200)}
        <ErrorText error={save.error} />
        <Button type="submit" disabled={save.isPending}>Save</Button>
      </form>
    </Sheet>
  );
}
