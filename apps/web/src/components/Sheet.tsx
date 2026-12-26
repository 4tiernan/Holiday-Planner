import { X } from 'lucide-react';
import { useEffect, useRef, type ReactNode } from 'react';

/** A modal that slides up on phones and sits in the middle on larger screens. */
export function Sheet({ title, onClose, wide, children }: { title: string; onClose: () => void; wide?: boolean; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current!;
    if (!d.open) d.showModal();
    // Fields with autoFocus were created while the dialog was still closed, so they could not take focus then.
    d.querySelector<HTMLElement>('[data-autofocus]')?.focus();
    return () => d.close();
  }, []);
  return (
    <dialog
      ref={ref}
      aria-label={title}
      onCancel={(e) => { if (e.target === ref.current) { e.preventDefault(); onClose(); } }}
      onMouseDown={(e) => e.target === ref.current && onClose()}
      className={`mx-auto mt-auto mb-0 max-h-[92dvh] w-full max-w-none overflow-hidden rounded-t-3xl bg-card p-0 text-ink backdrop:bg-black/50 sm:my-auto sm:rounded-3xl ${wide ? 'sm:max-w-4xl' : 'sm:max-w-xl'}`}
    >
      <div className="flex max-h-[92dvh] flex-col">
        <header className="flex items-center gap-3 border-b border-line py-2 pr-2 pl-5">
          <h2 className="min-w-0 flex-1 truncate text-lg font-semibold">{title}</h2>
          <button type="button" aria-label="Close" onClick={onClose} className="grid size-11 place-items-center rounded-full"><X size={20} aria-hidden /></button>
        </header>
        <div className="overflow-y-auto overscroll-contain p-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))]">{children}</div>
      </div>
    </dialog>
  );
}
