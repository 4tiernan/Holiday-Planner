import { eq, lt } from 'drizzle-orm';
import { setDefaultAutoSelectFamilyAttemptTimeout } from 'node:net';
import type { Db } from '../db/index.ts';
import { apiCache } from '../db/schema.ts';

// Node allows 250 ms per address by default. Servers on the other side of the world need longer.
setDefaultAutoSelectFamilyAttemptTimeout(3000);

export type FetchJson = (url: string) => Promise<unknown>;

/** For the fixed, configured services only. User-supplied addresses go through safe-fetch. */
export const fetchJson: FetchJson = async (url) => {
  const res = await fetch(url, {
    headers: { 'user-agent': 'HolidayPlanner/0.2 (self-hosted)' },
    signal: AbortSignal.timeout(10_000),
    redirect: 'error',
  });
  // OSRM reports "no route" as a 400 with a JSON body.
  if (!res.ok && res.status !== 400) throw new Error(`HTTP ${res.status} from ${new URL(url).host}`);
  return res.json();
};

export const HOUR = 3_600_000;
export const DAY = 24 * HOUR;

export class Cache {
  private readonly inFlight = new Map<string, Promise<unknown>>();
  constructor(private readonly db: Db) {}

  peek<T>(key: string): T | undefined {
    const row = this.db.select().from(apiCache).where(eq(apiCache.key, key)).get();
    return row && row.expiresAt > Date.now() ? (row.value as T) : undefined;
  }
  set(key: string, value: unknown, ttl: number) {
    const row = { value, expiresAt: Date.now() + ttl };
    this.db.insert(apiCache).values({ key, ...row }).onConflictDoUpdate({ target: apiCache.key, set: row }).run();
  }
  /** Shares one request between simultaneous callers. */
  async get<T>(key: string, ttl: number, load: () => Promise<T>): Promise<T> {
    const hit = this.peek<T>(key);
    if (hit !== undefined) return hit;
    let p = this.inFlight.get(key) as Promise<T> | undefined;
    if (!p) {
      p = load().then((v) => (this.set(key, v, ttl), v)).finally(() => this.inFlight.delete(key));
      this.inFlight.set(key, p);
    }
    return p;
  }
  prune() {
    this.db.delete(apiCache).where(lt(apiCache.expiresAt, Date.now())).run();
  }
}

/** Runs jobs a few at a time, optionally spaced out, to stay within free services' limits. */
export class Throttle {
  private active = 0;
  private nextAt = 0;
  private readonly waiting: (() => void)[] = [];
  constructor(
    private readonly concurrency: number,
    private readonly gapMs = 0,
  ) {}
  async run<T>(job: () => Promise<T>): Promise<T> {
    if (this.active >= this.concurrency) await new Promise<void>((r) => this.waiting.push(r));
    else this.active++;
    try {
      const wait = this.nextAt - Date.now();
      this.nextAt = Math.max(Date.now(), this.nextAt) + this.gapMs;
      if (wait > 0) await new Promise((r) => setTimeout(r, wait));
      return await job();
    } finally {
      const next = this.waiting.shift();
      if (next) next();
      else this.active--;
    }
  }
}
