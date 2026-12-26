import { START_ID, decodePolyline, greatCircle, type Itinerary, type Stop } from '@hp/shared';
import { LngLatBounds, setWorkerUrl, type Map as MapLibre } from 'maplibre-gl';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';
import { MODE_INFO } from './modes.tsx';

setWorkerUrl(workerUrl);
export type Located = Stop & { lat: number; lng: number };

/** Longitudes continue past 180 so a trip over the date line stays in one piece. */
export function locatedStops(it: Itinerary): Located[] {
  let prev: number | undefined = it.start?.lng;
  return it.stops.filter((s): s is Located => s.lat !== null).map((s) => {
    const lng: number = prev === undefined ? s.lng : s.lng + Math.round((prev - s.lng) / 360) * 360;
    prev = lng;
    return { ...s, lng };
  });
}

export function legLines(it: Itinerary, stops: Located[]) {
  const at = new Map<string, { lat: number; lng: number }>(stops.map((s) => [s.id, s]));
  if (it.start) at.set(START_ID, it.start);
  const pairs = new Map(it.legs.map((l) => [[l.fromId, l.toId].sort().join(), l]));
  return {
    type: 'FeatureCollection' as const,
    features: [...pairs.values()].map((l) => {
      const [a, b] = [at.get(l.fromId)!, at.get(l.toId)!];
      const line = l.polyline ? decodePolyline(l.polyline) : l.mode === 'fly' ? greatCircle(a, b) : [[a.lng, a.lat], [b.lng + Math.round((a.lng - b.lng) / 360) * 360, b.lat]];
      const shift = Math.round((a.lng - line[0]![0]!) / 360) * 360;
      return {
        type: 'Feature' as const, properties: { mode: l.mode },
        geometry: { type: 'LineString' as const, coordinates: line.map(([x, y]) => [x! + shift, y!]) },
      };
    }),
  };
}

/** Everything the map has to show: the stops, and the roads between them, which can go well outside the stops. */
export function tripBounds(it: Itinerary) {
  const stops = locatedStops(it);
  const bounds = new LngLatBounds();
  for (const p of [...(it.start ? [it.start] : []), ...stops]) bounds.extend([p.lng, p.lat]);
  for (const f of legLines(it, stops).features) for (const [lng, lat] of f.geometry.coordinates) bounds.extend([lng!, lat!]);
  return bounds;
}

export function addLegLayers(m: MapLibre) {
  m.addSource('legs', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
  m.addLayer({ id: 'legs-casing', type: 'line', source: 'legs', filter: ['==', ['get', 'mode'], 'drive'], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#ffffff', 'line-width': 7 } });
  for (const [mode, info] of Object.entries(MODE_INFO))
    m.addLayer({
      id: `legs-${mode}`, type: 'line', source: 'legs', filter: ['==', ['get', 'mode'], mode],
      layout: { 'line-join': 'round', ...(!info.dash && { 'line-cap': 'round' as const }) },
      paint: { 'line-color': info.color, 'line-width': 4, ...(info.dash && { 'line-dasharray': info.dash }) },
    });
}
