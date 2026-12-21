'use strict';
/* Local PostgreSQL (DATABASE_URL) tests for lib/localpg.js + db.js wiring.
   Part 1 (always runs, no database needed): the PostgREST or() parser, the
   identifier gate (hostile "values" always land in bound parameters, never in
   SQL text), and the DATABASE_URL locality gate behind db.js's remote warning.
   Part 2 (integration): pass BEADIFY_TEST_POSTGRES_URL for a disposable
   loopback *_test database. Every run uses its own schema, never dropping
   pre-existing patterns. CI uses its isolated PostgreSQL service container.
   It exercises server.js end to end: schema auto-apply, jsonb/ISO timestamps,
   keyset pagination, permission-checked deletion, and open-graph rendering. */
const assert = require('node:assert');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawn, spawnSync } = require('node:child_process');
const { _internal, isLocalDatabaseUrl } = require('../lib/localpg');
const { dbEnvClean, startServer } = require('./helpers');

// ---- part 1: parser unit tests (always) ----
// DATABASE_URL locality gate: local mode ships no RLS/role split, so db.js
// warns when the connection string leaves this host. The gate must be
// conservative — anything but loopback/unix-socket reads as remote.
function urlGateTests() {
  assert.strictEqual(isLocalDatabaseUrl('postgresql://u:p@localhost:5432/beadify'), true, 'localhost is local');
  assert.strictEqual(isLocalDatabaseUrl('postgresql://u:p@LOCALHOST:5432/beadify'), true, 'hostname case-insensitive');
  assert.strictEqual(isLocalDatabaseUrl('postgresql://u:p@127.0.0.1:5432/beadify'), true, '127.0.0.1 is local');
  assert.strictEqual(isLocalDatabaseUrl('postgresql://u@127.8.9.10/db'), true, 'loopback /8 is local');
  assert.strictEqual(isLocalDatabaseUrl('postgresql://u:p@[::1]:5432/db'), true, '[::1] is local');
  assert.strictEqual(isLocalDatabaseUrl('postgresql:///beadify'), true, 'unix socket (no host) is local');
  assert.strictEqual(isLocalDatabaseUrl('postgresql://db.example.com:5432/beadify'), false, 'remote hostname warns');
  assert.strictEqual(isLocalDatabaseUrl('postgres://u:p@192.168.1.5:5432/db'), false, 'LAN address warns');
  assert.strictEqual(isLocalDatabaseUrl('not a url at all'), false, 'unparseable string warns');
}

// SSL connection-string semantics for remote deployments (Aliyun RDS etc.).
// These pin the pg-connection-string behavior the migration guide relies on:
// verify-full + sslrootcert loads the CA from disk, and — the pg 8.x trap —
// bare `sslmode=require` currently behaves like verify-full (fails against a
// non-public CA unless uselibpqcompat is set). If pg v9 flips these to libpq
// semantics, this test turns red and the README trap note needs updating.
function sslModeTests() {
  const { parse } = require('pg-connection-string');
  const fs = require('node:fs');
  const os = require('node:os');
  const path = require('node:path');
  // CA 文件放进 mkdtemp 唯一目录(P3):固定名 beadify-test-ca.pem 在并发
  // 套件/上次异常退出残留时会被别的进程抢先写/删,这里 unlink 与那里的
  // writeFileSync 互相踩踏;唯一目录无冲突,清理也整目录带走
  const caDir = fs.mkdtempSync(path.join(os.tmpdir(), 'beadify-ca-'));
  const caPath = path.join(caDir, 'test-ca.pem');
  fs.writeFileSync(caPath, '-----BEGIN CERTIFICATE-----\nTEST\n-----END CERTIFICATE-----\n');
  // pg 8.x emits a deprecation/security warning for prefer/require/verify-ca;
  // capture it (part of the pinned behavior) instead of spilling to stderr
  const origWarn = process.emitWarning;
  const warnings = [];
  process.emitWarning = (w) => { warnings.push(String(w)); return true; };
  const ssl = (q) => parse('postgresql://u:p@pgm-x.pg.rds.aliyuncs.com:5432/beadify' + q).ssl;
  try {
    assert.strictEqual(ssl(''), undefined, 'no sslmode -> plain TCP (local default)');
    assert.strictEqual(ssl('?sslmode=disable'), false, 'disable -> ssl off');
    const req = ssl('?sslmode=require');
    assert.ok(req && typeof req === 'object', 'require enables TLS (pg8: verify-full alias — see README trap)');
    const full = ssl('?sslmode=verify-full&sslrootcert=' + caPath);
    assert.ok(full && /BEGIN CERTIFICATE/.test(full.ca), 'verify-full + sslrootcert loads the CA file from disk');
    const compat = ssl('?uselibpqcompat=true&sslmode=require');
    assert.ok(compat !== undefined, 'uselibpqcompat accepted (libpq require = encrypt, no verify)');
  } finally {
    process.emitWarning = origWarn;
    fs.rmSync(caDir, { recursive: true, force: true });
  }
  assert.ok(warnings.some(w => w.includes('verify-full')), 'bare require still warns under pg 8.x (flip this pin when pg v9 changes it)');
}

// poolConfig pins: TCP keepalive on (pg's default is off — a black-holed path
// would otherwise wedge pooled sockets until the OS retransmission timeout and
// pin every connection in the pool), and the ?options= merge semantics that
// this function exists to guarantee
function poolConfigTests() {
  const cfg = _internal.poolConfig('postgresql://u:p@localhost:5432/beadify');
  assert.strictEqual(cfg.keepAlive, true, 'pool sockets enable TCP keepalive');
  assert.strictEqual(cfg.keepAliveInitialDelayMillis, 10000, 'keepalive probes start after 10s');
  // statement_timeout 期望值从被测模块取(P3):手抄 `Number(env)||15000`
  // 公式与本模块的默认/解析漂移时,断言会跟着错的一方一起绿
  const merged = _internal.poolConfig('postgresql://u:p@localhost:5432/db?options=-c%20search_path%3Dpublic');
  assert.strictEqual(merged.options, '-c search_path=public -c statement_timeout=' + _internal.DB_TIMEOUT_MS,
    'url ?options= still merges ahead of statement_timeout');
}

// DB_TIMEOUT_MS=0 曾通过校验(0 < 0 为假),却让 setTimeout(0) 把所有
// 查询变成即时 TimeoutError——与 statement_timeout=0 的 PG「禁用」语义
// 正好相反。现在 0 在模块加载即抛(子进程验证:require 就该炸,而非
// 半夜全站 504)
function zeroTimeoutRejected() {
  const res = spawnSync(process.execPath, ['-e', "require('./lib/localpg')"], {
    cwd: path.join(__dirname, '..'),
    env: Object.assign(dbEnvClean(process.env), { DB_TIMEOUT_MS: '0' }),
    encoding: 'utf8', timeout: 15000,
  });
  assert.ok(res.status !== 0 && /invalid DB_TIMEOUT_MS/.test(String(res.stderr)),
    'DB_TIMEOUT_MS=0 rejected at module load (was: every query instantly timing out)');
}

function parserTests() {
  const sql = (expr) => { let n = 0; return _internal.parseOr(expr, () => '$' + (++n)); };
  assert.strictEqual(sql('created_at.lt.2037-01-01T00:00:00Z'), '("created_at" < $1)', 'single comparison');
  assert.strictEqual(
    sql('created_at.lt.2037-01-01T00:00:00Z,and(created_at.eq.2037-01-01T00:00:00Z,id.lt.00000000-0000-4000-8000-000000000000)'),
    '("created_at" < $1 OR ("created_at" = $2 AND "id" < $3))', 'cursor or(and()) shape');
  assert.strictEqual(sql('a.lte.1,b.neq.2,c.gte.3'), '("a" <= $1 OR "b" <> $2 OR "c" >= $3)', 'operator map');
  assert.strictEqual(sql('and.eq.1'), '("and" = $1)', 'column named "and" parses as a comparison');
  // a "value" containing SQL fragments must become a bound parameter, never
  // SQL text (unbalanced parens in a value are rejected outright by the gate
  // pinned below, so the payload keeps everything except the stray ')')
  assert.strictEqual(sql("a.eq.1'; DROP TABLE patterns;--"), '("a" = $1)', 'hostile value is parameterized');
  assert.throws(() => sql('A.eq.1'), /invalid PostgREST comparison/, 'uppercase column rejected by the gate');
  assert.throws(() => sql('a;drop.eq.1'), /invalid PostgREST comparison/, 'punctuation column rejected');
  assert.throws(() => sql('a.badop.1'), /invalid PostgREST comparison/, 'unknown operator rejected');
  // an unmatched ')' used to ride along inside the bound value (a.eq.1 -> $1
  // holding "1)") — parameterization kept it non-injectable, but a malformed
  // cursor must fail loudly instead of silently matching nothing
  assert.throws(() => sql('a.eq.1)'), /unbalanced parentheses in or\(\) filter/, 'unbalanced closing paren rejected');
  assert.throws(() => sql(''), /empty or\(\) expression/, 'empty expression rejected');
  assert.throws(() => sql('and()'), /empty and\(\) group/, 'empty and() group rejected');
  assert.throws(() => _internal.ident('a b'), /invalid SQL identifier/, 'ident gate');
  assert.strictEqual(_internal.ident('created_at'), '"created_at"', 'ident quoting');
}

// limit() rejects non-integers at chain time on the pg dialect too — the
// chain surface is shared with the sqlite builder (lib/querybuilder.js), but
// the contract is pinned from both sides. No database is touched: the throw
// happens before any statement is built or executed, and the pool never
// dials, so this runs wherever the suite itself runs.
async function limitValidationTests() {
  let pgAvailable = true;
  try { require.resolve('pg'); } catch { pgAvailable = false; }
  if (!pgAvailable) return; // dependency-optional path
  const { createLocalClient } = require('../lib/localpg');
  const c = createLocalClient('postgresql://u:p@127.0.0.1:5432/beadify-test-limit-pin');
  try {
    assert.throws(() => c.from('patterns').select('id').limit('5x'),
      /limit must be a non-negative integer, got 5x/, 'pg builder limit() rejects a malformed string');
    assert.throws(() => c.from('patterns').select('id').limit(-1),
      /limit must be a non-negative integer, got -1/, 'pg builder limit() rejects negatives');
  } finally {
    await c.end(); // pool.end() — nothing ever connected, resolves at once
  }
}

// ---- part 2: integration against a real local PostgreSQL ----
function fixtureUrl(raw) {
  let u;
  try { u = new URL(raw); } catch (e) {}
  if (!u || !['postgres:', 'postgresql:'].includes(u.protocol)
    || !['127.0.0.1', '[::1]', 'localhost'].includes(u.hostname)
    || !/^\/[a-z][a-z0-9_]{0,48}_test$/i.test(u.pathname)
    || u.search || u.hash)
    throw new Error('BEADIFY_TEST_POSTGRES_URL must name a loopback *_test PostgreSQL database without query options');
  return u;
}
function fixtureSafetyTests() {
  for (const raw of [
    'postgres://db.invalid/beadify_test',
    'postgres://127.0.0.1/latest',
    'postgres://127.0.0.1/beadify_test?host=db.invalid',
    'https://127.0.0.1/beadify_test',
    'postgres://127.0.0.1/a_test/other_test',
    '',
  ]) assert.throws(() => fixtureUrl(raw), /loopback \*_test/);
  assert.strictEqual(fixtureUrl('postgres://fixture@127.0.0.1:5432/beadify_test').pathname, '/beadify_test');
  assert.strictEqual(fixtureUrl('postgres://[::1]/beadify_test').hostname, '[::1]');
}
const DB_FIXTURE=process.env.BEADIFY_TEST_POSTGRES_URL??process.env.DATABASE_URL;

// v1 payload for 2x2 cells (4 bytes -> 8 base64 chars)
const V1 = Buffer.from([0, 1, 2, 255]).toString('base64');
const PORT = 3991, BASE = `http://127.0.0.1:${PORT}`;

async function integration() {
  if (DB_FIXTURE === undefined) return false;
  const fixture=fixtureUrl(DB_FIXTURE);
  const { Client } = require('pg');
  const admin = new Client({ connectionString: fixture.href, connectionTimeoutMillis: 4000 });
  const schema='beadify_ci_'+crypto.randomBytes(8).toString('hex'),quoted=_internal.ident(schema);
  let srv,created=false;
  try {
    await admin.connect();
    await admin.query('CREATE SCHEMA '+quoted);
    created=true;
    await admin.query('SET search_path TO '+quoted);
    fixture.searchParams.set('options','-c search_path='+schema);

    const seed = (id, name, createdAt) => admin.query(
      'INSERT INTO patterns (id,name,grid_w,grid_h,mode,brand,tier,nospec,max_colors,data,palette,thumb,del_token,created_at)'
      + ' VALUES ($1,$2,2,2,\'perfect\',\'mard\',96,true,0,$3,null,null,$4,$5)',
      [id, name, V1, 'seed-token', createdAt]);
    srv = await startServer({
      script: path.join(__dirname, '..', 'server.js'),
      env: Object.assign(dbEnvClean(process.env), {
        PORT: String(PORT), HOST: '127.0.0.1', DATABASE_URL: fixture.href,
      }),
      readyText: 'db: ready (local pg)',
    });
    // health reports the local backend as ready
    let r = await fetch(BASE + '/api/health');
    assert.deepStrictEqual(await r.json(), { ok: true, db: true, redis: 'off', cache: { hits: 0, misses: 0, entries: 0, bytes: 0, variants: 0 }, og: { entries: 0, bytes: 0 }, list: { entries: 0, bytes: 0 }, enc: { entries: 0, og: 0 } }, 'health with local pg on');

    // ---- POST: the first query of the run also auto-applied schema.local.sql ----
    r = await fetch(BASE + '/api/patterns', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: "x$'y <t>", gridW: 2, gridH: 2, data: V1, palette: [{ idx: 0, code: 'W1', hex: '#ffffff', count: 1 }] }),
    });
    assert.strictEqual(r.status, 201, 'POST -> 201 (got ' + r.status + ')');
    const saved = await r.json();
    assert.ok(/^[0-9a-f-]{36}$/.test(saved.id), 'id is a uuid');
    assert.ok(/^[0-9a-f-]{36}$/.test(saved.delToken), 'delToken is a uuid');
    assert.ok(!Number.isNaN(Date.parse(saved.createdAt)), 'createdAt is an ISO string');

    // ---- validation still fires with the DB reachable ----
    r = await fetch(BASE + '/api/patterns', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ gridW: 2, gridH: 2, data: V1, palette: new Array(2000).fill('x') }),
    });
    assert.strictEqual(r.status, 400, 'oversized palette -> 400 even with db on');
    r = await fetch(BASE + '/api/patterns/not-a-uuid');
    assert.strictEqual(r.status, 400, 'malformed GET id -> 400');
    r = await fetch(BASE + '/api/patterns?cursor=' + encodeURIComponent('00000000-0000-4000-8000-000000000000@2037-12-01T10:00:00+99:99'));
    assert.strictEqual(r.status, 400, 'impossible cursor time -> 400');

    // ---- GET single: jsonb echo + defaults for missing context ----
    r = await fetch(BASE + '/api/patterns/' + saved.id);
    assert.strictEqual(r.status, 200, 'GET single -> 200');
    const one = await r.json();
    assert.strictEqual(one.id, saved.id);
    assert.strictEqual(one.gridW, 2);
    assert.strictEqual(one.name, "x$'y <t>", 'name round-trips');
    assert.strictEqual(one.palette.length, 1, 'jsonb palette parsed back to an array');
    assert.strictEqual(one.palette[0].hex, '#ffffff', 'palette entry fields intact');
    r = await fetch(BASE + '/api/patterns/00000000-0000-4000-8000-000000000000');
    assert.strictEqual(r.status, 404, 'GET unknown id -> 404');

    // ---- keyset pagination with the (created_at,id) tiebreaker ----
    // 60 rows at distinct seconds, plus TWO rows sharing the same newest
    // timestamp: among equal created_at the greater id must sort first
    const base = Date.now() - 100 * 1000;
    for (let i = 0; i < 60; i++) {
      await seed(crypto.randomUUID(), 'seed' + i, new Date(base + i * 1000).toISOString());
    }
    const ts = new Date(base + 61 * 1000).toISOString();
    const pairA = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
    const pairB = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    await seed(pairA, 'tie-a', ts);
    await seed(pairB, 'tie-b', ts);

    r = await fetch(BASE + '/api/patterns');
    assert.strictEqual(r.status, 200, 'list -> 200');
    let page = await r.json();
    assert.strictEqual(page.patterns.length, 60, 'first page capped at 60 (63 rows total)');
    assert.ok(page.next, 'next cursor present');
    assert.ok(/^[0-9a-f-]{36}@\S+$/.test(page.next), 'cursor format id@created_at');
    assert.strictEqual(page.patterns[0].id, saved.id, 'newest row first (POSTed just now)');
    assert.strictEqual(page.patterns[1].id, pairA, 'same-timestamp pair: greater id first');
    assert.strictEqual(page.patterns[2].id, pairB, 'same-timestamp pair: lesser id second');
    for (let i = 1; i < page.patterns.length; i++) {
      assert.ok(page.patterns[i - 1].created_at >= page.patterns[i].created_at, 'list ordering descending');
    }
    r = await fetch(BASE + '/api/patterns?cursor=' + encodeURIComponent(page.next));
    page = await r.json();
    assert.strictEqual(page.patterns.length, 3, 'second page carries the remaining 3 rows');
    assert.strictEqual(page.next, null, 'second page is the last');

    // ---- OG render through the DB-on path ----
    r = await fetch(BASE + '/api/og/' + saved.id + '.png');
    assert.strictEqual(r.status, 200, 'OG render -> 200');
    assert.strictEqual(r.headers.get('content-type'), 'image/png', 'OG content-type');
    const png = Buffer.from(await r.arrayBuffer());
    assert.ok(png.subarray(1, 4).toString('ascii') === 'PNG', 'real PNG bytes');
    r = await fetch(BASE + '/api/og/' + saved.id + '.png');
    assert.ok(Buffer.from(await r.arrayBuffer()).equals(png), 'OG LRU serves identical bytes');

    // ---- share page: stored og:title + '$'-sequence safety ----
    const nasty = '44444444-4444-4444-8444-444444444444';
    await seed(nasty, "a$`b$&c$'d", new Date().toISOString());
    r = await fetch(BASE + '/?p=' + nasty);
    const html = await r.text();
    assert.ok(html.includes('a$`b$&amp;c$&#39;d'), 'title with $-sequences escaped verbatim');
    assert.ok(html.includes('og:image'), 'og:image present');

    // ---- DELETE flow: app-level del_token is the protection layer in local mode ----
    r = await fetch(BASE + '/api/patterns/' + saved.id, { method: 'DELETE' });
    assert.strictEqual(r.status, 401, 'delete without token -> 401');
    r = await fetch(BASE + '/api/patterns/' + saved.id, { method: 'DELETE', headers: { 'x-delete-token': crypto.randomUUID() } });
    assert.strictEqual(r.status, 403, 'delete with wrong token -> 403');
    r = await fetch(BASE + '/api/patterns/' + saved.id, { method: 'DELETE', headers: { 'x-delete-token': saved.delToken } });
    assert.strictEqual(r.status, 200, 'delete with right token -> 200');
    const left = await admin.query('SELECT count(*)::int AS n FROM '+quoted+'.patterns WHERE id = $1', [saved.id]);
    assert.strictEqual(left.rows[0].n, 0, 'row actually removed from PostgreSQL');
    r = await fetch(BASE + '/api/patterns/' + saved.id, { method: 'DELETE', headers: { 'x-delete-token': saved.delToken } });
    assert.strictEqual(r.status, 404, 'deleting a gone id -> 404');

    // ---- graceful shutdown closes the pg pool (P3/D1): a query has run, so
    // the pool holds ref'd TCP sockets; SIGTERM used to miss the natural exit
    // and land on the 5s force timer with exit code 1 ('Forced exit') ----
    await new Promise(resolve => {
      let out = '';
      const t0 = Date.now();
      srv.stdout.on('data', d => { out += d });
      srv.stderr.on('data', d => { out += d });
      srv.on('exit', code => {
        // POSIX: SIGTERM drains and exits 0 (the regression this pins: the
        // old forced-exit-1 path). Windows: process.kill() is a hard
        // terminate and reports code 1 or (null, 'SIGTERM') — neither runs
        // the drain path, so accept the same set cluster.test.js accepts
        // for its cross-platform kill assertions.
        assert.ok([0, 1, null].includes(code), `SIGTERM exits cleanly (code ${code}, ${process.platform}; was forced exit 1)`);
        assert.ok(!out.includes('Forced exit'), 'no forced exit after drain');
        assert.ok(Date.now() - t0 < 4000, 'exited promptly (pool closed, loop drained)');
        resolve();
      });
      srv.kill('SIGTERM');
      setTimeout(() => { try { srv.kill('SIGKILL') } catch (e) {} resolve() }, 5000).unref();
    });
    return true;
  } finally {
    try { srv?.kill(); } catch (e) {}
    try { if(created)await admin.query('DROP SCHEMA '+quoted+' CASCADE'); }
    finally { await admin.end(); }
  }
}

// ---- part 1.5: connection + schema-apply timeouts (no database needed) ----
// An unroutable database address must reject within the API's timeout budget
// — the schema auto-apply used to call pool.query directly (node-pg waits
// forever for a dial by default), hanging the very first request far past
// the DB_TIMEOUT_MS contract. Subprocess: DB_TIMEOUT_MS is read at module
// load, and the spawned child must not outlive its own guard here.
function timeoutTests() {
  let pgAvailable = true;
  try { require.resolve('pg'); } catch { pgAvailable = false; }
  if (!pgAvailable) return Promise.resolve(); // dependency-optional path
  const { spawn } = require('node:child_process');
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['-e', [
      "process.env.DB_TIMEOUT_MS='800';",
      "const { createLocalClient } = require('./lib/localpg');",
      "const c = createLocalClient('postgresql://u:p@10.255.255.1:5432/x');",
      "const t0 = Date.now();",
      "c.ensureSchema().then(",
      "  () => { console.error('unreachable db RESOLVED?!'); process.exit(1); },",
      "  (e) => { const dt = Date.now() - t0; console.log(dt, e.name || e.message); process.exit(dt <= 3000 ? 0 : 2); },",
      ");",
    ].join('')], { cwd: path.join(__dirname, '..'), stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    // reject (NOT resolve(assert.fail(...))): assert.fail throws synchronously
    // inside the timer, so the wrapper promise never settled and the suite
    // died as an uncaughtException instead of reporting the assertion
    const guard = setTimeout(() => { child.kill(); reject(new Error('schema-apply timeout test itself hung')); }, 10000);
    child.stdout.on('data', d => { out += d; });
    child.stderr.on('data', d => { out += d; });
    child.on('exit', code => {
      clearTimeout(guard);
      assert.strictEqual(code, 0, 'unreachable db rejects inside the budget (out: ' + out.trim() + ')');
      resolve();
    });
  });
}

// ---- part 1.6: query-timeout connection reclaim (no database needed) ----
// The JS-side deadline used to only stop waiting (Promise.race): the client
// stayed checked out, so a black-holed link could pin pool connections until
// the OS-level TCP timeout. The deadline must now RECLAIM it — verified
// against a fake pool: release() on success, release(err) on query error
// (pg's own pool.query behavior), release(TimeoutError) on timeout, and a
// plain release() for a client that arrives after the deadline already lapsed.
function reclaimTests() {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['-e', [
      "process.env.DB_TIMEOUT_MS='80';",
      "const { _internal } = require('./lib/localpg');",
      "const log = [];",
      "const mkClient = (query) => ({ query, release: (e) => log.push(e ? 'drop' : 'reuse') });",
      "const run = (pool) => _internal.timedQuery(pool)('SELECT 1', []).then(",
      "  (r) => log.push('ok:' + JSON.stringify(r)),",
      "  (e) => log.push('err:' + (e.code || e.name)),",
      ");",
      "(async () => {",
      "  await run({ connect: () => Promise.resolve(mkClient(() => Promise.resolve({ rows: [{ one: 1 }] }))) });",
      "  await run({ connect: () => Promise.resolve(mkClient(() => Promise.reject(Object.assign(new Error('boom'), { code: '42P01' })))) });",
      "  await run({ connect: () => Promise.resolve(mkClient(() => new Promise(() => {}))) });",
      "  const late = mkClient(() => new Promise(() => {}));",
      "  await run({ connect: () => new Promise((res) => setTimeout(() => res(late), 300)) });",
      "  const got = log.join(',');",
      "  const want = 'reuse,ok:{\"rows\":[{\"one\":1}]},drop,err:42P01,drop,err:TimeoutError,err:TimeoutError,reuse';",
      "  if (got === want) { console.log('reclaim ok'); process.exit(0); }",
      "  console.error('reclaim mismatch: ' + got); process.exit(3);",
      "})().catch((e) => { console.error(String(e)); process.exit(4); });",
    ].join('')], { cwd: path.join(__dirname, '..'), stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    // reject, same fix as the schema-apply guard above (clean failure, not
    // an uncaughtException from a never-settling promise)
    const guard = setTimeout(() => { child.kill(); reject(new Error('reclaim test itself hung')); }, 5000);
    child.stdout.on('data', d => { out += d; });
    child.stderr.on('data', d => { out += d; });
    child.on('exit', code => {
      clearTimeout(guard);
      assert.strictEqual(code, 0, 'timeout reclaims the connection (out: ' + out.trim() + ')');
      resolve();
    });
  });
}

module.exports = (async () => {
  parserTests();
  fixtureSafetyTests();
  urlGateTests();
  sslModeTests();
  poolConfigTests();
  zeroTimeoutRejected();
  await limitValidationTests();
  await timeoutTests();
  await reclaimTests();
  const real=await integration();
  console.log('   localpg: '+(real?'integration flow against real PostgreSQL + ':'no fixture configured; unit tests only + ')+
    'or() parser, URL safety, ssl mode, limits, keepAlive, timeout and connection reclaim');
})();
