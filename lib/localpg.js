/* Beadify · local PostgreSQL client (DATABASE_URL mode)
   A drop-in for the Supabase query-builder surface server.js actually uses
   (from().select/insert/delete + eq/order/limit/or + single/maybeSingle),
   executed as parameterized SQL against a local PostgreSQL via node-pg.

   Differences from the Supabase deployment, by design:
   - no PostgREST/RLS/anon-role split: the app role owns the table, so DELETE
     protection is the application-level del_token gate in server.js (plus the
     database not being reachable from outside the host)
   - schema.local.sql is applied automatically (idempotent) on the first query
     so a fresh local database is ready after `npm start` */
'use strict';

// fail-fast like db.js's intEnv(): a typo'd DB_TIMEOUT_MS used to silently
// fall back to 15s here while db.js's copy of the same env took the intEnv
// path — the two could disagree. Throw at load so misconfig is loud.
// 0 也按非法处理(P3):JS 侧 setTimeout(0) 会让所有查询"立刻超时"
// (全站 504),而 PG 的 statement_timeout=0 语义是"禁用超时"——同一
// 变量在两层的语义正好相反,0 只可能是误配。若意图是放宽超时,请设置
// 一个足够大的值(两层均无"无限等待"支持,连接获取层同样有上限)。
const DB_TIMEOUT_RAW = process.env.DB_TIMEOUT_MS;
const DB_TIMEOUT_NUM = DB_TIMEOUT_RAW === undefined ? 15000 : Number(DB_TIMEOUT_RAW);
if (!Number.isFinite(DB_TIMEOUT_NUM) || DB_TIMEOUT_NUM <= 0) {
  throw new Error('invalid DB_TIMEOUT_MS=' + DB_TIMEOUT_RAW);
}
const DB_TIMEOUT_MS = DB_TIMEOUT_NUM;

// identifier gate + PostgREST or() parser live in lib/pgrest.js (re-exported
// via _internal for the tests); the shared chain surface both dialects
// translate identically now lives once in lib/querybuilder.js
// DB_TIMEOUT_MS 一并从 _internal 导出:测试断言 statement_timeout 期望值
// 时从被测产物取数,不再手抄 `Number(env) || 15000` 公式(P3)
const { ident, parseOr } = require('./pgrest');
const { QueryBuilder } = require('./querybuilder');

/* Local mode is built around the database living on THIS host: there is no
   RLS/anon-role split, so DELETE protection is only the application-level
   del_token gate. A DATABASE_URL pointing anywhere else means that thinner
   model now guards a network-reachable database — callers warn about it.
   Conservative by design: anything but loopback/unix-socket reads as remote. */
const LOCAL_HOSTS = new Set(['localhost', '::1', '[::1]', '', '[::]']);
function isLocalDatabaseUrl(url) {
  let u;
  try { u = new URL(url); } catch (e) { return false; } // unparseable: warn
  const h = (u.hostname || '').toLowerCase();
  return LOCAL_HOSTS.has(h) || h.startsWith('127.'); // loopback /8
}

// PostgREST speaks JSON, so timestamps arrive as ISO strings — pg hands back
// Date objects. Normalize every row so cursor building (id@created_at) and
// sendJSON see the exact same shapes as the Supabase path.
function normalizeRow(row) {
  const out = {};
  for (const k of Object.keys(row)) {
    const v = row[k];
    out[k] = (v instanceof Date) ? v.toISOString() : v;
  }
  return out;
}

// thenable query builder: the shared chain surface (select/insert/delete +
// eq/order/limit/or + single/maybeSingle, SQL assembly, the {data,error}
// exec contract) lives in lib/querybuilder.js once; this subclass adds only
// the PostgreSQL dialect hooks. Awaiting a builder (dbSafe does) runs the
// statement; every method returns the same object.
class Builder extends QueryBuilder {
  // node-pg turns JS arrays into Postgres array literals (`{...}`), but a jsonb
  // column wants JSON text (what PostgREST would have shipped) — pre-stringify
  // plain objects/arrays; Date/Buffer/null keep node-pg's native mapping
  _param(v) {
    const jsonish = v !== null && typeof v === 'object'
      && !(v instanceof Date) && !Buffer.isBuffer(v);
    this._params.push(jsonish ? JSON.stringify(v) : v);
    return '$' + this._params.length;
  }
  async _runSql(sql, params) { return (await this._client.query(sql, params)).rows; }
  _mapRow(row) { return normalizeRow(row); }
}

// pool config as its own function so tests can pin the merge semantics: the
// programmatic `options` key would otherwise silently CLOBBER any ?options=
// carried in the URL itself (search_path/timezone/statement_timeout set by
// RDS-style connection strings) — merge both instead
function poolConfig(connectionString) {
  let urlOpts = null;
  try { urlOpts = new URL(connectionString).searchParams.get('options'); } catch (e) { /* pg reports unparseable URLs */ }
  return {
    connectionString,
    max: 10,
    idleTimeoutMillis: 30000,
    // node-pg's default is to wait FOREVER for a pool connection / TCP dial —
    // against an unreachable or saturated database that outlives the JS-side
    // timeout's intent, so bound acquisition the same way (57014 -> 504 upstream)
    connectionTimeoutMillis: DB_TIMEOUT_MS,
    // TCP keepalive: pg leaves it off by default, so a silently black-holed
    // path (NAT/LB reaping connections without FIN/RST) leaves pooled sockets
    // wedged until the OS-level retransmission timeout — many minutes during
    // which `max` checked-out connections pin the whole pool. Kernel probes
    // turn that into a socket error -> pool removes the client, early
    keepAlive: true,
    keepAliveInitialDelayMillis: 10000,
    // server-side counterpart of the JS timeout below — kills runaway queries
    // even when the process itself is starved (57014 -> 504 in server.js)
    options: [urlOpts, '-c statement_timeout=' + DB_TIMEOUT_MS].filter(Boolean).join(' '),
  };
}

/* One query under the JS-side deadline, with the connection actually
   reclaimed on timeout. pool.query() keeps the client checked out past the
   race's rejection — on a black-holed link nothing returns it until the TCP
   stack gives up (minutes), and `max` such queries pin the pool. So this
   acquires the client explicitly and owns all three exits:
   - success -> client.release(): healthy client back to the pool
   - query error -> client.release(err): pg's own pool.query error path —
     release-with-error removes the client instead of pooling a broken one
   - timeout -> client.release(TimeoutError): removal + Client.end(), which
     hard-destroys the socket while a query is still active (pg has no
     Client.destroy(); release(err) IS the force-kill here)
   The rejection (name 'TimeoutError', message unchanged) keeps the same 504
   mapping in server.js as the old Promise.race version. */
function timedQuery(pool) {
  return (sql, params) => new Promise((resolve, reject) => {
    let client = null; // null until the pool hands one over
    let done = false;  // exactly one of success/error/timeout settles
    const timer = setTimeout(() => {
      if (done) return;
      done = true;
      const e = new Error('local pg query timeout');
      e.name = 'TimeoutError';
      if (client) client.release(e); // force reclaim: drop from pool + kill socket
      reject(e);
    }, DB_TIMEOUT_MS);
    if (timer.unref) timer.unref();
    pool.connect().then(cl => {
      if (done) { cl.release(); return; } // deadline hit while acquiring: healthy, pool it
      client = cl;
      const onOk = (r) => {
        if (done) return; // timed out (and reclaimed) in the meantime
        done = true;
        clearTimeout(timer);
        cl.release();
        resolve(r);
      };
      const onErr = (er) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        cl.release(er);
        reject(er);
      };
      try { cl.query(sql, params).then(onOk, onErr); }
      catch (er) { onErr(er); } // synchronous dispatch failure — still release
    }, acqErr => {
      if (done) return; // the timeout already rejected
      done = true;
      clearTimeout(timer);
      reject(acqErr); // acquisition failure (incl. its connectionTimeoutMillis)
    });
  });
}

// wrap a pg Pool so every server.js code path talks to the same surface as
// with supabase-js: {data, error} results, never thrown connection errors
function createLocalClient(connectionString) {
  const { Pool } = require('pg'); // lazy: server starts even without node-pg
  const fs = require('node:fs');
  const path = require('node:path');
  const pool = new Pool(poolConfig(connectionString));
  // idle-client errors (DB restart, NAT-dropped link, expired credentials)
  // must not crash the process — but a total swallow made them unobservable;
  // one line each keeps the failure mode diagnosable from the logs
  pool.on('error', e => console.error('pg pool idle error:', e && e.message));

  const query = timedQuery(pool);
  let schemaPromise = null;
  const ensureSchema = () => {
    if (!schemaPromise) {
      // run schema.local.sql as one simple-protocol query (multi-statement,
      // no params, so DO blocks/$$ bodies would also be fine); routed through
      // the SAME timed query() as everything else — a direct pool.query here
      // could hang far past the API's timeout contract while the pool dials
      // an unreachable database. A failure resets the cache so the next
      // request retries after a fix
      schemaPromise = (async () => {
        const sql = fs.readFileSync(path.join(__dirname, '..', 'schema.local.sql'), 'utf8');
        await query(sql);
      })().catch(e => { schemaPromise = null; throw e; });
    }
    return schemaPromise;
  };
  return {
    from(table) { return new Builder({ ensureSchema, query }, table); },
    ensureSchema,
    async end() { await pool.end(); },
  };
}

module.exports = { createLocalClient, isLocalDatabaseUrl, _internal: { parseOr, ident, poolConfig, timedQuery, DB_TIMEOUT_MS } };
