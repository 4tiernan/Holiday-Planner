import { and, asc, eq, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { existsSync } from 'node:fs';
import yazl from 'yazl';
import {
  dayName, formatDuration, formatMoney, localDate, localTime, roleAtLeast, tally, tzLabel, type Itinerary, type Money, type Participant, type Photo,
} from '@hp/shared';
import { documents, packingItems, participants, photos, trips } from '../db/schema.ts';
import { audit } from '../lib/audit.ts';
import { loadMoney } from './money.ts';
import { photoShape } from './photos.ts';

type TripRow = typeof trips.$inferSelect;
interface FileRef { path: string; label: string }

/** Safe on Windows, macOS and Linux, and cannot point outside the folder it is unzipped to. */
export const safeName = (s: string) =>
  s.normalize('NFC').replace(/[<>:"/\\|?*\0-\x1f\x7f]/g, ' ').replace(/\s+/g, ' ').replace(/^[. ]+|[. ]+$/g, '').slice(0, 80).trim() || 'Untitled';

export async function exportRoutes(app: FastifyInstance) {
  const { db, files, itinerary } = app;

  app.get('/trips/:tripId/export', { config: { tripRole: 'viewer', rateLimit: { max: 6, timeWindow: '10 minutes' } }, exposeHeadRoute: false }, async (req, reply) => {
    const { id: tripId, role } = req.trip;
    const trip = db.select().from(trips).where(eq(trips.id, tripId)).get()!;
    const plan = itinerary.load(tripId, role);
    const money = loadMoney(db, tripId, role); // already leaves out what this person may not see
    const people = db.select({ id: participants.id, name: participants.name, userId: participants.userId }).from(participants).where(eq(participants.tripId, tripId)).orderBy(asc(participants.createdAt)).all();
    const packing = db.select().from(packingItems).where(eq(packingItems.tripId, tripId)).orderBy(asc(packingItems.createdAt)).all();
    const pics = db.select(photoShape).from(photos).where(eq(photos.tripId, tripId)).orderBy(asc(sql`coalesce(${photos.takenAt}, ${photos.createdAt})`)).all();
    const docs = db.select().from(documents)
      .where(and(eq(documents.tripId, tripId), roleAtLeast(role, 'editor') ? undefined : eq(documents.editorsOnly, false))).all();

    const zip = new yazl.ZipFile();
    const used = new Set<string>();
    const unique = (folder: string, name: string) => {
      const dot = name.lastIndexOf('.');
      const [stem, ext] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ''];
      let path = `${folder}/${safeName(stem)}${ext}`;
      for (let n = 2; used.has(path.toLowerCase()); n++) path = `${folder}/${safeName(stem)} (${n})${ext}`;
      used.add(path.toLowerCase());
      return path;
    };
    const stopFolder = (stopId: string | null) => {
      const s = plan.stops.find((x) => x.id === stopId);
      if (!s) return 'Other';
      return safeName(`Day ${String(s.number).padStart(2, '0')} - ${s.name}`);
    };
    // Photos are already compressed; storing them as they are is quicker.
    const add = (source: string, path: string, compress: boolean) => existsSync(source) && zip.addFile(source, path, { compress });

    const photoFiles = new Map<string, FileRef>();
    for (const p of pics) {
      const at = plan.stops.find((s) => s.id === p.stopId);
      const when = p.takenAt === null ? '' : `${localDate(p.takenAt, at?.tz ?? 'UTC')} ${localTime(p.takenAt, at?.tz ?? 'UTC').replace(':', '.')}`;
      const path = unique(`photos/${stopFolder(p.stopId)}`, `${when || 'Photo'}.jpg`);
      if (add(files.photoPath(p.id, false), path, false)) photoFiles.set(p.id, { path, label: p.caption });
    }
    const docFiles = new Map<string, FileRef[]>();
    for (const d of docs) {
      const path = unique(`documents/${d.stopId ? stopFolder(d.stopId) : 'Whole trip'}`, d.name);
      if (add(files.documentPath(d.id), path, true)) {
        const key = d.stopId ?? '';
        docFiles.set(key, [...(docFiles.get(key) ?? []), { path, label: d.name }]);
      }
    }

    const { version: _v, createdAt: _c, updatedAt: _u, start: _s, startLegs: _l, returnToStart: _r, ...tripInfo } = trip;
    const json = {
      exportedAt: new Date().toISOString(), trip: tripInfo, people: people.map(({ id, name }) => ({ id, name })), ...plan, ...money,
      packing: packing.map(({ id, name, assigneeId, shared, done }) => ({ id, name, assigneeId, shared: shared || !assigneeId, done })),
      photos: pics.map((p) => ({ ...p, file: photoFiles.get(p.id)?.path })),
      documents: docs.map((d) => ({ id: d.id, stopId: d.stopId, name: d.name, mime: d.mime, size: d.size })),
    };
    zip.addBuffer(Buffer.from(JSON.stringify(json, null, 2)), 'trip.json');
    zip.addBuffer(Buffer.from(summaryHtml(trip, plan, money, people, pics, photoFiles, docFiles)), 'index.html');
    zip.end();
    const out = zip.outputStream as NodeJS.ReadableStream & { destroy(): void };
    zip.on('error', (err: Error) => { req.log.error({ err }, 'export failed'); out.destroy(); });

    audit(req, 'trip.exported', { tripId });
    const name = `${safeName(trip.name)}.zip`;
    return reply.type('application/zip')
      .header('content-disposition', `attachment; filename="${name.replace(/[^\x20-\x7e]|[%"\\]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(name).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16)}`)}`)
      .send(out);
  });
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const href = (path: string) => esc(path.split('/').map(encodeURIComponent).join('/'));

function summaryHtml(
  trip: TripRow, plan: Itinerary, money: Money, people: Participant[], pics: Photo[], photoFiles: Map<string, FileRef>, docFiles: Map<string, FileRef[]>,
) {
  const day = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-AU', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
  const name = (id: string) => esc(people.find((p) => p.id === id)?.name ?? 'Someone');
  const cash = (n: number) => esc(formatMoney(n, trip.currency));
  const docs = (key: string) => (docFiles.get(key) ?? []).map((f) => `<a href="${href(f.path)}">${esc(f.label)}</a>`).join(', ');
  const gallery = (stopId: string | null) => {
    const list = pics.filter((p) => p.stopId === stopId && photoFiles.has(p.id));
    return list.length ? `<div class="g">${list.map((p) => { const f = photoFiles.get(p.id)!; return `<figure><a href="${href(f.path)}"><img loading="lazy" alt="${esc(f.label)}" src="${href(f.path)}"></a>${f.label ? `<figcaption>${esc(f.label)}</figcaption>` : ''}</figure>`; }).join('')}</div>` : '';
  };
  const t = tally(people.map((p) => p.id), money.expenses, money.payments);
  const para = (s: string) => (s ? `<p class="n">${esc(s)}</p>` : '');
  return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src 'self' file:; style-src 'unsafe-inline'"><title>${esc(trip.name)}</title>
<style>body{font:16px/1.5 system-ui,sans-serif;max-width:60rem;margin:2rem auto;padding:0 1rem;color:#17292b}h2{margin-top:2.5rem;border-bottom:2px solid #0f766e}.s{color:#5b6b6c}.n{white-space:pre-wrap}.g{display:grid;grid-template-columns:repeat(auto-fill,minmax(14rem,1fr));gap:.75rem}figure{margin:0}img{width:100%;height:12rem;object-fit:cover;border-radius:.5rem}td,th{text-align:left;padding:.25rem 1rem .25rem 0}</style>
<h1>${esc(trip.name)}</h1><p class="s">From ${day(trip.startDate)}, ${plan.days.length} days</p>${para(trip.notes)}
${plan.start ? `<p>Starts from ${esc(plan.start.name)}${plan.start.address ? `, ${esc(plan.start.address)}` : ''}${plan.start.leaveAt === null ? '' : `, leaving ${localTime(plan.start.leaveAt, plan.start.tz)}`}</p>` : ''}
${docs('') ? `<p>Trip documents: ${docs('')}</p>` : ''}
${plan.days.map((d, i) => `<h2>${esc(dayName(plan, d, i))}</h2><p class="s">${day(d.date)}</p>${para(d.notes)}
${plan.stops.filter((s) => s.dayId === d.id).map((s) => {
    const leg = plan.legs.find((l) => l.toId === s.id && l.dayId === d.id && !l.isReturn);
    return `<section><h3>${esc(s.name)}</h3><p class="s">${leg ? `${Math.round(leg.distanceKm)} km, ${formatDuration(leg.durationMin)}${leg.splitDays ? ` over ${leg.splitDays.length} days` : ''} from the last stop. ` : ''}Arrive ${localTime(s.arriveAt, s.tz)} ${esc(tzLabel(s.arriveAt, s.tz))}${s.kind === 'stay' ? `, ${s.nights} night${s.nights > 1 ? 's' : ''}` : ''}${s.address ? `<br>${esc(s.address)}` : ''}${s.booking.reference ? `<br>Booking ${esc(s.booking.reference)}` : ''}${s.booking.bookedUnder ? `<br>Booked under ${esc(s.booking.bookedUnder)}` : ''}</p>${para(s.notes)}${docs(s.id) ? `<p>Documents: ${docs(s.id)}</p>` : ''}${gallery(s.id)}</section>`;
  }).join('')}`).join('')}
${plan.start?.backAt != null ? `<p>Back at ${esc(plan.start.name)} ${localTime(plan.start.backAt, plan.start.tz)}, ${day(localDate(plan.start.backAt, plan.start.tz))}</p>` : ''}
${gallery(null) ? `<h2>More photos</h2>${gallery(null)}` : ''}
${money.expenses.length ? `<h2>Costs</h2><p>Total ${cash(t.total)}${t.estimated ? `, including ${cash(t.estimated)} of estimates` : ''}</p><table><tr><th>Person<th>Paid<th>Share</tr>${people.map((p) => `<tr><td>${esc(p.name)}<td>${cash(t.people[p.id]!.paid)}<td>${cash(t.people[p.id]!.share)}</tr>`).join('')}</table>${t.transfers.map((x) => `<p>${name(x.fromId)} owes ${name(x.toId)} ${cash(x.amount)}</p>`).join('')}` : ''}</html>`;
}
