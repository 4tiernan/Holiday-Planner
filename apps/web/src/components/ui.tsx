import type { ButtonHTMLAttributes, InputHTMLAttributes, ReactNode, SelectHTMLAttributes } from 'react';
import { useId } from 'react';

const field = 'w-full min-h-11 rounded-xl border border-line bg-bg px-3 py-2 text-base text-ink placeholder:text-soft';

export function Button({ kind = 'primary', className = '', ...p }: ButtonHTMLAttributes<HTMLButtonElement> & { kind?: 'primary' | 'plain' | 'danger' }) {
  const look = {
    primary: 'bg-brand text-brand-ink',
    plain: 'border border-line bg-card text-ink',
    danger: 'border border-line bg-card text-danger',
  }[kind];
  return (
    <button
      type="button"
      {...p}
      className={`inline-flex min-h-11 shrink-0 items-center justify-center gap-2 rounded-xl px-4 font-semibold transition hover:brightness-95 disabled:opacity-50 ${look} ${className}`}
    />
  );
}

export function Input({ label, hint, error, className = '', ...p }: InputHTMLAttributes<HTMLInputElement> & { label: string; hint?: string; error?: string }) {
  const id = useId();
  return (
    <div className={className}>
      <label htmlFor={id} className="mb-1 block text-sm font-medium">{label}</label>
      <input id={id} aria-invalid={Boolean(error)} aria-describedby={hint || error ? `${id}-d` : undefined} data-autofocus={p.autoFocus || undefined} {...p} className={field} />
      {(error || hint) && <p id={`${id}-d`} className={`mt-1 text-sm ${error ? 'text-danger' : 'text-soft'}`}>{error ?? hint}</p>}
    </div>
  );
}

export function Select({ label, className = '', ...p }: SelectHTMLAttributes<HTMLSelectElement> & { label: string }) {
  return <select aria-label={label} {...p} className={`min-h-11 rounded-xl border border-line bg-bg px-3 text-base ${className}`} />;
}

export function TextArea({ label, value, onChange, readOnly }: { label: string; value: string; onChange: (v: string) => void; readOnly?: boolean }) {
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className="mb-1 block text-sm font-medium">{label}</label>
      <textarea id={id} rows={4} maxLength={10_000} value={value} readOnly={readOnly} onChange={(e) => onChange(e.target.value)} className={field} />
    </div>
  );
}

export const Card = ({ title, children }: { title?: string; children: ReactNode }) => (
  <section className="rounded-2xl border border-line bg-card p-4 sm:p-5">
    {title && <h2 className="mb-3 text-lg font-semibold">{title}</h2>}
    {children}
  </section>
);

export const ErrorText = ({ error }: { error: unknown }) =>
  error ? <p role="alert" className="text-sm font-medium text-danger">{(error as Error).message}</p> : null;

export const Loading = () => <p className="p-8 text-center text-soft" role="status">Loading…</p>;

/** Navigation tab: bottom bar on phones, pills on larger screens. */
export const tab = ({ isActive }: { isActive: boolean }) =>
  `flex min-h-14 flex-1 flex-col items-center justify-center gap-0.5 text-xs font-medium sm:min-h-11 sm:flex-none sm:flex-row sm:gap-2 sm:rounded-xl sm:px-4 sm:text-sm ${isActive ? 'text-brand sm:bg-tint' : 'text-soft'}`;
