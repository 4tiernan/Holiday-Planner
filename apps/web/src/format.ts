import type { Weather } from '@hp/shared';

/** Plain calendar date: formatted in UTC so the viewer's timezone cannot shift the day. */
export const formatDate = (d: string, long = true) =>
  new Date(`${d}T00:00:00Z`).toLocaleDateString(undefined, {
    weekday: 'short', day: 'numeric', month: 'short', ...(long && { year: 'numeric' }), timeZone: 'UTC',
  });
/** Always the stop's own local time, wherever the reader is. */
export const formatTime = (ms: number, tz: string) =>
  new Date(ms).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit', timeZone: tz });
export const formatKm = (km: number) => `${km < 10 ? km.toFixed(1) : Math.round(km).toLocaleString()} km`;
export const formatShift = (min: number) => {
  const a = Math.abs(min);
  return `${min < 0 ? '−' : '+'}${a >= 60 ? `${Math.floor(a / 60)}h` : ''}${a % 60 ? `${a % 60}m` : ''}`;
};
export const formatSize = (n: number) => (n < 1_000_000 ? `${Math.max(1, Math.round(n / 1000))} KB` : `${(n / 1_000_000).toFixed(1)} MB`);
export const WEATHER_LABEL: Record<Weather['kind'], string> = {
  clear: 'Clear', cloud: 'Cloudy', fog: 'Fog', rain: 'Rain', snow: 'Snow', storm: 'Storms',
};
