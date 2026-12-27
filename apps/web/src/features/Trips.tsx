import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { Trip } from '@hp/shared';
import { ChevronRight, Plus } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { ApiError, api } from '../api.ts';
import { Button, Card, ErrorText, Input, Loading, DateInput } from '../components/ui.tsx';
import { formatDate } from '../format.ts';
import { load } from '../offline/net.ts';
import { formValues } from './Auth.tsx';

export function Trips() {
  const trips = useQuery({ queryKey: ['trips'], queryFn: () => load<Trip[]>('/trips') });
  const [adding, setAdding] = useState(false);
  return (
    <div className="space-y-5">
      <header className="flex items-center justify-between gap-3">
        <h1 className="text-3xl font-bold">Your trips</h1>
        {!adding && <Button onClick={() => setAdding(true)}><Plus size={18} aria-hidden /> New trip</Button>}
      </header>
      {adding && <NewTrip onCancel={() => setAdding(false)} />}
      {trips.isPending && <Loading />}
      <ErrorText error={trips.error} />
      {trips.data?.length === 0 && !adding && (
        <p className="rounded-2xl border border-dashed border-line p-8 text-center text-soft">
          No trips yet. Start one here, or open an invite link from your family.
        </p>
      )}
      <ul className="space-y-3">
        {trips.data?.map((t) => (
          <li key={t.id}>
            <Link to={`/trips/${t.id}`} className="flex items-center gap-4 rounded-2xl border border-line bg-card p-4 transition hover:border-brand">
              <div className="min-w-0 flex-1">
                <p className="truncate text-lg font-semibold">{t.name}</p>
                <p className="text-sm text-soft">Starts {formatDate(t.startDate)}{t.role === 'viewer' && ' · View only'}</p>
              </div>
              <ChevronRight className="text-soft" aria-hidden />
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}

function NewTrip({ onCancel }: { onCancel: () => void }) {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [startDate, setStartDate] = useState('');
  const create = useMutation({
    mutationFn: (v: Record<string, string>) => api<Trip>('POST', '/trips', v),
    onSuccess: (t) => {
      void qc.invalidateQueries({ queryKey: ['trips'] });
      navigate(`/trips/${t.id}`);
    },
  });
  const f = create.error instanceof ApiError ? create.error.fields : {};
  return (
    <Card title="New trip">
      <form className="grid gap-4 sm:grid-cols-2" onSubmit={(e) => create.mutate({ ...formValues(e), startDate })}>
        <Input className="sm:col-span-2" label="Trip name" name="name" required maxLength={120} autoFocus placeholder="South Island road trip" error={f.name} />
        <DateInput label="First day" value={startDate} onChange={setStartDate} error={f.startDate} />
        <Input label="Number of days" name="days" type="number" inputMode="numeric" min={1} max={120} defaultValue={7} required hint="You can add or remove days later" error={f.days} />
        <Input className="sm:col-span-2" label="Trip currency" name="currency" defaultValue="AUD" required maxLength={3} hint="Costs are settled in this currency" error={f.currency} />
        <div className="flex flex-wrap items-center gap-3 sm:col-span-2">
          <Button type="submit" disabled={create.isPending}>Create trip</Button>
          <Button kind="plain" onClick={onCancel}>Cancel</Button>
          <ErrorText error={create.error} />
        </div>
      </form>
    </Card>
  );
}
