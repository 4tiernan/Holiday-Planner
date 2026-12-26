import { useQuery } from '@tanstack/react-query';
import { distanceKm, type Place, type Point } from '@hp/shared';
import { MapPin } from 'lucide-react';
import { useEffect, useState } from 'react';
import { api } from '../api.ts';
import { ErrorText, Input } from '../components/ui.tsx';

/** "-43.53, 172.63", as copied from most map apps. */
function coordinates(q: string): Place | null {
  const m = /^\s*(-?\d{1,2}(?:\.\d+)?)\s*[, ]\s*(-?\d{1,3}(?:\.\d+)?)\s*$/.exec(q);
  const [lat, lng] = [Number(m?.[1]), Number(m?.[2])];
  return m && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 ? { name: 'Pinned place', detail: `${lat}, ${lng}`, lat, lng } : null;
}

/** With `near`, the closest places to it come first. */
export function PlaceSearch({ onPick, near }: { onPick: (p: Place) => void; near?: Point | null }) {
  const [text, setText] = useState('');
  const [q, setQ] = useState('');
  useEffect(() => {
    const t = setTimeout(() => setQ(text.trim()), 400);
    return () => clearTimeout(t);
  }, [text]);
  const typed = coordinates(q);
  const search = useQuery({
    queryKey: ['geocode', q.toLowerCase(), near?.lat, near?.lng],
    enabled: q.length >= 3 && !typed,
    staleTime: Infinity,
    retry: false,
    queryFn: () => api<Place[]>('GET', `/geocode?q=${encodeURIComponent(q)}${near ? `&lat=${near.lat.toFixed(1)}&lng=${near.lng.toFixed(1)}` : ''}`),
  });
  const found = typed ? [typed] : q.length >= 3 ? search.data : undefined;
  const results = near && found ? found.toSorted((a, b) => distanceKm(near, a) - distanceKm(near, b)) : found;
  return (
    <div>
      <Input label="Find a place" type="search" value={text} autoFocus autoComplete="off" placeholder="Hotel, town, attraction or coordinates"
        onChange={(e) => setText(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && e.preventDefault()} />
      <div aria-live="polite">
        {search.isFetching && <p className="mt-2 text-sm text-soft">Searching…</p>}
        {search.isError && <div className="mt-2"><ErrorText error={search.error} /></div>}
        {results?.length === 0 && <p className="mt-2 text-sm text-soft">Nothing found. Try adding the town, or paste coordinates.</p>}
      </div>
      {results && results.length > 0 && (
        <ul className="mt-2 divide-y divide-line rounded-xl border border-line">
          {results.map((p, i) => (
            <li key={i}>
              <button type="button" onClick={() => { onPick(p); setText(''); setQ(''); }} className="flex min-h-11 w-full items-start gap-2 px-3 py-2 text-left">
                <MapPin size={16} className="mt-1 shrink-0 text-soft" aria-hidden />
                <span className="min-w-0"><span className="block font-medium">{p.name}</span><span className="block text-sm text-soft">{p.detail}</span></span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
