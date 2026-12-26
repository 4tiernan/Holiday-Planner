import { Cache, HOUR, Throttle, type FetchJson } from './external.ts';

/** European Central Bank reference rates. About 30 major currencies; others have to be typed in. */
export class RatesService {
  private readonly throttle = new Throttle(2);
  constructor(
    private readonly cache: Cache,
    private readonly fetchJson: FetchJson,
  ) {}

  async rate(from: string, to: string, date: string): Promise<number | null> {
    if (from === to) return 1;
    const today = new Date().toISOString().slice(0, 10);
    const day = date >= today ? 'latest' : date;
    try {
      return await this.cache.get(`rate:${from}:${to}:${day}`, (day === 'latest' ? 6 : 24 * 365) * HOUR, () =>
        this.throttle.run(async () => {
          const r = (await this.fetchJson(`https://api.frankfurter.dev/v1/${day}?base=${from}&symbols=${to}`)) as { rates?: Record<string, number> };
          const value = r.rates?.[to];
          if (!value) throw new Error('no rate');
          return value;
        }),
      );
    } catch {
      return null;
    }
  }
}
