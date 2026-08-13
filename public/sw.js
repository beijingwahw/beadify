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

// worker.js is referenced from app.js (not index.html). Resolve its versioned
// URL from the app bundle so there is a single source of truth (app.js).
async function workerAssetFromShell(shellAssets) {
  const appAsset = (shellAssets || []).find(u => /js\/app\.js\?v\d+/.test(u));
  if (!appAsset) return null;
  let src = null;
  try {
    const resp = await fetch(appAsset);
    if (resp && resp.ok) src = await resp.text();
  } catch (e) {}
  if (src === null) {
    try { const cached = await caches.match(appAsset); if (cached) src = await cached.text(); } catch (e) {}
  }
  if (!src) return null;
  const m = src.match(/new Worker\(['"]([^'"]+\.js(?:\?v\d+)?)['"]\)/);
  return m ? m[1] : null;
}

// install must never hard-fail: cache each asset one at a time and continue
// on any individual failure (e.g. a 404'd asset or a flaky network) — the
// fetch handler's runtime fallbacks cover what is missing
async function cacheAll(cache, urls) {
  for (const u of urls) {
    try {
      const resp = await fetch(u);
      if (resp && resp.ok) { const copy = resp.clone(); await cache.put(u, copy); }
    } catch (e) {}
  }
}

self.addEventListener('install', e => {
  e.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    await cacheAll(cache, BASE_ASSETS);
    const extra = await versionedAssetsFromShell();
    const workerAsset = await workerAssetFromShell(extra);
    if (workerAsset) extra.push(workerAsset);
    await cacheAll(cache, extra);
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// Strategy: app-shell-first for navigations (stale-while-revalidate with an
// offline fallback to the cached index.html), stale-while-revalidate otherwise.
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  // Only handle same-origin (skip cross-origin fonts etc. — they cache via HTTP)
  if (url.origin !== self.location.origin) return;
  e.respondWith((async () => {
    const cachePut = resp => {
      if (resp && resp.status === 200) {
        const copy = resp.clone();
        caches.open(CACHE).then(c => c.put(req, copy));
      }
      return resp;
    };
    if (req.mode === 'navigate') {
      // cached shell serves instantly; network refresh happens in the background
      const cachedShell = await caches.match(req) || await caches.match('./index.html');
      const net = fetch(req).then(cachePut).catch(() => cachedShell);
      return cachedShell || net;
    }
    return caches.match(req).then(cached => {
      const fetchPromise = fetch(req).then(cachePut).catch(() => cached);
      return cached || fetchPromise;
    });
  })());
});
