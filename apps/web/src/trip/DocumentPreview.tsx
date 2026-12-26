import type { TripDocument } from '@hp/shared';
import { Download } from 'lucide-react';
import { GlobalWorkerOptions, getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';
import { useEffect, useRef, useState } from 'react';
import { Sheet } from '../components/Sheet.tsx';
import { ErrorText, Loading } from '../components/ui.tsx';
import { useTrip } from './data.ts';

GlobalWorkerOptions.workerSrc = workerUrl;
const MAX_PAGES = 40;

/** Draws the file itself instead of framing it, so the file can never run anything or load other pages. */
export default function DocumentPreview({ document: doc, onClose }: { document: TripDocument; onClose: () => void }) {
  const { trip } = useTrip();
  const href = `/api/trips/${trip.id}/documents/${doc.id}/content`;
  const [blob, setBlob] = useState<Blob>();
  const [error, setError] = useState<Error>();
  useEffect(() => {
    const abort = new AbortController();
    fetch(href, { signal: abort.signal })
      .then((r) => { if (!r.ok) throw new Error("This document isn't available any more"); return r.blob(); })
      .then(setBlob)
      .catch((e: Error) => !abort.signal.aborted && setError(e));
    return () => abort.abort();
  }, [href]);
  return (
    <Sheet title={doc.name} onClose={onClose} wide>
      <a href={href} className="mb-4 inline-flex min-h-11 items-center gap-2 font-semibold text-brand underline"><Download size={18} aria-hidden /> Download</a>
      <ErrorText error={error} />
      {!blob ? !error && <Loading /> : doc.mime === 'application/pdf' ? <Pdf blob={blob} onError={setError} /> : doc.mime === 'text/plain' ? <Text blob={blob} /> : <Picture blob={blob} name={doc.name} />}
    </Sheet>
  );
}

function Text({ blob }: { blob: Blob }) {
  const [text, setText] = useState('');
  useEffect(() => void blob.text().then(setText), [blob]);
  return <pre className="font-sans text-sm break-words whitespace-pre-wrap">{text}</pre>;
}

function Picture({ blob, name }: { blob: Blob; name: string }) {
  const [src, setSrc] = useState<string>();
  useEffect(() => {
    const url = URL.createObjectURL(blob);
    setSrc(url);
    return () => URL.revokeObjectURL(url);
  }, [blob]);
  return src ? <img src={src} alt={name} className="mx-auto rounded-lg" /> : null;
}

function Pdf({ blob, onError }: { blob: Blob; onError: (e: Error) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<{ pages: number; done: boolean }>();
  useEffect(() => {
    let stopped = false;
    let task: ReturnType<typeof getDocument> | undefined;
    const el = box.current!;
    el.replaceChildren();
    void (async () => {
      task = getDocument({ data: await blob.arrayBuffer(), cMapUrl: '/pdfjs/cmaps/', standardFontDataUrl: '/pdfjs/standard_fonts/', wasmUrl: '/pdfjs/wasm/' });
      const pdf = await task.promise;
      setState({ pages: pdf.numPages, done: false });
      for (let n = 1; n <= Math.min(pdf.numPages, MAX_PAGES) && !stopped; n++) {
        const page = await pdf.getPage(n);
        const natural = page.getViewport({ scale: 1 });
        const viewport = page.getViewport({ scale: (Math.min(el.clientWidth, 1000) / natural.width) * Math.min(devicePixelRatio, 2) });
        const canvas = window.document.createElement('canvas');
        canvas.width = viewport.width;
        canvas.height = viewport.height;
        canvas.className = 'w-full rounded-lg border border-line bg-white';
        canvas.setAttribute('role', 'img');
        canvas.setAttribute('aria-label', `Page ${n}`);
        await page.render({ canvas, viewport }).promise;
        if (!stopped) el.append(canvas);
      }
      if (!stopped) setState({ pages: pdf.numPages, done: true });
    })().catch((e: Error) => {
      if (!stopped) onError(new Error(e.name === 'PasswordException' ? 'This PDF needs a password. Download it to open it' : "This PDF can't be previewed. Try downloading it"));
    });
    return () => { stopped = true; void task?.destroy(); };
  }, [blob, onError]);
  return (
    <>
      <div ref={box} className="space-y-3" />
      {state && !state.done && <Loading />}
      {state && state.pages > MAX_PAGES && <p className="mt-3 text-sm text-soft">Showing the first {MAX_PAGES} of {state.pages} pages. Download it to see the rest.</p>}
    </>
  );
}
