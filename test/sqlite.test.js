'use strict';
/* Embedded SQLite (SQLITE_PATH) tests for lib/sqlite.js + db.js wiring + the
   server read path layered on top of it (L0 immutable edge caching, L1
   pre-serialized in-process LRU, L2 SQLite WAL storage) plus the lossless
   API payload compression and its observability (X-Cache, /api/health
   counters) and the SQLITE_PATH-inside-public/ safety refusal.
   Part 1 (unit): the Builder surface on a temp database — chain semantics,
   PostgREST row-shape normalization (json palette / boolean nospec), UUID
   generation, cursor or() expressions, the {data,error} contract.
   Part 2 (integration): the real server.js on a SQLITE_PATH database —
   POST/GET/list/cursor/DELETE end to end, the L0 cache-control header,
   L1 serving frozen bytes with the row deleted out-of-band (zero DB
   involvement), DELETE evicting the cached copy, gzip/brotli variants
   decoding bit-identical to the frozen bytes, and the health counters
   accounting for every request above.
   Both parts need node:sqlite (Node >= 22.13); on older runtimes (the CI
   Node 20 leg) the suite reports skipped instead of failing. */
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
// (node:http no longer required — rawGet below delegates to helpers.rawRequest)
const zlib = require('node:zlib');
const path = require('node:path');
const crypto = require('node:crypto');
const { dbEnvClean, startServer, rawRequest } = require('./helpers');

// node:sqlite is optional (engines allow >= 20.19): guard instead of failing
let DatabaseSync = null;
try { ({ DatabaseSync } = require('node:sqlite')); } catch { /* Node < 22.13 */ }

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const CURSOR_TS = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/; // stored created_at shape
// v1 payload for 2x2 cells (4 bytes -> 8 base64 chars)
const V1 = Buffer.from([0, 1, 2, 255]).toString('base64');
// v1 payload for 64x64 cells (4096 bytes -> 5464 base64 chars): pushes the
// GET /:id body past API_MIN_COMPRESS so the compression paths really fire
const V1_BIG = Buffer.alloc(64 * 64, 7).toString('base64');

function tmpDb(name) {
  return path.join(os.tmpdir(), 'beadify-sqlite-' + name + '-' + process.pid + '-' + Date.now() + '.db');
}
function rmDb(file) {
  for (const suffix of ['', '-wal', '-shm']) {
    try { fs.rmSync(file + suffix, { force: true }); } catch { /* best effort */ }
  }
}

// ---- part 1: Builder surface on a temp database ----
async function unitTests() {
  const { createSqliteClient, CASE_FOLD_PLATFORMS } = require('../lib/sqlite');

  // SQLITE_PATH under public/ must be refused: the static server would hand
  // the database file (and its -wal sidecar, with every del_token inside)
  // to anyone via a plain GET
  assert.throws(() => createSqliteClient(path.join(__dirname, '..', 'public', 'beadify.db')),
    /public\/ static root/, 'db directly in public/ refused');
  assert.throws(() => createSqliteClient(path.join(__dirname, '..', 'public', 'js', 'x.db')),
    /public\/ static root/, 'db nested in public/ refused');
  // 大小写折叠平台表钉死(P3):darwin 默认 APFS 与 NTFS 同样折叠,此前
  // 仅 win32 走折叠分支——macOS 上 PUBLIC\x.db 大小写别名可绕过落点检查
  assert.ok(CASE_FOLD_PLATFORMS.has('win32') && CASE_FOLD_PLATFORMS.has('darwin'),
    'case-fold platform table covers win32 AND darwin (was win32-only)');
  // 功能面(仅折叠平台可跑:Linux 大小写敏感文件系统上 PuBliC 与 public
  // 是两个不同目录,折叠拒绝反而是误报):仅大小写不同的别名路径必须
  // 经 realpath 折叠比较后拒绝,而非落到词法检查的 '..' 逃生
  if (CASE_FOLD_PLATFORMS.has(process.platform)) {
    assert.throws(() => createSqliteClient(path.join(__dirname, '..', 'PuBliC', 'x.db')),
      /public\/ static root/, 'case-aliased public/ path refused via the folded compare');
  }

  const file = tmpDb('unit');
  const db = createSqliteClient(file);
  try {
    // WAL journaling is the whole point of L2 — readers never block the writer
    assert.strictEqual(db.pragma('journal_mode').journal_mode, 'wal', 'WAL journal mode active');
    // read-path tuning: mmap + page cache took point reads 51µs -> 27µs and
    // the list query to ~70µs on a 2000-row/100MB library (see lib/sqlite.js)
    assert.strictEqual(db.pragma('mmap_size').mmap_size, 1073741824, 'mmap I/O enabled');
    assert.strictEqual(db.pragma('cache_size').cache_size, -32768, '32MB page cache');

    // insert() with DB-generated id/created_at (same contract as Postgres defaults)
    const ins = await db.from('patterns').insert({
      name: "x$'y <t>", grid_w: 2, grid_h: 2, data: V1,
      palette: [{ idx: 0, code: 'W1', hex: '#ffffff', count: 1 }], nospec: false,
    }).select('id, created_at').single();
    assert.ok(!ins.error && ins.data, 'insert resolves with data');
    assert.ok(UUID_V4.test(ins.data.id), 'generated id is a lowercase v4 uuid');
    assert.ok(CURSOR_TS.test(ins.data.created_at), 'created_at is fixed-width ISO (cursor-compatible)');
    assert.ok(!Number.isNaN(Date.parse(ins.data.created_at)), 'created_at parses');

    // select().eq().maybeSingle(): PostgREST row shapes (palette json -> array,
    // nospec 0/1 -> boolean, quoted text round-trips verbatim)
    const one = await db.from('patterns').select('id,name,grid_w,nospec,palette,thumb,created_at')
      .eq('id', ins.data.id).maybeSingle();
    assert.ok(!one.error && one.data, 'select by id resolves');
    assert.strictEqual(one.data.name, "x$'y <t>", 'name round-trips');
    assert.strictEqual(one.data.grid_w, 2, 'integer column round-trips');
    assert.strictEqual(one.data.nospec, false, 'nospec false round-trips as boolean');
    assert.deepStrictEqual(one.data.palette, [{ idx: 0, code: 'W1', hex: '#ffffff', count: 1 }], 'palette JSON parses back');
    assert.strictEqual(one.data.thumb, null, 'null thumb stays null');

    // maybeSingle miss -> {data:null,error:null}; single() miss -> PGRST116
    const miss = await db.from('patterns').select('id').eq('id', crypto.randomUUID()).maybeSingle();
    assert.deepStrictEqual(miss, { data: null, error: null }, 'maybeSingle miss shape');
    const p116 = await db.from('patterns').select('id').eq('id', crypto.randomUUID()).single();
    assert.strictEqual(p116.error && p116.error.code, 'PGRST116', 'single() miss -> PGRST116');
    assert.strictEqual(p116.data, null, 'PGRST116 carries no data');

    // keyset cursor expression: same tiebreaker semantics as the pg path
    const t = '2037-01-01T00:00:00.000Z';
    const hi = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
    const lo = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    for (const id of [hi, lo]) {
      const r = await db.from('patterns').insert({ name: 'tie', grid_w: 2, grid_h: 2, data: V1, created_at: t, id }).select('id').single();
      assert.ok(!r.error, 'seed insert ok');
    }
    const page = await db.from('patterns').select('id,created_at')
      .order('created_at', { ascending: false }).order('id', { ascending: false }).limit(3);
    assert.deepStrictEqual(page.data.map(r => r.id), [hi, lo, ins.data.id], '(created_at DESC, id DESC) with the id tiebreaker');
    const after = await db.from('patterns').select('id')
      .or(`created_at.lt.${t},and(created_at.eq.${t},id.lt.${hi})`).order('created_at', { ascending: false }).limit(5);
    assert.ok(after.data.every(r => r.id !== hi), 'cursor or() excludes the cursor row itself');
    assert.ok(after.data.some(r => r.id === lo), 'cursor or() keeps the same-timestamp lesser id');
    // hostile "values" in or() must land in bound parameters, never SQL text
    // (the payload keeps its quotes/semicolons/comment marker; the unbalanced
    // ')' variant is now rejected outright by the paren gate — pinned below,
    // with the localpg parser tests)
    const hostile = await db.from('patterns').select('id').or("created_at.lt.2037'; DROP TABLE patterns;--");
    assert.ok(!hostile.error && Array.isArray(hostile.data), 'hostile or() value parameterized, no throw');
    const still = await db.from('patterns').select('id').limit(1);
    assert.ok(!still.error, 'table survives the hostile or()');

    // delete() removes the row and answers RETURNING ids
    const del = await db.from('patterns').delete().eq('id', lo);
    assert.deepStrictEqual(del.data, [{ id: lo }], 'delete returns [{id}]');
    const gone = await db.from('patterns').select('id').eq('id', lo).maybeSingle();
    assert.strictEqual(gone.data, null, 'row actually removed');

    // ---- thenable memoization + delete().select() (P2-B) ----
    // a second await on the same chain used to RE-RUN the statement — an
    // insert chain awaited twice double-wrote the row
    {
      const chain = db.from('patterns').insert({ name: 'await2x', grid_w: 2, grid_h: 2, data: V1 }).select('id');
      const first = await chain;
      const second = await chain; // same object, second await
      assert.ok(!first.error && !second.error, 'both awaits resolve');
      const cnt = await db.from('patterns').select('id').eq('name', 'await2x');
      assert.strictEqual(cnt.data.length, 1, 'double await executed the INSERT exactly once');
      // delete().select() must stay a DELETE naming RETURNING columns — it
      // used to flip _kind to select and quietly SELECT the rows instead
      const delsel = await db.from('patterns').delete().eq('name', 'await2x').select('id');
      assert.ok(!delsel.error && Array.isArray(delsel.data) && delsel.data.length === 1,
        'delete().select() still deletes (and returns the column list)');
      const afterDel = await db.from('patterns').select('id').eq('name', 'await2x');
      assert.strictEqual(afterDel.data.length, 0, 'delete().select() did NOT degrade into a SELECT');
    }

    // DB failures answer {error} instead of throwing (constraint + bad SQL)
    const viol = await db.from('patterns').insert({ grid_w: 999, grid_h: 2, data: V1 }).select('id').single();
    assert.ok(viol.error && !viol.data, 'CHECK constraint -> {error}, no throw');
    // malformed or() fails loudly at chain time (same as the pg builder) —
    // server.js only feeds it regex-validated cursors
    assert.throws(() => db.from('patterns').select('id').or('not a comparison'),
      /invalid PostgREST comparison/, 'malformed or() throws');
    assert.throws(() => db.from('patterns').select('id').or('created_at.lt.2037)'),
      /unbalanced parentheses in or\(\) filter/, 'unbalanced ) in or() is rejected loudly');

    // limit() validates at chain time: a non-integer used to coerce through
    // Number() into ` LIMIT NaN` — a syntax error that only surfaced later
    // as a generic {error} at exec. It must fail loudly where it was set
    // (the pg builder pins the same contract from its side).
    assert.throws(() => db.from('patterns').select('id').limit('5x'),
      /limit must be a non-negative integer, got 5x/, 'limit() rejects a malformed string');
    assert.throws(() => db.from('patterns').select('id').limit(-1),
      /limit must be a non-negative integer, got -1/, 'limit() rejects negatives');
    assert.throws(() => db.from('patterns').select('id').limit(2.5),
      /limit must be a non-negative integer/, 'limit() rejects non-integers');

    // ensureSchema is idempotent (every statement above re-checked it)
    db.ensureSchema();
    assert.ok(true, 'ensureSchema re-run is a no-op');
  } finally {
    db.end();
    rmDb(file);
  }
}

// ---- busy_timeout scales with the process model, and a write-write lock
// conflict answers {error} instead of throwing (audit 02-P2-9 + 11-#6) ----
// node:sqlite waits for the WAL write lock SYNCHRONOUSLY, so the timeout
// pinned here decides how long a losing writer stalls the whole worker.
async function busyTimeoutTests() {
  const { createSqliteClient } = require('../lib/sqlite');
  // CLUSTER_WORKERS 必须在每一条退出路径上还原(P3):旧结构的还原坐在
  // 第二个块的 finally 里——第一个块(单进程 10s 断言)一旦失败,
  // CLUSTER_WORKERS='1' 就泄漏给本文件后面的 integration() 服务器 spawn
  // (dbEnvClean 不剥 CLUSTER_WORKERS),静默改变被测进程模型。外层
  // try/finally 一次兜底,两个内层块各自只管自己的资源。
  const prevWorkers = process.env.CLUSTER_WORKERS;
  try {
    // single process (the default): the generous 10s wait survives
    const single = tmpDb('busy-single');
    try {
      process.env.CLUSTER_WORKERS = '1';
      const c = createSqliteClient(single);
      try {
        assert.strictEqual(c.pragma('busy_timeout').timeout, 10000,
          'single-process busy_timeout stays 10s');
      } finally { c.end(); }
    } finally {
      rmDb(single);
    }

    // cluster mode (CLUSTER_WORKERS > 1): the wait must drop so a contended
    // writer cannot pin the worker's event loop for the full 10s
    const clFile = tmpDb('busy-cluster');
    let cl = null, admin = null;
    try {
      process.env.CLUSTER_WORKERS = '2';
      cl = createSqliteClient(clFile);
      assert.strictEqual(cl.pragma('busy_timeout').timeout, 2000,
        'cluster mode lowers busy_timeout to 2s');

      // establish the schema with an uncontended write first (ensureSchema +
      // one row), then have an out-of-band connection hold the WAL write lock
      const ok = await cl.from('patterns')
        .insert({ name: 'w', grid_w: 2, grid_h: 2, data: V1 }).select('id').single();
      assert.ok(!ok.error && ok.data, 'uncontended write succeeds');
      admin = new DatabaseSync(clFile);
      admin.exec('BEGIN IMMEDIATE'); // grabs the single WAL write slot

      // the lib's write path now loses the lock race: after the (short) busy
      // timeout it must answer {error} — never throw, never hang forever
      const busy = await cl.from('patterns')
        .insert({ name: 'blocked', grid_w: 2, grid_h: 2, data: V1 }).select('id').single();
      assert.ok(busy.error && !busy.data, 'write-write conflict answers {error}, no throw');
      assert.ok(/busy|locked/i.test(String((busy.error && busy.error.message) || busy.error)),
        'the conflict error is SQLITE_BUSY (got: ' + busy.error.message + ')');
    } finally {
      try { if (admin) { admin.exec('ROLLBACK'); admin.close(); } } catch { /* already closed */ }
      try { if (cl) cl.end(); } catch { /* already closed */ }
      rmDb(clFile);
    }
  } finally {
    if (prevWorkers === undefined) delete process.env.CLUSTER_WORKERS;
    else process.env.CLUSTER_WORKERS = prevWorkers;
  }
}

// ---- part 2: the real server on a SQLITE_PATH database ----
const PORT = 3992, BASE = `http://127.0.0.1:${PORT}`;

// raw HTTP GET without fetch's transparent decompression — needed to verify
// the actual wire bytes of a compressed response. Delegates to the shared
// helpers.rawRequest (P3 raw-request dedup: this was the last divergent local
// copy — it had no timeout and could hang a suite); the wrapper only preserves
// this suite's never-reject contract ({status:0} on transport error).
function rawGet(p, headers) {
  return rawRequest(PORT, p, { headers }).catch(() => ({ status: 0, headers: {}, body: Buffer.alloc(0) }));
}

async function integration() {
  const file = tmpDb('server');
  // helpers.startServer (P2-28): its timeout path killTree()s the child — the
  // hand-rolled copy above used to reject and leak the orphan holding PORT.
  // dbEnvClean strips the inherited backend selectors AND behavior switches
  // (P2-27) before SQLITE_PATH is layered back in
  const srv = await startServer({
    script: path.join(__dirname, '..', 'server.js'),
    env: Object.assign(dbEnvClean(process.env), {
      PORT: String(PORT), HOST: '127.0.0.1', SQLITE_PATH: file,
    }),
    readyText: 'db: ready (sqlite)',
  });
  let admin = null; // hoisted so the finally below can close it on any failure
  try {
    // health reports the sqlite backend as ready; cache counters start at zero
    let r = await fetch(BASE + '/api/health');
    assert.deepStrictEqual(await r.json(),
      { ok: true, db: true, redis: 'off', cache: { hits: 0, misses: 0, entries: 0, bytes: 0, variants: 0 }, og: { entries: 0, bytes: 0 }, list: { entries: 0, bytes: 0 }, enc: { entries: 0, og: 0 } },
      'health with sqlite on (cache zeros)');

    // ---- L2: POST flows through the Builder into SQLite ----
    r = await fetch(BASE + '/api/patterns', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'cache-me', gridW: 64, gridH: 64, data: V1_BIG, palette: [{ idx: 0, code: 'W1', hex: '#ffffff', count: 1 }] }),
    });
    assert.strictEqual(r.status, 201, 'POST -> 201 (got ' + r.status + ')');
    const saved = await r.json();
    assert.ok(UUID_V4.test(saved.id), 'id is a v4 uuid');
    assert.ok(/^[0-9a-f-]{36}$/.test(saved.delToken), 'delToken is a uuid');
    assert.ok(!Number.isNaN(Date.parse(saved.createdAt)), 'createdAt is an ISO string');

    // ---- L0 + L1: immutable header + frozen bytes on GET /:id ----
    // (identity-pinned so content-length/body assertions see the raw variant)
    const IDENTITY = { 'accept-encoding': 'identity' };
    r = await fetch(BASE + '/api/patterns/' + saved.id, { headers: IDENTITY });
    assert.strictEqual(r.status, 200, 'GET single -> 200');
    assert.strictEqual(r.headers.get('cache-control'), 'public, max-age=31536000, immutable', 'L0: immutable year-long cache-control');
    assert.strictEqual(r.headers.get('x-cache'), 'MISS', 'first GET is an L1 miss');
    const first = Buffer.from(await r.arrayBuffer());
    assert.strictEqual(r.headers.get('content-length'), String(first.length), 'content-length matches the frozen bytes');
    const one = JSON.parse(first.toString());
    assert.strictEqual(one.id, saved.id, 'body id matches');
    assert.deepStrictEqual(one.palette, [{ idx: 0, code: 'W1', hex: '#ffffff', count: 1 }], 'palette parsed back through the API');
    assert.strictEqual(one.nospec, true, 'nospec default true');

    // repeat GET: byte-identical body from the pre-serialized L1 entry
    r = await fetch(BASE + '/api/patterns/' + saved.id, { headers: IDENTITY });
    const second = Buffer.from(await r.arrayBuffer());
    assert.ok(first.equals(second), 'L1: repeat GET serves identical bytes');
    assert.strictEqual(r.headers.get('x-cache'), 'HIT', 'repeat GET is an L1 hit');
    assert.strictEqual(r.headers.get('cache-control'), 'public, max-age=31536000, immutable', 'L1 hit keeps the L0 header');

    // uppercase id: normalized to the canonical key on every backend
    r = await fetch(BASE + '/api/patterns/' + saved.id.toUpperCase(), { headers: IDENTITY });
    assert.strictEqual(r.status, 200, 'uppercase id -> 200 (normalized)');
    assert.ok(Buffer.from(await r.arrayBuffer()).equals(first), 'uppercase id serves the same frozen bytes');

    // ---- L1 proof: row deleted out-of-band, response still served ----
    admin = new DatabaseSync(file);
    admin.exec('PRAGMA busy_timeout = 5000');
    // hash-at-rest: the plaintext delToken the API returned never touched the
    // DB — the stored column value is the sha256 form (read out-of-band here)
    const storedTok = admin.prepare('SELECT del_token FROM patterns WHERE id = ?').get(saved.id).del_token;
    assert.ok(/^sha256:[0-9a-f]{64}$/.test(storedTok), 'stored del_token is sha256:<hex>');
    assert.notStrictEqual(storedTok, saved.delToken, 'plaintext delToken not stored in sqlite');
    admin.prepare('DELETE FROM patterns WHERE id = ?').run(saved.id);
    const n = admin.prepare('SELECT count(*) AS n FROM patterns WHERE id = ?').get(saved.id).n;
    assert.strictEqual(n, 0, 'row removed behind the server (WAL concurrent writer)');
    r = await fetch(BASE + '/api/patterns/' + saved.id, { headers: IDENTITY });
    assert.strictEqual(r.status, 200, 'L1 hit answers without touching the database');
    assert.ok(Buffer.from(await r.arrayBuffer()).equals(first), 'L1 hit serves the exact frozen bytes');
    assert.strictEqual(r.headers.get('x-cache'), 'HIT', 'out-of-band-deleted row still an L1 HIT');

    // ---- lossless compression: wire variants decode bit-identical ----
    const gz = await rawGet('/api/patterns/' + saved.id, { 'accept-encoding': 'gzip' });
    assert.strictEqual(gz.status, 200, 'gzip variant 200');
    assert.strictEqual(gz.headers['content-encoding'], 'gzip', 'gzip negotiated');
    assert.ok((gz.headers.vary || '').toLowerCase().includes('accept-encoding'), 'Vary: Accept-Encoding on gzip variant');
    assert.strictEqual(gz.headers['x-cache'], 'HIT', 'compressed serve is an L1 hit');
    assert.strictEqual(gz.headers['cache-control'], 'public, max-age=31536000, immutable', 'L0 header on compressed variant');
    assert.ok(zlib.gunzipSync(gz.body).equals(first), 'gzip decodes bit-identical to the frozen bytes (lossless)');
    assert.ok(gz.body.length < first.length, 'gzip variant actually smaller on the wire');
    const br = await rawGet('/api/patterns/' + saved.id, { 'accept-encoding': 'br' });
    assert.strictEqual(br.headers['content-encoding'], 'br', 'brotli negotiated');
    assert.ok(zlib.brotliDecompressSync(br.body).equals(first), 'brotli decodes bit-identical (lossless)');
    const idn = await rawGet('/api/patterns/' + saved.id, { 'accept-encoding': 'identity' });
    assert.strictEqual(idn.headers['content-encoding'], undefined, 'identity -> no content-encoding');
    assert.ok(idn.body.equals(first), 'identity variant is the frozen bytes');
    assert.ok((idn.headers.vary || '').toLowerCase().includes('accept-encoding'), 'identity variant still declares Vary');
    const none = await rawGet('/api/patterns/' + saved.id, {});
    assert.strictEqual(none.headers['content-encoding'], undefined, 'no accept-encoding header -> identity');
    assert.ok(none.body.equals(first), 'no-header client gets the frozen bytes');

    // ---- zstd: newest standardized encoding — preferred when offered ----
    // (ratio is measured-identical to br-5; the win is compress CPU. Guarded:
    // the API ships with Node 24 — older runtimes skip instead of failing.)
    if (typeof zlib.zstdDecompressSync === 'function') {
      const chrome = await rawGet('/api/patterns/' + saved.id, { 'accept-encoding': 'gzip, deflate, br, zstd' });
      assert.strictEqual(chrome.headers['content-encoding'], 'zstd', 'Chrome-shape accept-encoding -> zstd preferred over br');
      assert.strictEqual(chrome.headers['x-cache'], 'HIT', 'zstd variant served from L1');
      assert.ok(zlib.zstdDecompressSync(chrome.body).equals(first), 'zstd decodes bit-identical (lossless)');
      const zonly = await rawGet('/api/patterns/' + saved.id, { 'accept-encoding': 'zstd' });
      assert.strictEqual(zonly.headers['content-encoding'], 'zstd', 'zstd-only client negotiated');
      assert.ok(zlib.zstdDecompressSync(zonly.body).equals(first), 'zstd-only body is the frozen bytes');
    }

    // negative responses are never cached immutably (404 stays revalidatable)
    r = await fetch(BASE + '/api/patterns/' + crypto.randomUUID());
    assert.strictEqual(r.status, 404, 'unknown id -> 404');
    assert.strictEqual(r.headers.get('cache-control'), 'no-cache', '404 stays no-cache');

    // ---- L2 list + cursor pagination through the real server ----
    const seed = admin.prepare(
      'INSERT INTO patterns (id,name,grid_w,grid_h,mode,brand,tier,nospec,max_colors,data,del_token,created_at)'
      + " VALUES (?, 'seed', 2, 2, 'perfect', 'mard', 96, 1, 0, ?, 'seed-token', ?)");
    const base = Date.now() - 100 * 1000;
    for (let i = 0; i < 61; i++) {
      seed.run(crypto.randomUUID(), V1, new Date(base + i * 1000).toISOString());
    }
    const ts = new Date(base + 61 * 1000).toISOString();
    const pairA = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
    const pairB = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    seed.run(pairA, V1, ts);
    seed.run(pairB, V1, ts);
    r = await fetch(BASE + '/api/patterns');
    let page = await r.json();
    assert.strictEqual(page.patterns.length, 60, 'first page capped at 60 (63 rows total)');
    assert.ok(page.next, 'next cursor present');
    assert.strictEqual(page.patterns[0].id, pairA, 'same-timestamp pair: greater id first');
    assert.strictEqual(page.patterns[1].id, pairB, 'same-timestamp pair: lesser id second');
    r = await fetch(BASE + '/api/patterns?cursor=' + encodeURIComponent(page.next));
    page = await r.json();
    assert.strictEqual(page.patterns.length, 3, 'second page carries the remaining 3 rows');
    assert.strictEqual(page.next, null, 'second page is the last');

    // list compression: thumbs dominate the page — decoded JSON identical
    const lgz = await rawGet('/api/patterns', { 'accept-encoding': 'gzip' });
    assert.strictEqual(lgz.headers['content-encoding'], 'gzip', 'list gzipped');
    assert.ok((lgz.headers.vary || '').toLowerCase().includes('accept-encoding'), 'list declares Vary');
    assert.strictEqual(lgz.headers['cache-control'], 'no-cache', 'list stays no-cache (mutable)');
    const listDecoded = JSON.parse(zlib.gunzipSync(lgz.body).toString());
    assert.strictEqual(listDecoded.patterns.length, 60, 'decoded list carries the same page');
    const lraw = await rawGet('/api/patterns', {});
    assert.strictEqual(lraw.headers['content-encoding'], undefined, 'list identity when unasked');
    assert.deepStrictEqual(JSON.parse(lraw.body.toString()).patterns, listDecoded.patterns, 'decoded list == raw list item for item');
    assert.ok(lgz.body.length < lraw.body.length, 'list smaller on the wire');
    if (typeof zlib.zstdDecompressSync === 'function') {
      const listZ = await rawGet('/api/patterns', { 'accept-encoding': 'zstd' });
      assert.strictEqual(listZ.headers['content-encoding'], 'zstd', 'list also negotiates zstd (live path)');
      assert.deepStrictEqual(JSON.parse(zlib.zstdDecompressSync(listZ.body).toString()).patterns, listDecoded.patterns, 'zstd list decodes to the same page');
    }

    // ---- list cache: POST invalidation must reset the BYTE budget too
    // (P1-3): a bare LIST_CACHE.clear() without listCacheBytes=0 left ghost
    // accounting — after one write the eviction loop then trimmed every later
    // cache back down to a single entry forever (the budget still believed
    // it held the pre-clear bytes). /api/health exposes both counters; a
    // non-zero bytes right after a write is the ghost's signature
    {
      const warm = (await (await fetch(BASE + '/api/health')).json()).list;
      assert.ok(warm.entries >= 3 && warm.bytes > 0,
        'list cache warm from the page/compression GETs above (entries=' + warm.entries + ', bytes=' + warm.bytes + ')');
      r = await fetch(BASE + '/api/patterns', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name: 'list-inval', gridW: 64, gridH: 64, data: V1_BIG }),
      });
      assert.strictEqual(r.status, 201, 'POST -> 201 (list invalidation probe)');
      const after = (await (await fetch(BASE + '/api/health')).json()).list;
      assert.deepStrictEqual(after, { entries: 0, bytes: 0 },
        'POST wholesale-invalidation resets entries AND bytes (no ghost budget)');
      // and the cache still refills + serves hits after the reset
      await fetch(BASE + '/api/patterns');
      const refilled = (await (await fetch(BASE + '/api/health')).json()).list;
      assert.ok(refilled.entries >= 1 && refilled.bytes > 0, 'list cache re-fills after the reset');
      const again = await fetch(BASE + '/api/patterns');
      assert.strictEqual(again.headers.get('x-list-cache'), 'hit', 'replay hits the re-filled cache');
    }

    // ---- DELETE evicts the L1 copy: cached 200 must not outlive the row ----
    r = await fetch(BASE + '/api/patterns', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'evict-me', gridW: 64, gridH: 64, data: V1_BIG }),
    });
    const second2 = await r.json();
    r = await fetch(BASE + '/api/patterns/' + second2.id, { headers: IDENTITY }); // fill L1
    assert.strictEqual(r.status, 200, 'second pattern GET -> 200 (cached)');
    // ---- DELETE negative paths on a REAL sqlite backend ----
    // (the supabase-mock suite pins these; sqlite's own DELETE branch had
    // zero negative coverage — a token-gate regression there sailed through)
    r = await fetch(BASE + '/api/patterns/' + second2.id, { method: 'DELETE' });
    assert.strictEqual(r.status, 401, 'sqlite DELETE without a token -> 401');
    r = await fetch(BASE + '/api/patterns/' + second2.id, { method: 'DELETE', headers: { 'x-delete-token': 'definitely-not-the-token' } });
    assert.strictEqual(r.status, 403, 'sqlite DELETE with a wrong token -> 403 (row untouched)');
    r = await fetch(BASE + '/api/patterns/' + second2.id, { method: 'DELETE', headers: { 'x-delete-token': second2.delToken } });
    assert.strictEqual(r.status, 200, 'API DELETE with token -> 200');
    r = await fetch(BASE + '/api/patterns/' + second2.id, { headers: IDENTITY });
    assert.strictEqual(r.status, 404, 'DELETE evicted the L1 entry (got ' + r.status + ')');
    r = await fetch(BASE + '/api/patterns/' + second2.id, { method: 'DELETE', headers: { 'x-delete-token': second2.delToken } });
    assert.strictEqual(r.status, 404, 'token replay against the deleted row -> 404 (hash compare stays blind)');

    // ---- OG render reads through the sqlite backend (PNGs never recompressed) ----
    r = await fetch(BASE + '/api/og/' + pairA + '.png');
    assert.strictEqual(r.status, 200, 'OG render -> 200');
    assert.strictEqual(r.headers.get('content-type'), 'image/png', 'OG content-type');
    const png = Buffer.from(await r.arrayBuffer());
    assert.ok(png.subarray(1, 4).toString('ascii') === 'PNG', 'real PNG bytes');

    // ---- health counters agree with the sequence's structural facts ----
    // First-order shape, not exact counts (audit 11-#8): exact pins like
    // hits === 7+zstd broke the moment any request was inserted or removed
    // above. What must hold structurally: at least the four hard misses
    // (first GET, unknown id, second-pattern fill, post-delete re-check),
    // hits sane, and L1 holding exactly the cached-and-alive patterns —
    // saved (cached; its row was only deleted out-of-band, which is the L1
    // proof above) — while second2 was evicted by its API DELETE.
    r = await fetch(BASE + '/api/health');
    const h = await r.json();
    assert.ok(h.cache.misses >= 4, 'counter: at least the four hard misses above (got ' + h.cache.misses + ')');
    assert.ok(Number.isInteger(h.cache.hits) && h.cache.hits >= 0, 'counter: hits non-negative');
    assert.strictEqual(h.cache.entries, 1, 'counter: entries = the one cached entry the DELETE did not evict');
    assert.ok(Number.isInteger(h.cache.bytes) && h.cache.bytes > 0, 'counter: bytes positive');
    // compressed variants join the byte budget (P1-2): the memoized gzip/br
    // variants of the surviving entry must show up as a strict slice of bytes
    assert.ok(Number.isInteger(h.cache.variants) && h.cache.variants > 0, 'counter: variant bytes counted');
    assert.ok(h.cache.variants < h.cache.bytes, 'counter: variants are a strict slice of bytes');
  } finally {
    // close the admin handle even on assertion failure (audit 11-#15): an
    // open DatabaseSync keeps Windows from removing the -wal/-shm sidecars,
    // so rmDb's best-effort cleanup would silently leak all three files
    try { if (admin) admin.close(); } catch { /* already closed */ }
    srv.kill();
    // Windows kill() terminates ASYNCHRONOUSLY: rmDb used to race the dying
    // process's sqlite handles and could silently leak the db/-wal/-shm trio
    // (rmSync's retries usually won, but "usually" is not a cleanup contract)
    await new Promise(res => {
      srv.once('exit', res);
      const t = setTimeout(res, 3000);
      if (typeof t.unref === 'function') t.unref();
    });
    rmDb(file);
  }
}

module.exports = (async () => {
  if (!DatabaseSync) {
    console.log('   sqlite: node:sqlite unavailable (Node < 22.13) — suite skipped');
    return;
  }
  await unitTests();
  await busyTimeoutTests();
  await integration();
  console.log('   sqlite: Builder + WAL + L0/L1/L2 + lossless gzip/br variants + X-Cache/counters + busy_timeout modes + write-write conflict + public/ refusal');
})();
