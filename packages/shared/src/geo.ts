export interface Point { lat: number; lng: number }
export const MODES = ['drive', 'fly', 'train', 'ferry', 'walk'] as const;
export type Mode = (typeof MODES)[number];

const rad = Math.PI / 180;

export function distanceKm(a: Point, b: Point) {
  const h =
    Math.sin(((b.lat - a.lat) * rad) / 2) ** 2 +
    Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(((b.lng - a.lng) * rad) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Rough figures for when no route or manual value is available. */
export function estimateLeg(mode: Mode, a: Point, b: Point) {
  const km = distanceKm(a, b);
  const [detour, kmh, extra] = {
    drive: [1.3, 70, 0], fly: [1, 800, 30], train: [1.2, 100, 0], ferry: [1, 35, 0], walk: [1.2, 4.8, 0],
  }[mode] as [number, number, number];
  return { distanceKm: km * detour, durationMin: ((km * detour) / kmh) * 60 + extra };
}

export const defaultMode = (a: Point, b: Point): Mode => (distanceKm(a, b) > 1000 ? 'fly' : 'drive');

/** Great-circle path as [lng, lat], continuous across the date line (longitudes may pass ±180). */
export function greatCircle(a: Point, b: Point, steps = 64): [number, number][] {
  const vec = (p: Point) => [
    Math.cos(p.lat * rad) * Math.cos(p.lng * rad), Math.cos(p.lat * rad) * Math.sin(p.lng * rad), Math.sin(p.lat * rad),
  ] as const;
  const [u, v] = [vec(a), vec(b)];
  const angle = distanceKm(a, b) / 6371;
  if (angle < 1e-6) return [[a.lng, a.lat], [b.lng, b.lat]];
  const out: [number, number][] = [];
  for (let i = 0; i <= steps; i++) {
    const [s, t] = [Math.sin((1 - i / steps) * angle) / Math.sin(angle), Math.sin((i / steps) * angle) / Math.sin(angle)];
    const [x, y, z] = [s * u[0] + t * v[0], s * u[1] + t * v[1], s * u[2] + t * v[2]];
    let lng = Math.atan2(y, x) / rad;
    const prev = out.at(-1)?.[0] ?? a.lng;
    lng += Math.round((prev - lng) / 360) * 360;
    out.push([lng, Math.atan2(z, Math.hypot(x, y)) / rad]);
  }
  return out;
}

/** Decodes an encoded polyline (precision 5) to [lng, lat]. */
export function decodePolyline(s: string): [number, number][] {
  const out: [number, number][] = [];
  let [i, lat, lng] = [0, 0, 0];
  const next = () => {
    let [shift, result, byte] = [0, 0, 0];
    do {
      byte = s.charCodeAt(i++) - 63;
      result |= (byte & 31) << shift;
      shift += 5;
    } while (byte >= 32);
    return result & 1 ? ~(result >> 1) : result >> 1;
  };
  while (i < s.length) {
    lat += next();
    lng += next();
    out.push([lng / 1e5, lat / 1e5]);
  }
  return out;
}
