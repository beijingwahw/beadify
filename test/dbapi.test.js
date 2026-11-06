'use strict';
/* DB-path integration tests: the entire server.test.js suite runs with cloud
   DISABLED — the cursor pagination, del_token DELETE flow, DB-on validation
   order, OG rendering and share-page title injection were never executed.

   This file runs the real server + the real supabase-js SDK against a local
   PostgREST-shaped mock, so those branches get exercised end to end:
   - keyset pagination: (created_at,id) composite cursor, limit+1 hasMore probe
   - DELETE: 401 (no token) -> 403 (wrong token) -> 200 (right token, via the
     service-role client — the mock rejects deletes lacking the service key,
     mirroring the revoked anon DELETE privilege from schema.sql)
   - del_token hash-at-rest: the stored column value is sha256:<hex>, replaying
     it (what an anon-key column read yields) 403s, and legacy plaintext rows
     still delete with their original token
   - GET with a malformed id / invalid cursor / oversized palette -> 400
     (validation must fire even when the DB is reachable)
   - POST demands Content-Type: application/json (charset suffix tolerated) —
     cross-site text/plain writes bounce before the body is even read
   - pattern data must match the base64 ALPHABET, not just the exact length
   - name truncation is codepoint-safe (no unpaired surrogates stored)
   - gallery list micro-cache: identical (cursor, encoding) replays within the
     TTL; POST/DELETE invalidate it wholesale
   - /api/og/:id.png renders a real PNG through the DB-on path; 5 concurrent
     distinct-id renders all answer (inflight dedup + concurrency cap)
   - /?p=:id injects the stored og:title; '$'-sequences in names must not
     splice document source through the placeholder replace
   - GET/DELETE TOCTOU: a GET whose DB read commits just before a DELETE must
     not re-implant the dead row into the response L1 (tombstone guard) */
const assert = require('node:assert');
const http = require('node:http');
const path = require('node:path');
const crypto = require('node:crypto');
const { PORTS, dbEnvClean, startServer: startServerProc } = require('./helpers');

// dedicated ports (helpers.PORTS): this file used to share 3987 with
// cluster.test.js — run.js executes suites in order, but a crashed cluster
// worker holding the port made dbapi fail as a mysterious "server exited early"
const PORT = PORTS.dbapi, MOCK_PORT = PORTS.dbapiMock, BASE = `http://127.0.0.1:${PORT}`;
const ANON_KEY = 'test-anon-key', SVC_KEY = 'test-service-key';

// ---- PostgREST-shaped mock over an in-memory table ----
function startMock() {
  const rows = []; // pattern rows
  const seen = []; // {method, auth, pathname, search} of every request
  // TOCTOU test knob: hold the REPLY of the API's full-row GET single for an
  // id (the row snapshot is computed on arrival, before the delay) — the GET's
  // read "commits" before a DELETE that lands during the hold. Only the API
  // GET single asks for grid_w; the DELETE path's del_token lookup is not held.
  const hold = { id: null, ms: 0 };
  const srv = http.createServer((req, res) => {
    let body = '';
    req.on('data', d => body += d);
    req.on('end', () => {
      const u = new URL(req.url, 'http://x');
      seen.push({ method: req.method, auth: req.headers.authorization || '', apikey: req.headers.apikey || '', pathname: u.pathname, search: u.search });
      const json = (code, obj) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(obj === undefined ? '' : JSON.stringify(obj)) };
      if (u.pathname !== '/rest/v1/patterns') return json(404, { message: 'unknown route' });
      const objectAccept = String(req.headers.accept || '').includes('vnd.pgrst.object');
      const idParam = u.searchParams.get('id');
      if (req.method === 'POST') {
        const row = Object.assign({}, JSON.parse(body || '{}'));
        if (!row.id) row.id = crypto.randomUUID();
        if (!row.created_at) row.created_at = new Date().toISOString();
        rows.push(row);
        return json(201, objectAccept ? row : [row]);
      }
      if (req.method === 'DELETE') {
        // mirror the hardened schema: anon holds no DELETE privilege — only
        // the service-role key may remove rows
        if (req.headers.authorization !== 'Bearer ' + SVC_KEY) return json(403, { code: '42501', message: 'permission denied for table patterns' });
        const id = idParam && idParam.startsWith('eq.') ? idParam.slice(3) : null;
        const at = rows.findIndex(r => r.id === id);
        if (at >= 0) rows.splice(at, 1);
        return json(204, undefined);
      }
      // GET: filter -> keyset or-filter -> sort -> limit
      let out = rows.slice();
      if (idParam) out = out.filter(r => r.id === idParam.slice(3));
      const orq = u.searchParams.get('or');
      if (orq) {
        const lt = orq.match(/created_at\.lt\.([^,)]+)/);
        const eq = orq.match(/created_at\.eq\.([^,)]+)/);
        const idlt = orq.match(/id\.lt\.([0-9a-f-]+)/);
        out = out.filter(r =>
          (lt && r.created_at < lt[1]) ||
          (eq && idlt && r.created_at === eq[1] && r.id < idlt[1]));
      }
      out.sort((a, b) => b.created_at.localeCompare(a.created_at) || (a.id < b.id ? 1 : -1));
      const limit = Number(u.searchParams.get('limit') || 0);
      if (limit) out = out.slice(0, limit);
      const reply = () => {
        if (objectAccept) {
          // PostgREST object-media-type semantics: 0 or >1 rows is a 406 with
          // PGRST116, which supabase-js maybeSingle() maps to {data:null}
          if (out.length === 1) return json(200, out[0]);
          return json(406, { code: 'PGRST116', message: 'JSON object requested, multiple (or no) rows returned', details: null, hint: null });
        }
        return json(200, out);
      };
      const held = hold.id && req.method === 'GET' && idParam === 'eq.' + hold.id
        && String(u.searchParams.get('select') || '').includes('grid_w') ? hold.ms : 0;
      if (held) setTimeout(reply, held); else reply();
    });
  });
  return new Promise((r, rej) => {
    // listen 失败(EADDRINUSE 等)必须 reject(P3):'error' 事件没有
    // 监听者时会作为未捕获异常直接炸掉整个套件进程,而不是一次可读的
    // 测试失败;settled 之后再触发也只是无副作用的 no-op
    srv.on('error', rej);
    srv.listen(MOCK_PORT, '127.0.0.1', () => r({ srv, rows, seen, hold }));
  });
}

function startServer(extraEnv) {
  // helpers.startServer (P2-28): its timeout path killTree()s the child — the
  // hand-rolled copy used to reject and leak the orphan holding PORT.
  // dbEnvClean (P2-27) strips inherited backend selectors + behavior switches
  // (a parent REDIS_URL flipped the health deep-equal's redis:'off') before
  // the deliberate mock-supabase selectors layer back on top
  return startServerProc({
    script: path.join(__dirname, '..', 'server.js'),
    env: Object.assign(dbEnvClean(process.env), {
      PORT: String(PORT), HOST: '127.0.0.1',
      SUPABASE_URL: `http://127.0.0.1:${MOCK_PORT}`,
      SUPABASE_ANON_KEY: ANON_KEY, SUPABASE_INSTANCE_ID: 'test-instance',
      SUPABASE_SERVICE_KEY: SVC_KEY,
    }, extraEnv || {}),
    readyText: 'db: ready',
  });
}

// v1 payload for 2x2 cells (4 bytes -> 8 base64 chars)
const V1 = Buffer.from([0, 1, 2, 255]).toString('base64');
const UUID0 = '00000000-0000-4000-8000-000000000000';

async function main() {
  const mock = await startMock();
  const srv = await startServer();
  try {
    // health reports the DB as ready through the real SDK client
    let r = await fetch(BASE + '/api/health');
    assert.deepStrictEqual(await r.json(), { ok: true, db: true, redis: 'off', cache: { hits: 0, misses: 0, entries: 0, bytes: 0, variants: 0 }, og: { entries: 0, bytes: 0 }, list: { entries: 0, bytes: 0 }, enc: { entries: 0, og: 0 } }, 'health with db on (no redis)');

    // ---- POST: insert path returns id + one-time delToken ----
    r = await fetch(BASE + '/api/patterns', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'x$\'y <t>', gridW: 2, gridH: 2, data: V1, palette: [{ idx: 0, code: 'W1', hex: '#ffffff', count: 1 }] }),
    });
    assert.strictEqual(r.status, 201, 'POST -> 201 (got ' + r.status + ')');
    const saved = await r.json();
    assert.ok(/^[0-9a-f-]{36}$/.test(saved.id), 'id is a uuid');
    assert.ok(/^[0-9a-f-]{36}$/.test(saved.delToken), 'delToken is a uuid');
    assert.ok(saved.createdAt, 'createdAt echoed');
    // hash-at-rest: only sha256(<token>) reaches the DB — the plaintext the
    // API returns is never stored (the column is readable under the schema's
    // public read policy, so its contents must not be a usable credential)
    assert.ok(/^sha256:[0-9a-f]{64}$/.test(mock.rows[0].del_token), 'stored del_token is sha256:<hex>');
    assert.notStrictEqual(mock.rows[0].del_token, saved.delToken, 'plaintext delToken never touches the DB');
    // the row stored by the mock kept the validated fields
    assert.strictEqual(mock.rows[0].name, 'x$\'y <t>');
    assert.strictEqual(mock.rows[0].grid_w, 2);

    // ---- validation still fires with the DB reachable ----
    r = await fetch(BASE + '/api/patterns', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ gridW: 2, gridH: 2, data: V1, palette: new Array(2000).fill('x') }),
    });
    assert.strictEqual(r.status, 400, 'oversized palette -> 400 even with db on');
    r = await fetch(BASE + '/api/patterns', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ gridW: 2, gridH: 2, data: V1, palette: { not: 'an array' } }),
    });
    assert.strictEqual(r.status, 400, 'non-array palette -> 400');

    // ---- POST demands application/json (01-P2-2) ----
    // a text/plain body used to be JSON.parsed anyway — a hostile page could
    // cross-site write via fetch(no-cors). Now rejected before reading it.
    r = await fetch(BASE + '/api/patterns', {
      method: 'POST', headers: { 'content-type': 'text/plain' },
      body: JSON.stringify({ gridW: 2, gridH: 2, data: V1 }),
    });
    assert.strictEqual(r.status, 400, 'text/plain POST -> 400');
    assert.strictEqual((await r.json()).error, 'content-type must be application/json', 'error names the requirement');
    // the `; charset=utf-8` suffix is tolerated (it passes the gate; the 400
    // below comes from the palette, proving the body was parsed)
    r = await fetch(BASE + '/api/patterns', {
      method: 'POST', headers: { 'content-type': 'application/json; charset=utf-8' },
      body: JSON.stringify({ gridW: 2, gridH: 2, data: V1, palette: { not: 'an array' } }),
    });
    assert.strictEqual(r.status, 400, 'charset-suffixed application/json passes the CT gate (400 is the palette)');

    // ---- base64 alphabet, not just length (01-P2-1) ----
    // exact-length payloads with non-base64 characters used to pass and land
    // in the DB — every GET then returned 200 with undecodable bytes and the
    // OG renderer 404'd. The length law alone accepted these; the alphabet
    // check must reject them.
    r = await fetch(BASE + '/api/patterns', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ gridW: 2, gridH: 2, data: 'AAAAAAA!' }), // 8 chars = exact v1 length for 4 cells
    });
    assert.strictEqual(r.status, 400, 'v1 data with illegal chars -> 400 (length was exact)');
    r = await fetch(BASE + '/api/patterns', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ gridW: 2, gridH: 2, data: 'v2:AAAAAAAAAA!A' }), // 15 chars = exact v2 length for 4 cells
    });
    assert.strictEqual(r.status, 400, 'v2 data with illegal chars -> 400 (length was exact)');

    // ---- base64 padding 与声明长度交叉校验(P3) ----
    // 'ABC=' 恰 4 字符 = cells=3 的长度律期望值,但 3 字节的规范 padding
    // 是 0 个——实际只解码 2 字节,"长度对、字节少"的隐形错配曾原样入库,
    // 拖到渲染端才失败。e2e 只做负例一条(写限流 10/h,本套件配额紧),
    // 完整边界在模块层直接钉死(与 migrate/schema-parity 引用同一模块)
    r = await fetch(BASE + '/api/patterns', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ gridW: 1, gridH: 3, data: 'ABC=' }), // 4 chars = exact length for 3 cells, but 1 '='
    });
    assert.strictEqual(r.status, 400, 'padded-but-short payload -> 400 (length was exact, bytes were not)');
    {
      const { validPatternData } = require('../lib/pattern-data');
      assert.strictEqual(validPatternData('ABC=', 3), false, 'unit: 1-char padding on a 3-byte grid is a mismatch');
      assert.strictEqual(validPatternData('AA==', 1), true, 'unit: canonical 2-char padding for 1 byte accepted');
      assert.strictEqual(validPatternData('AAA=', 1), false, 'unit: 1-char padding on a 1-byte grid is a mismatch (decodes 2 bytes)');
      assert.strictEqual(validPatternData(Buffer.from([0, 1]).toString('base64'), 2), true, 'unit: canonical 1-char padding for 2 bytes accepted');
      assert.strictEqual(validPatternData('AAE=', 2), true, 'unit: 2-byte payload with its exact padding accepted');
      assert.strictEqual(validPatternData('QUJD', 3), true, 'unit: 3-byte payload, zero padding, accepted');
      // v2(cells=2 -> 4 字节 -> 8 字符,规范 padding 恰 2 个)
      assert.strictEqual(validPatternData('v2:' + Buffer.alloc(4, 1).toString('base64'), 2), true, 'unit: v2 canonical 2-char padding accepted');
      assert.strictEqual(validPatternData('v2:AAAAAAA=', 2), false, 'unit: v2 1-char padding on a 4-byte payload is a mismatch');
    }

    // ---- name truncation is codepoint-safe (01-P2-12) ----
    // .slice(0, 80) counts UTF-16 units: 100 emoji = 200 units, so the cut at
    // unit 80 split a surrogate pair and stored an unpaired surrogate (JSON-
    // legal, semantically broken). Spread-based truncation keeps exactly 80
    // COMPLETE code points.
    r = await fetch(BASE + '/api/patterns', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: '😀'.repeat(100), gridW: 2, gridH: 2, data: V1 }),
    });
    assert.strictEqual(r.status, 201, 'emoji-name POST -> 201');
    const emojiSaved = await r.json();
    r = await fetch(BASE + '/api/patterns/' + emojiSaved.id);
    const savedName = (await r.json()).name;
    assert.strictEqual([...savedName].length, 80, 'name truncated to 80 code points');
    assert.strictEqual(savedName, '😀'.repeat(80), 'all 80 surviving code points are complete emoji');
    // encodeURIComponent THROWS on lone surrogates — the cheapest exact check
    // that no unpaired surrogate survived the truncation
    assert.doesNotThrow(() => encodeURIComponent(savedName), 'no unpaired surrogate in the stored name');

    r = await fetch(BASE + '/api/patterns/not-a-uuid');
    assert.strictEqual(r.status, 400, 'malformed GET id -> 400 with db on (was a DB 500)');
    r = await fetch(BASE + '/api/patterns?cursor=' + encodeURIComponent(UUID0 + '@2037-12-01T10:00:00+99:99'));
    assert.strictEqual(r.status, 400, 'syntactically-valid but impossible cursor time -> 400');

    // ---- GET single by id ----
    r = await fetch(BASE + '/api/patterns/' + saved.id);
    assert.strictEqual(r.status, 200, 'GET single -> 200');
    const one = await r.json();
    assert.strictEqual(one.gridW, 2); assert.strictEqual(one.id, saved.id);
    assert.strictEqual(one.palette.length, 1, 'palette echoed back');
    r = await fetch(BASE + '/api/patterns/' + UUID0);
    assert.strictEqual(r.status, 404, 'GET unknown id -> 404');

    // ---- keyset pagination: seed 61 rows total, page through ----
    const base = Date.now() - 1000 * 100;
    for (let i = 0; i < 60; i++) {
      mock.rows.push({
        id: crypto.randomUUID(), name: 'seed' + i, grid_w: 2, grid_h: 2, mode: 'perfect',
        brand: 'mard', tier: 96, nospec: true, max_colors: 0, data: V1,
        palette: null, thumb: null, del_token: 'seed-token-' + i,
        created_at: new Date(base + i * 1000).toISOString(),
      });
    }
    r = await fetch(BASE + '/api/patterns');
    assert.strictEqual(r.status, 200, 'list -> 200');
    let page = await r.json();
    assert.strictEqual(page.patterns.length, 60, 'first page capped at 60 (60 seeded + rows saved above, minus none deleted yet)');
    assert.ok(page.next, 'next cursor present');
    assert.ok(/^[0-9a-f-]{36}@\S+$/.test(page.next), 'cursor format id@created_at');
    // strictly descending (created_at desc, id desc)
    for (let i = 1; i < page.patterns.length; i++) {
      const a = page.patterns[i - 1].created_at, b = page.patterns[i].created_at;
      assert.ok(a >= b, 'list ordering descending');
    }
    // the mock actually received the composite or-filter on page 2 (captured
    // before `page` is reassigned below — the cursor is reused by the
    // micro-cache assertions)
    const cur = page.next;
    r = await fetch(BASE + '/api/patterns?cursor=' + encodeURIComponent(cur));
    page = await r.json();
    assert.ok(page.patterns.length > 0, 'second page has rows');
    assert.strictEqual(page.next, null, 'second page is the last');
    const orSeen = mock.seen.filter(s => s.search.includes('or=')).length;
    assert.ok(orSeen >= 1, 'keyset or-filter reached the database');
    // (11-#17) structural assertion, not just a count: the or-filter must be
    // the strict composite cursor `created_at.lt.X,and(created_at.eq.X,id.lt.Y)`
    // — the regex-near-miss mock used to accept any or= shape silently
    const orq = decodeURIComponent(String(mock.seen.find(s => s.search.includes('or=')).search));
    const om = /or=\(created_at\.lt\.([^,]+),and\(created_at\.eq\.([^,]+),id\.lt\.([^)]+)\)\)/.exec(orq);
    assert.ok(om, 'or-filter is the strict composite keyset cursor: ' + orq);
    assert.ok(!Number.isNaN(Date.parse(om[1])), 'cursor boundary parses as a timestamp: ' + om[1]);
    assert.strictEqual(om[1], om[2], 'lt.cts === eq.cts (same boundary instant)');
    assert.ok(/^[0-9a-f][0-9a-f-]{7,}$/.test(om[3]), 'cursor tiebreaker is an id token: ' + om[3]);

    // ---- list micro-cache (01-P2-4): identical (cursor, encoding) replays ----
    // the first page-2 fetch above populated the entry; the immediate repeat
    // must be served from the TTL cache with byte-identical body
    const again = await fetch(BASE + '/api/patterns?cursor=' + encodeURIComponent(cur));
    assert.strictEqual(again.headers.get('x-list-cache'), 'hit', 'second identical list request is a micro-cache hit');
    assert.strictEqual(await again.text(), JSON.stringify(page), 'replayed list body is byte-identical');

    // ---- DELETE flow ----
    r = await fetch(BASE + '/api/patterns/' + saved.id, { method: 'DELETE' });
    assert.strictEqual(r.status, 401, 'delete without token -> 401');
    r = await fetch(BASE + '/api/patterns/' + saved.id, { method: 'DELETE', headers: { 'x-delete-token': crypto.randomUUID() } });
    assert.strictEqual(r.status, 403, 'delete with wrong token -> 403');
    // replaying the STORED column value (exactly what an anon-key holder gets
    // from PostgREST select=del_token under the public read policy) must not
    // authenticate — the hash is not a credential
    const storedTok = mock.rows.find(x => x.id === saved.id).del_token;
    r = await fetch(BASE + '/api/patterns/' + saved.id, { method: 'DELETE', headers: { 'x-delete-token': storedTok } });
    assert.strictEqual(r.status, 403, 'stored-hash replay at the DELETE endpoint -> 403');
    r = await fetch(BASE + '/api/patterns/' + saved.id, { method: 'DELETE', headers: { 'x-delete-token': saved.delToken } });
    assert.strictEqual(r.status, 200, 'delete with right token -> 200');
    const delReq = mock.seen.filter(s => s.method === 'DELETE').pop();
    assert.strictEqual(delReq.auth, 'Bearer ' + SVC_KEY, 'DELETE ran on the service-role client (anon cannot delete)');
    assert.ok(!mock.rows.some(x => x.id === saved.id), 'row removed from the store');
    r = await fetch(BASE + '/api/patterns/' + saved.id, { method: 'DELETE', headers: { 'x-delete-token': saved.delToken } });
    assert.strictEqual(r.status, 404, 'deleting a gone id -> 404');

    // ---- legacy plaintext rows (written before hash-at-rest) still delete ----
    // values without the 'sha256:' prefix compare directly (constant-time);
    // the row dies on success so no rewrite is ever needed
    const legacy = mock.rows.find(x => /^seed-token-/.test(x.del_token || ''));
    r = await fetch(BASE + '/api/patterns/' + legacy.id, { method: 'DELETE', headers: { 'x-delete-token': legacy.del_token } });
    assert.strictEqual(r.status, 200, 'legacy plaintext del_token still deletes -> 200');

    // ---- same-process GET/DELETE TOCTOU: the tombstone blocks re-implant ----
    // A GET whose DB read commits just before a DELETE used to re-implant the
    // dead row into the response L1 once its reply arrived — patCacheDel had
    // nothing to evict (the cache was a miss when the DELETE ran). The mock
    // holds the GET's reply so the DELETE commits first: exactly that race.
    r = await fetch(BASE + '/api/patterns', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'toctou', gridW: 2, gridH: 2, data: V1 }),
    });
    assert.strictEqual(r.status, 201, 'TOCTOU fixture POST -> 201');
    const toctou = await r.json();
    mock.hold.id = toctou.id; mock.hold.ms = 150;
    const inFlight = fetch(BASE + '/api/patterns/' + toctou.id); // read commits, reply held
    // wait until the held GET's read really committed at the mock, then DELETE
    const sawHeldGet = () => mock.seen.some(s => s.method === 'GET'
      && s.search.includes('id=eq.' + toctou.id) && s.search.includes('grid_w'));
    const deadline = Date.now() + 2000;
    while (!sawHeldGet() && Date.now() < deadline) await new Promise(rs => setTimeout(rs, 10));
    assert.ok(sawHeldGet(), 'held GET committed its read before the DELETE');
    r = await fetch(BASE + '/api/patterns/' + toctou.id, { method: 'DELETE', headers: { 'x-delete-token': toctou.delToken } });
    assert.strictEqual(r.status, 200, 'DELETE concurrent with the held GET -> 200');
    r = await inFlight;
    assert.strictEqual(r.status, 200, 'held GET still answers its already-fetched bytes');
    mock.hold.id = null;
    // the stale GET must NOT have re-cached the deleted row: the next GET
    // misses L1, hits the DB, and 404s — never an L1 HIT of dead bytes
    r = await fetch(BASE + '/api/patterns/' + toctou.id);
    assert.strictEqual(r.status, 404, 'no L1 re-implant after DELETE (got ' + r.status + ')');

    // the write path must invalidate the list micro-cache WITHIN the TTL.
    // Prime an entry first (miss -> hit), then POST and demand a fresh miss:
    // the old version attributed the observed miss to the TOCTOU writes, but
    // the cache had stood empty since the much earlier DELETE — the write
    // path itself pinned nothing
    r = await fetch(BASE + '/api/patterns?cursor=' + encodeURIComponent(cur));
    assert.ok(!r.headers.get('x-list-cache'), 'prime: first list read after the DELETEs is a miss');
    r = await fetch(BASE + '/api/patterns?cursor=' + encodeURIComponent(cur));
    assert.ok(r.headers.get('x-list-cache') === 'hit', 'prime: immediate re-read hits the micro-cache');
    r = await fetch(BASE + '/api/patterns', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'cache-inv', gridW: 2, gridH: 2, data: V1 }),
    });
    assert.strictEqual(r.status, 201, 'cache-invalidation fixture POST -> 201');
    r = await fetch(BASE + '/api/patterns?cursor=' + encodeURIComponent(cur));
    assert.ok(!r.headers.get('x-list-cache'), 'list micro-cache invalidated by POST (inside the 5s TTL — not expiry)');

    // ---- OG render through the DB-on path ----
    mock.rows.unshift({
      id: '22222222-2222-4222-8222-222222222222', name: 'og', grid_w: 2, grid_h: 2, mode: 'perfect',
      brand: 'mard', tier: 96, nospec: true, max_colors: 0, data: V1,
      palette: null, thumb: null, del_token: 't', created_at: new Date().toISOString(),
    });
    r = await fetch(BASE + '/api/og/22222222-2222-4222-8222-222222222222.png');
    assert.strictEqual(r.status, 200, 'OG render -> 200');
    assert.strictEqual(r.headers.get('content-type'), 'image/png', 'OG content-type');
    const png = Buffer.from(await r.arrayBuffer());
    assert.ok(png.subarray(1, 4).toString('ascii') === 'PNG', 'real PNG bytes');
    // second hit is served from the LRU (still identical bytes)
    r = await fetch(BASE + '/api/og/22222222-2222-4222-8222-222222222222.png');
    assert.ok(Buffer.from(await r.arrayBuffer()).equals(png), 'OG LRU serves identical bytes');

    // ---- concurrent distinct-id renders (01-P2-5) ----
    // renderOg is synchronous CPU; the call site dedups same-id renders and
    // caps concurrent renders at 2 (excess queue). 5 distinct ids fired at
    // once must ALL come back 200 — nothing dropped, nothing 500s.
    const ogIds = [];
    for (let i = 0; i < 5; i++) {
      const id = crypto.randomUUID();
      mock.rows.unshift({
        id, name: 'og-race-' + i, grid_w: 2, grid_h: 2, mode: 'perfect',
        brand: 'mard', tier: 96, nospec: true, max_colors: 0, data: V1,
        palette: null, thumb: null, del_token: 't', created_at: new Date().toISOString(),
      });
      ogIds.push(id);
    }
    const ogShots = await Promise.all(ogIds.map(id => fetch(BASE + '/api/og/' + id + '.png')));
    assert.ok(ogShots.every(x => x.status === 200), '5 concurrent og renders all 200 (semaphore queues, none dropped)');
    assert.ok(ogShots.every(x => x.headers.get('content-type') === 'image/png'), 'every concurrent og reply is a PNG');

    // ---- share page: stored og:title + '$'-sequence safety ----
    mock.rows.unshift({
      id: '33333333-3333-4333-8333-333333333333', name: 'a$`b$&c$\'d', grid_w: 2, grid_h: 2, mode: 'perfect',
      brand: 'mard', tier: 96, nospec: true, max_colors: 0, data: V1,
      palette: null, thumb: null, del_token: 't', created_at: new Date().toISOString(),
    });
    r = await fetch(BASE + '/?p=33333333-3333-4333-8333-333333333333');
    const html = await r.text();
    assert.ok(html.includes('a$`b$&amp;c$&#39;d'), 'title with $-sequences escaped verbatim');
    // '$'-expansion in String.replace would splice the REST of the document
    // into the attribute — assert no attribute escape happened
    assert.ok(!html.includes('content="a$`b$&c$\'d"'), 'no unescaped title attribute');
    assert.ok(html.includes('og:image'), 'og:image present');

    // ---- 读路径必须走 anon key(P3):DELETE 之外的一切请求都不该带 service
    // key——RLS 是读路径唯一的纵深,读也用 service client 就等于把它拆了。
    // 双头一起断言:supabase-js 同时发 authorization 与 apikey,任一指向
    // service key 都是读路径越权(mock 记录了上面全部 GET/POST 流量)
    const reads = mock.seen.filter(s => s.method !== 'DELETE');
    assert.ok(reads.length > 0, 'read traffic reached the mock');
    assert.ok(reads.every(s => s.auth === 'Bearer ' + ANON_KEY),
      'every read authenticates with the anon key (authorization header)');
    assert.ok(reads.every(s => !s.apikey || s.apikey === ANON_KEY),
      'every read apikey header is the anon key (never the service key)');
    const dels = mock.seen.filter(s => s.method === 'DELETE');
    assert.ok(dels.length > 0 && dels.every(s => s.auth === 'Bearer ' + SVC_KEY),
      'only DELETEs run on the service-role client');
  } finally {
    srv.kill();
    mock.srv.close();
  }
}

module.exports = main().then(() =>
  console.log('   db-on: cursor pagination + del_token DELETE via svc key + og:title injection + 400s'));
