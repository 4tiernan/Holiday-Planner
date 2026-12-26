import type { Point } from '@hp/shared';
import { Cache, DAY, HOUR, Throttle, type FetchJson } from './external.ts';

export type Route = { distanceKm: number; durationMin: number; polyline: string } | { none: true };

/** Driving routes from any OSRM server. Swap the provider by replacing this class. */
export class RoutingService {
  // The public server allows at most one request a second.
  private readonly throttle = new Throttle(1, 1100);
  private readonly retryAt = new Map<string, number>();

  constructor(
    private readonly cache: Cache,
    private readonly fetchJson: FetchJson,
    private readonly baseUrl: string,
  ) {}

  private key(a: Point, b: Point) {
    const f = (p: Point) => `${p.lng.toFixed(5)},${p.lat.toFixed(5)}`;
    return `${f(a)};${f(b)}`;
  }
  cached(a: Point, b: Point) {
    return this.cache.peek<Route>(`osrm:${this.key(a, b)}`);
  }
  /** False for a while after a failure, so an outage does not cause constant retries. */
  shouldFetch(a: Point, b: Point) {
    return (this.retryAt.get(this.key(a, b)) ?? 0) <= Date.now();
  }
  async fetch(a: Point, b: Point): Promise<void> {
    const path = this.key(a, b);
    try {
      await this.cache.get<Route>(`osrm:${path}`, 180 * DAY, () =>
        this.throttle.run(async () => {
          const r = (await this.fetchJson(
            `${this.baseUrl}/route/v1/driving/${path}?overview=simplified&geometries=polyline`,
          )) as { code: string; routes?: { distance: number; duration: number; geometry: string }[] };
          if (r.code === 'NoRoute' || r.code === 'NoSegment') return { none: true };
          const best = r.routes?.[0];
          if (r.code !== 'Ok' || !best) throw new Error(`OSRM: ${r.code}`);
          return { distanceKm: best.distance / 1000, durationMin: best.duration / 60, polyline: best.geometry };
        }),
      );
      this.retryAt.delete(path);
    } catch (e) {
      this.retryAt.set(path, Date.now() + HOUR / 6);
      throw e;
    }
  }
}
