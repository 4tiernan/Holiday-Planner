import { START_ID, type Itinerary, type Mode } from '@hp/shared';
import { LngLatBounds, Map as MapLibre, Marker, NavigationControl, type GeoJSONSource } from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { useEffect, useMemo, useRef, useState } from 'react';
import { addLegLayers, legLines, locatedStops } from './mapData.ts';
import { MODE_INFO } from './modes.tsx';

const STYLE = 'https://tiles.openfreemap.org/styles/liberty';
const BED = '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" aria-hidden="true"><path d="M2 5v15M2 10h17a3 3 0 0 1 3 3v7M2 17h20M7 10v3"/></svg>';

const HOUSE = '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 11l9-8 9 8M5 10v11h14V10"/></svg>';

export default function TripMap({ itinerary, selectedId, onSelect }: { itinerary: Itinerary; selectedId: string | null; onSelect: (id: string) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const [map, setMap] = useState<MapLibre>();
  const [failed, setFailed] = useState(false);
  const markers = useRef(new Map<string, Marker>());
  const select = useRef(onSelect);
  select.current = onSelect;

  const stops = useMemo(() => locatedStops(itinerary), [itinerary]);
  const { start } = itinerary;
  const lines = useMemo(() => legLines(itinerary, stops), [itinerary, stops]);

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
      addLegLayers(m);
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
      el.setAttribute('aria-label', `Day ${s.number}: ${s.name}${s.kind === 'stay' ? ', overnight stay' : ''}`);
      if (s.kind === 'stay') el.innerHTML = BED; // fixed markup; user text only ever goes in as text
      el.append(String(s.number));
      el.onclick = (e) => { e.stopPropagation(); select.current(s.id); };
      markers.current.set(s.id, new Marker({ element: el }).setLngLat([s.lng, s.lat]).addTo(map));
    }
    if (start) {
      const el = document.createElement('div');
      el.className = 'map-pin map-pin-start';
      el.setAttribute('role', 'img');
      el.setAttribute('aria-label', `Start: ${start.name}`);
      el.innerHTML = HOUSE; // fixed markup
      markers.current.set(START_ID, new Marker({ element: el }).setLngLat([start.lng, start.lat]).addTo(map));
    }
  }, [map, stops, start]);

  // Frame the trip on opening and when places change, but not on every edit.
  const places = [...(start ? [start] : []), ...stops].map((s) => `${s.lat},${s.lng}`).join(';');
  useEffect(() => {
    if (!map || !places) return;
    const bounds = new LngLatBounds();
    if (start) bounds.extend([start.lng, start.lat]);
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
