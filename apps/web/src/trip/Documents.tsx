import { useMutation, useQueryClient } from '@tanstack/react-query';
import { MAX_DOCUMENT_BYTES, type TripDocument } from '@hp/shared';
import { CloudDownload, Download, FileText, Image as ImageIcon, Lock, Trash2, Upload } from 'lucide-react';
import { Suspense, lazy, useState } from 'react';
import { api, upload } from '../api.ts';
import { Card, ErrorText, Loading } from '../components/ui.tsx';
import { formatSize } from '../format.ts';
import { documentPath, toggleSaved, useSavedFiles } from '../offline/files.tsx';
import { useDocuments, useItinerary, useTrip } from './data.ts';

const DocumentPreview = lazy(() => import('./DocumentPreview.tsx'));

function useRefresh() {
  const { trip } = useTrip();
  const qc = useQueryClient();
  return () => qc.invalidateQueries({ queryKey: ['trips', trip.id] });
}

export function DocumentsView() {
  const { trip, canEdit } = useTrip();
  const docs = useDocuments(trip.id);
  const stops = useItinerary(trip.id).data?.stops ?? [];
  const groups = [
    { id: null, name: 'Whole trip', docs: docs.data?.filter((d) => !d.stopId) ?? [] },
    ...stops.map((s) => ({ id: s.id, name: `Day ${s.number}: ${s.name}`, docs: docs.data?.filter((d) => d.stopId === s.id) ?? [] })),
  ].filter((g) => g.docs.length);
  return (
    <div className="mx-auto max-w-3xl space-y-5 px-4 py-5">
      <h2 className="text-2xl font-bold">Documents</h2>
      {canEdit && <UploadDocuments />}
      {docs.isPending && <Loading />}
      <ErrorText error={docs.error} />
      {docs.data?.length === 0 && <p className="rounded-2xl border border-dashed border-line p-8 text-center text-soft">Keep boarding passes, vouchers, permits and insurance here. To attach one to a stop, open that stop.</p>}
      {groups.map((g) => <Card key={g.id ?? 'trip'} title={g.name}><DocumentList documents={g.docs} /></Card>)}
    </div>
  );
}

export function UploadDocuments({ stopId }: { stopId?: string }) {
  const { trip } = useTrip();
  const refresh = useRefresh();
  const [editorsOnly, setEditorsOnly] = useState(false);
  const send = useMutation({
    mutationFn: async (files: File[]) => {
      const failed: string[] = [];
      for (const f of files)
        try {
          if (f.size > MAX_DOCUMENT_BYTES) throw new Error('Documents can be up to 15 MB');
          const q = new URLSearchParams({ name: f.name, editorsOnly: String(editorsOnly), ...(stopId && { stopId }) });
          await upload<TripDocument>('POST', `/trips/${trip.id}/documents?${q}`, f);
        } catch (e) {
          failed.push(`${f.name}: ${(e as Error).message}`);
        }
      if (failed.length) throw new Error(failed.join('. '));
    },
    onSettled: refresh,
  });
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <label className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-xl bg-brand px-4 font-semibold text-brand-ink has-focus-visible:outline-2">
          <Upload size={18} aria-hidden /> Upload documents
          <input type="file" multiple disabled={send.isPending} accept=".pdf,.png,.jpg,.jpeg,.webp,.txt" className="sr-only" onChange={(e) => { const f = [...(e.target.files ?? [])]; if (f.length) send.mutate(f); e.target.value = ''; }} />
        </label>
        <label className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" checked={editorsOnly} onChange={(e) => setEditorsOnly(e.target.checked)} className="size-5 accent-brand" /> Hide from people who can only view</label>
      </div>
      <p className="text-sm text-soft">PDF, JPEG, PNG, WebP or TXT, up to 15 MB each.</p>
      {send.isPending && <p role="status" className="text-sm">Uploading…</p>}
      <ErrorText error={send.error} />
    </div>
  );
}

export function DocumentList({ documents, readOnly = false }: { documents: TripDocument[]; readOnly?: boolean }) {
  const { trip, canEdit } = useTrip();
  const refresh = useRefresh();
  const [preview, setPreview] = useState<TripDocument>();
  const act = useMutation({
    mutationFn: ({ method, id, body }: { method: string; id: string; body?: unknown }) => api<unknown>(method, `/trips/${trip.id}/documents/${id}`, body),
    onSuccess: refresh,
  });
  const saved = useSavedFiles(`/trips/${trip.id}/documents/`);
  const keep = useMutation({ mutationFn: (path: string) => toggleSaved(path, saved.has(path)) });
  const icon = 'grid size-11 place-items-center rounded-full';
  return (
    <>
      <ul className="divide-y divide-line">
        {documents.map((d) => (
          <li key={d.id} className="flex items-center gap-1 py-1">
            <button type="button" aria-label={`Preview ${d.name}`} onClick={() => setPreview(d)} className="flex min-h-11 min-w-0 flex-1 items-center gap-3 text-left">
              {d.mime.startsWith('image/') ? <ImageIcon size={20} className="shrink-0 text-soft" aria-hidden /> : <FileText size={20} className="shrink-0 text-soft" aria-hidden />}
              <span className="min-w-0"><span className="block truncate font-medium">{d.name}</span><span className="block text-sm text-soft">{formatSize(d.size)}{d.editorsOnly && ' · Editors only'}</span></span>
            </button>
            <button type="button" aria-pressed={saved.has(documentPath(trip.id, d.id))} aria-label={`Keep ${d.name} on this device`} title={saved.has(documentPath(trip.id, d.id)) ? 'Saved on this device for offline use' : 'Save on this device for offline use'}
              onClick={() => keep.mutate(documentPath(trip.id, d.id))} className={`${icon} ${saved.has(documentPath(trip.id, d.id)) ? 'bg-tint text-brand' : 'text-soft'}`}><CloudDownload size={18} aria-hidden /></button>
            <a aria-label={`Download ${d.name}`} href={`/api/trips/${trip.id}/documents/${d.id}/content`} className={`${icon} max-sm:hidden`}><Download size={18} aria-hidden /></a>
            {canEdit && !readOnly && (
              <>
                <button type="button" aria-pressed={d.editorsOnly} aria-label={`Editors only: ${d.name}`} title={d.editorsOnly ? 'Hidden from viewers' : 'Visible to viewers'} onClick={() => act.mutate({ method: 'PATCH', id: d.id, body: { editorsOnly: !d.editorsOnly } })} className={`${icon} ${d.editorsOnly ? 'bg-tint text-brand' : 'text-soft'}`}><Lock size={18} aria-hidden /></button>
                <button type="button" aria-label={`Delete ${d.name}`} onClick={() => confirm(`Delete ${d.name}?`) && act.mutate({ method: 'DELETE', id: d.id })} className={`${icon} text-danger`}><Trash2 size={18} aria-hidden /></button>
              </>
            )}
          </li>
        ))}
      </ul>
      <ErrorText error={act.error ?? keep.error} />
      {preview && <Suspense fallback={null}><DocumentPreview document={preview} onClose={() => setPreview(undefined)} /></Suspense>}
    </>
  );
}
