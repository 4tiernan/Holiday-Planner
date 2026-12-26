import type { Role } from '@hp/shared';
import type { Config } from './config.ts';
import type { Db } from './db/index.ts';
import type { FileStore } from './lib/files.ts';
import type { SafeFetchOptions } from './lib/safe-fetch.ts';
import type { GeocodingService } from './services/geocoding.ts';
import type { ItineraryService } from './services/itinerary.ts';
import type { RatesService } from './services/rates.ts';
import type { TripEvents } from './services/trip-events.ts';
import type { WeatherService } from './services/weather.ts';

declare module 'fastify' {
  interface FastifyContextConfig {
    /** Reachable without a session. Everything else is denied by default. */
    public?: boolean;
    /** Minimum trip role. Mandatory on every route containing :tripId. */
    tripRole?: Role;
  }
  interface FastifyRequest {
    clientIp: string;
    userId: string;
    sessionId: string;
    trip: { id: string; role: Role };
  }
  interface FastifyInstance {
    db: Db;
    cfg: Config;
    files: FileStore;
    itinerary: ItineraryService;
    geocoding: GeocodingService;
    weather: WeatherService;
    rates: RatesService;
    tripEvents: TripEvents;
    safeFetchOverrides: Partial<SafeFetchOptions>;
  }
}
