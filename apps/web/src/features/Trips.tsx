import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { Trip } from '@hp/shared';
import { ChevronRight, Plus } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { ApiError, api } from '../api.ts';
import { Button, Card, ErrorText, Input, Loading } from '../components/ui.tsx';
import { formValues } from './Auth.tsx';

/** Plain calendar date: formatted in UTC so the viewer's timezone cannot shift the day. */
export const formatDate = (d: string) =>
  new Date(`${d}T00:00:00Z`).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

export function Trips() {
  const trips = useQuery({ queryKey: ['trips'], queryFn: () => api<Trip[]>('GET', '/trips') });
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
      <form className="grid gap-4 sm:grid-cols-2" onSubmit={(e) => create.mutate(formValues(e))}>
        <Input className="sm:col-span-2" label="Trip name" name="name" required maxLength={120} autoFocus placeholder="South Island road trip" error={f.name} />
        <Input label="First day" name="startDate" type="date" required error={f.startDate} />
        <Input label="Trip currency" name="currency" defaultValue="AUD" required maxLength={3} hint="Costs are settled in this currency" error={f.currency} />
        <div className="flex flex-wrap items-center gap-3 sm:col-span-2">
          <Button type="submit" disabled={create.isPending}>Create trip</Button>
          <Button kind="plain" onClick={onCancel}>Cancel</Button>
          <ErrorText error={create.error} />
        </div>
      </form>
    </Card>
  );
}
