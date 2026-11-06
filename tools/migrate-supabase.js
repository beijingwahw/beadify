'use strict';
/* Beadify · Supabase -> PostgreSQL migration tool (e.g. Aliyun RDS)
   Copies every `patterns` row from a Supabase project (PostgREST, anon key)
   into a plain PostgreSQL reachable via DATABASE_URL — preserving id,
   created_at and, critically, del_token (the owner delete credential, which
   the public API never exposes — that's why the source is PostgREST, not the
   app's own /api/patterns).

   Usage:
     SUPABASE_URL=... SUPABASE_ANON_KEY=... SUPABASE_INSTANCE_ID=... \
     DATABASE_URL='postgresql://u:p@pgm-xxx.pg.rds.aliyuncs.com:5432/beadify?sslmode=verify-full&sslrootcert=/path/aliyun-ca.pem' \
     node tools/migrate-supabase.js [--dry-run] [--batch=200] [--ids-file <path>] [--allow-empty]

   Behavior:
     - target schema is auto-applied first (schema.local.sql, idempotent) —
       EXCEPT in --dry-run, which touches nothing on the target at all
     - source pages are fetched with a 30s total timeout; a transient 5xx/429
       is retried exactly once after a 1s backoff
     - rows are inserted with ON CONFLICT (id) DO NOTHING — re-running the tool
       after a partial failure resumes without duplicating anything
     - a NULL created_at at a keyset page boundary aborts loudly instead of
       silently under-migrating (the cursor cannot express NULL)
     - a source yielding 0 rows aborts (exit 1) unless --allow-empty is
       passed: over PostgREST an RLS/permission denial answers 200 + [],
       indistinguishable from a genuinely empty table through the anon key
     - a final verification compares the target count AND the md5(id||data)
       content of a sampled subset against the source rows seen this run
     - --ids-file <path> writes the ids inserted THIS run (via INSERT ...
       RETURNING id), one per line — the rollback helper (DELETE those ids)
     - pg 8.x gotcha (read before wiring SSL): `sslmode=require` is currently an
       alias for verify-full, so Aliyun's own CA fails validation unless you add
       `uselibpqcompat=true`, or better: verify-full + sslrootcert (see README)
     Exit codes: 0 ok / 1 misconfigured or source fetch failed / 2 verification
     failed (count or sampled content mismatch). */

const BATCH_DEFAULT = 200;
const FETCH_TIMEOUT_MS = 30000;
const RETRY_DELAY_MS = 1000;      // 5xx/429 的单次退避
const CONTENT_SAMPLE_MAX = 100;   // 终检内容比对的最大抽样行数（不足则全量）

const crypto = require('node:crypto');
const fs = require('node:fs');
const md5 = s => crypto.createHash('md5').update(s).digest('hex');

// source column allow-list -> target column. Values pass through unchanged
// except palette (object -> JSON text for the jsonb column); missing legacy
// columns fall back to the same defaults server.js applies on POST
const COLS = [
  'id', 'name', 'grid_w', 'grid_h', 'mode', 'brand', 'tier', 'nospec',
  'max_colors', 'data', 'palette', 'thumb', 'del_token', 'created_at',
];

function mapRow(row) {
  if (!row || typeof row !== 'object' || !row.id || !row.data) {
    throw new Error('source row missing id/data: ' + JSON.stringify(row).slice(0, 120));
  }
  const out = {
    id: row.id,
    name: typeof row.name === 'string' && row.name ? row.name : '未命名图纸',
    grid_w: Number(row.grid_w), grid_h: Number(row.grid_h),
    mode: ['perfect', 'medium', 'basic'].includes(row.mode) ? row.mode : 'perfect',
    brand: typeof row.brand === 'string' && row.brand ? row.brand : 'mard',
    tier: Number.isInteger(Number(row.tier)) && Number(row.tier) >= 1 ? Number(row.tier) : 96,
    nospec: row.nospec !== false,
    max_colors: Number.isInteger(Number(row.max_colors)) && Number(row.max_colors) >= 0 ? Number(row.max_colors) : 0,
    data: row.data,
    // jsonb wants JSON text (what PostgREST shipped), not a JS object
    palette: row.palette != null && typeof row.palette === 'object' ? JSON.stringify(row.palette) : (row.palette || null),
    thumb: row.thumb || null,
    del_token: row.del_token || null,
    created_at: row.created_at || null,
  };
  if (!Number.isInteger(out.grid_w) || !Number.isInteger(out.grid_h) || out.grid_w < 1 || out.grid_h < 1) {
    throw new Error('source row has invalid grid dims: ' + row.id);
  }
  return out;
}

// multi-row parameterized INSERT ... ON CONFLICT (id) DO NOTHING (+ RETURNING id
// so the tool can name exactly which rows THIS run inserted, for --ids-file)
function buildBatchInsert(rows) {
  const params = [];
  const tuples = rows.map(r => {
    const vals = COLS.map(c => {
      params.push(r[c]);
      return '$' + params.length;
    });
    return '(' + vals.join(', ') + ')';
  });
  const sql = 'INSERT INTO patterns (' + COLS.map(c => '"' + c + '"').join(', ') + ') VALUES '
    + tuples.join(', ') + ' ON CONFLICT (id) DO NOTHING RETURNING id';
  return { sql, params };
}

// default target: a raw pg pool (same connection-string semantics incl. SSL
// params as lib/localpg.js — pg reads sslmode/sslrootcert from the URL)
function makePgTarget(connectionString) {
  const { Pool } = require('pg');
  const fs = require('node:fs');
  const path = require('node:path');
  const pool = new Pool({ connectionString, max: 4 });
  // P3：空闲客户端错误不得炸掉工具（维持原语义），但细节必须如实落 stderr
  // ——旧的一行空 handler 把错误吞成全静默，断连排查时一点线索都没有
  pool.on('error', (err) => {
    console.error('migrate-supabase: pg 空闲客户端错误: ' + (err && err.message));
    if (err && err.stack) console.error(err.stack);
  });
  return {
    async query(sql, params) { return pool.query(sql, params); },
    async ensureSchema() {
      const sql = fs.readFileSync(path.join(__dirname, '..', 'schema.local.sql'), 'utf8');
      await pool.query(sql);
    },
    async end() { await pool.end(); },
  };
}

// paginate PostgREST by (created_at, id) keyset — offset paging drifts when
// rows are inserted mid-migration, and a plain "created_at>cur AND id>cur"
// would drop rows sharing the cursor timestamp. Same compound shape as
// server.js's list cursor, flipped to ascending.
function sourcePageUrl(baseUrl, batch, cursor) {
  let u = baseUrl.replace(/\/+$/, '') + '/rest/v1/patterns?select=' + COLS.join(',')
    + '&order=created_at.asc,id.asc&limit=' + batch;
  if (cursor) {
    const expr = 'or(created_at.gt.' + cursor.cts + ',and(created_at.eq.' + cursor.cts + ',id.gt.' + cursor.cid + '))';
    u += '&or=' + encodeURIComponent(expr); // encode: timestamps carry + , ( )
  }
  return u;
}

// source page fetch with a total timeout + exactly one retry for transient
// 5xx/429 (timeouts are NOT retried — a hanging origin should fail loudly)
async function fetchSourcePage(url, headers, fetchImpl, retryDelayMs, log) {
  let res;
  for (let attempt = 0; ; attempt++) {
    res = await fetchImpl(url, { headers, signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
    const retryable = res.status >= 500 || res.status === 429;
    if (res.ok || !retryable || attempt > 0) break;
    log('source fetch ' + res.status + ' — retrying once after ' + retryDelayMs + 'ms');
    // discard the failed body BEFORE the retry: undici holds the socket busy
    // until the body stream is consumed or cancelled — an un-read error
    // response leaked one connection per retry until its own 30s timeout
    try { if (res.body && typeof res.body.cancel === 'function') await res.body.cancel(); } catch { /* already gone */ }
    await new Promise(r => setTimeout(r, retryDelayMs));
  }
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error('source fetch failed: ' + res.status + ' ' + body.slice(0, 200));
  }
  return res;
}

async function runMigration(opts) {
  const env = opts.env || process.env;
  const fetchImpl = opts.fetchImpl || fetch;
  const makeTarget = opts.makeTarget || makePgTarget;
  const log = opts.log || (() => {});
  const batch = opts.batch || BATCH_DEFAULT;
  const dryRun = !!opts.dryRun;
  const allowEmpty = !!opts.allowEmpty;
  const idsFile = opts.idsFile || null;
  const retryDelayMs = opts.retryDelayMs != null ? opts.retryDelayMs : RETRY_DELAY_MS;

  const sbUrl = env.SUPABASE_URL, sbKey = env.SUPABASE_ANON_KEY, sbInst = env.SUPABASE_INSTANCE_ID;
  const dbUrl = env.DATABASE_URL;
  if (!sbUrl || !sbKey || !sbInst) throw new Error('source needs SUPABASE_URL + SUPABASE_ANON_KEY + SUPABASE_INSTANCE_ID');
  if (!dbUrl) throw new Error('target needs DATABASE_URL');

  const headers = {
    apikey: sbKey,
    Authorization: 'Bearer ' + sbKey,
    'X-Instance-ID': sbInst,
    Accept: 'application/json',
  };

  const target = makeTarget(dbUrl);
  const stats = {
    fetched: 0, pages: 0, inserted: 0, skippedConflicts: 0, targetCount: null,
    insertedIds: [], contentChecked: 0, contentMismatch: 0,
  };
  const srcHashes = new Map(); // id -> md5(id||data) of the SOURCE row (终检内容比对)
  try {
    if (dryRun) {
      log('dry-run: target schema NOT touched (ensureSchema skipped)');
    } else {
      log('ensuring target schema (schema.local.sql, idempotent)');
      await target.ensureSchema();
    }
    if (idsFile && !dryRun) {
      // truncate at run start: the rollback list is per-run (appending onto a
      // previous run's file would name rows this run never touched), then
      // grow INCREMENTALLY per page below — a mid-run failure used to leave
      // the already-inserted rows with no rollback list at all
      fs.writeFileSync(idsFile, '', 'utf8');
    }

    let cursor = null;
    for (;;) {
      const url = sourcePageUrl(sbUrl, batch, cursor);
      const res = await fetchSourcePage(url, headers, fetchImpl, retryDelayMs, log);
      const rows = await res.json();
      if (!Array.isArray(rows) || rows.length === 0) break;
      stats.pages++;
      stats.fetched += rows.length;
      for (const row of rows) srcHashes.set(row.id, md5(String(row.id) + String(row.data)));
      const mapped = rows.map(mapRow);
      if (!dryRun) {
        const { sql, params } = buildBatchInsert(mapped);
        const r = await target.query(sql, params);
        stats.inserted += r.rowCount || 0;
        stats.skippedConflicts += mapped.length - (r.rowCount || 0);
        // RETURNING id names exactly the rows THIS run inserted; targets that
        // don't return rows get the unambiguous all-inserted fallback only
        let pageIds;
        if (Array.isArray(r.rows) && r.rows.length) {
          pageIds = r.rows.map(x => String(x.id));
        } else if ((r.rowCount || 0) === mapped.length) {
          pageIds = mapped.map(m => String(m.id));
        } else {
          pageIds = [];
        }
        stats.insertedIds.push(...pageIds);
        if (idsFile && pageIds.length) fs.appendFileSync(idsFile, pageIds.join('\n') + '\n', 'utf8');
      }
      const last = rows[rows.length - 1];
      if (last.created_at == null) {
        // keyset 游标无法表达 NULL：宁可硬失败，不可静默少迁（最终计数核对
        // 对「源、目标同步少迁」是盲的）
        throw new Error('NULL created_at at keyset cursor (id ' + last.id + ') — refusing to silently under-migrate');
      }
      cursor = { cts: last.created_at, cid: last.id };
      log('page ' + stats.pages + ': ' + rows.length + ' rows (total ' + stats.fetched + ')');
      if (rows.length < batch) break;
    }

    if (stats.fetched === 0 && !allowEmpty) {
      // A 200 + [] page is ambiguous: a genuinely empty table, or RLS
      // silently filtering every row away from the anon key. Even a
      // `Prefer: count=exact` cross-check would count through the same RLS
      // filter and also say 0, so the flag — an explicit human decision — is
      // the only real disambiguator. The old flow walked on to verification,
      // where `targetCount < fetched` is always true for 0, and exited 0 with
      // "migration complete: 0 source rows": a silent full-library loss
      // dressed up as success
      throw Object.assign(new Error('source yielded 0 rows: either the table is genuinely empty, '
        + 'or RLS/permissions silently denied the anon key (PostgREST answers 200 + [] for both). '
        + 'If an empty source is genuinely expected, re-run with --allow-empty'), { code: 'EMPTY_SOURCE' });
    }

    if (idsFile && !dryRun) {
      // 回滚辅助：本工具只插不改，回滚 = 按此清单 DELETE（增量写盘见上，
      // 终检失败时清单同样就绪）
      log('ids inserted this run (' + stats.insertedIds.length + ') -> ' + idsFile);
    }

    if (!dryRun) {
      const c = await target.query('SELECT count(*)::int AS n FROM patterns');
      stats.targetCount = c.rows[0] ? c.rows[0].n : null;
      if (stats.targetCount == null || stats.targetCount < stats.fetched) {
        throw Object.assign(new Error('verification failed: target has ' + stats.targetCount + ' rows but source yielded ' + stats.fetched), { code: 'VERIFY' });
      }
      // 内容终检：总数一致仍可能「同 id 异值」（ON CONFLICT DO NOTHING 静默
      // 跳过）。对本次见过的源行抽全量或等距抽样，比对 md5(id||data)。
      const allIds = [...srcHashes.keys()];
      const stride = Math.max(1, Math.ceil(allIds.length / CONTENT_SAMPLE_MAX));
      const sample = allIds.filter((_, i) => i % stride === 0);
      const mismatches = [];
      for (let i = 0; i < sample.length; i += 50) {
        const chunk = sample.slice(i, i + 50);
        const sql = 'SELECT id::text AS id, md5(id::text || data) AS h FROM patterns WHERE id::text IN ('
          + chunk.map((_, j) => '$' + (j + 1)).join(',') + ')';
        const r = await target.query(sql, chunk.map(String));
        const got = new Map((r.rows || []).map(row => [String(row.id), row.h]));
        for (const id of chunk) {
          if (got.get(String(id)) !== srcHashes.get(id)) mismatches.push(id);
        }
      }
      stats.contentChecked = sample.length;
      stats.contentMismatch = mismatches.length;
      if (mismatches.length) {
        throw Object.assign(new Error('verification failed: ' + mismatches.length + '/' + sample.length
          + ' sampled rows differ in md5(id||data) between source and target (e.g. ' + mismatches.slice(0, 3).join(', ') + ')'), { code: 'VERIFY' });
      }
    }
    log((dryRun ? 'dry-run complete: ' : 'migration complete: ') + stats.fetched + ' source rows'
      + (dryRun ? '' : ', ' + stats.inserted + ' inserted, ' + stats.skippedConflicts + ' already present, target total ' + stats.targetCount
        + ', content check ' + stats.contentChecked + ' rows ok'));
    return stats;
  } finally {
    await target.end().catch(() => {});
  }
}

function main(argv) {
  const dryRun = argv.includes('--dry-run');
  const allowEmpty = argv.includes('--allow-empty');
  // P3：非法参数值显式报错退出。旧的 --batch=abc 静默回落默认值、越界值静默
  // 夹紧、--ids-file 缺值静默忽略——「参数没生效」对操作者完全不可见
  const usage = (msg) => {
    console.error('migrate-supabase: ' + msg);
    process.exit(1);
  };
  let batch = BATCH_DEFAULT;
  for (const a of argv.filter(x => x.startsWith('--batch'))) {
    const m = a.match(/^--batch=(\d+)$/);
    const n = m ? Number(m[1]) : NaN;
    if (!Number.isInteger(n) || n < 1 || n > 1000) {
      usage(`--batch 必须是 1..1000 的整数（得到 "${a.slice(8) || '(无值)'}"，支持形态 --batch=200）`);
    }
    batch = n;
  }
  const idi = argv.indexOf('--ids-file');
  let idsFile = null;
  if (idi >= 0) {
    const v = idi + 1 < argv.length ? argv[idi + 1] : null;
    if (!v || v.startsWith('--')) usage('--ids-file 需要一个文件路径参数（本轮回滚清单的写入位置）');
    idsFile = v;
  }
  runMigration({ dryRun, batch, idsFile, allowEmpty }).then(
    () => process.exit(0),
    (e) => {
      console.error('migrate-supabase: ' + (e && e.message ? e.message : e));
      process.exit(e && e.code === 'VERIFY' ? 2 : 1);
    }
  );
}

if (require.main === module) main(process.argv.slice(2));
module.exports = { runMigration, _internal: { mapRow, buildBatchInsert, sourcePageUrl, COLS, makePgTarget } };
