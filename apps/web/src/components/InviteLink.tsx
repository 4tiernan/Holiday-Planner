import { Check, Copy, Mail, Share2 } from 'lucide-react';
import { useState } from 'react';
import { Button } from './ui.tsx';

/** A new invite link with ways to send it. Links are shown once, because the server keeps only a hash. */
export function InviteLink({ link, email, subject, intro, note, from }: { link: string; email: string; subject: string; intro: string; note: string; from: string }) {
  const [copied, setCopied] = useState('');
  const text = `Hi,\n\n${intro}`;
  const shared = `${text}\n\nIt only works with this email address: ${email}`;
  const body = `${text}\n\n${link}\n\nIt only works with this email address: ${email}\n\n${note}\n\n${from}\n`.replaceAll('\n', '\r\n');
  return (
    <div className="rounded-xl bg-tint p-3">
      <p className="mb-2 text-sm">Send this to <strong className="break-all">{email}</strong> now. It only works for that address, and it won't be shown again.</p>
      <input readOnly aria-label="Invite link" value={link} onFocus={(e) => e.target.select()} className="min-h-11 w-full rounded-xl border border-line bg-card px-3 text-sm" />
      <div className="mt-2 flex flex-wrap gap-2">
        <a href={`mailto:${encodeURIComponent(email).replace('%40', '@')}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`} className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-brand px-4 font-semibold text-brand-ink hover:brightness-95">
          <Mail size={18} aria-hidden /> Email invite
        </a>
        {'share' in navigator && (
          // Closing the share menu without choosing anything counts as an error, so it is ignored.
          <Button kind="plain" onClick={() => void navigator.share({ title: subject, text: shared, url: link }).catch(() => {})}>
            <Share2 size={18} aria-hidden /> Share
          </Button>
        )}
        <Button kind="plain" onClick={() => navigator.clipboard.writeText(link).then(() => setCopied(link))}>
          {copied === link ? <Check size={18} aria-hidden /> : <Copy size={18} aria-hidden />} {copied === link ? 'Copied' : 'Copy'}
        </Button>
      </div>
    </div>
  );
}
