import { START_ID, localDate, type Itinerary, type Mode, type Trip } from '@hp/shared';
import { House } from 'lucide-react';
import { LngLatBounds, Map as MapLibre, type GeoJSONSource } from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { useEffect, useRef, useState } from 'react';
import { ErrorText, Loading } from '../components/ui.tsx';
import { formatDate } from '../format.ts';
import { addLegLayers, legLines, locatedStops } from './mapData.ts';
import { MODE_INFO } from './modes.tsx';
import { Paper } from './Paper.tsx';

interface Pin { id: string; number: number | null; stay: boolean; x: number; y: number; atX: number; atY: number }

/** Moves overlapping pins apart so every number can be read on paper. */
function spread(pins: Pin[], w: number, h: number) {
  const gap = 25;
  for (let round = 0, moved = true; moved && round < 200; round++) {
    moved = false;
    pins.forEach((a, i) => pins.slice(i + 1).forEach((b, j) => {
      let [dx, dy] = [b.x - a.x, b.y - a.y];
      const far = Math.hypot(dx, dy);
      if (far >= gap - 0.5) return;
      if (far < 0.5) [dx, dy] = [Math.cos(i + j), Math.sin(i + j)]; // same spot: any direction will do
      const push = (gap - far) / 2 / Math.hypot(dx, dy);
      a.x -= dx * push; a.y -= dy * push; b.x += dx * push; b.y += dy * push;
      moved = true;
    }));
    for (const p of pins) { p.x = Math.min(w - 13, Math.max(13, p.x)); p.y = Math.min(h - 13, Math.max(13, p.y)); }
  }
  return pins;
}

const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));

/** Picks the way up that suits the trip's shape, and the biggest map that leaves room for the list below it. */
function pageLayout(it: Itinerary) {
  const at = [...(it.start ? [it.start] : []), ...locatedStops(it)];
  const range = (v: number[]) => Math.max(...v) - Math.min(...v);
  const wide = range(at.map((p) => p.lng)) > 1.2 * range(at.map((p) => (Math.asinh(Math.tan((p.lat * Math.PI) / 180)) * 180) / Math.PI));
  const rows = Math.ceil(it.stops.length / (wide ? 4 : 3));
  // In millimetres: A4 inside its margins, less the heading, key and list.
  return wide ? { wide, w: 273, h: clamp(148 - rows * 9, 90, 130) } : { wide, w: 186, h: clamp(234 - rows * 9, 110, 200) };
}
const PX = 96 / 25.4;

/** Draws the map once at print resolution and keeps it as a picture, which prints far better than a live map. */
export default function PrintMap({ trip, itinerary }: { trip: Trip; itinerary: Itinerary }) {
  const [{ wide, w: width, h: height }] = useState(() => pageLayout(itinerary));
  const box = useRef<HTMLDivElement>(null);
  const [shot, setShot] = useState<{ src: string; w: number; h: number; pins: Pin[] }>();
  const [error, setError] = useState<Error>();
  useEffect(() => {
    const stops = locatedStops(itinerary);
    let map: MapLibre | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const m = (map = new MapLibre({
        container: box.current!, style: 'https://tiles.openfreemap.org/styles/positron', interactive: false, attributionControl: false,
        pixelRatio: 3, fadeDuration: 0, canvasContextAttributes: { preserveDrawingBuffer: true },
      }));
      const bounds = new LngLatBounds();
      const { start } = itinerary;
      if (start) bounds.extend([start.lng, start.lat]);
      stops.forEach((s) => bounds.extend([s.lng, s.lat]));
      m.fitBounds(bounds, { padding: 40, maxZoom: 12, duration: 0 });
      timer = setTimeout(() => setError(new Error("The map is taking too long to load. Check your connection and reload the page")), 45_000);
      m.on('load', () => {
        addLegLayers(m);
        void m.getSource<GeoJSONSource>('legs')!.setData(legLines(itinerary, stops));
        m.once('idle', () => {
          clearTimeout(timer);
          const { clientWidth: w, clientHeight: h } = m.getContainer();
          setShot({
            src: m.getCanvas().toDataURL('image/png'),
            w, h, pins: spread([
              ...(start ? [{ id: START_ID, number: null, stay: false, lng: start.lng, lat: start.lat }] : []),
              ...stops.map((s) => ({ id: s.id, number: s.number, stay: s.kind === 'stay', lng: s.lng, lat: s.lat })),
            ].map(({ lng, lat, ...p }) => { const { x, y } = m.project([lng, lat]); return { ...p, x, y, atX: x, atY: y }; }), w, h),
          });
          setError(undefined);
        });
      });
    } catch {
      setError(new Error("This browser can't draw the map. Check that hardware acceleration (WebGL) is turned on"));
    }
    return () => { clearTimeout(timer); map?.remove(); };
    // Drawn once on opening: later changes must not redraw it mid-print.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const used = [...new Set(itinerary.legs.map((l) => l.mode))] as Mode[];
  return (
    <Paper trip={trip} it={itinerary} kind="map" wide={wide} ready={Boolean(shot)}>
      <ErrorText error={error} />
      <div className="relative w-full break-inside-avoid overflow-hidden border border-line" style={{ aspectRatio: `${width} / ${height}` }}>
        {shot ? (
          <>
            <img src={shot.src} alt="Map of the whole trip" className="absolute inset-0 size-full" />
            <svg viewBox={`0 0 ${shot.w} ${shot.h}`} className="absolute inset-0 size-full" aria-hidden>
              {shot.pins.filter((p) => Math.hypot(p.x - p.atX, p.y - p.atY) > 4).map((p) => <g key={p.id}><line x1={p.x} y1={p.y} x2={p.atX} y2={p.atY} stroke="#17292b" strokeWidth="1.5" /><circle cx={p.atX} cy={p.atY} r="3" fill="#17292b" /></g>)}
            </svg>
            {shot.pins.map((p) => <span key={p.id} className={`map-pin print-pin absolute -translate-1/2 ${p.stay ? 'map-pin-stay' : p.number === null ? 'map-pin-start' : ''}`} style={{ left: `${(p.x / shot.w) * 100}%`, top: `${(p.y / shot.h) * 100}%` }}>{p.number ?? <House size={12} strokeWidth={2.5} aria-label="Start" />}</span>)}
          </>
        ) : <>{/* Drawn at the size it has on paper, even on a small screen. */}<div ref={box} style={{ width: width * PX, height: height * PX }} /><div className="absolute inset-0 grid place-items-center bg-white"><Loading /></div></>}
        <span className="absolute right-1 bottom-0.5 bg-white/80 px-1 text-[9px]">OpenFreeMap © OpenMapTiles, data from OpenStreetMap</span>
      </div>
      <ul className="mt-[2mm] flex flex-wrap gap-x-5 gap-y-1 text-[8.5pt] font-medium">
        {used.map((m) => <li key={m} className="flex items-center gap-2"><svg width="30" height="4" aria-hidden><line x1="0" y1="2" x2="30" y2="2" stroke={MODE_INFO[m].color} strokeWidth="4" strokeDasharray={MODE_INFO[m].dash?.map((d) => d * 4).join(' ')} /></svg>{MODE_INFO[m].label}</li>)}
        {itinerary.start && <li className="flex items-center gap-1.5"><span className="size-3 rounded-full bg-[#0f766e]" /> Start: {itinerary.start.name}</li>}
        <li className="flex items-center gap-1.5"><span className="size-3 rounded-full bg-[#17292b]" /> Day stop</li>
        <li className="flex items-center gap-1.5"><span className="size-3 rounded-sm bg-[#b45309]" /> Overnight stay</li>
      </ul>
      <ol className={`mt-[3mm] columns-2 gap-[5mm] text-[8.5pt] leading-tight ${wide ? 'sm:columns-4 print:columns-4' : 'sm:columns-3 print:columns-3'}`}>
        {itinerary.stops.map((s) => (
          <li key={s.id} className="flex break-inside-avoid gap-[1.5mm] pb-[1.5mm]">
            <span className={`map-pin print-pin shrink-0 ${s.kind === 'stay' ? 'map-pin-stay' : ''}`}><span className="sr-only">Day </span>{s.number}</span>
            <span className="min-w-0 break-words"><b className="block font-semibold">{s.name}</b><span className="text-soft">{formatDate(localDate(s.arriveAt, s.tz), false)}{s.kind === 'stay' && `, ${s.nights} night${s.nights > 1 ? 's' : ''}`}</span></span>
          </li>
        ))}
      </ol>
    </Paper>
  );
}
