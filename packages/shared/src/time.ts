/** Timezone arithmetic built on Intl, so the server and browser agree without a date library. */
const MIN = 60_000;
const formatters = new Map<string, Intl.DateTimeFormat>();

function formatter(tz: string) {
  let f = formatters.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
    });
    formatters.set(tz, f);
  }
  return f;
}

export function isTimeZone(tz: string) {
  try {
    formatter(tz);
    return true;
  } catch {
    return false;
  }
}

function wall(ms: number, tz: string) {
  const p = Object.fromEntries(formatter(tz).formatToParts(ms).map((x) => [x.type, x.value]));
  return { date: `${p.year!.padStart(4, '0')}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}` };
}
export const localDate = (ms: number, tz: string) => wall(ms, tz).date;
export const localTime = (ms: number, tz: string) => wall(ms, tz).time;
/** "YYYY-MM-DDTHH:mm", the value format of a datetime-local input. */
export const toLocalInput = (ms: number, tz: string) => {
  const w = wall(ms, tz);
  return `${w.date}T${w.time}`;
};

export function offsetMinutes(ms: number, tz: string) {
  const floored = Math.floor(ms / MIN) * MIN;
  const w = wall(floored, tz);
  return (Date.parse(`${w.date}T${w.time}:00Z`) - floored) / MIN;
}

/**
 * Local wall time to UTC. When clocks go back, the first of the two matching times is used.
 * When they go forward and the time does not exist, it moves forward by the skipped amount.
 */
export function wallToUtc(local: string, tz: string) {
  const naive = Date.parse(`${local.slice(0, 16)}:00Z`);
  const before = offsetMinutes(naive - 86_400_000, tz);
  const after = offsetMinutes(naive + 86_400_000, tz);
  for (const off of [before, after]) if (offsetMinutes(naive - off * MIN, tz) === off) return naive - off * MIN;
  return naive - before * MIN;
}

export const addDays = (date: string, n: number) =>
  new Date(Date.parse(`${date}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
/** "2027-04-03" as people read it: 03/04/2027. */
export const formatDate = (date: string) => date.split('-').reverse().join('/');
/** The other way, from what someone typed. Null unless it is a whole, real date. */
export function parseDate(text: string) {
  const m = /^(\d{1,2})\/(\d{1,2})\/((?:19|20)\d\d)$/.exec(text.trim());
  if (!m) return null;
  const date = `${m[3]}-${m[2]!.padStart(2, '0')}-${m[1]!.padStart(2, '0')}`;
  const ms = Date.parse(`${date}T00:00:00Z`);
  // 31/02 either fails to parse or rolls into March.
  return !Number.isNaN(ms) && new Date(ms).toISOString().startsWith(date) ? date : null;
}
export const daysBetween = (a: string, b: string) =>
  Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);

/** "AEDT UTC+11". Regional English locales know their own abbreviations; others only give "GMT+11". */
export function tzLabel(ms: number, tz: string) {
  const off = offsetMinutes(ms, tz);
  const abs = Math.abs(off);
  const utc = `UTC${off < 0 ? '−' : '+'}${Math.floor(abs / 60)}${abs % 60 ? `:${String(abs % 60).padStart(2, '0')}` : ''}`;
  for (const locale of ['en-AU', 'en-NZ', 'en-GB', 'en-US', 'en-CA', 'en-IN', 'en-ZA']) {
    const name = new Intl.DateTimeFormat(locale, { timeZone: tz, timeZoneName: 'short' })
      .formatToParts(ms)
      .find((p) => p.type === 'timeZoneName')?.value;
    if (name && !/^(GMT|UTC)[+\-−]/.test(name)) return `${name} ${utc}`;
  }
  return utc;
}

export function formatDuration(minutes: number) {
  const m = Math.round(minutes);
  const h = Math.floor(m / 60);
  return h ? `${h} h${m % 60 ? ` ${m % 60} min` : ''}` : `${m} min`;
}
/** "1 day 5 h 44 min", for totals that can pass 24 hours. */
export function formatDaysDuration(minutes: number) {
  const m = Math.round(minutes);
  const days = Math.floor(m / 1440);
  if (!days) return formatDuration(m);
  return `${days} day${days > 1 ? 's' : ''}${m % 1440 ? ` ${formatDuration(m % 1440)}` : ''}`;
}
