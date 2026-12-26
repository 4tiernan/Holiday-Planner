import { CloudOff, RefreshCw, TriangleAlert } from 'lucide-react';
import { useEffect, useState } from 'react';
import { discard, myQueue, useNet } from './net.ts';

const row = 'flex items-center gap-2 px-4 py-2 text-sm font-medium';

export function Banners() {
  const { online, cachedAt, queue } = useNet();
  const update = useUpdate();
  const mine = myQueue(queue);
  const waiting = mine.filter((q) => !q.error).length;
  return (
    <div role="status">
      {!online && (
        <p className={`${row} bg-warn-tint text-warn`}>
          <CloudOff size={16} className="shrink-0" aria-hidden />
          <span>Offline Mode — Showing Cached Trip{cachedAt && `, saved ${new Date(cachedAt).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}`}{waiting > 0 && `. ${waiting} change${waiting > 1 ? 's' : ''} will sync later`}</span>
        </p>
      )}
      {mine.filter((q) => q.error).map((q) => (
        <p key={q.id} className={`${row} bg-warn-tint text-warn`}>
          <TriangleAlert size={16} className="shrink-0" aria-hidden />
          <span className="flex-1">An offline {q.kind === 'expense' ? `expense (${String(q.body.description)})` : `${q.kind} change`} couldn't be saved: {q.error}</span>
          <button type="button" className="min-h-9 underline" onClick={() => void discard(q.id)}>Dismiss</button>
        </p>
      ))}
      {update && <NewVersion update={update} />}
    </div>
  );
}

const NewVersion = ({ update }: { update: () => void }) => (
  <p className={`${row} bg-tint`}>
    <RefreshCw size={16} className="shrink-0" aria-hidden /><span className="flex-1">A new version is ready.</span>
    <button type="button" className="min-h-9 font-semibold text-brand underline" onClick={update}>Reload</button>
  </p>
);

/** For the sign-in pages: switches to a new version by itself, unless that would lose something typed. */
export function UpdateWhenIdle() {
  const update = useUpdate();
  const ready = Boolean(update);
  useEffect(() => {
    if (ready && ![...document.querySelectorAll('input')].some((i) => i.value)) update?.();
    // Only when the new version turns up, not on every keystroke.
  }, [ready]);
  return update && <NewVersion update={update} />;
}

let waitingWorker: ServiceWorker | null = null;
const updateListeners = new Set<() => void>();

export function registerServiceWorker() {
  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return;
  void navigator.serviceWorker.register('/sw.js').then((reg) => {
    const check = (w: ServiceWorker | null) => {
      if (!w) return;
      const ready = () => {
        // With no controller this is the first install, not an update.
        if (w.state === 'installed' && navigator.serviceWorker.controller) {
          waitingWorker = w;
          updateListeners.forEach((fn) => fn());
        }
      };
      ready();
      w.addEventListener('statechange', ready);
    };
    check(reg.waiting);
    reg.addEventListener('updatefound', () => check(reg.installing));
    // Installed apps can stay open for days.
    setInterval(() => void reg.update().catch(() => {}), 3_600_000);
  }, () => {});
}

function useUpdate() {
  const [ready, setReady] = useState(Boolean(waitingWorker));
  useEffect(() => { const fn = () => setReady(true); updateListeners.add(fn); return () => void updateListeners.delete(fn); }, []);
  if (!ready) return null;
  return () => {
    navigator.serviceWorker.addEventListener('controllerchange', () => location.reload(), { once: true });
    waitingWorker?.postMessage('activate');
  };
}
