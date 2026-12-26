import { HttpError } from './errors.ts';

/** Counts attempts before the slow password check, so parallel guesses cannot slip past. */
export class FailureLimiter {
  private readonly entries = new Map<string, { n: number; resetAt: number }>();
  constructor(
    private readonly max: number,
    private readonly windowMs: number,
  ) {}

  attempt(key: string) {
    const now = Date.now();
    if (this.entries.size > 10_000)
      for (const [k, v] of this.entries) if (v.resetAt <= now) this.entries.delete(k);
    let e = this.entries.get(key);
    if (!e || e.resetAt <= now) this.entries.set(key, (e = { n: 0, resetAt: now + this.windowMs }));
    if (e.n >= this.max) throw new HttpError(429, 'too_many_attempts', 'Too many attempts. Try again in 15 minutes');
    e.n++;
  }
  refund(key: string) {
    const e = this.entries.get(key);
    if (e) e.n--;
  }
  clear(key: string) {
    this.entries.delete(key);
  }
}
