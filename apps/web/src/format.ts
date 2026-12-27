import { formatDate, localDate, type Weather } from '@hp/shared';

export { formatDate };
/** The date of a moment, on this device unless a timezone is given. */
export const formatDay = (ms: number, tz = Intl.DateTimeFormat().resolvedOptions().timeZone) => formatDate(localDate(ms, tz));
/** Always the stop's own local time, wherever the reader is. */
export const formatTime = (ms: number, tz: string) =>
  new Date(ms).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit', timeZone: tz });
export const formatMoment = (ms: number, tz = Intl.DateTimeFormat().resolvedOptions().timeZone) => `${formatDay(ms, tz)}, ${formatTime(ms, tz)}`;
/** "14:00", as typed into a booking, the way other times are shown. */
export const formatClock = (t: string) => formatTime(Date.parse(`2000-01-01T${t}:00Z`), 'UTC');
export const formatKm = (km: number) => `${km < 10 ? km.toFixed(1) : Math.round(km).toLocaleString()} km`;
export const formatShift = (min: number) => {
  const a = Math.abs(min);
  return `${min < 0 ? '−' : '+'}${a >= 60 ? `${Math.floor(a / 60)}h` : ''}${a % 60 ? `${a % 60}m` : ''}`;
};
export const formatSize = (n: number) => (n < 1_000_000 ? `${Math.max(1, Math.round(n / 1000))} KB` : `${(n / 1_000_000).toFixed(1)} MB`);
export const WEATHER_LABEL: Record<Weather['kind'], string> = {
  clear: 'Clear', cloud: 'Cloudy', fog: 'Fog', rain: 'Rain', snow: 'Snow', storm: 'Storms',
};
