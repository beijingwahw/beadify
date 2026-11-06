'use strict';
/* tools/migrate-supabase.js tests — everything mocked, no network/database.
   Covers row mapping (incl. legacy defaults), the batched idempotent INSERT,
   the (created_at,id) keyset pagination URL, and the full runMigration flow:
   happy path, dry-run, conflict counting, verification failure, missing env. */
const assert = require('node:assert');
const path = require('node:path');
const fs = require('node:fs');
const { runMigration, _internal } = require('../tools/migrate-supabase.js');
const { mapRow, buildBatchInsert, sourcePageUrl } = _internal;

// ---- mapRow ----
{
  const full = mapRow({
    id: 'u1', name: 'A', grid_w: 8, grid_h: 8, mode: 'medium', brand: 'youken',
    tier: 408, nospec: false, max_colors: 12, data: 'AAAA', palette: [{ idx: 0 }],
    thumb: 'data:image/png,x', del_token: 'tok-1', created_at: '2026-01-01T00:00:00+00:00',
  });
  assert.strictEqual(full.brand, 'youken', 'brand passthrough');
  assert.strictEqual(full.nospec, false, 'nospec false kept');
  assert.strictEqual(full.palette, '[{"idx":0}]', 'palette object becomes JSON text');
  assert.strictEqual(full.del_token, 'tok-1', 'del_token preserved (the whole point)');

  const legacy = mapRow({ id: 'u2', grid_w: 2, grid_h: 2, data: 'QQ==', created_at: '2025-06-01T00:00:00+00:00' });
  assert.strictEqual(legacy.name, '未命名图纸', 'legacy name default');
  assert.strictEqual(legacy.brand, 'mard', 'legacy brand default');
  assert.strictEqual(legacy.tier, 96, 'legacy tier default');
  assert.strictEqual(legacy.nospec, true, 'legacy nospec default');
  assert.strictEqual(legacy.max_colors, 0, 'legacy max_colors default');
  assert.strictEqual(legacy.del_token, null, 'missing del_token -> null (undeletable, kept honestly)');
  assert.strictEqual(legacy.mode, 'perfect', 'invalid mode falls back');
  assert.strictEqual(legacy.palette, null, 'missing palette -> null');

  assert.throws(() => mapRow({ grid_w: 2, grid_h: 2, data: 'x' }), /missing id\/data/, 'row without id rejected');
  assert.throws(() => mapRow({ id: 'u3', data: 'x', grid_w: 0, grid_h: 2 }), /invalid grid dims/, 'zero-width grid rejected');
}

// ---- buildBatchInsert ----
{
  const rows = [
    mapRow({ id: 'a', grid_w: 2, grid_h: 2, data: 'AA==', created_at: '2026-01-01T00:00:00+00:00' }),
    mapRow({ id: 'b', grid_w: 4, grid_h: 4, data: 'AAAA', created_at: '2026-01-02T00:00:00+00:00' }),
  ];
  const { sql, params } = buildBatchInsert(rows);
  assert.ok(sql.includes('ON CONFLICT (id) DO NOTHING'), 'idempotent insert (safe re-runs)');
  assert.strictEqual(params.length, 2 * _internal.COLS.length, 'one param per column per row');
  assert.ok(sql.includes('$1') && sql.includes('$' + params.length), 'placeholders contiguous');
  assert.strictEqual(sql.split('VALUES')[1].split('ON CONFLICT')[0].match(/\(/g).length, 2, 'two row tuples');
}

// ---- keyset URL ----
{
  const base = 'https://sb.example.co';
  const p0 = sourcePageUrl(base, 200, null);
  assert.ok(p0.includes('order=created_at.asc,id.asc') && p0.includes('limit=200'), 'first page sorted + limited');
  assert.ok(!p0.includes('or='), 'no cursor filter on the first page');
  const p1 = sourcePageUrl(base, 200, { cts: '2026-01-01T00:00:00+00:00', cid: 'abc' });
  assert.ok(p1.includes('or=' + encodeURIComponent('or(created_at.gt.')), 'cursor predicate encoded (timestamps carry + , ( ))');
  const decoded = decodeURIComponent(p1.split('or=')[1]);
  assert.ok(decoded.includes('or(created_at.gt.2026-01-01T00:00:00+00:00,and(created_at.eq.2026-01-01T00:00:00+00:00,id.gt.abc))'),
    'compound keyset shape (same-timestamp rows are not dropped)');
}

// ---- runMigration over mocks ----
const crypto = require('node:crypto');
const os = require('node:os');
const md5h = s => crypto.createHash('md5').update(s).digest('hex');

function fakePage(rows) {
  return { ok: true, json: async () => rows, text: async () => '' };
}
function fakeErrPage(status, body) {
  return { ok: false, status, json: async () => { throw new Error('no json'); }, text: async () => body };
}
const ROW = (id, cts, del) => ({
  id, name: 'N' + id, grid_w: 2, grid_h: 2, mode: 'perfect', brand: 'mard', tier: 96,
  nospec: true, max_colors: 0, data: 'AAAA', palette: null, thumb: null,
  del_token: del, created_at: cts,
});
const ENV = {
  SUPABASE_URL: 'https://sb.example.co',
  SUPABASE_ANON_KEY: 'anon',
  SUPABASE_INSTANCE_ID: 'inst',
  DATABASE_URL: 'postgresql://u:p@pgm-x.pg.rds.aliyuncs.com:5432/beadify?sslmode=verify-full&sslrootcert=/ca.pem',
};
// two pages (3 rows incl. same-timestamp pair, then 1 row < batch). Kept as
// PLAIN row data: freshFetch() deep-copies per scenario — a shared array of
// response objects used to be reused across scenarios, which would let a
// future mutation of one page leak into every later run
const PAGE_ROWS = [
  [ROW('a', '2026-01-01T00:00:00+00:00', 'tok-a'), ROW('b', '2026-01-01T00:00:00+00:00', 'tok-b'), ROW('c', '2026-01-02T00:00:00+00:00', 'tok-c')],
  [ROW('d', '2026-01-03T00:00:00+00:00', 'tok-d')],
];
function freshFetch(spec = PAGE_ROWS) {
  const urls = [];
  const inits = [];
  const pages = spec.map(rows => JSON.parse(JSON.stringify(rows)));
  const impl = async (url, init) => {
    urls.push(url);
    inits.push(init);
    // 严格 mock（P3）：spec 之外的任何多余源请求直接拒绝。旧的 `?? []` 把
    // 多余请求静默吸收成空页——分页悄悄提前结束且测试全绿，「多打了请求」
    // 这类回归对断言完全不可见（要断言精确请求次数，先让多余请求不可能
    // 被吞）。空源场景因此显式写 freshFetch([[]])：第 1 页就是 200+[]
    if (urls.length > pages.length) {
      throw new Error(`unexpected extra source request #${urls.length} (spec has ${pages.length} pages): ${url}`);
    }
    return fakePage(pages[urls.length - 1]);
  };
  return { impl, urls, inits };
}
// mock target with injectable failure points: failSchema (ensureSchema throws),
// failInsertAfter (INSERT call index from which query() rejects — "target INSERT
// fails mid-run"), conflictFirstPage (rows the first batch reports skipped),
// targetData (Map id -> data the "target table" holds, driving the md5 content
// check) and finalCount (the COUNT(*) answer)
function makeMockTarget({
  finalCount = 0, conflictFirstPage = 0, failSchema = null, failInsertAfter = Infinity, targetData = null,
} = {}) {
  const calls = { ensureSchema: 0, inserts: [], queries: [] };
  let insertIndex = 0;
  let firstInsert = true;
  return {
    calls,
    async ensureSchema() {
      calls.ensureSchema++;
      if (failSchema) throw failSchema;
    },
    async query(sql, params) {
      calls.queries.push(sql);
      if (sql.startsWith('INSERT')) {
        if (insertIndex >= failInsertAfter) throw new Error('target insert failed mid-run (mock injected)');
        const NC = _internal.COLS.length;
        const ids = params.filter((_, i) => i % NC === 0); // COLS[0] === 'id'
        const k = firstInsert ? conflictFirstPage : 0;
        firstInsert = false;
        insertIndex++;
        const kept = ids.slice(0, ids.length - k); // conflicts skip the tail rows (mock simplification)
        calls.inserts.push({ sql, params });
        return { rowCount: kept.length, rows: kept.map(id => ({ id })) };
      }
      if (sql.startsWith('SELECT count')) return { rows: [{ n: finalCount }] };
      if (/md5\(/.test(sql)) {
        // content spot-check: answer md5(id||data) from the mock target table
        const data = targetData || new Map();
        return { rows: params.map(id => ({ id, h: data.has(String(id)) ? md5h(String(id) + data.get(String(id))) : null })) };
      }
      return { rows: [] };
    },
    async end() {},
  };
}
const dataMap = rows => new Map(rows.flat().map(r => [String(r.id), r.data]));

module.exports = (async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'beadify-migrate-'));
  try {
  // happy path: two pages (3 rows incl. same-timestamp pair, then 1 row < batch)
  const f1 = freshFetch();
  const fetchImpl = f1.impl;
  const seen = f1.urls;
  const target = makeMockTarget({ finalCount: 4, targetData: dataMap(PAGE_ROWS) });
  const logs = [];
  const stats = await runMigration({ env: ENV, fetchImpl, makeTarget: () => target, batch: 3, log: m => logs.push(m) });
  assert.strictEqual(stats.fetched, 4, 'all source rows fetched');
  assert.strictEqual(stats.inserted, 4, 'all rows inserted');
  assert.strictEqual(stats.skippedConflicts, 0, 'no conflicts');
  assert.strictEqual(stats.targetCount, 4, 'verification count read');
  assert.strictEqual(target.calls.ensureSchema, 1, 'schema applied once');
  assert.strictEqual(target.calls.inserts.length, 2, 'one insert per non-empty page');
  assert.ok(target.calls.inserts[0].sql.includes('ON CONFLICT (id) DO NOTHING'), 'idempotent clause used');
  assert.ok(target.calls.inserts[0].params.includes('tok-a') && target.calls.inserts[0].params.includes('tok-b'), 'delete tokens travel through');
  assert.strictEqual(seen.length, 2, 'short page ends pagination without an extra request');
  assert.ok(seen[1].includes('or='), 'second page uses the keyset cursor');
  assert.deepStrictEqual(stats.insertedIds, ['a', 'b', 'c', 'd'], 'RETURNING id names every inserted row');
  assert.strictEqual(stats.contentChecked, 4, 'content spot-check sampled every fetched row');
  assert.strictEqual(stats.contentMismatch, 0, 'no content mismatches');
  assert.ok(target.calls.queries.some(q => /md5\(/.test(q)), 'final check queries md5(id||data)');

  // (11-#19) zero-delay mocks cannot exercise latency paths: the same happy
  // path with EVERY source answer resolving 25ms late must paginate, batch and
  // verify identically — cursor threading across awaits gets its only latency
  // coverage here
  const fSlow = freshFetch();
  const slowImpl = async (url, init) => {
    await new Promise(rs => setTimeout(rs, 25));
    return fSlow.impl(url, init);
  };
  const tSlow = makeMockTarget({ finalCount: 4, targetData: dataMap(PAGE_ROWS) });
  const sSlow = await runMigration({ env: ENV, fetchImpl: slowImpl, makeTarget: () => tSlow, batch: 3, log: () => {} });
  assert.strictEqual(sSlow.fetched, 4, 'delayed source still paginates all rows');
  assert.strictEqual(sSlow.inserted, 4, 'delayed inserts all rows');
  assert.strictEqual(sSlow.contentMismatch, 0, 'delayed verification still matches');
  assert.strictEqual(fSlow.urls.length, 2, 'delayed pagination request count unchanged');

  // conflicts counted, verification still passes (target >= fetched)
  const t2 = makeMockTarget({ conflictFirstPage: 1, finalCount: 99, targetData: dataMap(PAGE_ROWS) });
  const s2 = await runMigration({ env: ENV, fetchImpl: freshFetch().impl, makeTarget: () => t2, batch: 3 });
  assert.strictEqual(s2.inserted, 3, 'conflicting row not counted as inserted');
  assert.strictEqual(s2.skippedConflicts, 1, 'conflict surfaced in stats');
  assert.deepStrictEqual(s2.insertedIds, ['a', 'b', 'd'], 'ids-file universe excludes the conflicting row');

  // dry-run (P2-4): target schema NOT touched, nothing inserted, no verification
  const t3 = makeMockTarget({ finalCount: 0, failSchema: new Error('schema must not be applied in dry-run') });
  const dryLogs = [];
  const s3 = await runMigration({ env: ENV, fetchImpl: freshFetch().impl, makeTarget: () => t3, batch: 3, dryRun: true, log: m => dryLogs.push(m) });
  assert.strictEqual(s3.fetched, 4, 'dry-run still reads everything');
  assert.strictEqual(t3.calls.ensureSchema, 0, 'dry-run skips ensureSchema entirely');
  assert.ok(dryLogs.some(m => /dry-run: target schema NOT touched/.test(m)), 'dry-run says the schema was not touched');
  assert.strictEqual(t3.calls.inserts.length, 0, 'dry-run writes nothing');
  assert.ok(!t3.calls.queries.some(q => q.startsWith('SELECT count')), 'dry-run skips verification');
  assert.ok(!t3.calls.queries.some(q => /md5\(/.test(q)), 'dry-run skips the content check too');

  // verification failure -> VERIFY error (exit code 2 in main)
  const t4 = makeMockTarget({ finalCount: 3, targetData: dataMap(PAGE_ROWS) });
  await assert.rejects(
    () => runMigration({ env: ENV, fetchImpl: freshFetch().impl, makeTarget: () => t4, batch: 3 }),
    e => /verification failed/.test(e.message) && e.code === 'VERIFY',
    'short target count must fail loudly'
  );

  // P2-7: same id, DIFFERENT data in the target — count checks pass, the md5
  // content spot-check must catch it (ON CONFLICT DO NOTHING skips silently)
  const tampered = dataMap(PAGE_ROWS);
  tampered.set('b', 'ZZZZ');
  const t5 = makeMockTarget({ finalCount: 4, targetData: tampered });
  await assert.rejects(
    () => runMigration({ env: ENV, fetchImpl: freshFetch().impl, makeTarget: () => t5, batch: 3 }),
    // P3：断言必须点名越界的那个 id——旧的 /b/ 对几乎任何英文报错都命中
    //（"bytes"、"table…带 b 的词"），区分度为零，把点名逻辑删掉测试照样绿
    e => /md5\(id\|\|data\)/.test(e.message) && e.code === 'VERIFY' && /\(e\.g\. b\)/.test(e.message),
    'same-id-different-data must be detected by the content check'
  );

  // P2-6: NULL created_at at a keyset page boundary -> loud refusal
  await assert.rejects(
    () => runMigration({
      env: ENV,
      fetchImpl: freshFetch([[ROW('a', '2026-01-01T00:00:00+00:00'), ROW('b', null, 'tok-b')]]).impl,
      makeTarget: () => makeMockTarget({ finalCount: 2, targetData: new Map() }),
      batch: 2,
    }),
    e => /NULL created_at/.test(e.message) && /under-migrate/.test(e.message),
    'NULL cursor timestamp refuses instead of silently under-migrating'
  );

  // P2-20: a 0-row source must not silently succeed — PostgREST answers
  // 200 + [] both for a genuinely empty table and for RLS/permissions denying
  // the anon key every row; the final count check (targetCount < 0 fetched)
  // passes either way, so the old flow exited 0 with "migration complete:
  // 0 source rows". Empty now demands an explicit --allow-empty
  {
    const tEmpty = makeMockTarget({ finalCount: 0 });
    await assert.rejects(
      () => runMigration({ env: ENV, fetchImpl: freshFetch([[]]).impl, makeTarget: () => tEmpty, batch: 3 }),
      e => /source yielded 0 rows/.test(e.message) && /RLS/.test(e.message) && /--allow-empty/.test(e.message),
      'an empty source without allowEmpty refuses loudly instead of "0 rows migrated"'
    );
    // dry-run must refuse too: its whole point is telling the operator the truth
    await assert.rejects(
      () => runMigration({ env: ENV, fetchImpl: freshFetch([[]]).impl, makeTarget: () => makeMockTarget(), batch: 3, dryRun: true }),
      /source yielded 0 rows/,
      'dry-run with an empty source also refuses without allowEmpty'
    );
    // with the flag the same empty source becomes an explicit, verified success
    const tOk = makeMockTarget({ finalCount: 0 });
    const sOk = await runMigration({ env: ENV, fetchImpl: freshFetch([[]]).impl, makeTarget: () => tOk, batch: 3, allowEmpty: true, log: () => {} });
    assert.strictEqual(sOk.fetched, 0, 'allowEmpty proceeds with 0 rows');
    assert.strictEqual(tOk.calls.inserts.length, 0, 'nothing to insert, nothing inserted');
    assert.strictEqual(sOk.targetCount, 0, 'verification still runs on the explicit empty path');
  }

  // 11-#5: target INSERT fails mid-run -> the error surfaces (previously the
  // mock target could never reject, so this path had zero coverage)
  await assert.rejects(
    () => runMigration({
      env: ENV,
      fetchImpl: freshFetch().impl,
      makeTarget: () => makeMockTarget({ failInsertAfter: 1, finalCount: 0 }),
      batch: 3,
    }),
    /target insert failed mid-run/,
    'a target INSERT failure mid-pagination rejects the run'
  );

  // 11-#5: ensureSchema throws -> surfaces as-is (exit code 1 in main)
  await assert.rejects(
    () => runMigration({
      env: ENV,
      fetchImpl: freshFetch().impl,
      makeTarget: () => makeMockTarget({ failSchema: new Error('schema apply failed (mock)') }),
      batch: 3,
    }),
    /schema apply failed/,
    'an ensureSchema failure rejects before any fetch/insert'
  );

  // P2-5: transient 5xx is retried exactly once (with backoff), then recovers;
  // every source fetch carries an abort signal (total timeout)
  {
    const inner = freshFetch();
    const inits = [];
    let calls = 0;
    const flaky = async (url, init) => {
      inits.push(init);
      return calls++ === 0 ? fakeErrPage(503, 'service unavailable') : inner.impl(url, init);
    };
    const tr = makeMockTarget({ finalCount: 4, targetData: dataMap(PAGE_ROWS) });
    const sr = await runMigration({ env: ENV, fetchImpl: flaky, makeTarget: () => tr, batch: 3, retryDelayMs: 1 });
    assert.strictEqual(sr.fetched, 4, 'migration recovers after one 503+retry');
    assert.strictEqual(inner.urls.length, 2, 'page fetches after recovery: 2 pages');
    assert.strictEqual(inits.length, 3, 'one extra HTTP attempt for the retried page');
    assert.ok(inits.every(i => i && i.signal && typeof i.signal.addEventListener === 'function'),
      'source fetches carry an AbortSignal (total timeout)');
  }

  // P2-7: --ids-file lists exactly the rows THIS run inserted (rollback helper)
  {
    const idsPath = path.join(tmp, 'inserted-ids.txt');
    // P3：先种入上一轮的残留清单——「开跑截断」语义由此证明（若实现改成
    // 追加混合，内容会带上 STALE 行，断言红）
    fs.writeFileSync(idsPath, 'STALE-FROM-PREVIOUS-RUN\n');
    const ti = makeMockTarget({ conflictFirstPage: 1, finalCount: 99, targetData: dataMap(PAGE_ROWS) });
    const si = await runMigration({ env: ENV, fetchImpl: freshFetch().impl, makeTarget: () => ti, batch: 3, idsFile: idsPath });
    assert.strictEqual(si.inserted, 3, 'conflict scenario inserts 3');
    assert.strictEqual(fs.readFileSync(idsPath, 'utf8'), 'a\nb\nd\n', 'ids file holds exactly this run\'s inserted ids (stale run truncated at start)');
  }

  // P3：ids-file 的「开跑截断 + 逐页追加」——中途失败也必须留下已插页的
  // 清单（回滚助手要能撤掉半途而废的写入），而不是等全跑完才写
  {
    const idsPath2 = path.join(tmp, 'inserted-ids-midrun.txt');
    const tm = makeMockTarget({ failInsertAfter: 1, finalCount: 0 });
    await assert.rejects(
      () => runMigration({ env: ENV, fetchImpl: freshFetch().impl, makeTarget: () => tm, batch: 3, idsFile: idsPath2 }),
      /target insert failed mid-run/,
      'mid-run target failure rejects the run'
    );
    assert.strictEqual(fs.readFileSync(idsPath2, 'utf8'), 'a\nb\nc\n',
      'page-1 inserted ids survive the mid-run failure (incremental per-page append)');
  }

  // source HTTP failure surfaces with status (non-retryable 4xx)
  await assert.rejects(
    () => runMigration({
      env: ENV,
      fetchImpl: async () => ({ ok: false, status: 401, text: async () => '{"message":"Invalid API key"}' }),
      makeTarget: () => makeMockTarget(),
      batch: 3,
    }),
    /source fetch failed: 401/,
    'non-2xx source page rejects'
  );

  // missing env -> immediate misconfiguration error
  await assert.rejects(
    () => runMigration({ env: { DATABASE_URL: 'x' }, fetchImpl, makeTarget: () => makeMockTarget() }),
    /SUPABASE_URL/,
    'missing source env rejects'
  );
  await assert.rejects(
    () => runMigration({ env: { SUPABASE_URL: 'a', SUPABASE_ANON_KEY: 'b', SUPABASE_INSTANCE_ID: 'c' }, fetchImpl, makeTarget: () => makeMockTarget() }),
    /DATABASE_URL/,
    'missing target env rejects'
  );

  // ---- P3：CLI 参数显式校验（main 的 argv 解析；子进程驱动，真实退出码）----
  // --batch=abc 曾静默回落默认值、越界值静默夹紧、--ids-file 缺值/吞下一个
  // flag 曾静默忽略——「参数没生效」必须显式报错退出，而不是猜操作者的意图
  {
    const { spawnSync } = require('node:child_process');
    const cleanEnv = { ...process.env };
    for (const k of ['SUPABASE_URL', 'SUPABASE_ANON_KEY', 'SUPABASE_INSTANCE_ID', 'DATABASE_URL']) delete cleanEnv[k];
    const runCli = (args) => spawnSync(
      process.execPath,
      [path.join(__dirname, '..', 'tools', 'migrate-supabase.js'), ...args],
      { encoding: 'utf8', timeout: 30000, env: cleanEnv }
    );
    for (const bad of ['--batch=abc', '--batch=', '--batch=0', '--batch=-5', '--batch=5000', '--batch=1e3', '--batch']) {
      const p = runCli([bad]);
      assert.strictEqual(p.status, 1, `${bad} must exit 1 (invalid --batch value)`);
      assert.match(p.stderr, /--batch/, `${bad} error names the offending flag`);
    }
    const noVal = runCli(['--ids-file']);
    assert.strictEqual(noVal.status, 1, '--ids-file without a value must exit 1');
    assert.match(noVal.stderr, /--ids-file/, '--ids-file error names the flag');
    const swallowsFlag = runCli(['--ids-file', '--dry-run']);
    assert.strictEqual(swallowsFlag.status, 1, '--ids-file swallowing the next flag must exit 1');
    assert.match(swallowsFlag.stderr, /--ids-file/, 'error names --ids-file (not the swallowed flag)');
    // 合法值放行：解析通过后走到 env 校验（报 SUPABASE_URL 而非参数错）
    const okBatch = runCli(['--batch=200']);
    assert.match(okBatch.stderr, /SUPABASE_URL/, 'valid --batch=200 proceeds to env validation');
  }

  // ---- P3：makePgTarget 的 pool.on('error') 保留错误细节 ----
  // 旧的空 handler 把空闲客户端错误吞成全静默（不炸工具的语义保留，但
  // message + stack 必须落到 stderr）。pg 依赖用 Module._load 桩替换成
  // 记录型假 Pool，不需要真连接
  {
    const Module = require('node:module');
    const handlers = {};
    class FakePool {
      constructor(opts) { this.opts = opts; }
      on(ev, fn) { (handlers[ev] = handlers[ev] || []).push(fn); }
      async query() { return { rows: [] }; }
      async end() {}
    }
    const origLoad = Module._load;
    Module._load = function (request, ...rest) {
      if (request === 'pg') return { Pool: FakePool };
      return origLoad.apply(this, [request, ...rest]);
    };
    const captured = [];
    const origErr = console.error;
    console.error = (...a) => { captured.push(a.join(' ')); };
    try {
      const target = _internal.makePgTarget('postgresql://u:p@h:5432/db');
      await target.end();
      assert.ok(handlers.error && handlers.error.length === 1, 'an error handler is registered on the pool');
      handlers.error[0](Object.assign(
        new Error('connection terminated unexpectedly'),
        { stack: 'FakeStack: at idle client' }
      ));
    } finally {
      Module._load = origLoad;
      console.error = origErr;
    }
    assert.ok(captured.some(m => m.includes('connection terminated unexpectedly')),
      'pool error message reaches stderr');
    assert.ok(captured.some(m => m.includes('FakeStack: at idle client')),
      'pool error stack reaches stderr');
  }

  console.log('   row mapping + keyset pagination + idempotent batches + dry-run(no schema)/conflict/verify(count+md5)/NULL-cursor/empty-source gate/target-failure/retry/ids-file paths');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }

  // ---- schema.sql ↔ server.js insert-policy parity ----
  // The anon INSERT policy is the database-side twin of the API validation:
  // if either side drifts (a cap changes, a formula gets rewritten), this
  // fails until both are updated together. The length laws are verified
  // against the REAL validPatternData (required from lib/pattern-data.js,
  // the module server.js uses) at EVERY grid size, not just the caps.
  {
    const fs = require('node:fs');
    const sql = fs.readFileSync(path.join(__dirname, '..', 'schema.sql'), 'utf8');
    const policy = (sql.match(/CREATE POLICY "patterns public insert"[\s\S]*?\);/) || [])[0] || '';
    assert.ok(policy, 'insert policy present in schema.sql');
    const num = (re, what) => {
      const m = policy.match(re);
      assert.ok(m, what + ' present in policy');
      return Number(m[1]);
    };
    // the four scalar caps the API enforces (server.js POST /api/patterns).
    // P3：server.js 把这些上限写成处理函数里的内联字面量（没有导出常量可
    // require 对拍），改为从 server.js 源码按具名锚点提取、与 schema.sql 的
    // 策略数字互为对拍基准（双向钉死）——旧的「字面量对字面量」在两侧一起
    // 漂移时恒绿，现在任一侧单独改动都会红，逼两边同步
    const serverJs = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
    const serverNum = (re, what) => {
      const m = serverJs.match(re);
      assert.ok(m, what + ' present in server.js (anchor drifted? update together with the cap)');
      return Number(m[1]);
    };
    assert.strictEqual(
      num(/length\(coalesce\(name, ''\)\) <= (\d+)/, 'name cap'),
      serverNum(/\[\.\.\.\(typeof body\.name === 'string' \? body\.name : ''\)\]\.slice\(0, (\d+)\)/, 'name codepoint truncation'),
      'name cap agrees between schema policy and server.js');
    assert.strictEqual(
      num(/coalesce\(length\(thumb\), 0\) <= (\d+)/, 'thumb cap'),
      serverNum(/thumb\.length > (\d+)/, 'thumb length check'),
      'thumb cap agrees between schema policy and server.js');
    assert.strictEqual(
      num(/jsonb_array_length\(palette\) <= (\d+)/, 'palette entry cap'),
      serverNum(/palette\.length <= (\d+)/, 'palette entry check'),
      'palette entry cap agrees between schema policy and server.js');
    assert.strictEqual(
      num(/length\(palette::text\) <= (\d+)/, 'palette size cap'),
      serverNum(/ps\.length <= (\d+)/, 'palette JSON size check'),
      'palette size cap agrees between schema policy and server.js');
    // the data length laws: extract the coefficients from the policy, derive
    // lengths per grid shape, and verify each against the REAL server-side
    // rule — required from lib/pattern-data.js (the module server.js itself
    // uses), so the expectations are never a hand-copied formula. Each length
    // is also rejected at ±1, pinning the exact law (ceil vs floor, /3 vs /2)
    const { validPatternData } = require('../lib/pattern-data');
    const v1 = policy.match(/length\(data\) = (\d+) \* ceil\(grid_w \* grid_h::numeric \/ (\d+)\)/);
    const v2 = policy.match(/length\(data\) = (\d+) \+ (\d+) \* ceil\(grid_w \* grid_h::numeric \* (\d+) \/ (\d+)\)/);
    assert.ok(v1 && v2, 'both data length laws present in policy');
    const v1Len = cells => Number(v1[1]) * Math.ceil(cells / Number(v1[2]));
    const v2Len = cells => Number(v2[1]) + Number(v2[2]) * Math.ceil(cells * Number(v2[3]) / Number(v2[4]));
    const shapes = [[1, 1], [1, 2], [1, 3], [2, 2], [3, 7], [52, 52], [96, 96], [100, 161], [255, 255], [256, 256]];
    for (const [w, h] of shapes) {
      const cells = w * h, l1 = v1Len(cells), l2 = v2Len(cells);
      assert.ok(validPatternData('A'.repeat(l1), cells), `v1 length accepted by validPatternData for ${w}x${h}`);
      assert.ok(validPatternData('v2:' + 'A'.repeat(l2 - 3), cells), `v2 length accepted by validPatternData for ${w}x${h}`);
      assert.ok(!validPatternData('A'.repeat(l1 + 1), cells) && !validPatternData('A'.repeat(l1 - 1), cells),
        `v1 length exact, ±1 rejected (${w}x${h})`);
      assert.ok(!validPatternData('v2:' + 'A'.repeat(l2 - 2), cells) && !validPatternData('v2:' + 'A'.repeat(l2 - 4), cells),
        `v2 length exact, ±1 rejected (${w}x${h})`);
    }
    // and the derived ceiling: max legit data at 256x256 v2 (the largest row
    // a leaked anon key could ever store through this policy) is exactly the
    // length the server rule accepts (174767 chars)
    assert.ok(validPatternData('v2:' + 'A'.repeat(v2Len(256 * 256) - 3), 256 * 256), 'v2 max bound = the law-accepted 256x256 length');

    // ---- del_token backfill (P1-9): the one-time UPDATE that closes the
    // legacy-plaintext window the public-read policy exposes ----
    // exact shape matters: pgcrypto digest(text,'sha256') must produce the
    // same 'sha256:<hex>' form hashDelToken() writes (ASCII tokens, so the
    // text and bytea hashes agree), and the WHERE guard must make re-runs
    // no-ops — a backfill without the guard would DOUBLE-HASH already-hashed
    // rows and permanently break their deletes
    assert.ok(/UPDATE patterns\s+SET del_token = 'sha256:' \|\| encode\(digest\(del_token, 'sha256'\), 'hex'\)/.test(sql),
      'backfill UPDATE present with the exact sha256:<hex> rewrite');
    assert.ok(/WHERE del_token IS NOT NULL AND del_token NOT LIKE 'sha256:%'/.test(sql),
      'backfill guarded: NULL rows skipped, already-hashed rows never re-hashed');
  }
  console.log('   schema.sql insert-policy parity with server.js validation + del_token backfill law');
})();
