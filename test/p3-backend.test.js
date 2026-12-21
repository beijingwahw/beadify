'use strict';
/* P3 round · backend regressions:
   - D7 Accept-Encoding q-values (`zstd;q=0` / `br;q=0` are REFUSALS) + wildcard
   - D8 If-None-Match: * matches any existing representation (3 surfaces)
   - D9 immutable caching only for true content-addressed ?v=<sha256-8>
   - D2 share-page ?p= is canonicalized to lowercase (og:image URL + lookup key)
   - D3 a short XFF chain degrades to the RIGHTMOST entry, never the forged left
   - D14 ENC_CACHE evicts og variants first (hot assets survive a crawler walk)
   - D12 localpg pool options MERGE with any ?options= in DATABASE_URL
   - D1 closeDbs latches: no client re-creation after a graceful shutdown
   - D10 dev-server bind failures exit clean-and-loud
   - D4/D6 backup tool: public-root containment + same-stamp collision retry
   - D5/D11/D13 deploy artifacts (CI matrix, ACME path, REDIS_URL template) */
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const { spawnSync } = require('node:child_process');

const ROOT = path.join(__dirname, '..');
const { dbEnvClean, startServer: startServerProc } = require('./helpers');

function startServer(port, extraEnv, readyText) {
  // helpers.startServer (P2-28): its timeout path killTree()s the child — the
  // hand-rolled copy used to reject and leak the orphan holding the port
  return startServerProc({
    script: path.join(ROOT, 'server.js'),
    // dbEnvClean (og.test.js's discipline): a developer shell exporting
    // SUPABASE_URL/DATABASE_URL/SQLITE_PATH used to leak into these
    // db-off e2e servers and fail assertions far from the cause
    env: Object.assign(dbEnvClean(process.env), { PORT: String(port), HOST: '127.0.0.1' }, extraEnv || {}),
    readyText: readyText || 'Beadify server',
    timeoutMs: 8000,
  });
}
const stopServer = p => new Promise(r => {
  if (!p) return r();
  // the SIGKILL backstop must die with the exit it guards: it used to stay
  // armed (and ref'd) after a clean SIGTERM exit, holding the suite up to 4s
  const done = () => { clearTimeout(t); r(); };
  const t = setTimeout(() => { try { p.kill('SIGKILL') } catch (e) {} r(); }, 4000);
  if (typeof t.unref === 'function') t.unref();
  p.on('exit', done);
  p.kill('SIGTERM');
});

async function main() {
  // ---- units first (no server) ----
  const { parseAcceptEncoding, pickEnc, ifNoneMatch, ENC_CACHE_MAX } = require('../lib/static.js');
  // D7: q=0 is a refusal, not a preference
  assert.strictEqual(pickEnc('zstd;q=0, gzip'), 'gzip', 'zstd;q=0 refused (was served zstd)');
  assert.strictEqual(pickEnc('br;q=0, gzip'), 'gzip', 'br;q=0 refused');
  assert.strictEqual(pickEnc('gzip;q=0.000'), null, 'all-weight-zero -> identity');
  assert.strictEqual(pickEnc('br, gzip;q=0'), 'br', 'newest allowed wins');
  assert.strictEqual(pickEnc('zstd, br, gzip'), 'zstd', 'plain preference order');
  assert.ok(['zstd', 'br'].includes(pickEnc('*')), 'wildcard accepts (best available encoding)');
  assert.strictEqual(pickEnc('*, zstd;q=0'), 'br', 'wildcard honors the explicit veto');
  assert.strictEqual(pickEnc('identity, *;q=0'), null, 'wildcard refused -> identity');
  assert.strictEqual(pickEnc(''), null, 'empty -> identity');
  // q-weight parsing robustness
  const pa = parseAcceptEncoding('br ; q = 0.5, gzip;q=1');
  assert.ok(pa.allow('br') && pa.allow('gzip'), 'whitespace-tolerant q parsing');

  // D8: If-None-Match: *
  assert.strictEqual(ifNoneMatch('*', 'W/"abc"'), true, '* matches any');
  assert.strictEqual(ifNoneMatch('W/"abc", "x"', 'W/"abc"'), true, 'list matches');
  assert.strictEqual(ifNoneMatch('W/"zzz"', 'W/"abc"'), false, 'non-matching list');
  assert.strictEqual(ifNoneMatch('', 'W/"abc"'), false, 'no header -> no match');

  // D12: pool options merge
  const { _internal: lpi } = require('../lib/localpg');
  const cfg = lpi.poolConfig('postgresql://u:p@db:5432/beadify?options=-c%20search_path%3Dbeadify');
  // 单一形态收紧(P3):new URL().searchParams 已把 %3D 解码成 '=',合并结果
  // 里只可能出现解码形态——旧的 `%3D` || `=` 双形态 OR 里前者是永假死支,
  // 一旦 URL 解码行为变化(两支同时为假)断言才会红,平时等于没在钉
  assert.ok(cfg.options.includes('-c search_path=beadify -c statement_timeout='),
    'URL options preserved decoded and merged ahead of statement_timeout (was clobbered): ' + cfg.options);
  assert.ok(cfg.options.includes('statement_timeout'), 'statement_timeout still appended');
  const cfg2 = lpi.poolConfig('postgresql://u:p@db:5432/beadify');
  // 期望值从被测产物取(P3,同 localpg.test 的口径):手抄
  // `Number(env)||15000` 会与模块默认漂移——模块改默认时这里假红/假绿
  assert.strictEqual(cfg2.options, '-c statement_timeout=' + lpi.DB_TIMEOUT_MS,
    'no URL options -> only the timeout clause');

  // D5/D11/D13: deploy artifacts
  const ci = fs.readFileSync(path.join(ROOT, '.github/workflows/ci.yml'), 'utf8');
  // matrix composition changed over time ([20,22,24] -> [22,24] when Node 20
  // left support); what this actually pins is "Node 24 is in the matrix" —
  // the only version whose zlib exercises the zstd paths end to end
  const ciMatrix = (ci.match(/node-version:\s*\[([^\]]*)\]/) || [])[1] || '';
  assert.ok(/(^|,\s*)24(\s*,|$)/.test(ciMatrix), 'CI matrix includes Node 24 (zstd paths exercised): [' + ciMatrix + ']');
  const nginx = fs.readFileSync(path.join(ROOT, 'deploy/nginx.conf'), 'utf8');
  assert.ok(/location \^~ \/\.well-known\/acme-challenge\//.test(nginx), 'ACME HTTP-01 path short-circuits the 80->443 redirect');
  const envEx = fs.readFileSync(path.join(ROOT, 'deploy/env.example'), 'utf8');
  assert.ok(/#?REDIS_URL=/.test(envEx), 'deploy env template documents REDIS_URL (multi-worker shared quota)');

  // ---- e2e: negotiation / conditional / versioning / share canonicalization ----
  const PORT = 3996, BASE = `http://127.0.0.1:${PORT}`;
  let srv;
  try {
    srv = await startServer(PORT);
    // D9: versioned = true content-addressed form only
    let r = await fetch(BASE + '/js/app.js?v=');
    assert.ok(!(r.headers.get('cache-control') || '').includes('immutable'), 'empty ?v= NOT immutable');
    assert.ok((r.headers.get('cache-control') || '').includes('no-cache'), 'empty ?v= revalidates');
    r = await fetch(BASE + '/js/app.js?v=latest');
    assert.ok(!(r.headers.get('cache-control') || '').includes('immutable'), 'junk ?v= NOT immutable');
    const html = await (await fetch(BASE + '/')).text();
    const realV = /js\/app\.js\?v=([a-f0-9]{8})/.exec(html);
    assert.ok(realV, 'shell carries a real content hash');
    r = await fetch(BASE + '/js/app.js?v=' + realV[1]);
    assert.ok((r.headers.get('cache-control') || '').includes('immutable'), 'real hash IS immutable');
    await r.arrayBuffer();

    // D7: negotiated refusal on the wire
    r = await fetch(BASE + '/css/style.css', { headers: { 'accept-encoding': 'br;q=0, gzip' } });
    assert.strictEqual(r.headers.get('content-encoding'), 'gzip', 'br;q=0 answered with gzip (was br)');

    // D8: If-None-Match: * -> 304 on file, shell and SPA-fallback surfaces
    r = await fetch(BASE + '/css/style.css');
    const etag = r.headers.get('etag');
    await r.arrayBuffer();
    r = await fetch(BASE + '/css/style.css', { headers: { 'if-none-match': '*' } });
    assert.strictEqual(r.status, 304, 'static file: INM * -> 304');
    r = await fetch(BASE + '/', { headers: { 'if-none-match': '*' } });
    assert.strictEqual(r.status, 304, 'shell: INM * -> 304');
    r = await fetch(BASE + '/gallery', { headers: { 'if-none-match': '*' } });
    assert.strictEqual(r.status, 304, 'SPA fallback: INM * -> 304');
    assert.strictEqual(await fetch(BASE + '/css/style.css', { headers: { 'if-none-match': etag } }).then(x => x.status), 304, 'plain INM still 304');

    // D2: mixed-case share id canonicalized (db off still injects og meta)
    const up = '33333333-3333-4333-8333-333333333333'.toUpperCase();
    r = await fetch(BASE + '/?p=' + up);
    const body = await r.text();
    assert.ok(body.includes('/api/og/33333333-3333-4333-8333-333333333333.png'),
      'og:image URL built from the LOWERCASED id (one cache/ETag variant per pattern)');

    // D14: og variants evict first — a 60-id crawler walk must leave the hot
    // asset compressions resident
    await fetch(BASE + '/css/style.css', { headers: { 'accept-encoding': 'br' } }).then(x => x.arrayBuffer());
    await fetch(BASE + '/', { headers: { 'accept-encoding': 'br' } }).then(x => x.arrayBuffer());
    for (let i = 0; i < 60; i++) {
      // valid, DISTINCT uuids so every hit mints its own og-variant cache key
      const id = `${String(i).padStart(8, '0')}-4444-4444-8444-444444444444`;
      await fetch(BASE + '/?p=' + id, { headers: { 'accept-encoding': 'br' } }).then(x => x.arrayBuffer());
    }
    const health = await (await fetch(BASE + '/api/health')).json();
    assert.ok(health.enc && typeof health.enc.entries === 'number', 'enc cache stats exposed');
    // SHAPE, not a magic number: the old `entries === 48` coupled this to every
    // compressed request the server had ever served (48 = the ENC_CACHE cap,
    // reached as: 3 warmed hot-asset variants + 60 per-pattern og variants
    // evicting each other down to it). Inserting any compressed request above
    // broke it. What actually matters is the eviction POLICY: og variants are
    // present but did not monopolize, and occupancy never exceeds the cap
    // (ENC_CACHE_MAX = 48 in lib/static.js).
    assert.ok(health.enc.entries > 0, 'enc cache populated by the walk');
    assert.ok(health.enc.og > 0, 'og variants present after the crawler walk');
    assert.ok(health.enc.og < health.enc.entries, 'og variants did NOT monopolize the cache (hot assets retained)');
    assert.ok(health.enc.entries <= ENC_CACHE_MAX, `enc cache within its ${ENC_CACHE_MAX}-entry cap`);
  } finally {
    await stopServer(srv);
  }

  // ---- D3: short XFF chain falls to the RIGHTMOST entry ----
  {
    const PORT2 = 3995, BASE2 = `http://127.0.0.1:${PORT2}`;
    let srv2;
    try {
      srv2 = await startServer(PORT2, { TRUST_PROXY: '3' });
      let limited = 0;
      for (let i = 0; i < 310; i++) {
        // forged rotating prefix + one fixed trusted hop: leftmost-legacy would
        // mint a fresh bucket per request and NEVER trip the limit
        const r = await fetch(BASE2 + '/api/patterns', { headers: { 'x-forwarded-for': `9.9.9.${i}:1, 8.8.8.8` } });
        if (r.status === 429) { limited++; break }
        if (r.status !== 503) throw new Error('unexpected status ' + r.status + ' (expected 503 db-off)');
      }
      assert.ok(limited > 0, 'short chain keyed on the rightmost hop -> rate limit engaged (leftmost never would)');
    } finally {
      await stopServer(srv2);
    }
  }

  // ---- D1: closeDbs latches closed ----
  // Runs in a SUBPROCESS on purpose: closeDbs() latches the ../db singleton
  // for the LIFE of the process, and an in-process latch here would poison
  // every later require('../db') in THIS suite (each test file runs as its
  // own process under test/run.js, but the file itself shares one module
  // registry across its blocks).
  {
    // spawnSync 一律 dbEnvClean(P3):裸继承父 env 时,开发 shell 里的
    // DATABASE_URL/SQLITE_PATH 会让子进程真的去拨库,closeDbs 的断言
    // 变成"碰巧没连上才绿"
    const res = spawnSync(process.execPath, ['-e', [
      'const db = require(' + JSON.stringify(path.join(ROOT, 'db')) + ');',
      'db.closeDbs();',
      'if (db.getDb() !== null) { console.error("no client re-created after closeDbs"); process.exit(1); }',
      'if (db.isReady() !== false) { console.error("isReady must reflect the latched state"); process.exit(1); }',
      'console.log("latch ok");',
    ].join('\n')], { env: dbEnvClean(process.env), encoding: 'utf8', timeout: 15000 });
    assert.strictEqual(res.status, 0, 'closeDbs latch (subprocess): ' + res.stderr);
    assert.ok(/latch ok/.test(res.stdout), 'subprocess exercised the latch: ' + res.stdout);
  }

  // ---- 01-P2-8: 'db-backoff' is distinct from 'db-disabled' ----
  // SQLITE_PATH pointing at a DIRECTORY makes sqlite client creation throw on
  // first use: db.js then holds a 30s retry-backoff window during which
  // isReady() is false although a backend IS configured. During that window
  // API calls must answer 503 code 'db-backoff' (not 'db-disabled'), and
  // /api/health must expose the remaining window via dbBackoffMs (the field
  // is conditional — absent in every healthy/unconfigured state).
  {
    const PORT4 = 3993, BASE4 = `http://127.0.0.1:${PORT4}`;
    let srvB;
    try {
      srvB = await startServer(PORT4, { SQLITE_PATH: __dirname }); // a directory: open() must fail
      let r = await fetch(BASE4 + '/api/patterns');
      assert.strictEqual(r.status, 503, 'API answers 503 inside the backoff window');
      assert.strictEqual((await r.json()).code, 'db-backoff', 'code distinguishes backoff from db-disabled');
      r = await fetch(BASE4 + '/api/health');
      const h = await r.json();
      assert.strictEqual(h.db, false, 'db not ready during backoff');
      assert.ok(Number.isInteger(h.dbBackoffMs) && h.dbBackoffMs > 0 && h.dbBackoffMs <= 30000,
        'health exposes the remaining backoff window: ' + h.dbBackoffMs);
    } finally {
      await stopServer(srvB);
    }
  }

  // ---- D10: dev-server bind failure exits clean-and-loud ----
  {
    const PORT3 = 3994;
    const blocker = net.createServer();
    await new Promise(r => blocker.listen(PORT3, '127.0.0.1', r));
    try {
      const res = spawnSync(process.execPath, [path.join(ROOT, 'dev-server.js')], {
        env: Object.assign(dbEnvClean(process.env), { PORT: String(PORT3) }),
        encoding: 'utf8', timeout: 15000,
      });
      assert.strictEqual(res.status, 1, 'dev-server exits 1 on EADDRINUSE');
      assert.ok(/dev server failed to listen/.test(res.stderr), 'friendly failure message (no raw stack): ' + res.stderr.slice(0, 120));
    } finally {
      blocker.close();
    }
  }

  // ---- D4 + D6: backup tool containment + collision retry ----
  let DatabaseSync = null;
  try { ({ DatabaseSync } = require('node:sqlite')); } catch (e) { /* Node < 22.13 */ }
  if (DatabaseSync) {
    const { createSqliteClient } = require('../lib/sqlite');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'beadify-p3-'));
    const dbFile = path.join(dir, 'beadify.db');
    const db = createSqliteClient(dbFile);
    const ins = await db.from('patterns').insert({ name: 'x', grid_w: 2, grid_h: 2, data: 'AAAAAAAA' }).select('id').single();
    assert.ok(!ins.error, 'seed row');
    db.end();

    // D4: a snapshot inside the static root is refused (it would be downloadable)
    const publicOut = path.join(ROOT, 'public', 'backups-p3test');
    const guard = spawnSync(process.execPath, [path.join(ROOT, 'tools/backup-sqlite.js'), '--db', dbFile, '--out', publicOut], { env: dbEnvClean(process.env), encoding: 'utf8', timeout: 60000 });
    assert.strictEqual(guard.status, 1, 'public-root backup refused with exit 1');
    assert.ok(/static root/.test(guard.stderr), 'refusal explains why: ' + guard.stderr.slice(0, 100));
    assert.ok(!fs.existsSync(publicOut), 'no snapshot directory created inside public/');

    // D6: a pre-existing file at the deterministic stamp -> suffixed retry wins
    const stamp = '20250101-040000-000';
    const outDir = path.join(dir, 'backups');
    fs.mkdirSync(outDir, { recursive: true });
    const collide = path.join(outDir, 'beadify-' + stamp + '.db');
    const linger = new DatabaseSync(collide);
    linger.exec('CREATE TABLE t(x)'); linger.close();
    const rerun = spawnSync(process.execPath, [path.join(ROOT, 'tools/backup-sqlite.js'), '--db', dbFile, '--out', outDir], {
      env: Object.assign(dbEnvClean(process.env), { BEADIFY_BACKUP_STAMP: stamp }),
      encoding: 'utf8', timeout: 60000,
    });
    assert.strictEqual(rerun.status, 0, 'collision run exits 0 (was an uncaught VACUUM INTO crash)');
    assert.ok(/quick_check ok/.test(rerun.stdout), 'retry snapshot verified');
    assert.ok(fs.existsSync(path.join(outDir, 'beadify-' + stamp + '-1.db')), 'suffixed retry file created');
  } else {
    console.log('   (backup tool checks skipped: node:sqlite unavailable)');
  }

  console.log('   p3 backend: q-values/INM*/version gate + og eviction + XFF rightmost + pool-merge + dev-server + backup guards');
}

module.exports = main().catch(e => { console.error(e); process.exit(1); });
