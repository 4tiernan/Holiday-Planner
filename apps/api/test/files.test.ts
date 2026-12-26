import { existsSync, mkdtempSync, readdirSync } from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FileStore } from '../src/lib/files.ts';
import { findOgImage, isBlockedAddress, safeFetch } from '../src/lib/safe-fetch.ts';
import { makeApp } from './helpers.ts';

const picture = () => sharp({ create: { width: 40, height: 20, channels: 3, background: 'teal' } });
const PDF = Buffer.from('%PDF-1.4\n%%EOF');

async function setup(overrides = {}) {
  const t = await makeApp({}, overrides);
  const [owner, viewer] = [await t.user('owner'), await t.user('viewer')];
  const trip = (await owner.request('POST', '/trips', { name: 'NZ', startDate: '2027-01-10' })).json().id;
  await owner.request('POST', `/trips/${trip}/members`, { email: 'viewer@example.com', role: 'viewer' });
  const base = `/trips/${trip}`;
  const day = (await owner.request('GET', `${base}/itinerary`)).json().days[0].id;
  const stop = (await owner.request('POST', `${base}/stops`, { dayId: day, kind: 'visit', name: 'A' })).json().id;
  const files = (kind: string) => readdirSync(join(t.config.dataDir, 'files', kind));
  return { ...t, owner, viewer, base, stop, files };
}

describe('SSRF protection', () => {
  it('blocks every non-public address', () => {
    for (const ip of [
      '127.0.0.1', '127.9.9.9', '10.1.2.3', '172.16.0.1', '172.31.255.255', '192.168.1.1', '169.254.169.254', '0.0.0.0',
      '100.64.0.1', '224.0.0.1', '255.255.255.255', '198.18.0.1', '::1', '::', 'fc00::1', 'fd12::1', 'fe80::1', 'ff02::1',
      '::ffff:127.0.0.1', '::ffff:7f00:1', '64:ff9b::7f00:1', '2002:7f00:1::', '2001::1', '2001:db8::1', 'not an ip',
    ]) expect(isBlockedAddress(ip), ip).toBe(true);
    for (const ip of ['1.1.1.1', '172.32.0.1', '2606:4700:4700::1111']) expect(isBlockedAddress(ip), ip).toBe(false);
  });

  it('refuses private hosts however they are written', async () => {
    for (const url of [
      'http://127.0.0.1/', 'http://localhost/', 'http://2130706433/', 'http://0x7f.1/', 'http://0177.0.0.1/', 'http://[::1]/',
      'http://[::ffff:127.0.0.1]/', 'http://192.168.0.1/', 'http://169.254.169.254/latest/meta-data/', 'http://1.1.1.1:8080/',
      'http://user:pass@1.1.1.1/', 'ftp://1.1.1.1/', 'file:///etc/passwd',
    ]) await expect(safeFetch(url, { maxBytes: 1000 }), url).rejects.toThrow();
  });

  let server: http.Server, origin: string;
  beforeAll(async () => {
    const jpeg = await picture().jpeg().toBuffer();
    server = http.createServer((req, res) => {
      const path = req.url!;
      const send = (type: string, body: string | Buffer, h = {}) => res.writeHead(200, { 'content-type': type, ...h }).end(body);
      if (path === '/pic.jpg') send('image/jpeg', jpeg);
      else if (path === '/page') send('text/html', `<html><meta property="og:image" content="/pic.jpg?a=1&amp;b=2"></html>`);
      else if (path.startsWith('/pic.jpg?a=1&b=2')) send('image/jpeg', jpeg);
      else if (path === '/evil-page') send('text/html', '<meta property="og:image" content="http://169.254.169.254/x.jpg">');
      else if (path === '/redirect') res.writeHead(302, { location: 'http://10.0.0.1/' }).end();
      else if (path === '/loop') res.writeHead(302, { location: '/loop' }).end();
      else if (path === '/fake.jpg') send('image/jpeg', '<script>alert(1)</script>');
      else if (path === '/bomb') send('text/html', gzipSync(Buffer.alloc(20_000_000)), { 'content-encoding': 'gzip' });
      else if (path === '/endless') {
        res.writeHead(200, { 'content-type': 'image/jpeg' });
        const t = setInterval(() => res.write(Buffer.alloc(500_000)), 1);
        res.on('close', () => clearInterval(t));
      } else if (path !== '/slow') res.writeHead(404).end();
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(() => { server.closeAllConnections(); server.close(); });
  // Lets only this test server through; every other address is checked as usual.
  const overrides = { allowAnyPort: true, isBlocked: (ip: string) => ip !== '127.0.0.1' && isBlockedAddress(ip) };
  const get = (path: string) => safeFetch(origin + path, { maxBytes: 5_000_000, ...overrides });

  it('checks every redirect, and limits size, expansion and time', async () => {
    await expect(get('/redirect')).rejects.toThrow('blocked address');
    await expect(get('/loop')).rejects.toThrow('too many redirects');
    await expect(get('/endless')).rejects.toThrow('too large');
    await expect(get('/bomb')).rejects.toThrow();
    const started = Date.now();
    await expect(get('/slow')).rejects.toThrow();
    expect(Date.now() - started).toBeLessThan(6500);
  }, 10_000);

  it('saves a re-encoded picture from an image or a page, with one error for everything else', async () => {
    const { owner, base, stop, files } = await setup({ safeFetchOverrides: overrides });
    const pull = (path: string) => owner.request('POST', `${base}/stops/${stop}/cover-from-url`, { url: origin + path });
    expect((await pull('/pic.jpg')).statusCode).toBe(200);
    expect((await pull('/page')).statusCode).toBe(200);
    expect(files('images')).toHaveLength(2); // the first cover was cleaned up
    const errors = new Set<string>();
    for (const p of ['/evil-page', '/fake.jpg', '/redirect', '/missing']) {
      const r = await pull(p);
      expect(r.statusCode, p).toBe(422);
      errors.add(r.body);
    }
    expect(errors.size).toBe(1);
  });

  it('reads og:image safely', () => {
    expect(findOgImage(`<META content='https://x.test/a.jpg' property='og:image'>`, 'https://x.test')).toBe('https://x.test/a.jpg');
    expect(findOgImage('<p>nothing</p>', 'https://x.test')).toBeNull();
    expect(findOgImage(`<meta property="og:title" content="a>b"><meta name=x content="1 < 2"><meta property="og:image" content="/b.png">`, 'https://x.test')).toBe('https://x.test/b.png');
    // Pages built to make the search slow. Before the patterns were tightened these took over a second.
    for (const hostile of ['<meta'.repeat(200_000), `<meta ${'a'.repeat(3900)}>`.repeat(250), `<meta ${'a '.repeat(1900)}>`.repeat(250), `<meta ${'a="'.repeat(1300)}>`.repeat(250)]) {
      const started = Date.now();
      findOgImage(hostile, 'https://x.test');
      expect(Date.now() - started, hostile.slice(0, 12)).toBeLessThan(400);
    }
  });
});

describe('covers', () => {
  it('strips metadata, limits size and rejects anything that is not a photo', async () => {
    const { owner, viewer, base, stop, files } = await setup();
    const put = (b: Buffer) => owner.request('PUT', `${base}/stops/${stop}/cover`, b);
    const big = await sharp({ create: { width: 3000, height: 1500, channels: 3, background: 'red' } })
      .withExif({ IFD0: { Copyright: 'SECRET-EXIF' }, IFD3: { GPSLatitude: '43/1 0/1 0/1' } }).jpeg().toBuffer();
    expect(big.includes('SECRET-EXIF')).toBe(true);
    const id = (await put(big)).json().stops[0].coverId;
    const res = await viewer.request('GET', `${base}/images/${id}`);
    const meta = await sharp(res.rawPayload).metadata();
    expect(meta).toMatchObject({ format: 'webp', width: 1600 });
    expect(meta.exif).toBeUndefined();
    expect(res.rawPayload.includes('SECRET-EXIF')).toBe(false);
    const cached = await viewer.request('GET', `${base}/images/${id}`, undefined, { 'if-none-match': res.headers.etag as string });
    expect(cached.statusCode).toBe(304);
    const gif = Buffer.from('GIF89a' + 'x'.repeat(50));
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>');
    const truncated = (await picture().jpeg().toBuffer()).subarray(0, 100);
    for (const b of [gif, svg, truncated, PDF]) expect((await put(b)).statusCode).toBe(400);
    expect(files('images')).toHaveLength(2);
    await owner.request('DELETE', `${base}/stops/${stop}`);
    expect(files('images')).toHaveLength(0);
  });
});

describe('storage', () => {
  it('refuses uploads before the disk is full, leaving nothing behind', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'hp-full-'));
    const store = new FileStore(dir, async () => 500_000_000);
    await expect(store.saveDocument(Buffer.from('x'))).rejects.toMatchObject({ statusCode: 507 });
    const png = await sharp({ create: { width: 4, height: 4, channels: 3, background: 'red' } }).png().toBuffer();
    await expect(store.savePhoto(png)).rejects.toMatchObject({ statusCode: 507 });
    await expect(store.saveCover(png)).rejects.toMatchObject({ statusCode: 507 });
    expect(readdirSync(join(dir, 'files'), { recursive: true, withFileTypes: true }).filter((f) => f.isFile())).toEqual([]);
  });
});

describe('document vault', () => {
  it('accepts only the allowed types, by content and by name', async () => {
    const { owner, base } = await setup();
    const png = await picture().png().toBuffer();
    const up = async (name: string, b: Buffer) => (await owner.request('POST', `${base}/documents?name=${encodeURIComponent(name)}`, b)).statusCode;
    expect(await up('pass.pdf', PDF)).toBe(201);
    expect(await up('shot.PNG', png)).toBe(201);
    expect(await up('notes.txt', Buffer.from('Gate 4, 9:30 — bring passports'))).toBe(201);
    for (const [name, b] of [
      ['page.html', Buffer.from('<html></html>')], ['page.txt', Buffer.from('<html><script>1</script></html>')], ['x.svg', Buffer.from('<svg/>')],
      ['x.js', Buffer.from('alert(1)')], ['x.pdf', Buffer.from('MZ fake')], ['x.exe', PDF], ['x.docm', Buffer.from('PK\x03\x04')],
      ['x.txt', Buffer.from([0, 1, 2])], ['x.txt', png], ['noextension', PDF], ['x.png', png.subarray(0, 20)], ['pass.pdf', Buffer.from('\n%PDF-1.4')],
    ] as [string, Buffer][]) expect(await up(name, b), name).toBe(400);
    expect(await up('big.pdf', Buffer.concat([PDF, Buffer.alloc(15 * 1024 * 1024)]))).toBe(413);
  });

  it('serves downloads only, with safe names', async () => {
    const { owner, base, files } = await setup();
    const name = '..\\..\\Mum’s "pass"\u202e.pdf';
    const doc = (await owner.request('POST', `${base}/documents?name=${encodeURIComponent(name)}`, PDF)).json();
    expect(doc.name).toBe('Mum’s "pass".pdf');
    const res = await owner.request('GET', `${base}/documents/${doc.id}/content`);
    expect(res.headers['content-disposition']).toMatch(/^attachment; filename="Mum_s _pass_.pdf"; filename\*=UTF-8''Mum%E2%80%99s/);
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.rawPayload.equals(PDF)).toBe(true);
    expect((await owner.request('PATCH', `${base}/documents/${doc.id}`, { name: 'evil.html' })).json().name).toBe('evil.html.pdf');
    expect(files('documents')).toEqual([doc.id]);
    await owner.request('DELETE', base);
    expect(files('documents')).toEqual([]);
  });

  it('hides "editors only" documents from viewers everywhere', async () => {
    const { owner, viewer, base, stop } = await setup();
    const doc = (await owner.request('POST', `${base}/documents?name=a.pdf&editorsOnly=true&stopId=${stop}`, PDF)).json();
    expect((await viewer.request('GET', `${base}/documents`)).json()).toEqual([]);
    expect((await viewer.request('GET', `${base}/itinerary`)).json().stops[0].documentCount).toBe(0);
    expect((await viewer.request('GET', `${base}/documents/${doc.id}/content`)).statusCode).toBe(404);
    expect((await owner.request('GET', `${base}/itinerary`)).json().stops[0].documentCount).toBe(1);
    // Deleting the stop keeps the document, and keeps it hidden.
    await owner.request('DELETE', `${base}/stops/${stop}`);
    expect((await owner.request('GET', `${base}/documents`)).json()[0]).toMatchObject({ id: doc.id, stopId: null, editorsOnly: true });
    expect((await viewer.request('GET', `${base}/documents`)).json()).toEqual([]);
  });

  it('checks permission before reading an upload, and needs the right content type', async () => {
    const { viewer, owner, base, config } = await setup();
    expect((await viewer.request('POST', `${base}/documents?name=a.pdf`, PDF)).statusCode).toBe(403);
    expect((await owner.request('POST', `${base}/documents?name=a.pdf`, PDF, { 'content-type': 'text/plain' })).statusCode).toBe(415);
    expect((await owner.request('POST', '/trips', PDF)).statusCode).toBe(415);
    expect(existsSync(join(config.dataDir, 'files', 'documents'))).toBe(true);
  });
});
