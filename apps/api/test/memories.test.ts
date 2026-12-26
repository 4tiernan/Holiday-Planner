import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { toLocalInput, type Photo } from '@hp/shared';
import { safeName } from '../src/modules/export.ts';
import { makeApp } from './helpers.ts';

const jpeg = (exif = true) => {
  const img = sharp({ create: { width: 600, height: 300, channels: 3, background: 'teal' } });
  return (exif ? img.withExif({ IFD0: { Model: 'SECRET-CAMERA' }, IFD2: { DateTimeOriginal: '2027:01:10 18:45:00' }, IFD3: { GPSLatitude: '43/1 0/1 0/1', GPSLatitudeRef: 'S' } }).withMetadata({ orientation: 6 }) : img).jpeg().toBuffer();
};

async function setup() {
  const t = await makeApp();
  const [owner, viewer] = [await t.user('owner'), await t.user('viewer')];
  const base = `/trips/${(await owner.request('POST', '/trips', { name: 'NZ: "best" <b>trip</b>', startDate: '2027-01-10' })).json().id}`;
  await owner.request('POST', `${base}/members`, { email: 'viewer@example.com', role: 'viewer' });
  const dayId = (await owner.request('GET', `${base}/itinerary`)).json().days[0].id;
  const stop = (await owner.request('POST', `${base}/stops`, { dayId, kind: 'visit', name: '../../Lake <script>alert(1)</script>', lat: -44, lng: 170.48 })).json().id;
  return { ...t, owner, viewer, base, stop, files: () => readdirSync(join(t.config.dataDir, 'files', 'photos')) };
}

describe('photos', () => {
  it('has a test photo that really is sideways and tagged', async () => {
    const m = await sharp(await jpeg()).metadata();
    expect([m.orientation, m.width, m.exif?.includes('SECRET-CAMERA')]).toEqual([6, 600, true]);
  });

  it('keeps the date in local time, and drops location and camera details', async () => {
    const { owner, viewer, base, stop, files } = await setup();
    const p = (await owner.request('POST', `${base}/photos?stopId=${stop}`, await jpeg())).json() as Photo;
    expect(toLocalInput(p.takenAt!, 'Pacific/Auckland')).toBe('2027-01-10T18:45');
    expect([p.width, p.height]).toEqual([300, 600]); // turned upright
    const res = await viewer.request('GET', `${base}/photos/${p.id}/content`);
    expect((await sharp(res.rawPayload).metadata()).exif).toBeUndefined();
    expect(res.rawPayload.includes('SECRET-CAMERA')).toBe(false);
    expect((await viewer.request('GET', `${base}/photos/${p.id}/content?size=thumb`)).headers['content-type']).toBe('image/webp');
    expect((await owner.request('POST', `${base}/photos`, Buffer.from('<svg/>'))).statusCode).toBe(400);
    expect(files()).toHaveLength(2);
    // Photos outlive their stop, but not the trip.
    await owner.request('DELETE', `${base}/stops/${stop}`);
    expect((await owner.request('GET', `${base}/photos`)).json()[0].stopId).toBeNull();
    await owner.request('DELETE', base);
    expect(files()).toHaveLength(0);
  });
});

describe('export', () => {
  it('makes a safe archive that respects what the person may see', async () => {
    const { owner, viewer, base, stop } = await setup();
    for (let i = 0; i < 2; i++) await owner.request('POST', `${base}/photos?stopId=${stop}`, await jpeg());
    const doc = (name: string, hidden: boolean) => owner.request('POST', `${base}/documents?name=${name}&editorsOnly=${hidden}`, Buffer.from('%PDF-1.4'));
    await doc('visible.pdf', false);
    await doc('secret.pdf', true);
    const unzip = async (who: typeof owner) => {
      const res = await who.request('GET', `${base}/export`);
      expect(res.headers['content-disposition']).toContain('attachment');
      const dir = mkdtempSync(join(tmpdir(), 'hp-zip-'));
      writeFileSync(join(dir, 'a.zip'), res.rawPayload);
      // bsdtar on Windows and macOS reads zips; Linux CI has unzip.
      if (process.platform === 'linux') execFileSync('unzip', ['-q', 'a.zip'], { cwd: dir });
      else execFileSync(process.platform === 'win32' ? 'C:/Windows/System32/tar.exe' : 'tar', ['-xf', 'a.zip'], { cwd: dir });
      return { dir, list: readdirSync(dir, { recursive: true }).map((f) => String(f).replaceAll('\\', '/')) };
    };
    const mine = await unzip(owner);
    expect(mine.list.filter((f) => f.endsWith('.jpg'))).toHaveLength(2);
    expect(mine.list.some((f) => f.endsWith('secret.pdf'))).toBe(true);
    const html = readFileSync(join(mine.dir, 'index.html'), 'utf8');
    expect(html).not.toContain('<script>');
    expect(html).not.toContain('<b>trip');
    const theirs = await unzip(viewer);
    expect(theirs.list.some((f) => f.endsWith('visible.pdf'))).toBe(true);
    expect(theirs.list.join()).not.toContain('secret');
    expect(readFileSync(join(theirs.dir, 'trip.json'), 'utf8')).not.toContain('secret');
  });
  it('makes file names safe everywhere', () => {
    expect(safeName('../../etc/passwd')).toBe('etc passwd');
    expect(safeName('a:b*c?"<>|')).toBe('a b c');
    expect(safeName('...')).toBe('Untitled');
  });
});

describe('packing and booking status', () => {
  it('only assigns people on the trip', async () => {
    const { owner, base, user } = await setup();
    const eve = await user('eve');
    const other = `/trips/${(await eve.request('POST', '/trips', { name: 'E', startDate: '2027-01-01' })).json().id}`;
    const stranger = (await eve.request('GET', `${other}/participants`)).json()[0].id;
    expect((await owner.request('POST', `${base}/packing`, { name: 'Hat', assigneeId: stranger })).statusCode).toBe(400);
    const item = (await owner.request('POST', `${base}/packing`, { name: 'Hat' })).json().id;
    expect((await owner.request('PATCH', `${base}/packing/${item}`, { done: true })).json().done).toBe(true);
    // Shared items stay shared when someone offers to bring them, and own items need an owner.
    const me = (await owner.request('GET', `${base}/participants`)).json()[0].id;
    const patch = async (body: object) => (await owner.request('PATCH', `${base}/packing/${item}`, body)).json();
    expect(await patch({ assigneeId: me })).toMatchObject({ assigneeId: me, shared: true });
    expect(await patch({ shared: false })).toMatchObject({ assigneeId: me, shared: false });
    expect(await patch({ assigneeId: null })).toMatchObject({ assigneeId: null, shared: true });
    expect((await eve.request('PATCH', `${other}/packing/${item}`, { done: false })).statusCode).toBe(404);
  });
  it('accepts a repeated status change but not a conflicting one', async () => {
    const { owner, base, stop } = await setup();
    const set = async (status: string, from: string) => (await owner.request('PATCH', `${base}/stops/${stop}/booking`, { status, from })).statusCode;
    expect([await set('booked', 'not_needed'), await set('booked', 'not_needed'), await set('not_booked', 'not_needed')]).toEqual([200, 200, 409]);
  });
});
