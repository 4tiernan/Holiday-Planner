import { lookup as dnsLookup } from 'node:dns/promises';
import http from 'node:http';
import https from 'node:https';
import { BlockList, isIP, isIPv4 } from 'node:net';
import { networkInterfaces } from 'node:os';
import { promisify } from 'node:util';
import { brotliDecompress, gunzip, inflate } from 'node:zlib';

const TIMEOUT_MS = 5000;
const MAX_REDIRECTS = 3;

const blocked = new BlockList();
for (const [net, bits] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12],
  ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15],
  ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
] as const) blocked.addSubnet(net, bits, 'ipv4');
// Inside the public range below, but these can carry or tunnel to other addresses.
for (const [net, bits] of [['2001::', 23], ['2001:db8::', 32], ['2002::', 16], ['3fff::', 20]] as const)
  blocked.addSubnet(net, bits, 'ipv6');
// Home networks often use public IPv6 addresses, so also block whatever network we are on.
for (const i of Object.values(networkInterfaces()).flat())
  if (i && i.family === 'IPv6' && !i.internal) blocked.addSubnet(i.address, 64, 'ipv6');
const publicV6 = new BlockList();
publicV6.addSubnet('2000::', 3, 'ipv6');

/** True for anything that is not a normal public internet address. */
export function isBlockedAddress(ip: string) {
  if (isIPv4(ip)) return blocked.check(ip, 'ipv4');
  if (!isIP(ip)) return true;
  // Allowlist: rules out loopback, unique-local, link-local, mapped IPv4 and NAT64 in one go.
  return !publicV6.check(ip, 'ipv6') || blocked.check(ip, 'ipv6');
}

export class SafeFetchError extends Error {}

export interface SafeFetchOptions {
  maxBytes: number;
  /** Replaced only in tests, which need a local server. */
  isBlocked?: (ip: string) => boolean;
  allowAnyPort?: boolean;
}
export interface Fetched { url: string; contentType: string; body: Buffer }

export async function safeFetch(input: string, opts: SafeFetchOptions): Promise<Fetched> {
  let url = new URL(input);
  const signal = AbortSignal.timeout(TIMEOUT_MS); // covers redirects and the whole download
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const res = await once(url, signal, opts);
    if ('location' in res) url = new URL(res.location, url);
    else return { ...res, url: url.href };
  }
  throw new SafeFetchError('too many redirects');
}

async function once(url: URL, signal: AbortSignal, opts: SafeFetchOptions) {
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new SafeFetchError('scheme');
  if (url.username || url.password) throw new SafeFetchError('credentials');
  if (url.port && !opts.allowAnyPort) throw new SafeFetchError('port');

  const host = url.hostname.replace(/^\[|\]$/g, '');
  const isBlocked = opts.isBlocked ?? isBlockedAddress;
  const addresses = isIP(host) ? [{ address: host, family: isIP(host) }] : await abortable(dnsLookup(host, { all: true }), signal);
  if (!addresses.length || addresses.some((a) => isBlocked(a.address))) throw new SafeFetchError('blocked address');
  const target = addresses.find((a) => a.family === 4) ?? addresses[0]!;

  return new Promise<{ location: string } | { contentType: string; body: Buffer }>((resolve, reject) => {
    const req = (url.protocol === 'https:' ? https : http).request(url, {
      signal,
      agent: false,
      // Connect to exactly the address that was checked, so DNS cannot change its answer in between.
      lookup: (_h, o, cb) =>
        o.all ? cb(null, [target] as never) : (cb as (e: null, a: string, f: number) => void)(null, target.address, target.family),
      headers: { 'user-agent': 'HolidayPlanner/0.2', accept: 'text/html,image/*', 'accept-encoding': 'gzip, deflate, br' },
    });
    req.on('error', reject);
    req.on('response', (res) => {
      res.on('error', reject);
      const status = res.statusCode ?? 0;
      if (status >= 300 && status < 400 && res.headers.location) {
        res.destroy();
        return resolve({ location: res.headers.location });
      }
      const tooBig = () => {
        res.destroy();
        reject(new SafeFetchError('too large'));
      };
      if (status !== 200) {
        res.destroy();
        return reject(new SafeFetchError(`status ${status}`));
      }
      if (Number(res.headers['content-length'] ?? 0) > opts.maxBytes) return tooBig();
      const chunks: Buffer[] = [];
      let size = 0;
      res.on('data', (c: Buffer) => {
        size += c.length;
        if (size > opts.maxBytes) return tooBig();
        chunks.push(c);
      });
      res.on('end', () => {
        decode(Buffer.concat(chunks), res.headers['content-encoding'], opts.maxBytes).then(
          (body) => resolve({ contentType: (res.headers['content-type'] ?? '').toLowerCase(), body }),
          reject,
        );
      });
    });
    req.end();
  });
}

function abortable<T>(p: Promise<T>, signal: AbortSignal) {
  return Promise.race([p, new Promise<never>((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }))]);
}

/** maxOutputLength stops a tiny compressed file from expanding without limit. */
async function decode(body: Buffer, encoding: string | undefined, maxOutputLength: number): Promise<Buffer> {
  switch (encoding?.trim().toLowerCase() || 'identity') {
    case 'identity': return body;
    case 'gzip': return promisify(gunzip)(body, { maxOutputLength });
    case 'deflate': return promisify(inflate)(body, { maxOutputLength });
    case 'br': return promisify(brotliDecompress)(body, { maxOutputLength });
    default: throw new SafeFetchError('encoding');
  }
}

const ENTITIES: Record<string, string> = { amp: '&', quot: '"', '#39': "'", '#x27': "'", '#38': '&', '#x26': '&' };

/** Finds og:image (or twitter:image) without running or rendering anything from the page. The patterns never rescan text, so a hostile page cannot stall the server. */
export function findOgImage(html: string, base: string): string | null {
  const found = new Map<string, string>();
  for (const [tag] of html.slice(0, 1_000_000).matchAll(/<meta\b[^<>]{1,4000}>/gi)) {
    const attrs = Object.fromEntries(
      [...tag.matchAll(/(?<![a-z:])([a-z:]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/gi)].map((m) => [m[1]!.toLowerCase(), m[2] ?? m[3] ?? m[4] ?? '']),
    );
    const name = (attrs.property ?? attrs.name ?? '').toLowerCase();
    if (attrs.content && !found.has(name)) found.set(name, attrs.content);
  }
  const raw = found.get('og:image:secure_url') ?? found.get('og:image') ?? found.get('og:image:url') ?? found.get('twitter:image');
  if (!raw) return null;
  const value = raw.trim().replace(/&(#?\w+);/g, (m, e: string) => ENTITIES[e.toLowerCase()] ?? m);
  return URL.canParse(value, base) ? new URL(value, base).href : null;
}
