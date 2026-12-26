import { addDays, daysBetween, localDate, type Weather, type WeatherKind } from '@hp/shared';
import { Cache, DAY, HOUR, Throttle, type FetchJson } from './external.ts';

interface Daily {
  time: string[];
  weather_code: (number | null)[];
  temperature_2m_max: (number | null)[];
  temperature_2m_min: (number | null)[];
  precipitation_probability_max?: (number | null)[];
  precipitation_sum?: (number | null)[];
}
const YEARS = 10;

export function weatherKind(code: number): WeatherKind {
  if (code >= 95) return 'storm';
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) return 'snow';
  if (code >= 51) return 'rain';
  if (code >= 45) return 'fog';
  return code >= 2 ? 'cloud' : 'clear';
}

export class WeatherService {
  private readonly throttle = new Throttle(4);
  constructor(
    private readonly cache: Cache,
    private readonly fetchJson: FetchJson,
  ) {}

  async forDate(lat: number, lng: number, tz: string, date: string, now = Date.now()): Promise<Weather | null> {
    // About 1 km: close enough for weather, and nearby stops share one request.
    const where = `latitude=${lat.toFixed(2)}&longitude=${lng.toFixed(2)}&timezone=${encodeURIComponent(tz)}`;
    const ahead = daysBetween(localDate(now, tz), date);
    if (ahead >= -60 && ahead <= 15) {
      const daily = await this.load(
        `https://api.open-meteo.com/v1/forecast?${where}&past_days=${ahead < 0 ? 60 : 0}&forecast_days=16&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max`,
        HOUR,
      );
      const i = daily.time.indexOf(date);
      const [code, max, min] = [daily.weather_code[i], daily.temperature_2m_max[i], daily.temperature_2m_min[i]];
      // The last day or two can be missing; use the average instead.
      if (code != null && max != null && min != null)
        return { source: 'forecast', kind: weatherKind(code), min, max, rainChance: daily.precipitation_probability_max?.[i] ?? null };
    }
    return this.average(where, date, now);
  }

  /** The same week over the past ten years. */
  private async average(where: string, date: string, now: number): Promise<Weather | null> {
    const lastYear = new Date(now).getUTCFullYear() - 1;
    const years = await Promise.all(
      Array.from({ length: YEARS }, (_, i) => {
        // Based on 1 March for leap days, which most years do not have.
        const monthDay = date.slice(5) === '02-29' ? '03-01' : date.slice(5);
        const mid = `${lastYear - i}-${monthDay}`;
        // The archive runs about a week behind today.
        const end = [addDays(mid, 3), addDays(new Date(now).toISOString().slice(0, 10), -7)].sort()[0]!;
        const start = addDays(mid, -3);
        if (start > end) return null;
        return this.load(
          `https://archive-api.open-meteo.com/v1/archive?${where}&start_date=${start}&end_date=${end}&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_sum`,
          180 * DAY,
        );
      }),
    );
    const days = years.flatMap((d) =>
      d
        ? d.time.map((_, i) => ({ code: d.weather_code[i], max: d.temperature_2m_max[i], min: d.temperature_2m_min[i], wet: (d.precipitation_sum?.[i] ?? 0) >= 1 }))
        : [],
    ).filter((d) => d.code != null && d.max != null && d.min != null);
    if (!days.length) return null;
    const mean = (f: (d: (typeof days)[number]) => number) => days.reduce((t, d) => t + f(d), 0) / days.length;
    const counts = new Map<WeatherKind, number>();
    for (const d of days) counts.set(weatherKind(d.code!), (counts.get(weatherKind(d.code!)) ?? 0) + 1);
    const rainChance = Math.round(mean((d) => (d.wet ? 1 : 0)) * 100);
    const common = [...counts].sort((a, b) => b[1] - a[1])[0]![0];
    // Drizzle too light to count as a wet day should not make a mostly dry week look rainy.
    const kind = common === 'rain' && rainChance < 40 ? 'cloud' : common;
    return { source: 'average', kind, min: mean((d) => d.min!), max: mean((d) => d.max!), rainChance };
  }

  private load(url: string, ttl: number): Promise<Daily> {
    return this.cache.get(`meteo:${url}`, ttl, () =>
      this.throttle.run(async () => {
        const r = (await this.fetchJson(url)) as { daily?: Daily };
        if (!r.daily) throw new Error('Open-Meteo: no data');
        return r.daily;
      }),
    );
  }
}
