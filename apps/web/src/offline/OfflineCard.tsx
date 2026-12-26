import { useMutation } from '@tanstack/react-query';
import { CloudDownload } from 'lucide-react';
import { useState } from 'react';
import { Button, Card, ErrorText } from '../components/ui.tsx';
import { formatSize } from '../format.ts';
import { saveTrip, useSavedTrip } from './files.tsx';
import { useNet } from './net.ts';

export function OfflineCard({ tripId }: { tripId: string }) {
  const { online } = useNet();
  const saved = useSavedTrip(tripId);
  const [progress, setProgress] = useState<[number, number]>();
  const save = useMutation({ mutationFn: () => saveTrip(tripId, (done, total) => setProgress([done, total])), onSettled: () => setProgress(undefined) });
  return (
    <Card title="Offline use">
      <p className="mb-3 text-sm text-soft">
        {saved
          ? `Saved on this device ${new Date(saved.at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}: ${saved.files} files, ${formatSize(saved.bytes)}. New documents are added when you open the trip online.`
          : 'Save the plan, bookings, documents and small photos on this device, so everything opens without signal. Install the app to your home screen first, then do this inside it.'}
      </p>
      <Button disabled={!online || save.isPending} onClick={() => save.mutate()}><CloudDownload size={18} aria-hidden /> {saved ? 'Update offline copy' : 'Cache for Offline Use'}</Button>
      {progress && <p role="status" className="mt-2 text-sm">Saving {progress[0]} of {progress[1]} files…</p>}
      <p className="mt-3 text-sm text-soft">Offline, the map background only covers areas you've already looked at.</p>
      <ErrorText error={save.error} />
    </Card>
  );
}
