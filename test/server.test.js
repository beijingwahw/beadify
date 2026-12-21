'use strict';
const assert = require('node:assert');
const { spawn, spawnSync } = require('node:child_process');
const path = require('node:path');
const http = require('node:http');
const net = require('node:net');
const { dbEnvClean, rawRequest: sharedRawRequest } = require('./helpers');

const PORT = 3999, BASE = `http://127.0.0.1:${PORT}`;

// raw HTTP request (fetch would normalize/validate the path client-side).
// P3-18: the shared helpers.rawRequest is the single implementation — this
// file used to carry its own copy and the two had drifted (string vs Buffer
// body, silent {status:0} vs reject on transport error). The thin wrapper
// keeps this suite's never-reject contract (malformed-path probes resolve
// with status 0 instead of throwing) while delegating the wire work
const rawRequest = (rawPath, rawHeaders) =>
  sharedRawRequest(PORT, rawPath, { headers: rawHeaders })
    .catch(() => ({ status: 0, body: '', headers: {} }));

// raw socket capture — Node's http client swallows interim responses; Early
// Hints (103) must be asserted on the actual wire bytes
function rawSocket(rawPath) {
  return new Promise(resolve => {
    const sock = net.connect(PORT, '127.0.0.1', () => {
      sock.write(`GET ${rawPath} HTTP/1.1\r\nHost: t\r\nConnection: close\r\n\r\n`);
    });
    let raw = '';
    sock.on('data', d => { raw += d.toString(); });
    sock.on('end', () => resolve(raw));
    sock.on('error', () => resolve(raw));
  });
}

// kill a spawned server's whole tree (run.js's killTree idiom, inlined so this
// suite stays standalone and never depends on helpers.js growing an export):
// plain kill() on the direct child orphans grandchildren, and an orphaned
// server keeps its port bound — poisoning every later run of this suite (the
// exact failure mode helpers.js's header documents)
function killTree(proc) {
  if (proc.killed || proc.exitCode !== null) return;
  if (process.platform === 'win32') {
    // /T = take the whole tree (spawned mock servers, cluster workers, …)
    spawnSync('taskkill', ['/PID', String(proc.pid), '/T', '/F'], { stdio: 'ignore' });
  } else {
    // negative pid = the child's whole process group when it leads one; the
    // group-miss (not a leader) falls back to the direct child
    try { process.kill(-proc.pid, 'SIGKILL'); } catch (e) {
      try { proc.kill('SIGKILL'); } catch (e2) { /* already gone */ }
    }
  }
}

function startServer(extraEnv) {
  return new Promise((resolve, reject) => {
    const p = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], {
      // dbEnvClean strips every backend selector (SUPABASE_*, DATABASE_URL,
      // SQLITE_PATH included) from the INHERITED env: a developer's exported
      // selector must not flip these db-off assertions into sqlite/local mode.
      // extraEnv is layered AFTER the clean so a test may deliberately point
      // the server at the db-on mock below (PORT still overridable, as ever)
      env: Object.assign(dbEnvClean(Object.assign({}, process.env, { PORT: String(PORT), HOST: '127.0.0.1' })), extraEnv || {}),
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '';
    // a start timeout must KILL the child before rejecting: the orphan would
    // keep holding the port and turn every later run into the same timeout
    const t = setTimeout(() => { killTree(p); reject(new Error('server start timeout\n' + out)); }, 5000);
    p.stdout.on('data', d => { out += d; if (out.includes('Beadify server')) { clearTimeout(t); resolve(p); } });
    p.stderr.on('data', d => { out += d; });
    p.on('exit', code => reject(new Error('server exited early: ' + code + '\n' + out)));
  });
}

async function main() {
  // spawned children get dbEnvClean(env) inside startServer — nothing to
  // delete in-process here; the cloud-disabled path below relies on that
  const srv = await startServer();
  try {
    // health
    let r = await fetch(BASE + '/api/health');
    assert.strictEqual(r.status, 200, 'health 200');
    assert.deepStrictEqual(await r.json(), { ok: true, db: false, redis: 'off', cache: { hits: 0, misses: 0, entries: 0, bytes: 0, variants: 0 }, og: { entries: 0, bytes: 0 }, list: { entries: 0, bytes: 0 }, enc: { entries: 0, og: 0 } }, 'health body (db off, no redis, cache/og/list zeros)');

    // ---- HEAD is GET minus the body (RFC 9110 §9.3.2, P2-A) ----
    // /api/patterns* and /api/og/* used to 405 a legal HEAD while /api/health
    // quietly allowed it; routing now normalizes HEAD->GET and Node suppresses
    // the body bytes (headers, content-length included, stay GET-shaped)
    {
      const hr = await fetch(BASE + '/api/health', { method: 'HEAD' });
      assert.strictEqual(hr.status, 200, 'HEAD /api/health -> 200');
      assert.strictEqual((await hr.arrayBuffer()).byteLength, 0, 'HEAD carries no body');
      assert.ok(Number(hr.headers.get('content-length')) > 0, 'HEAD keeps the GET-shaped content-length');
      const hp = await fetch(BASE + '/api/patterns', { method: 'HEAD' });
      assert.notStrictEqual(hp.status, 405, 'HEAD /api/patterns no longer 405s (routes as GET)');
      assert.strictEqual(hp.status, 503, 'HEAD /api/patterns answers the db-off 503 like GET');
      const hog = await fetch(BASE + '/api/og/00000000-0000-0000-0000-000000000000.png', { method: 'HEAD' });
      assert.notStrictEqual(hog.status, 405, 'HEAD /api/og/* no longer 405s either');
      // P3-17: pin the REAL behavior, not just "not 405" — db-off the og route
      // answers the same 503 db-disabled JSON GET serves (limiter, then
      // requireDb), with the GET-shaped content-length and a Node-suppressed
      // body, exactly like the HEAD /api/patterns leg above
      assert.strictEqual(hog.status, 503, 'HEAD /api/og/* answers the db-off 503 like GET');
      assert.ok((hog.headers.get('content-type') || '').includes('json'), 'HEAD og 503 is JSON');
      assert.ok(Number(hog.headers.get('content-length')) > 0, 'HEAD og keeps the GET-shaped content-length');
      assert.strictEqual((await hog.arrayBuffer()).byteLength, 0, 'HEAD og carries no body');
    }

    // static
    r = await fetch(BASE + '/');
    assert.strictEqual(r.status, 200, 'index 200');
    assert.ok((await r.text()).includes('Beadify'), 'index html served');
    // HTML entry is edge-cacheable (60s + SWR) but browsers keep revalidating:
    // no max-age — stale-shell safety rides on ?v= refs being immutable at edges
    assert.strictEqual(r.headers.get('cache-control'),
      'public, s-maxage=60, stale-while-revalidate=300', 'html edge-cached 60s + 5min SWR');
    r = await fetch(BASE + '/sw.js');
    assert.strictEqual(r.status, 200, 'sw 200');
    assert.ok((r.headers.get('cache-control') || '').includes('no-cache'), 'sw.js no-cache');
    r = await fetch(BASE + '/manifest.webmanifest');
    assert.ok((r.headers.get('cache-control') || '').includes('no-cache'), 'manifest no-cache');
    r = await fetch(BASE + '/js/app.js');
    assert.strictEqual(r.status, 200, 'js served');
    // ESM era: UNVERSIONED js/css must always revalidate (a max-age'd module
    // next to a freshly bumped entry could mix graph versions); only ?v=
    // URLs are content-addressed and cache long-term
    assert.ok((r.headers.get('cache-control') || '').includes('no-cache'), 'unversioned js no-cache');
    r = await fetch(BASE + '/js/app.js?v=deadbeef');
    assert.strictEqual(r.status, 200, 'versioned js served');
    assert.ok((r.headers.get('cache-control') || '').includes('immutable'), 'versioned js immutable');
    // fonts.css refs its woff2 subsets content-addressed (?v=sha256-8 of the
    // font bytes, tools/fetch-fonts.js): those URLs are immutable too, while
    // bare font paths keep the 1h default (they never change name on refetch)
    r = await fetch(BASE + '/fonts/fraunces-latin.woff2?v=deadbeef');
    assert.strictEqual(r.status, 200, 'versioned woff2 served');
    assert.ok((r.headers.get('cache-control') || '').includes('immutable'), 'versioned woff2 immutable');
    r = await fetch(BASE + '/fonts/fraunces-latin.woff2');
    assert.strictEqual(r.status, 200, 'unversioned woff2 served');
    assert.strictEqual(r.headers.get('cache-control'), 'public, max-age=3600', 'unversioned woff2 keeps the 1h default');
    r = await fetch(BASE + '/js/app.js');

    // ETag revalidation: 304 must have NO content-length/body (a naive
    // Buffer.from(String(null)) once emitted content-length: 4 with "null")
    const etag = r.headers.get('etag');
    assert.ok(etag, 'etag present on static assets');
    r = await fetch(BASE + '/js/app.js', { headers: { 'if-none-match': etag } });
    assert.strictEqual(r.status, 304, 'conditional GET -> 304');
    assert.strictEqual(r.headers.get('content-length'), null, '304 carries no content-length');
    assert.strictEqual((await r.text()).length, 0, '304 carries no body');
    assert.strictEqual(r.headers.get('etag'), etag, '304 echoes the etag');

    // compressible responses must declare Vary: Accept-Encoding (shared caches
    // otherwise may pin the wrong encoding variant for the same URL)
    r = await fetch(BASE + '/css/style.css', { headers: { 'accept-encoding': 'gzip' } });
    assert.ok((r.headers.get('vary') || '').toLowerCase().includes('accept-encoding'), 'vary: accept-encoding present');
    assert.ok(['gzip', 'br'].includes(r.headers.get('content-encoding')), 'gzip negotiated');

    // zstd negotiation mirrors the API layer (zstd > br > gzip, feature-detected
    // in lib/static.js: Node < 23.8 serves a zstd-only client identity, NOT br)
    const hasZstd = typeof require('node:zlib').zstdCompress === 'function';
    r = await fetch(BASE + '/css/style.css', { headers: { 'accept-encoding': 'zstd' } });
    assert.strictEqual(r.headers.get('content-encoding'), hasZstd ? 'zstd' : null,
      hasZstd ? 'zstd-only client gets the zstd variant' : 'Node < 23.8: zstd-only client gets identity');
    // a modern browser sends all three — newest wins (same order as server.js API paths)
    r = await fetch(BASE + '/css/style.css', { headers: { 'accept-encoding': 'gzip, br, zstd' } });
    assert.strictEqual(r.headers.get('content-encoding'), hasZstd ? 'zstd' : 'br', 'newest-first static negotiation');

    // hardened security headers on every response
    const h = r.headers;
    assert.ok((h.get('x-content-type-options') || '').includes('nosniff'), 'nosniff');
    assert.strictEqual(h.get('x-frame-options'), 'DENY', 'x-frame-options');
    assert.strictEqual(h.get('referrer-policy'), 'no-referrer', 'referrer-policy');
    assert.strictEqual(h.get('cross-origin-resource-policy'), 'same-origin', 'cross-origin-resource-policy');
    assert.strictEqual(h.get('cross-origin-embedder-policy'), null, 'no COEP (needs CORP on all subresources; not worth it here)');
    const csp = h.get('content-security-policy') || '';
    assert.ok(csp.includes("default-src 'self'"), 'csp default-src');
    assert.ok(csp.includes("frame-ancestors 'none'"), 'csp frame-ancestors');
    assert.ok(csp.includes("object-src 'none'"), 'csp object-src none');
    assert.ok(csp.includes('img-src'), 'csp img-src');

    // SPA fallback for extensionless paths
    r = await fetch(BASE + '/some/route');
    assert.strictEqual(r.status, 200, 'spa fallback');

    // path traversal must be blocked (encoded dot-dot survives URL normalization)
    r = await fetch(BASE + '/%2e%2e/server.js');
    assert.ok(r.status === 403 || r.status === 404, 'traversal blocked, got ' + r.status);
    r = await fetch(BASE + '/js/%2e%2e/%2e%2e/server.js');
    assert.ok(r.status === 403 || r.status === 404, 'nested traversal blocked, got ' + r.status);

    // malformed percent-encoding must NOT crash the server (URIError guard)
    r = await rawRequest('/%zz');
    assert.strictEqual(r.status, 400, 'malformed percent -> 400, got ' + r.status);
    // null bytes rejected (fs would throw on them)
    r = await rawRequest('/a%00b.png');
    assert.strictEqual(r.status, 400, 'null byte -> 400, got ' + r.status);
    // encoded traversal resolves to the SPA shell or an error — never a leaked file
    r = await rawRequest('/%2e%2e/%2e%2e/server.js');
    assert.ok(r.status === 403 || r.status === 404 || /<title>Beadify/.test(r.body),
      'deep traversal neutralized, got ' + r.status);
    // (11-#1) negative body assertions: "fallback shell" and "accidentally
    // served the file" must stay distinguishable — none of the target source's
    // characteristic strings may appear in ANY of the three acceptable shapes
    const SERVER_JS_MARKERS = ['MAX_BODY', "process.on('disconnect'", "require('node:http')"];
    assert.ok(!SERVER_JS_MARKERS.some(m => r.body.includes(m)),
      'traversal response must not contain server.js source');
    r = await rawRequest('/%2e%2e/%2e%2e/db.js');
    assert.ok(r.status === 403 || r.status === 404 || /<title>Beadify/.test(r.body),
      'db.js traversal neutralized, got ' + r.status);
    assert.ok(!r.body.includes('backoffRemainMs') && !r.body.includes('intEnv'),
      'traversal response must not contain db.js source');
    r = await fetch(BASE + '/api/health');
    assert.strictEqual(r.status, 200, 'server alive after malformed requests');

    // unknown API routes return JSON 404, never the SPA shell
    r = await fetch(BASE + '/api/nope');
    assert.strictEqual(r.status, 404, 'unknown api -> 404');
    assert.ok((r.headers.get('content-type') || '').includes('json'), 'unknown api -> JSON');

    // POST validation (all before DB -> 400 even with cloud disabled)
    r = await fetch(BASE + '/api/patterns', { method: 'POST', body: 'not json' });
    assert.strictEqual(r.status, 400, 'invalid JSON -> 400');
    r = await fetch(BASE + '/api/patterns', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ gridW: 0, gridH: 10, data: 'AAAA' }),
    });
    assert.strictEqual(r.status, 400, 'bad grid -> 400');
    r = await fetch(BASE + '/api/patterns', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ gridW: 2, gridH: 2, data: 'AA==' }), // wrong length for 4 cells
    });
    assert.strictEqual(r.status, 400, 'data length mismatch -> 400');
    // v2 length WITHOUT the 'v2:' prefix is invalid (would decode as corrupt v1)
    r = await fetch(BASE + '/api/patterns', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ gridW: 2, gridH: 2, data: 'AAAAAAAAAAAAAAA' }), // 15 chars = v2 length, no prefix
    });
    assert.strictEqual(r.status, 400, 'v2-length without prefix -> 400');
    // 'v2:' prefix with wrong body length is invalid too
    r = await fetch(BASE + '/api/patterns', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ gridW: 2, gridH: 2, data: 'v2:AAAA' }),
    });
    assert.strictEqual(r.status, 400, 'v2 prefix wrong length -> 400');

    // oversized body (> 512KB cap; the largest LEGAL body is ~350KB: 256x256
    // v2 data ~175KB + thumb 100KB + palette 65KB) -> 413 with the connection
    // kept writable
    r = await fetch(BASE + '/api/patterns', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ gridW: 256, gridH: 256, data: 'A'.repeat(512 * 1024 + 1024) }),
    });
    assert.strictEqual(r.status, 413, 'oversized POST -> 413 (got ' + r.status + ')');
    assert.strictEqual((await r.json()).error, 'payload too large', '413 body');

    // well-formed POST but DB disabled -> 503 db-disabled (v1 and v2 shapes)
    const v1 = btoa('\x00\x01\x02\xff'); // 4 cells -> 8 chars base64
    const v2 = 'v2:' + btoa('\x00\x00\x01\x00\x02\x00\xff\xff'); // 4 cells -> 8 bytes -> 12 chars
    // brand uses the mixed-palette form 'mix:a+b' — pins that the union form
    // passes validation (a 400/429 here would mean mixed patterns can't save)
    const good = { name: 't', gridW: 2, gridH: 2, mode: 'perfect', brand: 'mix:mard+youken', tier: 96, data: v1 };
    r = await fetch(BASE + '/api/patterns', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(good),
    });
    assert.strictEqual(r.status, 503, 'valid POST without db -> 503');
    assert.strictEqual((await r.json()).code, 'db-disabled', 'db-disabled code');
    r = await fetch(BASE + '/api/patterns', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify(Object.assign({}, good, { data: v2 })),
    });
    assert.strictEqual(r.status, 503, 'valid v2 POST without db -> 503');

    // thumb must be a small data-URL image (gallery lists carry 60 per page)
    r = await fetch(BASE + '/api/patterns', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify(Object.assign({}, good, { thumb: 'x'.repeat(100001) })),
    });
    assert.strictEqual(r.status, 400, 'oversized thumb -> 400');
    r = await fetch(BASE + '/api/patterns', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify(Object.assign({}, good, { thumb: 'javascript:alert(1)' })),
    });
    assert.strictEqual(r.status, 400, 'non-data-url thumb -> 400');

    // GET also 503 without db
    r = await fetch(BASE + '/api/patterns');
    assert.strictEqual(r.status, 503, 'list without db -> 503');
    // single GET by id also 503 without db (validation happens on DB path)
    r = await fetch(BASE + '/api/patterns/00000000-0000-0000-0000-000000000000');
    assert.strictEqual(r.status, 503, 'single GET without db -> 503');
    // unsupported method -> deterministic 405 even with DB disabled
    r = await fetch(BASE + '/api/patterns', { method: 'PUT' });
    assert.strictEqual(r.status, 405, 'PUT -> 405 (got ' + r.status + ')');
    assert.ok((r.headers.get('content-type') || '').includes('json'), '405 is JSON');

    // DELETE with malformed id -> 400
    r = await fetch(BASE + '/api/patterns/not-a-uuid', { method: 'DELETE' });
    assert.strictEqual(r.status, 400, 'bad delete id -> 400');
    // DELETE with a valid id but no delete token -> 401 (token check precedes DB)
    r = await fetch(BASE + '/api/patterns/00000000-0000-0000-0000-000000000000', { method: 'DELETE' });
    assert.strictEqual(r.status, 401, 'delete without token -> 401');

    // delete rate limit is a separate bucket (20/hour). (11-#7) The count of
    // DELETEs earlier sections happened to send is deliberately NOT assumed —
    // drive the bucket until it rejects and keep pushing to prove it stays
    // saturated; the old exact-count version broke whenever a POST/DELETE was
    // added anywhere above it
    const del = '00000000-0000-0000-0000-000000000000';
    let d429 = 0, dguard = 0;
    while (d429 < 2 && dguard < 40) {
      dguard++;
      const d = await fetch(BASE + '/api/patterns/' + del, { method: 'DELETE' });
      assert.ok(d.status === 401 || d.status === 429, 'delete bucket only 401/429, got ' + d.status);
      if (d.status === 429) {
        d429++;
        assert.ok(d.headers.get('retry-after'), 'delete retry-after present');
      } else {
        d429 = 0; // a fresh acceptance means the limit wasn't reached yet
      }
    }
    assert.ok(d429 >= 2 && dguard < 40, 'delete bucket saturates and stays saturated (' + dguard + ' requests)');

    // write rate limit: 10/hour per IP — same drive-until-rejected pattern,
    // independent of how many POSTs earlier sections sent (11-#7). 503 is
    // admitted WITHOUT resetting the saturation counter: the limiter runs
    // before the DB, so a db-off 503 still consumed a token — treating it as
    // a fresh acceptance meant a future edit removing one earlier POST made
    // the loop's first hit a 503 that reset w429 forever (guard exit, no
    // 429s ever seen) instead of failing loudly
    let w429 = 0, wguard = 0;
    while (w429 < 2 && wguard < 40) {
      wguard++;
      const w = await fetch(BASE + '/api/patterns', {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(good),
      });
      assert.ok([200, 400, 429, 503].includes(w.status), 'write bucket only 200/400/429/503, got ' + w.status);
      if (w.status === 429) {
        w429++;
        assert.ok(w.headers.get('retry-after'), 'write retry-after present');
      } else if (w.status === 503) {
        // bucket token consumed, DB just not there — keep driving toward 429
      } else {
        w429 = 0;
      }
    }
    assert.ok(w429 >= 2 && wguard < 40, 'write bucket saturates and stays saturated (' + wguard + ' requests)');
    // forged X-Forwarded-For must NOT bypass the rate limit (TRUST_PROXY off by default)
    const forged = await fetch(BASE + '/api/patterns', {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': '8.8.8.8' },
      body: JSON.stringify(good),
    });
    assert.strictEqual(forged.status, 429, 'forged XFF still rate-limited (got ' + forged.status + ')');
    // forged XFF must not bypass the read path either (same socket -> db-disabled 503, not a fresh-IP free pass)
    const forgedRead = await fetch(BASE + '/api/patterns', { headers: { 'x-forwarded-for': '8.8.8.8' } });
    assert.strictEqual(forgedRead.status, 503, 'forged XFF read still on same socket (got ' + forgedRead.status + ')');

    // ---- share-page og: meta hardening ----
    // a hostile Host header must NOT land raw inside og:image content="…" —
    // only a strict host:port shape is honored, anything else falls back
    const evil = 'x"><meta http-equiv=refresh content="0;url=https://evil.example">';
    const share = await rawRequest('/?p=00000000-0000-0000-0000-000000000000', { host: evil });
    assert.strictEqual(share.status, 200, 'share page served');
    // share page rides the same HTML edge policy (each ?p=ID its own cache key)
    assert.strictEqual(share.headers['cache-control'],
      'public, s-maxage=60, stale-while-revalidate=300', 'share page edge-cached 60s + 5min SWR');
    assert.ok(!share.body.includes(evil), 'raw hostile Host not reflected into the page');
    assert.ok(!share.body.includes('http-equiv'), 'no injected meta tag from Host');
    assert.ok(share.body.includes('property="og:image"'), 'og:image still injected for valid ?p=');
    assert.ok(share.body.includes('http://localhost/api/og/'), 'invalid Host falls back to localhost origin');
    // a sane-looking Host is honored (protocol upgraded only under TLS/proxy trust)
    const sane = await rawRequest('/?p=00000000-0000-0000-0000-000000000000', { host: 'beadify.example.com' });
    assert.ok(sane.body.includes('http://beadify.example.com/api/og/'), 'well-formed Host is used as the og origin');

    // ---- Early Hints + Link preload headers ----
    // every HTML response carries Link hints whose versions match the shell's
    // own versioned refs (entry module + stylesheet) — browsers preload from
    // them, Early-Hints-capable edges replay them as 103
    r = await fetch(BASE + '/');
    const link = r.headers.get('link') || '';
    const htmlBody = await r.text();
    const entryV = /src="js\/app\.js\?v=([a-f0-9]{8})"/.exec(htmlBody);
    const cssV = /href="css\/style\.css\?v=([a-f0-9]{8})"/.exec(htmlBody);
    assert.ok(entryV && link.includes(`</js/app.js?v=${entryV[1]}>; rel=modulepreload`),
      'Link header hints the versioned entry module');
    assert.ok(cssV && link.includes(`</css/style.css?v=${cssV[1]}>; rel=preload; as=style`),
      'Link header hints the versioned stylesheet');
    r = await fetch(BASE + '/?p=00000000-0000-0000-0000-000000000000');
    assert.ok((r.headers.get('link') || '').includes('rel=modulepreload'), 'share page repeats the Link hints on the final response');
    // share pages emit 103 BEFORE the shell/og work — asserted on raw wire
    // bytes (Node's client hides interim responses)
    const raw = await rawSocket('/?p=00000000-0000-0000-0000-000000000000');
    assert.ok(raw.includes('HTTP/1.1 103'), 'share page sends 103 Early Hints');
    assert.ok(raw.includes('rel=modulepreload'), '103 carries the modulepreload hint');
    assert.ok(raw.includes('HTTP/1.1 200'), 'final 200 follows the 103');
    const plain = await rawSocket('/');
    assert.ok(!plain.includes('HTTP/1.1 103'), 'plain shell needs no 103 (it answers instantly)');
    // $-sequences in a pattern name must not expand in the placeholder replace —
    // covered server-side by the function replacer; the default title is safe,
    // and the PUBLIC_ORIGIN path below exercises the override end to end

    // ---- share/SPA shell: ETag revalidation + compression negotiation ----
    // the share shell and the SPA fallback used to leave via send() bare
    // (identity bytes, no validator): every edge revalidation of every ?p=ID
    // re-pulled the full ~35KB, and browser revisits re-fetched it too
    const SP1 = '00000000-0000-0000-0000-000000000001';
    const SP2 = '00000000-0000-0000-0000-000000000002';
    // share page: negotiated encoding + Vary + a weak stat-derived ETag
    r = await fetch(BASE + '/?p=' + SP1, { headers: { 'accept-encoding': 'gzip' } });
    assert.strictEqual(r.status, 200, 'share page 200');
    assert.strictEqual(r.headers.get('content-encoding'), 'gzip', 'share page negotiates gzip');
    assert.ok((await r.text()).includes('property="og:image"'), 'compressed share body decodes to the og shell');
    assert.ok((r.headers.get('vary') || '').toLowerCase().includes('accept-encoding'), 'share page varies by Accept-Encoding');
    const shareEtag1 = r.headers.get('etag');
    assert.ok(/^W\/"/.test(shareEtag1 || ''), 'share page carries a weak etag');
    r = await fetch(BASE + '/?p=' + SP1, { headers: { 'accept-encoding': 'br' } });
    assert.strictEqual(r.headers.get('content-encoding'), 'br', 'share page negotiates br');
    assert.strictEqual(r.headers.get('etag'), shareEtag1, 'etag is encoding-independent');
    // If-None-Match turns the 60s edge revalidation into a bodyless 304 —
    // the s-maxage/SWR edge policy rides the 304 unchanged
    r = await fetch(BASE + '/?p=' + SP1, { headers: { 'if-none-match': shareEtag1, 'accept-encoding': 'gzip' } });
    assert.strictEqual(r.status, 304, 'share page conditional GET -> 304');
    assert.strictEqual(r.headers.get('etag'), shareEtag1, '304 echoes the share etag');
    assert.strictEqual(r.headers.get('content-length'), null, 'share 304 carries no content-length');
    assert.strictEqual((await r.text()).length, 0, 'share 304 carries no body');
    assert.strictEqual(r.headers.get('cache-control'),
      'public, s-maxage=60, stale-while-revalidate=300', 'share 304 keeps the s-maxage/SWR edge policy');
    // each pattern injects its own og meta -> its own etag (per-URL cache keys;
    // deleting a pattern reverts og:title to the default, which mints a new tag
    // so the 60s stale window still converges)
    r = await fetch(BASE + '/?p=' + SP2, { headers: { 'accept-encoding': 'gzip' } });
    assert.notStrictEqual(r.headers.get('etag'), shareEtag1, 'distinct ?p= -> distinct etag');
    // a non-UUID ?p= serves the bare shell: the shell-file etag (same as / and
    // the SPA fallback) and still compressed
    r = await fetch(BASE + '/?p=notauuid', { headers: { 'accept-encoding': 'gzip' } });
    assert.strictEqual(r.headers.get('content-encoding'), 'gzip', 'shell-only share hit still compressed');
    const shellEtag = r.headers.get('etag');
    assert.ok(shellEtag, 'shell-only share hit carries an etag');
    r = await fetch(BASE + '/', { headers: { 'accept-encoding': 'gzip' } });
    assert.strictEqual(r.headers.get('etag'), shellEtag, 'plain / and shell-only share hit share one etag');
    // no Accept-Encoding at all -> identity, etag + Vary still present
    const idn = await rawRequest('/?p=' + SP1);
    assert.strictEqual(idn.status, 200, 'identity share 200');
    assert.strictEqual(idn.headers['content-encoding'], undefined, 'no accept-encoding -> identity bytes');
    assert.ok(idn.headers.etag, 'identity share response still carries the etag');
    assert.ok((idn.headers.vary || '').toLowerCase().includes('accept-encoding'), 'identity share varies too');
    // SPA fallback: the same conditional + compression treatment as the entry
    r = await fetch(BASE + '/spa/route', { headers: { 'accept-encoding': 'gzip' } });
    assert.strictEqual(r.status, 200, 'spa fallback 200');
    assert.strictEqual(r.headers.get('content-encoding'), 'gzip', 'spa fallback negotiates gzip');
    assert.ok((await r.text()).includes('Beadify'), 'compressed fallback decodes to the shell');
    assert.ok((r.headers.get('vary') || '').toLowerCase().includes('accept-encoding'), 'spa fallback varies');
    assert.strictEqual(r.headers.get('etag'), shellEtag, 'fallback shares the shell etag (same body, same stat)');
    r = await fetch(BASE + '/spa/route', { headers: { 'if-none-match': shellEtag, 'accept-encoding': 'gzip' } });
    assert.strictEqual(r.status, 304, 'spa fallback conditional GET -> 304');
    assert.strictEqual((await r.text()).length, 0, 'fallback 304 carries no body');

    // ---- P2-3: warm og:title revalidation is DB-free ----
    // The share page's og:title lookup used to run BEFORE the ETag could be
    // computed, so every If-None-Match revalidation still paid a PostgREST
    // round trip. Pattern rows are immutable, so the title now rides the
    // PAT_CACHE entry warmed by the API GET. This leg runs the server against
    // a counting PostgREST mock (dbapi.test.js's shape, inlined so the suite
    // stays standalone): the warm 200 AND the 304 must both answer with ZERO
    // further mock requests, and the fast-path ETag must be byte-identical to
    // the cold DB-path one (a divergence would flap 200/304 per request).
    const DB_PORT = 3990, DB_MOCK_PORT = 3988, DBASE = `http://127.0.0.1:${DB_PORT}`;
    const TITLE_ID = '44444444-4444-4444-8444-444444444444';
    let dbHits = 0;
    const dbMock = http.createServer((req, res) => {
      dbHits++; // EVERY request counts — a vacuous-zero counter proves nothing
      const u = new URL(req.url, 'http://x');
      const json = (code, obj) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(obj === undefined ? '' : JSON.stringify(obj)); };
      if (u.pathname !== '/rest/v1/patterns') return json(404, { message: 'unknown route' });
      // only the two query shapes server.js issues: GETs for this id (the
      // shell asks select=name, the API GET the full row — projection answered
      // with the whole object; only `name` matters to both callers). Current
      // supabase-js maybeSingle() sends Accept */* and unwraps the array
      // CLIENT-side, so the plain reply is the 1-row array (the object media
      // type keeps dbapi.test.js's object semantics for older SDKs)
      if (req.method !== 'GET' || u.searchParams.get('id') !== 'eq.' + TITLE_ID) {
        return json(400, { message: 'unexpected query shape' });
      }
      const row = { id: TITLE_ID, name: 'Warm304 Title', grid_w: 2, grid_h: 2, mode: 'perfect',
        brand: 'mard', tier: 96, nospec: true, max_colors: 0, data: v1,
        palette: null, thumb: null, del_token: 'sha256:x', created_at: new Date().toISOString() };
      json(200, String(req.headers.accept || '').includes('vnd.pgrst.object') ? row : [row]);
    });
    await new Promise(rs => dbMock.listen(DB_MOCK_PORT, '127.0.0.1', rs));
    const dbSrv = await startServer({
      PORT: String(DB_PORT),
      SUPABASE_URL: `http://127.0.0.1:${DB_MOCK_PORT}`,
      SUPABASE_ANON_KEY: 'test-anon-key', SUPABASE_INSTANCE_ID: 'test-instance',
    });
    try {
      // cold share hit: title via the DB path — exactly one mock request (and
      // proof the counter really observes server->DB traffic)
      let s = await fetch(DBASE + '/?p=' + TITLE_ID);
      assert.strictEqual(s.status, 200, 'db-on share page 200');
      assert.ok((await s.text()).includes('Warm304 Title'), 'cold share hit injects the DB title');
      const coldEtag = s.headers.get('etag');
      assert.ok(coldEtag, 'cold share hit carries an etag');
      assert.strictEqual(dbHits, 1, 'cold share hit cost exactly one DB request');

      // warm PAT_CACHE via the API full-row GET — the second and LAST hit
      s = await fetch(DBASE + '/api/patterns/' + TITLE_ID);
      assert.strictEqual(s.status, 200, 'API GET -> 200');
      assert.strictEqual(dbHits, 2, 'API GET warms PAT_CACHE (second and last DB request)');

      // warm share hit: title straight from PAT_CACHE, byte-identical ETag
      s = await fetch(DBASE + '/?p=' + TITLE_ID);
      assert.ok((await s.text()).includes('Warm304 Title'), 'warm share hit injects the CACHED title');
      assert.strictEqual(s.headers.get('etag'), coldEtag, 'fast-path etag is byte-identical to the DB-path etag');
      assert.strictEqual(dbHits, 2, 'warm share hit answered with NO DB round trip');

      // the payoff: If-None-Match revalidation -> 304, still zero DB traffic
      s = await fetch(DBASE + '/?p=' + TITLE_ID, { headers: { 'if-none-match': coldEtag } });
      assert.strictEqual(s.status, 304, 'warm revalidation -> 304');
      assert.strictEqual(s.headers.get('etag'), coldEtag, '304 echoes the identical etag');
      assert.strictEqual((await s.text()).length, 0, '304 carries no body');
      assert.strictEqual(dbHits, 2, 'revalidation paid NO PostgREST round trip (P2-3)');
    } finally {
      dbSrv.kill();
      dbMock.close();
    }

    // PUBLIC_ORIGIN wins over Host and fixes the https scheme behind proxies
    const PORT2 = PORT + 1;
    const srv2 = await startServer({ PORT: String(PORT2), PUBLIC_ORIGIN: 'https://cdn.example.com/' });
    try {
      const r2 = await fetch(`http://127.0.0.1:${PORT2}/?p=00000000-0000-0000-0000-000000000000`, { headers: { host: evil } });
      const body2 = await r2.text();
      assert.ok(body2.includes('https://cdn.example.com/api/og/'), 'PUBLIC_ORIGIN overrides Host (trailing slash trimmed)');
      assert.ok(!body2.includes(evil), 'hostile Host ignored when PUBLIC_ORIGIN is set');
    } finally {
      srv2.kill();
    }

    // ---- proxy trust window: TRUST_PROXY=2 (edge + nginx, the deploy shape) ----
    // The limiter must key off the entry INSIDE the trusted hop window counted
    // from the right; a client-forged prefix left of the window neither mints
    // a fresh bucket nor dodges an exhausted one. X-Forwarded-Proto is read
    // with the same rightmost-window rule for HSTS.
    const PORT3 = PORT + 2, BASE3 = `http://127.0.0.1:${PORT3}`;
    const srv3 = await startServer({ PORT: String(PORT3), TRUST_PROXY: '2' });
    try {
      const del = async (xff) => (await fetch(BASE3 + '/api/patterns/00000000-0000-0000-0000-000000000000',
        { method: 'DELETE', headers: { 'x-forwarded-for': xff } })).status;
      // honest 2-hop chain: [client, edge-egress] -> key = client (1.1.1.1)
      let last = 0;
      for (let i = 0; i < 20; i++) {
        last = await del('1.1.1.1, 2.2.2.2');
        assert.strictEqual(last, 401, `trusted-chain delete ${i + 1}/20 passes limiter`);
      }
      // forged 3rd entry on the LEFT must land in the SAME bucket (key is
      // still second-from-right = 1.1.1.1) -> 429, not a fresh-IP free pass
      const forged = await del('9.9.9.9, 1.1.1.1, 2.2.2.2');
      assert.strictEqual(forged, 429, 'forged XFF prefix cannot mint a fresh bucket (21st)');
      // a genuinely different trusted window is a fresh key: 3.3.3.3
      assert.strictEqual(await del('3.3.3.3, 4.4.4.4'), 401, 'different real client gets its own bucket');
      // XFP rightmost rule: the proto entry added by OUR nginx decides HSTS —
      // a left-forged "https" in front of the proxy's "http" must NOT arm HSTS
      let h = await fetch(BASE3 + '/api/health', { headers: { 'x-forwarded-proto': 'https, http' } });
      assert.strictEqual(h.headers.get('strict-transport-security'), null, 'left-forged https does not arm HSTS');
      h = await fetch(BASE3 + '/api/health', { headers: { 'x-forwarded-proto': 'http, https' } });
      assert.strictEqual(h.headers.get('strict-transport-security'), 'max-age=31536000; includeSubDomains; preload',
        'rightmost (trusted) https arms HSTS (with preload)');
    } finally {
      srv3.kill();
    }

    // ---- DISABLE_HSTS is strict '1' parsing (P1-5): .env.example ships
    // DISABLE_HSTS=0 with a 置 1 禁用 comment — bare truthiness used to read
    // that very "0" as DISABLED, so a TLS deployment copied from the template
    // silently lost HSTS. Only the literal '1' may switch it off ----
    {
      const PORT4 = PORT + 3, BASE4 = `http://127.0.0.1:${PORT4}`;
      const srv4 = await startServer({ PORT: String(PORT4), TRUST_PROXY: '1', DISABLE_HSTS: '0' });
      try {
        const h = await fetch(BASE4 + '/api/health', { headers: { 'x-forwarded-proto': 'https' } });
        assert.strictEqual(h.headers.get('strict-transport-security'), 'max-age=31536000; includeSubDomains; preload',
          "DISABLE_HSTS=0 (the template's own shipped value) keeps HSTS ON");
      } finally { srv4.kill(); }
      const srv5 = await startServer({ PORT: String(PORT4 + 1), TRUST_PROXY: '1', DISABLE_HSTS: '1' });
      try {
        const h = await fetch(`http://127.0.0.1:${PORT4 + 1}/api/health`, { headers: { 'x-forwarded-proto': 'https' } });
        assert.strictEqual(h.headers.get('strict-transport-security'), null,
          "DISABLE_HSTS=1 is the one true kill switch (same trusted-https request)");
      } finally { srv5.kill(); }
    }

    // ---- readBody: connection-class failures are not "invalid JSON" (P3-1) ----
    // A body read that dies on timeout or on a client that vanishes mid-upload
    // used to be mapped to a 400 invalid-JSON reply that could never reach the
    // peer (the socket was already gone) — mislabeled AND unlogged. readBody
    // now types those failures (BODY_TIMEOUT destroys the socket server-side;
    // CLIENT_ABORTED / transport errno on premature close) and the POST
    // handler logs exactly one diagnostic line instead of replying. Dedicated
    // server: the write bucket on the main one is already saturated by the
    // loops above, and these legs must reach readBody (READ_BODY_TIMEOUT_MS
    // is tunable precisely so this path is drivable deterministically).
    {
      const PORT5 = PORT + 5, BASE5 = `http://127.0.0.1:${PORT5}`;
      const srv5b = await startServer({ PORT: String(PORT5), READ_BODY_TIMEOUT_MS: '500' });
      let err5b = '';
      srv5b.stderr.on('data', d => { err5b += d; });
      const waitErr = async needle => {
        const deadline = Date.now() + 3000;
        while (Date.now() < deadline && !err5b.includes(needle)) await new Promise(r => setTimeout(r, 50));
        return err5b.includes(needle);
      };
      // leg 1 — BODY_TIMEOUT: valid POST headers, declared body length, then
      // zero body bytes. The read must expire at ~500ms, destroy the socket
      // (no HTTP status line was ever sent) and log one BODY_TIMEOUT line
      const t1 = await new Promise(resolve => {
        let raw = '';
        const sock = net.connect(PORT5, '127.0.0.1', () => {
          sock.write('POST /api/patterns HTTP/1.1\r\nHost: t\r\nContent-Type: application/json\r\nContent-Length: 8\r\n\r\n');
        });
        sock.on('data', d => { raw += d.toString(); });
        const done = () => { sock.destroy(); resolve(raw); };
        sock.on('close', done);
        sock.on('error', done);
        setTimeout(() => { sock.destroy(); resolve(raw); }, 4000).unref();
      });
      assert.ok(!/HTTP\/1\.[01] \d{3}/.test(t1), 'body-timeout leg: no HTTP status line ever sent (socket destroyed, not a bogus 400)');
      assert.ok(await waitErr('BODY_TIMEOUT'), 'timeout leg logs one BODY_TIMEOUT line, got stderr: ' + err5b.slice(0, 300));
      assert.match(err5b, /POST \/api\/patterns: BODY_TIMEOUT from 127\.0\.0\.1: request body timeout/,
        'the warn names route, typed code, client and reason');
      // leg 2 — CLIENT_ABORTED: headers + half the declared body, then the
      // CLIENT kills the socket mid-upload. Depending on how the close lands
      // (clean FIN vs RST) the request stream fires 'close' (typed
      // CLIENT_ABORTED) or 'error' (ECONNRESET) — both are connection-class
      // and must take the log-and-no-reply branch
      await new Promise(resolve => {
        const sock = net.connect(PORT5, '127.0.0.1', () => {
          sock.write('POST /api/patterns HTTP/1.1\r\nHost: t\r\nContent-Type: application/json\r\nContent-Length: 8\r\n\r\n{"a');
          setTimeout(() => { sock.destroy(); resolve(); }, 300); // let the handler reach readBody first
        });
        sock.on('error', () => {}); // RST echo on some platforms
      });
      assert.ok(await waitErr('CLIENT_ABORTED') || /POST \/api\/patterns: ECONNRESET/.test(err5b),
        'abort leg logs the connection-class failure, got stderr: ' + err5b.slice(0, 300));
      // neither leg may be labeled invalid JSON — that reply is reserved for
      // genuine SyntaxError bodies (asserted further up)
      assert.ok(!err5b.includes('invalid JSON'), 'connection-class failures are never labeled invalid JSON');
      // and the server is unharmed afterwards
      const hw = await fetch(BASE5 + '/api/health');
      assert.strictEqual(hw.status, 200, 'server healthy after both dead-body legs');
      srv5b.kill();
      // bounded exit wait — a wedged child must not hang the suite
      await new Promise(resolve => { const t = setTimeout(resolve, 3000); srv5b.once('exit', () => { clearTimeout(t); resolve(); }); });
    }

    // ---- intEnv fail-fast: a typo'd numeric env dies loudly, not silently ----
    // `Number("808O") || 3000` used to nod through as port 3000; intEnv must
    // name the variable and exit non-zero before ever binding
    {
      const bad = spawnSync(process.execPath, [path.join(__dirname, '..', 'server.js')], {
        env: dbEnvClean(Object.assign({}, process.env, { PORT: '808O', HOST: '127.0.0.1' })),
        encoding: 'utf8', timeout: 15000,
      });
      assert.notStrictEqual(bad.status, 0, 'PORT=808O exits non-zero');
      assert.ok(/invalid PORT=808O/.test(bad.stderr), 'stderr names the bad variable: ' + bad.stderr.slice(0, 120));
    }

    // ---- intEnv rejects FRACTIONS (P2-A): PORT=3000.5 sailed through as a
    // float and detonated later as a bare synchronous RangeError inside
    // listen() — below the async 'error' handler, unreportable ----
    {
      const frac = spawnSync(process.execPath, [path.join(__dirname, '..', 'server.js')], {
        env: dbEnvClean(Object.assign({}, process.env, { PORT: '3000.5', HOST: '127.0.0.1' })),
        encoding: 'utf8', timeout: 15000,
      });
      assert.notStrictEqual(frac.status, 0, 'PORT=3000.5 exits non-zero');
      assert.ok(/invalid PORT=3000\.5/.test(frac.stderr), 'fractional PORT rejected at the env gate: ' + frac.stderr.slice(0, 120));
    }

    // ---- intEnv: whitespace-only is UNSET, never zero (P3-3) ----
    // `DB_TIMEOUT_MS=' '` used to reach Number(' ') === 0 — an integer that
    // sailed through the min:0 gate as an explicit 0 (every db call timing
    // out instantly). A blank value must fall back to the default; padding
    // around a real number still parses
    {
      const probe = spawnSync(process.execPath, ['-e', [
        "const { intEnv } = require('./db');",
        "console.log(String(intEnv('PROBE_W', 42)) + ' ' + String(intEnv('PROBE_P', 7)));",
      ].join('\n')], {
        cwd: path.join(__dirname, '..'),
        env: dbEnvClean(Object.assign({}, process.env, { PROBE_W: '   ', PROBE_P: ' 5 ' })),
        encoding: 'utf8', timeout: 15000,
      });
      assert.strictEqual(probe.status, 0, "whitespace-only env must not exit (stderr: " + probe.stderr.slice(0, 120) + ')');
      assert.strictEqual(probe.stdout.trim(), '42 5',
        "PROBE_W=' ' falls back to the default (not 0); ' 5 ' still parses as 5");
    }

    // ---- floorEnv: protective floors stay, but an explicitly-configured low
    // value is ANNOUNCED instead of silently rewritten (P2-A) ----
    {
      const probe = spawnSync(process.execPath, ['-e', [
        "const { intEnv, floorEnv } = require('./db');",
        "console.log(JSON.stringify({",
        "  below: floorEnv('PROBE_X', 512, { min: 1 }, 16),",
        "  at: floorEnv('PROBE_X', 512, { min: 1 }, 512),",
        "  def: floorEnv('PROBE_X', 512, { min: 1 }, 16),",
        "  frac: (() => { try { intEnv('PROBE_F', 5); return 'no-throw'; } catch (e) { return 'threw'; } })(),",
        "}));",
      ].join('\n')], {
        cwd: path.join(__dirname, '..'),
        env: dbEnvClean(Object.assign({}, process.env, { PROBE_X: '8', PROBE_F: '1.5' })),
        encoding: 'utf8', timeout: 15000,
      });
      assert.strictEqual(probe.status, 1, 'intEnv PROBE_F=1.5 exits 1 (fraction rejected)');
      assert.ok(/invalid PROBE_F=1\.5/.test(probe.stderr), 'fraction names its variable');
      // the fraction aborts before the console.log — re-run without it for the floor values
      const probe2 = spawnSync(process.execPath, ['-e', [
        "const { floorEnv } = require('./db');",
        "process.env.PROBE_X='8';",
        "console.log(JSON.stringify({ below: floorEnv('PROBE_X', 512, { min: 1 }, 16), def: floorEnv('PROBE_Y', 512, { min: 1 }, 16) }));",
      ].join('\n')], {
        cwd: path.join(__dirname, '..'),
        env: dbEnvClean(Object.assign({}, process.env, { PROBE_X: '8' })),
        encoding: 'utf8', timeout: 15000,
      });
      assert.strictEqual(probe2.status, 0, 'floor probe exits 0 (stderr: ' + probe2.stderr.slice(0, 160) + ')');
      assert.ok(/below.*16/.test(probe2.stdout), 'explicit 8 clamped up to the 16 floor');
      assert.ok(/config: PROBE_X=8 is below the safe floor 16/.test(probe2.stderr), 'the clamp is ANNOUNCED on stderr, not silent');
      assert.ok(/def.*512/.test(probe2.stdout), 'unset variable keeps the default (no floor complaint)');
    }
  } finally {
    srv.kill();
  }
}

module.exports = main().then(() =>
  console.log('   health/static/security-headers/traversal/validation/413/405/503/rate-limits/XFF-spoof+trust-window/share-spa-etag-304-compress/warm-304-db-free'));
