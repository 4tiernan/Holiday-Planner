import type { ButtonHTMLAttributes, InputHTMLAttributes, ReactNode, SelectHTMLAttributes } from 'react';
import { formatDate, parseDate } from '@hp/shared';
import { CalendarDays } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';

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

type DateBoxProps = { value: string; onChange: (date: string) => void; id?: string; 'aria-label'?: string; 'aria-invalid'?: boolean; 'aria-describedby'?: string };

/**
 * A required date, typed as dd/mm/yyyy. The browser's own date box follows the device's language, so it is
 * only used for its calendar. `value` is yyyy-mm-dd, and `onChange` only ever gets whole dates.
 */
export function DateBox({ value, onChange, ...p }: DateBoxProps) {
  const [text, setText] = useState(value && formatDate(value));
  const [seen, setSeen] = useState(value);
  const box = useRef<HTMLInputElement>(null);
  const calendar = useRef<HTMLInputElement>(null);
  const date = parseDate(text);
  if (value !== seen) {
    setSeen(value);
    if (date !== value) setText(value && formatDate(value));
  }
  useEffect(() => box.current?.setCustomValidity(text && !date ? 'Enter a date as dd/mm/yyyy' : ''), [text, date]);
  const change = (next: string) => {
    setText(next);
    const d = parseDate(next);
    if (d) onChange(d);
  };
  // Phone number pads have no slash, so it is added as you type.
  const slashes = (t: string) => t.replace(/^(\d{2})(?=\d|$)/, '$1/').replace(/^(\d{1,2}\/\d{2})(?=\d|$)/, '$1/');
  return (
    <div className="relative">
      <input ref={box} type="text" inputMode="numeric" autoComplete="off" placeholder="dd/mm/yyyy" maxLength={10} required {...p} value={text}
        onChange={(e) => change(e.target.value.length > text.length ? slashes(e.target.value).slice(0, 10) : e.target.value)} className={`${field} pr-11`} />
      <input ref={calendar} type="date" tabIndex={-1} aria-hidden value={date ?? ''} onChange={(e) => e.target.value && change(formatDate(e.target.value))}
        className="pointer-events-none absolute right-0 bottom-0 h-full w-11 opacity-0" />
      <button type="button" aria-label="Open calendar" onClick={() => { try { calendar.current?.showPicker(); } catch { calendar.current?.click(); } }}
        className="absolute inset-y-0 right-0 grid w-11 place-items-center text-soft"><CalendarDays size={18} aria-hidden /></button>
    </div>
  );
}

export function DateInput({ label, error, ...p }: DateBoxProps & { label: string; error?: string }) {
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className="mb-1 block text-sm font-medium">{label}</label>
      <DateBox {...p} id={id} aria-invalid={Boolean(error)} aria-describedby={error ? `${id}-d` : undefined} />
      {error && <p id={`${id}-d`} className="mt-1 text-sm text-danger">{error}</p>}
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
