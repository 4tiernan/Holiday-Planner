import type { Place } from '@hp/shared';
import { Cache, DAY, Throttle, type FetchJson } from './external.ts';

interface PhotonFeature {
  geometry: { coordinates: [number, number] };
  properties: Record<string, string | undefined>;
}

/** Photon allows search-as-you-type, which Nominatim's usage policy does not. */
export class GeocodingService {
  private readonly throttle = new Throttle(2, 300);
  constructor(
    private readonly cache: Cache,
    private readonly fetchJson: FetchJson,
    private readonly baseUrl: string,
  ) {}

  search(query: string): Promise<Place[]> {
    const q = query.toLowerCase().replace(/\s+/g, ' ').trim();
    return this.cache.get(`photon:${q}`, 30 * DAY, () =>
      this.throttle.run(async () => {
        const r = (await this.fetchJson(`${this.baseUrl}/api/?limit=6&lang=en&q=${encodeURIComponent(q)}`)) as {
          features?: PhotonFeature[];
        };
        return (r.features ?? []).map(({ geometry, properties: p }) => {
          const street = [p.housenumber, p.street].filter(Boolean).join(' ');
          const name = p.name ?? (street || (p.city ?? 'Unnamed place'));
          const detail = [street, p.district, p.city, p.state, p.postcode, p.country].filter((x) => x && x !== name);
          return { name, detail: [...new Set(detail)].join(', '), lng: geometry.coordinates[0], lat: geometry.coordinates[1] };
        });
      }),
    );
  }
}
