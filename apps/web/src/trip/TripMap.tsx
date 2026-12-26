import { decodePolyline, greatCircle, type Itinerary, type Mode, type Stop } from '@hp/shared';
import { LngLatBounds, Map as MapLibre, Marker, NavigationControl, setWorkerUrl, type GeoJSONSource } from 'maplibre-gl';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';
import 'maplibre-gl/dist/maplibre-gl.css';
import { useEffect, useMemo, useRef, useState } from 'react';
import { MODE_INFO } from './modes.tsx';

setWorkerUrl(workerUrl);
const STYLE = 'https://tiles.openfreemap.org/styles/liberty';
const BED = '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" aria-hidden="true"><path d="M2 5v15M2 10h17a3 3 0 0 1 3 3v7M2 17h20M7 10v3"/></svg>';

type Located = Stop & { lat: number; lng: number };

export default function TripMap({ itinerary, selectedId, onSelect }: { itinerary: Itinerary; selectedId: string | null; onSelect: (id: string) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const [map, setMap] = useState<MapLibre>();
  const [failed, setFailed] = useState(false);
  const markers = useRef(new Map<string, Marker>());
  const select = useRef(onSelect);
  select.current = onSelect;

  // Longitudes continue past 180 so a trip over the date line stays in one piece.
  const stops = useMemo(() => {
    let prev: number | undefined;
    return itinerary.stops.filter((s): s is Located => s.lat !== null).map((s) => {
      const lng: number = prev === undefined ? s.lng : s.lng + Math.round((prev - s.lng) / 360) * 360;
      prev = lng;
      return { ...s, lng };
    });
  }, [itinerary.stops]);

  const lines = useMemo(() => {
    const at = new Map(stops.map((s) => [s.id, s]));
    const pairs = new Map(itinerary.legs.map((l) => [[l.fromId, l.toId].sort().join(), l]));
    return {
      type: 'FeatureCollection' as const,
      features: [...pairs.values()].map((l) => {
        const [a, b] = [at.get(l.fromId)!, at.get(l.toId)!];
        const line = l.polyline ? decodePolyline(l.polyline) : l.mode === 'fly' ? greatCircle(a, b) : [[a.lng, a.lat], [b.lng, b.lat]];
        const shift = Math.round((a.lng - line[0]![0]!) / 360) * 360;
        return {
          type: 'Feature' as const, properties: { mode: l.mode },
          geometry: { type: 'LineString' as const, coordinates: line.map(([x, y]) => [x! + shift, y!]) },
        };
      }),
    };
  }, [itinerary.legs, stops]);

  useEffect(() => {
    let m: MapLibre;
    try {
      m = new MapLibre({ container: box.current!, style: STYLE, center: [134, -26], zoom: 3, attributionControl: { compact: true } });
    } catch {
      setFailed(true);
      return;
    }
    m.addControl(new NavigationControl({ visualizePitch: false }), 'top-right');
    m.on('load', () => {
      m.addSource('legs', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
      m.addLayer({ id: 'legs-casing', type: 'line', source: 'legs', filter: ['==', ['get', 'mode'], 'drive'], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#ffffff', 'line-width': 7 } });
      for (const [mode, info] of Object.entries(MODE_INFO))
        m.addLayer({
          id: `legs-${mode}`, type: 'line', source: 'legs', filter: ['==', ['get', 'mode'], mode],
          layout: { 'line-join': 'round', ...(!info.dash && { 'line-cap': 'round' as const }) },
          paint: { 'line-color': info.color, 'line-width': 4, ...(info.dash && { 'line-dasharray': info.dash }) },
        });
      setMap(m);
    });
    return () => {
      setMap(undefined);
      markers.current.clear();
      m.remove();
    };
  }, []);

  useEffect(() => { void map?.getSource<GeoJSONSource>('legs')?.setData(lines); }, [map, lines]);

  useEffect(() => {
    if (!map) return;
    for (const m of markers.current.values()) m.remove();
    markers.current.clear();
    for (const s of stops) {
      const el = document.createElement('button');
      el.type = 'button';
      el.className = `map-pin ${s.kind === 'stay' ? 'map-pin-stay' : ''}`;
      el.setAttribute('aria-label', `${s.number}. ${s.name}${s.kind === 'stay' ? ', overnight stay' : ''}`);
      if (s.kind === 'stay') el.innerHTML = BED; // fixed markup; user text only ever goes in as text
      el.append(String(s.number));
      el.onclick = (e) => { e.stopPropagation(); select.current(s.id); };
      markers.current.set(s.id, new Marker({ element: el }).setLngLat([s.lng, s.lat]).addTo(map));
    }
  }, [map, stops]);

  // Frame the trip on opening and when places change, but not on every edit.
  const places = stops.map((s) => `${s.lat},${s.lng}`).join(';');
  useEffect(() => {
    if (!map || !stops.length) return;
    const bounds = new LngLatBounds();
    stops.forEach((s) => bounds.extend([s.lng, s.lat]));
    map.fitBounds(bounds, { padding: { top: 110, bottom: 60, left: 50, right: 60 }, maxZoom: 12, duration: 0 });
    // eslint-disable-next-line
  }, [map, places]);

  useEffect(() => {
    for (const [id, m] of markers.current) m.getElement().classList.toggle('map-pin-selected', id === selectedId);
    const s = stops.find((x) => x.id === selectedId);
    if (map && s) map.easeTo({ center: [s.lng, s.lat], zoom: Math.max(map.getZoom(), 9) });
  }, [map, selectedId, stops]);

  const used = [...new Set(itinerary.legs.map((l) => l.mode))] as Mode[];
  if (failed) return <p className="grid h-full place-items-center p-8 text-center text-soft">This browser can't show the map. Check that hardware acceleration (WebGL) is turned on.</p>;
  return (
    <div className="relative h-full">
      <div ref={box} className="h-full" role="region" aria-label="Trip map" />
      {used.length > 0 && (
        <ul className="absolute top-3 left-3 space-y-1 rounded-xl bg-card/95 px-3 py-2 text-xs font-medium shadow">
          {used.map((m) => (
            <li key={m} className="flex items-center gap-2">
              <svg width="24" height="4" aria-hidden><line x1="0" y1="2" x2="24" y2="2" stroke={MODE_INFO[m].color} strokeWidth="4" strokeDasharray={MODE_INFO[m].dash?.map((d) => d * 4).join(' ')} /></svg>
              {MODE_INFO[m].label}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
