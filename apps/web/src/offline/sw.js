// Built into /sw.js by vite.config.ts, which fills in VERSION and FILES.
// Holds the app itself and map pieces already seen. Trip data never passes through here:
// it lives in IndexedDB, where it can be wiped on sign-out.
const VERSION = '__VERSION__';
const FILES = ['__FILES__'];
const SHELL = `shell-${VERSION}`;
const TILES = 'tiles-v1';
const EXTRAS = 'extras-v1';
const MAP = 'https://tiles.openfreemap.org';
const MAX_TILES = 2000;

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(SHELL).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: 'reload' })))));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('shell-') && k !== SHELL).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});
self.addEventListener('message', (e) => { if (e.data === 'activate') self.skipWaiting(); });

self.addEventListener('fetch', (e) => {
  const { request } = e;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin === MAP) {
    // Tiles, fonts and icons have versioned addresses. The style and tile index do not.
    const fixed = /\.(pbf|png|webp)$/.test(url.pathname);
    e.respondWith(fixed ? cacheFirst(request, TILES, MAX_TILES) : networkFirst(request, TILES));
    return;
  }
  if (url.origin !== self.location.origin || url.pathname.startsWith('/api')) return;
  if (request.mode === 'navigate') e.respondWith(caches.match('/index.html', { cacheName: SHELL }).then((r) => r ?? fetch(request)));
  else if (FILES.includes(url.pathname)) e.respondWith(caches.match(url.pathname, { cacheName: SHELL }).then((r) => r ?? fetch(request)));
  else if (url.pathname.startsWith('/pdfjs/')) e.respondWith(cacheFirst(request, EXTRAS, 300));
});

async function cacheFirst(request, name, max) {
  const cache = await caches.open(name);
  const hit = await cache.match(request);
  if (hit) return hit;
  const res = await fetch(request);
  if (res.ok) await store(cache, request, res, max);
  return res;
}
async function networkFirst(request, name) {
  const cache = await caches.open(name);
  try {
    const res = await fetch(request);
    if (res.ok) await store(cache, request, res);
    return res;
  } catch (err) {
    const hit = await cache.match(request);
    if (hit) return hit;
    throw err;
  }
}
async function store(cache, request, res, max) {
  try {
    await cache.put(request, res.clone());
    if (max && Math.random() < 0.02) {
      const keys = await cache.keys(); // oldest first
      await Promise.all(keys.slice(0, Math.max(0, keys.length - max)).map((k) => cache.delete(k)));
    }
  } catch {
    // Out of space: carry on without saving.
  }
}
