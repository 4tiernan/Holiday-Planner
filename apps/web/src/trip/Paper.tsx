import type { Itinerary, Trip } from '@hp/shared';
import { ArrowLeft, Printer } from 'lucide-react';
import { useEffect, type ReactNode } from 'react';
import { Link } from 'react-router';
import { Button } from '../components/ui.tsx';
import { formatDate } from '../format.ts';

/** For text inside a CSS string. */
const cssText = (s: string) => s.replace(/[^\p{L}\p{N} ]/gu, (c) => `\\${c.codePointAt(0)!.toString(16)} `);

/** An A4 page: shown at its real size on screen, and set up so the print dialog picks the right paper. */
export function Paper({ trip, it, kind, wide = false, ready = true, children }: { trip: Trip; it: Itinerary; kind: string; wide?: boolean; ready?: boolean; children: ReactNode }) {
  useEffect(() => {
    const sheet = new CSSStyleSheet();
    const small = "font: 8pt 'Figtree Variable', sans-serif; color: #555;";
    sheet.replaceSync(`@page { size: A4 ${wide ? 'landscape' : 'portrait'}; margin: 12mm 12mm 14mm;
      @bottom-left { content: "${cssText(trip.name)}"; ${small} }
      @bottom-right { content: "Page " counter(page) " of " counter(pages); ${small} } }`);
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
    const title = document.title;
    document.title = `${trip.name} - ${kind}`; // browsers suggest this as the PDF's file name
    return () => {
      document.adoptedStyleSheets = document.adoptedStyleSheets.filter((s) => s !== sheet);
      document.title = title;
    };
  }, [trip.name, kind, wide]);
  const days = it.days.length;
  return (
    <div className="print-sheet min-h-dvh bg-[#e9e7e2] print:min-h-0 print:bg-white">
      <div className="flex items-center gap-3 border-b border-line bg-white p-3 print:hidden">
        <Link to={`/trips/${trip.id}/more`} aria-label="Back to the trip" className="grid size-11 shrink-0 place-items-center"><ArrowLeft size={20} aria-hidden /></Link>
        <p className="flex-1 text-sm">A4 {wide ? 'landscape' : 'portrait'}. Leave the scale at 100% when you print.</p>
        <Button disabled={!ready} onClick={() => window.print()}><Printer size={18} aria-hidden /> Print</Button>
      </div>
      <main className={`mx-auto bg-white p-4 text-[9.5pt] leading-snug sm:my-6 sm:p-[12mm] sm:shadow-lg print:m-0 print:w-auto print:max-w-none print:p-0 print:shadow-none ${wide ? 'max-w-[297mm]' : 'max-w-[210mm]'}`}>
        <header className="mb-[4mm] border-b-[1.5pt] border-brand pb-[2mm]">
          <h1 className="text-[20pt] leading-tight font-bold">{trip.name}</h1>
          <p>{formatDate(it.days[0]!.date)} to {formatDate(it.days.at(-1)!.date)} · {days} day{days > 1 ? 's' : ''}</p>
        </header>
        {children}
      </main>
    </div>
  );
}
