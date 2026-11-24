/* Beadify · Service Worker — offline-first static caching
   ESM era: index.html references ONE module entry; the rest of the code
   arrives as that entry's static import graph. We therefore precache the
   WHOLE graph by URL here (unversioned — the server sends no-cache for
   unversioned js/css, so install fetches are always fresh) under a CACHE
   name that tools/bump-version.js hashes over every js/css file on disk:
   any module edit rolls the entire cache ATOMICALLY, so a page can never
   mix old and new modules of one import graph. The versioned entry refs
   from index.html (js/app.js?v=…, css) and the worker (WORKER_ASSET,
   versioned by the same tool) are cached on top. */
'use strict';
const CACHE = 'beadify-ea3516ed';
const WORKER_ASSET = 'js/worker.js?v=9d45cf2d'; // tools/bump-version.js rewrites this literal with the ?v= hash
// The bare 'js/worker.js' value carried between bumps is itself a requestable
// URL, so an unbumped dev install precaches the very same file — no fallback
// branch needed. Install precaches WORKER_ASSET directly (see installPrecache):
// the old flow regex-mined `new Worker('js/…')` out of app.js's SOURCE TEXT,
// which silently stopped caching the worker the moment app.js refactored the
// call shape (template strings, constants, arg reorder) — offline features
// then degraded with no error anywhere.
// One shared cache handle for the SW's whole lifetime: the fetch handler used
// to caches.open() again on every cached response; the Cache object is stable
// per name, so the open is paid once here.
const cacheP = caches.open(CACHE);
// versioned entry ref inside a shell HTML — the same shape install's extras
// regex discovers; the navigation revalidate guard below uses it to tell
// "same-generation copy tweak" (safe to re-cache) from a NEXT-generation
// deploy (must not land in the still-current cache)
const ENTRY_RE = /(?:src|href)="(js\/app\.js\?v=?[A-Za-z0-9]+)"/;
const BASE_ASSETS = [
  './',
  './index.html',
  './js/colormath.js',
  './js/resample.js',
  './js/pipeline.js',
  './js/solver.js',
  './js/hull.js',
  './js/frontier.js',
  './js/apex.js',
  './js/perceptual.js',
  './js/adaptive.js',
  './js/physical.js',
  './js/calibrate.js',
  './js/observer.js',
  './js/vds.js',
  './js/advisor.js',
  './js/pdfwriter.js',
  './js/compareimage.js',
  './js/shoppingimage.js',
  './js/cardpaint.js', // shared card-painter engine of the two image exporters
  './js/appearance.js',
  './js/brands.js',
  './js/colorscience.js',
  './js/renderer.js',
  './js/cloud.js',
  './js/localdb.js',
  './js/shared.js',
  './js/app.js',
  './js/app-cloud.js',
  './js/app-stock.js',
  './js/app-shopping.js',
  './js/app-assembly.js',
  './js/app-editor.js',
  './js/app-export.js',
  './js/sw-register.js',
  // (worker.js deliberately NOT here: it is precached via WORKER_ASSET above,
  //  which carries the ?v= hash after a bump — the app only ever requests the
  //  hashed URL, so an unversioned base entry would be dead weight)
  './assets/favicon.svg',
  './manifest.webmanifest',
  // manifest icon PNGs (and the wide screenshot below): Add-to-Home-Screen
  // fetches them exactly when the user is offline-first — a
  // first-visit-then-offline install used to get the generic screenshot tile
  // instead of the app icon
  './assets/icon-192.png',
  './assets/icon-512.png',
  './assets/og-default.png', // manifest screenshots[0] — same offline-A2HS rationale
  './css/fonts.css', // self-hosted web fonts (sheet only; woff2 subsets load lazily via unicode-range)
];

// asset fetches are independent: a single failure (e.g. a 404'd asset or a
// flaky network) is skipped — the fetch handler's runtime fallbacks cover
// what is missing — EXCEPT the critical shell ('./index.html' + the entry
// js): without those the new cache cannot serve even the offline shell, so
// install deliberately FAILS (see the install handler) and the previous SW
// keeps serving the still-working old cache. Fetches run in PARALLEL: a
// serial loop here made cold-start/upgrade install time grow with N×RTT
// over ~28 assets.
//
// SINGLE-FLIGHT per URL: the shell read (versioned-ref discovery) and the
// precache loop both want ./index.html — the old flow fetched it TWICE,
// doubling ~100KB of the critical install path on slow links. Each URL gets
// one fetch, one cache.put (clone taken before any body read), one text()
// read at most.
async function installPrecache(cache) {
  const cached = new Set(); // urls successfully stored — install checks the shell here
  let appAsset = null; // versioned entry URL discovered from the shell (gate input below)
  const state = new Map(); // url -> { p:Promise<Response|null>, put:boolean, textP:Promise<string|null>|null }
  // discovery reads must bypass the HTTP cache ({cache:'reload'}): a stale
  // index.html served by an intermediate layer lists LAST version's ?v= hashes
  // and those old assets then land in the NEW cache, weakening the
  // atomic-roll guarantee. Only the discovery URLs (shell + versioned entry,
  // added below) pay the reload; immutable versioned assets and the base list
  // keep the default cache mode.
  const reload = new Set(['./index.html']);
  const getResp = url => {
    if (!state.has(url)) {
      state.set(url, {
        p: (async () => {
          try {
            const r = await fetch(url, reload.has(url) ? { cache: 'reload' } : undefined);
            return r && r.ok ? r : null;
          } catch (e) { return null; }
        })(),
        put: false, textP: null,
      });
    }
    return state.get(url);
  };
  const putOnce = async url => {
    const st = getResp(url);
    if (st.put) return; // flag set synchronously: concurrent callers put once
    st.put = true;
    const r = await st.p;
    if (r) { try { await cache.put(url, r.clone()); cached.add(url); } catch (e) {} }
  };
  const textOnce = async url => {
    const st = getResp(url);
    if (!st.textP) {
      st.textP = (async () => {
        await putOnce(url); // clone FIRST — a body read consumes the original
        const r = await st.p;
        if (!r) return null;
        try { return await r.text(); } catch (e) { return null; }
      })();
    }
    return st.textP;
  };
  const cacheAll = urls => Promise.all(urls.map(u => putOnce(u)));

  const extras = (async () => {
    // versioned js/css refs from the shell (content hashes injected by
    // tools/bump-version.js; the legacy ?v26 digit form still matches for
    // safely rolling old deployments)
    const html = await textOnce('./index.html');
    if (!html) return;
    const re = /(?:src|href)="([^"]+\.(?:js|css)\?v=?[A-Za-z0-9]+)"/g;
    const extra = [];
    let m;
    while ((m = re.exec(html)) !== null) extra.push(m[1]);
    // the versioned entry js is the one asset the install shell gate depends
    // on — fetch it as fresh as the shell itself (see the reload set above);
    // its URL is content-hashed, so an HTTP-cached copy is byte-identical and
    // this is pure defense in depth. Exposed to the install handler so the
    // gate can check BOTH entry spellings (bare + versioned).
    appAsset = extra.find(u => /js\/app\.js\?v=?[A-Za-z0-9]+/.test(u)) || null;
    if (appAsset) reload.add(appAsset);
    await cacheAll(extra);
  })();
  // WORKER_ASSET is precached by direct reference (no source-text mining —
  // see its definition above); putOnce dedupes with any same-URL base entry
  await Promise.all([cacheAll(BASE_ASSETS), extras, putOnce(WORKER_ASSET)]);
  return { cached, appAsset };
}

// CRITICAL SHELL gate: failing to cache the shell means the new CACHE cannot
// serve the app at all — throwing here fails this install (the browser keeps
// the previous SW alive and its old cache intact) instead of letting activate
// below delete the last working offline shell. Non-critical asset failures
// still just skip, as before.
self.addEventListener('install', e => {
  e.waitUntil((async () => {
    const cache = await cacheP; // shared module-level handle (install runs once per version)
    const { cached, appAsset } = await installPrecache(cache);
    // gate on BOTH entry spellings: the bare base key AND the versioned ?v=
    // URL the shell actually loads. A silent put-skip of just the versioned
    // entry used to pass install (the bare key was stored), activate then
    // deleted the previous cache, and that generation booted offline to 503
    // until the next bump.
    const missing = ['./index.html', './js/app.js', appAsset].filter(u => u && !cached.has(u));
    if (missing.length) throw new Error('precache incomplete, missing shell: ' + missing.join(', '));
    // 这里不再无条件 skipWaiting：立即夺权会让页面的 controllerchange 硬
    // reload 打断未持久化的图纸。升级换代必须「询问后再生效」——见下方
    // message 监听。首个安装本就没有旧控制器，浏览器会在安装完成后自行
    // 激活，不依赖消息触发。
  })());
});

// 「询问后再生效」的接管通道：install 完成的新 worker 停在 waiting，由页面
// （sw-register.js）在确认会话干净（无未保存改动）后 postMessage
// {type:'SKIP_WAITING'} 放行；有未保存改动时页面会推迟到 pagehide 才发，
// 让接管与页面消亡同时发生——当前会话零 reload、零丢图。
self.addEventListener('message', e => {
  if (e.data && e.data.type === 'SKIP_WAITING') self.skipWaiting();
});

self.addEventListener('activate', e => {
  e.waitUntil((async () => {
    // defense in depth for the install gate above (e.g. quota eviction since
    // install): never delete older caches until this CACHE holds the shell —
    // caches.match() then keeps finding the old shell and offline stays alive
    const cache = await cacheP;
    if (!(await cache.match('./index.html'))) return;
    const keys = await caches.keys();
    await Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)));
    await self.clients.claim();
  })());
});

// Strategy: API requests are always live (stale-while-revalidate would show a
// stale gallery and turn offline failures into opaque TypeErrors — the API
// gets an explicit offline JSON 503 instead). Navigations are app-shell-first
// with an offline fallback; everything else is stale-while-revalidate.
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  // Only handle same-origin (skip cross-origin fonts etc. — they cache via HTTP)
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/')) {
    e.respondWith(fetch(req).catch(() => new Response(
      JSON.stringify({ error: 'offline', code: 'offline' }),
      { status: 503, headers: { 'content-type': 'application/json; charset=utf-8' } }
    )));
    return;
  }
  e.respondWith((async () => {
    const cachePut = (resp, key) => {
      if (resp && resp.status === 200) {
        const copy = resp.clone();
        // a failed background write (quota/eviction pressure — iOS Safari
        // private mode, 7-day ITP eviction) must not surface as an
        // unhandledrejection inside the SW; the response is served regardless
        cacheP.then(c => c.put(key, copy)).catch(() => {});
      }
      return resp;
    };
    if (req.mode === 'navigate') {
      // navigations cache under a NORMALIZED key — path only, query stripped:
      // every '/?p=…' share/OG variant used to store its own full copy of the
      // shell HTML under the full URL, so the cache grew monotonically until
      // the next version bump (nothing evicts individual entries). '/?p=x' and
      // '/index.html?p=y' both land on the precached './' / './index.html'
      const shellKey = './' + url.pathname.replace(/^\/+/, '');
      // cached shell serves instantly; network refresh happens in the background
      const cachedShell = await caches.match(shellKey) || await caches.match('./index.html');
      // revalidate 写回收敛（P3）：SWR 后台抓回的壳若引用的是新一代 ?v= 入口
      // （部署边界已跨越），无条件 put 会把它覆写进「当前生效缓存」——壳先
      // 新、入口 js 还是旧代且新代 URL 未缓存，离线导航在这一窗口拿到新壳
      // 后直接 503。只有抓回的壳与缓存壳指向同一版本入口（部署只改了壳文
      // 案）才允许原地回写；跨代的新壳留给新一代 SW 的新 CACHE 原子接管
      // （见文件头）。无缓存壳（首访）直接写，不存在混代。读取失败按异代
      // 处理——宁可少一次回写，不可混代。
      const entryOf = async r => {
        try {
          const m = ENTRY_RE.exec(await r.clone().text());
          return m ? m[1] : null; // null = 壳未版本化（未 bump 的 dev 形态）
        } catch (e) { return undefined; }
      };
      // cache AND network both failing must still resolve a Response: letting
      // this promise resolve undefined turns navigation into a hard browser
      // network error with no explanation — synthesize a minimal offline page
      const net = fetch(req).then(async r => {
        if (r && r.status === 200) {
          let sameGen = !cachedShell;
          if (cachedShell) {
            const [fresh, old] = await Promise.all([entryOf(r), entryOf(cachedShell)]);
            sameGen = fresh !== undefined && fresh === old;
          }
          if (sameGen) {
            const copy = r.clone();
            // same failed-write tolerance as cachePut (quota/eviction pressure
            // must not surface inside the SW; the response is served regardless)
            cacheP.then(c => c.put(shellKey, copy)).catch(() => {});
          }
        }
        return r;
      }).catch(() => cachedShell || new Response(
        '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
        '<title>Beadify</title><p>当前离线，且离线界面尚未缓存完成。请恢复网络后重试。</p>',
        { status: 503, headers: { 'content-type': 'text/html; charset=utf-8' } }
      ));
      return cachedShell || net;
    }
    return caches.match(req).then(cached => {
      const fetchPromise = fetch(req).then(r => cachePut(r, req)).catch(() => cached);
      // same never-resolve-undefined discipline as the navigation branch: a
      // subresource that is neither cached nor fetchable used to make
      // respondWith settle with undefined — a bare network error with none of
      // the app's offline feedback. A typed 503 keeps devtools/console legible.
      return cached || fetchPromise.then(r => r || new Response('offline', {
        status: 503, headers: { 'content-type': 'text/plain; charset=utf-8' },
      }));
    });
  })());
});
