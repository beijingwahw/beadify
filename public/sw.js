/* Beadify · Service Worker — offline-first static caching
   Versioned JS/CSS assets are NOT hardcoded here: on install we parse
   index.html and cache every src/href with a ?vN query string. Bumping a
   version in index.html is therefore the only thing you must remember. */
'use strict';
const CACHE = 'beadify-v23';
const BASE_ASSETS = [
  './',
  './index.html',
  './js/colormath.js',
  './js/pipeline.js',
  './js/worker.js?v21',   // referenced from app.js (not index.html) — keep in sync with app.js
  './assets/favicon.svg',
  './manifest.webmanifest',
];

// Extract versioned js/css URLs from the app shell (e.g. "js/app.js?v29")
async function versionedAssetsFromShell() {
  const read = async url => {
    try {
      const resp = await fetch(url);
      if (resp && resp.ok) return await resp.text();
    } catch (e) {}
    try {
      const cached = await caches.match(url);
      if (cached) return await cached.text();
    } catch (e) {}
    return null;
  };
  const html = await read('./index.html');
  if (!html) return [];
  const re = /(?:src|href)="([^"]+\.(?:js|css)\?v\d+)"/g;
  const out = [];
  let m;
  while ((m = re.exec(html)) !== null) out.push(m[1]);
  return out;
}

self.addEventListener('install', e => {
  e.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    await cache.addAll(BASE_ASSETS);
    const extra = await versionedAssetsFromShell();
    await Promise.all(extra.map(u => fetch(u).then(r => {
      if (r && r.ok) { const copy = r.clone(); cache.put(u, copy); }
      return r;
    }).catch(() => {})));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// Strategy: stale-while-revalidate for app shell, network-first fallback.
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  // Only handle same-origin (skip cross-origin fonts etc. — they cache via HTTP)
  if (url.origin !== self.location.origin) return;
  e.respondWith(
    caches.match(req).then(cached => {
      const fetchPromise = fetch(req).then(resp => {
        // cache successful same-origin responses
        if (resp && resp.status === 200) {
          const copy = resp.clone();
          caches.open(CACHE).then(c => c.put(req, copy));
        }
        return resp;
      }).catch(() => cached); // offline fallback
      return cached || fetchPromise;
    })
  );
});
