'use strict';
/* Service worker script-shim tests (own child process via test/run.js):
   - P2-7 navigations cache under a NORMALIZED key (path only, query stripped)
     — '/?p=…' variants each used to store their own shell copy
   - P2-8 discovery reads (shell + versioned entry) fetch with {cache:'reload'}
   - P2-9 worker precached via the WORKER_ASSET literal, decoupled from
     app.js's source shape (no `new Worker('js/…')` regex mining)
   - P2-10 one caches.open() for the SW's whole lifetime (shared handle)
   - P2-15/P2-33 install shell gate FAILS when the VERSIONED entry put is
     skipped (bare './js/app.js' stored alone used to pass the gate)
   - P2-33 activate deletes a pre-seeded OLD cache name, keeps the current one
   - P2-32 offline /api/* answers the JSON 503 {error,code:'offline'} that
     app-cloud.js cloudErrMsg parses; non-api paths keep the plain fallbacks
   - offline navigation (no cache + dead network) resolves a 503 Response,
     never undefined
   - P3/A8-1 navigation revalidate never writes a NEXT-generation shell into
     the CURRENT cache (same-generation copy tweaks still refresh it)
   - P3/A8-2 takeover is message-gated: install never skips waiting on its
     own; only a {type:'SKIP_WAITING'} postMessage releases the worker
     (sw-register.js sends it when the session is clean, or at pagehide)
   - P3/A8-13a base-asset assertions are REAL: every BASE_ASSETS entry is
     fetched once and cached once (the old notDeepStrictEqual vs a Map miss
     passed vacuously when the base fetch never happened) */
const assert = require('node:assert');

const prevSelf = globalThis.self, prevCaches = globalThis.caches, prevFetch = globalThis.fetch;

module.exports = (async () => {
  const putCalls = [];
  let openCalls = 0;
  let putFailsFor = null; // exact URL whose cache.put rejects (gate failure arms)
  let skipWaitingCalls = 0;
  const deletedCaches = [];
  let cacheKeys = null; // caches.keys() result — seeded for the activate test
  const fakeCache = {
    put: async (k, r) => { if (String(k) === putFailsFor) throw new Error('quota'); putCalls.push(String(k)); },
    match: async () => undefined,
  };
  const caches = {
    open: async () => { openCalls++; return fakeCache; },
    match: async () => undefined,
    keys: async () => (cacheKeys || []).slice(),
    delete: async k => { deletedCaches.push(k); return true; },
  };
  const fetchOpts = new Map(); // url -> options object of the LAST fetch
  const fetchCounts = new Map();
  const html = '<script src="js/app.js?v=abc12345" type="module"></script><link href="css/style.css?v=abc12345" rel=stylesheet>';
  // constant indirection: the OLD regex (`new Worker('js/…')`) cannot recover
  // the worker URL from this shape — which is exactly the fragility P2-9
  // removes. The worker must still be precached.
  const appSrc = "const WORKER_URL='js/worker.js?v=def67890';const w=new Worker(WORKER_URL,{type:'module'});";
  const fetchLike = async (url, opts) => {
    const u = String(url);
    fetchCounts.set(u, (fetchCounts.get(u) || 0) + 1);
    fetchOpts.set(u, opts);
    let body = '';
    if (u === './index.html') body = html;
    else if (u.includes('app.js')) body = appSrc;
    return { ok: true, status: 200, clone() { return this }, text: async () => body };
  };
  const listeners = {};
  globalThis.self = {
    addEventListener: (t, fn) => { listeners[t] = fn },
    skipWaiting: async () => { skipWaitingCalls++; },
    clients: { claim: async () => {} },
    location: { origin: 'http://x' },
  };
  globalThis.caches = caches;
  globalThis.fetch = fetchLike;
  try {
    require('../public/sw.js');
    assert.ok(listeners.install && listeners.activate && listeners.fetch, 'SW registers its listeners');

    const settle = () => new Promise(r => setTimeout(r, 10));

    // ---- install ----
    const iev = { waitUntil: p => { iev._p = p } };
    listeners.install(iev);
    await iev._p;

    // P2-9: worker precached via the WORKER_ASSET literal — no source mining.
    // The literal is 'js/worker.js' pre-bump and 'js/worker.js?v=<hash>' once
    // tools/bump-version.js rewrites it, so assert against the source value.
    const swSrc = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'public', 'sw.js'), 'utf8');
    const wa = /const WORKER_ASSET = '([^']+)'/.exec(swSrc);
    assert.ok(wa, 'sw.js declares its WORKER_ASSET literal');
    assert.ok(putCalls.includes(wa[1]), `worker precached at the WORKER_ASSET url (${wa[1]})`);
    assert.ok(!putCalls.some(k => k !== wa[1] && k.includes('worker.js')), 'no other/mined worker URL (source shape decoupled)');
    assert.ok(putCalls.includes('js/app.js?v=abc12345'), 'versioned entry discovered from the shell still cached');

    // P2-8: discovery reads bypass the HTTP cache
    assert.deepStrictEqual(fetchOpts.get('./index.html'), { cache: 'reload' }, 'shell discovery fetched with cache:reload');
    assert.deepStrictEqual(fetchOpts.get('js/app.js?v=abc12345'), { cache: 'reload' }, 'versioned entry fetched with cache:reload');
    // A8-13a: this used to be a notDeepStrictEqual against the Map miss —
    // vacuously true if './js/app.js' was never fetched at all. Prove the base
    // fetch HAPPENED (count 1) and carried NO options (undefined), and that
    // every BASE_ASSETS entry from the source actually landed in the cache.
    assert.strictEqual(fetchCounts.get('./js/app.js'), 1, 'base entry ./js/app.js really fetched (once, single-flight)');
    assert.strictEqual(fetchOpts.get('./js/app.js'), undefined, 'base asset fetches carry no options (undefined, not {cache:"reload"})');
    const baseArr = /const BASE_ASSETS = \[([\s\S]*?)\];/.exec(swSrc);
    assert.ok(baseArr, 'sw.js declares its BASE_ASSETS list');
    const baseList = [...baseArr[1].matchAll(/'(\.\/[^']*)'/g)].map(m => m[1]); // [^']* — the bare './' root entry parses too
    assert.ok(baseList.length >= 20, 'BASE_ASSETS list parsed non-trivially (got ' + baseList.length + ')');
    for (const u of baseList) {
      assert.ok(putCalls.includes(u), `base asset ${u} cached by install`);
      assert.strictEqual(fetchCounts.get(u), 1, `base asset ${u} fetched exactly once (single-flight)`);
    }
    // A8-13a follow-up: the loop above is LIST-driven — dropping an entry from
    // BASE_ASSETS itself used to pass green (the loop just shrank with the
    // list, and only fonts.css had a side pin elsewhere). Cross-check the list
    // against the js/ directory in BOTH directions: every module except
    // worker.js (precached via WORKER_ASSET instead) must keep its unversioned
    // base entry, and no stale entry may outlive its file.
    const pathMod = require('node:path'), fsMod = require('node:fs');
    const jsOnDisk = fsMod.readdirSync(pathMod.join(__dirname, '..', 'public', 'js')).filter(f => f.endsWith('.js') && f !== 'worker.js');
    for (const f of jsOnDisk) {
      assert.ok(baseList.includes('./js/' + f),
        `BASE_ASSETS covers js/${f} (a dropped entry silently degrades that module's offline start to the runtime fallback)`);
    }
    for (const u of baseList.filter(x => x.startsWith('./js/'))) {
      assert.ok(jsOnDisk.some(f => u === './js/' + f),
        `BASE_ASSETS entry ${u} matches no file in public/js (stale after a rename/delete)`);
    }
    // non-js essentials: manifest icons/screenshots are cross-pinned in
    // test/assets.test.js, but the manifest itself and the font sheet have no
    // other owner — a drop of either used to leave EVERY suite green while
    // offline A2HS / offline fonts silently degraded. Pin them by name, and
    // existence-check every base entry against public/ for staleness.
    for (const essential of ['./', './index.html', './manifest.webmanifest', './css/fonts.css']) {
      assert.ok(baseList.includes(essential), `BASE_ASSETS keeps the offline-shell essential ${essential}`);
    }
    for (const u of baseList) {
      if (u === './') continue;
      assert.ok(fsMod.existsSync(pathMod.join(__dirname, '..', 'public', u.replace(/^\.\//, ''))),
        `BASE_ASSETS entry ${u} exists in public/ (stale after a rename/delete)`);
    }

    // P2-10: exactly ONE caches.open for the module-level handle — install,
    // activate and every fetch response reuse it
    assert.strictEqual(openCalls, 1, 'caches.open called once (module-level shared handle)');

    // ---- P2-15/P2-33: install shell-gate FAILURE arms ----
    // A put failing ONLY for the versioned entry used to pass install (the
    // bare './js/app.js' base entry was stored, so the gate saw a complete
    // shell); activate then deleted the previous cache and that generation
    // booted offline to 503. Both entry spellings must now fail install.
    const runInstall = () => {
      const ev = { waitUntil: p => { ev._p = p } };
      listeners.install(ev);
      return ev._p;
    };
    putFailsFor = 'js/app.js?v=abc12345';
    await assert.rejects(runInstall(), /missing shell: js\/app\.js\?v=abc12345$/, 'versioned-entry put failure rejects install');
    putFailsFor = './js/app.js';
    await assert.rejects(runInstall(), /missing shell: \.\/js\/app\.js$/, 'bare-key put failure rejects install');
    putFailsFor = null;
    // A8-2: install NEVER skips waiting on its own — takeover is gated behind
    // the SKIP_WAITING message channel (unsaved-work-safe upgrades; failed
    // installs of course never reach the channel either)
    assert.strictEqual(skipWaitingCalls, 0, 'install never calls skipWaiting directly (message channel gates takeover)');
    assert.strictEqual(openCalls, 1, 're-running install still reuses the shared cache handle');

    // ---- A8-2: SKIP_WAITING message channel ----
    assert.ok(listeners.message, 'SW registers a message listener for the takeover channel');
    listeners.message({ data: { type: 'SKIP_WAITING' } });
    await settle();
    assert.strictEqual(skipWaitingCalls, 1, 'SKIP_WAITING message triggers skipWaiting');
    listeners.message({ data: { type: 'some-other-message' } });
    listeners.message({}); // no data payload at all
    await settle();
    assert.strictEqual(skipWaitingCalls, 1, 'any other message never triggers skipWaiting');

    // ---- activate (defense gate: no shell in cache -> keep old caches) ----
    const aev = { waitUntil: p => { aev._p = p } };
    listeners.activate(aev);
    await aev._p; // must not throw and must not delete anything unseen
    assert.strictEqual(openCalls, 1, 'activate reuses the shared cache handle');

    // ---- P2-33: activate DELETE branch — old cache removed, current kept ----
    // The stubs above (match always undefined) meant this arm never ran. Seed
    // the shell hit plus an old-generation cache name — derived from the CACHE
    // literal in sw.js (tools/bump-version.js rewrites its hash, so never
    // hard-code it here, same discipline as WORKER_ASSET above).
    const cacheName = /const CACHE = '([^']+)'/.exec(swSrc)[1];
    const oldCacheName = cacheName.replace(/-[^-]+$/, '-stale0000');
    fakeCache.match = async k => (k === './index.html' ? { ok: true } : undefined);
    cacheKeys = [oldCacheName, cacheName];
    const aev2 = { waitUntil: p => { aev2._p = p } };
    listeners.activate(aev2);
    await aev2._p;
    assert.deepStrictEqual(deletedCaches, [oldCacheName], 'old-generation cache deleted, current cache kept');
    fakeCache.match = async () => undefined; // restore the miss stub for the fetch tests

    // ---- P2-7: navigation with query -> ONE put under the normalized key ----
    putCalls.length = 0;
    const nav = url => {
      const ev = { request: { method: 'GET', url, mode: 'navigate' }, respondWith: p => { ev._r = p } };
      listeners.fetch(ev);
      return ev._r;
    };
    await nav('http://x/?p=abc123');
    await nav('http://x/?p=other'); // second share-link variant
    await settle(); // let the background puts land
    assert.deepStrictEqual(putCalls, ['./', './'], 'each variant puts once under the SAME normalized key ./');
    assert.ok(!putCalls.some(k => k.includes('?p=')), 'the full query URL is never a cache key');

    // ---- offline navigation: cache miss + network failure -> 503 page ----
    globalThis.fetch = async () => { throw new Error('offline'); };
    const off = await nav('http://x/somewhere');
    assert.ok(off, 'offline navigation still resolves a Response (never undefined)');
    assert.strictEqual(off.status, 503, 'offline navigation yields 503');
    assert.ok(String(await off.text()).includes('当前离线'), 'offline page explains the situation');

    // ---- P2-32: offline /api/* -> JSON 503 {error,code:'offline'} ----
    // app-cloud.js cloudErrMsg maps {status:503, body.code:'offline'} to its
    // 当前离线 toast — pin the exact JSON shape the SW synthesizes so the
    // frontend parse stays wired end-to-end.
    {
      const ev = { request: { method: 'GET', url: 'http://x/api/patterns', mode: 'cors' }, respondWith: p => { ev._r = p } };
      listeners.fetch(ev);
      const api = await ev._r;
      assert.strictEqual(api.status, 503, 'offline api request answers 503');
      assert.strictEqual(api.headers.get('content-type'), 'application/json; charset=utf-8', 'api offline body is JSON');
      const body = JSON.parse(await api.text());
      assert.strictEqual(body.error, 'offline', 'api offline body.error');
      assert.strictEqual(body.code, 'offline', 'api offline body.code — the field cloudErrMsg keys on');
    }

    // ---- offline SUBRESOURCE: same never-undefined discipline (P2-E) ----
    // the subresource branch used to resolve respondWith(undefined) — a bare
    // network error with none of the app's offline feedback. A typed 503 now.
    // Also the NON-api counterpart of the JSON branch above: offline non-api
    // paths keep the plain-text fallback, never the api error body.
    {
      const ev = { request: { method: 'GET', url: 'http://x/js/app.js?v=abc12345', mode: 'no-cors' }, respondWith: p => { ev._r = p } };
      listeners.fetch(ev);
      const sub = await ev._r;
      assert.ok(sub, 'offline subresource resolves a Response (never undefined)');
      assert.strictEqual(sub.status, 503, 'offline subresource answers 503');
      assert.strictEqual(sub.headers.get('content-type'), 'text/plain; charset=utf-8', 'typed body');
      assert.strictEqual(await sub.text(), 'offline', 'non-api offline fallback body');
    }

    // ---- A8-1: navigation revalidate never writes a NEXT-GENERATION shell
    // into the CURRENT cache ----
    // The SWR revalidate branch used to cache.put the fresh HTML unconditionally:
    // right after a deploy (before the new SW's new CACHE adopts) that overwrote
    // the still-current-generation shell with one referencing ?v=<new> entries
    // this cache does not hold — offline navigation in that window served the
    // new shell, missed its entry js, and 503'd. Same-generation rewrites
    // (copy-only deploys) and unversioned dev shells must still refresh.
    {
      const shellFor = body => ({ status: 200, clone() { return this; }, text: async () => body });
      const oldHtml = html; // entry v=abc12345 — what the current cache holds
      const nextGen = html.replace('js/app.js?v=abc12345', 'js/app.js?v=9999zzzz');
      let navHtml = nextGen;
      caches.match = async () => shellFor(oldHtml); // current cache = gen 1
      globalThis.fetch = async () => shellFor(navHtml);
      putCalls.length = 0;
      await nav('http://x/');
      await settle();
      assert.deepStrictEqual(putCalls, [], 'cross-generation shell is NOT written into the current cache');
      // same generation (copy-only deploy): the refresh still lands, under the
      // normalized key
      navHtml = oldHtml + '<!-- copy tweak -->';
      await nav('http://x/?p=q');
      await settle();
      assert.deepStrictEqual(putCalls, ['./'], 'same-generation shell still refreshes the cache');
      // unversioned dev shell (no ?v= on either side): plain SWR preserved
      navHtml = oldHtml.replace(/\?v=abc12345/g, '');
      caches.match = async () => shellFor(navHtml);
      putCalls.length = 0;
      await nav('http://x/');
      await settle();
      assert.deepStrictEqual(putCalls, ['./'], 'unversioned dev shells keep plain SWR revalidation');
      // a shell read that FAILS mid-compare fails safe: no write
      caches.match = async () => ({ status: 200, clone() { throw new Error('gone'); }, text: async () => oldHtml });
      navHtml = oldHtml;
      putCalls.length = 0;
      await nav('http://x/');
      await settle();
      assert.deepStrictEqual(putCalls, [], 'unreadable cached shell fails safe (no cross-generation gamble)');
      caches.match = async () => undefined; // restore the miss stub
    }

    assert.strictEqual(openCalls, 1, 'fetch responses reuse the shared handle too');

    console.log('   sw: normalized nav cache keys + reload-mode discovery + WORKER_ASSET precache + single cache handle + offline 503 (nav + subresource + api JSON) + shell-gate failure arms + old-cache cleanup');
  } finally {
    globalThis.self = prevSelf; globalThis.caches = prevCaches; globalThis.fetch = prevFetch;
  }
})().catch(e => { console.error(e); process.exit(1); });
