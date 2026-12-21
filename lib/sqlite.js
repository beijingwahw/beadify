/* Beadify · embedded SQLite client (SQLITE_PATH mode) — L2 of the read path
   A drop-in for the Supabase/localpg query-builder surface server.js uses
   (from().select/insert/delete + eq/order/limit/or + single/maybeSingle),
   executed as parameterized SQL over node:sqlite (built into Node >= 22.13,
   zero dependencies, no network). Reads are synchronous in-process calls —
   µs-level even on a cold cache — and WAL journaling keeps concurrent
   readers (cluster workers, tests, ops scripts) from blocking the writer.

   Row shapes are normalized to what PostgREST/node-pg would return, since
   server.js and the client app are backend-agnostic:
   - JSON columns (palette) are parsed back from TEXT to objects/arrays
   - boolean columns (nospec) map 0/1 <-> false/true
   - timestamps stay ISO strings (SQLite has no Date objects)

   Same security model as local mode: no RLS/role split, the app owns the
   file, DELETE protection is the application-level del_token gate in
   server.js (plus the file not being reachable from outside the host). */
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { ident } = require('./pgrest');
const { QueryBuilder } = require('./querybuilder');
const { parseWorkerCount } = require('./cluster');

// node:sqlite ships with Node >= 22.13; require it lazily so requiring this
// module (or starting the server) never crashes on an older runtime — the
// backend just reports unavailable, like a missing pg/supabase SDK
let DatabaseSync = null;
function sqlite() {
  if (!DatabaseSync) DatabaseSync = require('node:sqlite').DatabaseSync;
  return DatabaseSync;
}

// per-table column typing: SQLite stores everything as TEXT/INTEGER, so the
// columns PostgREST would surface as JSON / boolean get converted on the way
// in (Builder._param) and out (_rowOut). A column missing here round-trips
// as its raw SQLite value.
const TABLE_COLUMNS = {
  patterns: { json: ['palette'], bool: ['nospec'] },
};

// 大小写不敏感文件系统平台表(P3):win32(NTFS)与 darwin(默认 APFS/
// HFS+ 同样折叠)。区分大小写的 APFS 卷也存在,但进程内无法可靠探测
// 具体卷的敏感性——保守折叠,最坏只是多拒一个仅大小写不同的合法路径
// (折叠比较在下方)。此前仅 win32 走折叠分支,macOS 上 PUBLIC\db.sqlite
// 这类大小写别名可绕过 public/ 落点检查。导出供测试钉死平台集合。
const CASE_FOLD_PLATFORMS = new Set(['win32', 'darwin']);

// thenable query builder: the shared chain surface (select/insert/delete +
// eq/order/limit/or + single/maybeSingle, SQL assembly, the {data,error}
// exec contract) lives in lib/querybuilder.js once; this subclass adds only
// the SQLite dialect hooks. Awaiting a builder (dbSafe does) runs the
// statement; every method returns the same object.
class Builder extends QueryBuilder {
  constructor(client, table) {
    super(client, table);
    this._tableRaw = table; // for the column-typing map
  }
  // SQLite binds no JS booleans and has no jsonb coercion: plain objects/
  // arrays are pre-stringified (what PostgREST would have shipped) and
  // true/false land as 1/0 — _mapRow converts both back on read
  _param(v) {
    const jsonish = v !== null && typeof v === 'object'
      && !(v instanceof Date) && !Buffer.isBuffer(v);
    let bound = jsonish ? JSON.stringify(v) : v;
    if (typeof bound === 'boolean') bound = bound ? 1 : 0;
    this._params.push(bound);
    return '?';
  }
  // node:sqlite executes synchronously; _runSql resolves with the raw rows
  // (SELECT, and INSERT/DELETE via RETURNING) without touching the event loop
  _runSql(sql, params) { return this._client.run(sql, params); }
  _mapRow(row) {
    const cols = TABLE_COLUMNS[this._tableRaw] || {};
    const json = new Set(cols.json || []), bool = new Set(cols.bool || []);
    const out = {};
    for (const k of Object.keys(row)) {
      let v = row[k];
      if (json.has(k) && typeof v === 'string') {
        // rows only ever enter through _param's stringify; a parse failure
        // means the file was edited out-of-band — surface the raw text
        try { v = JSON.parse(v); } catch { /* keep raw */ }
      } else if (bool.has(k)) {
        v = !!v;
      }
      out[k] = v;
    }
    return out;
  }
}

// wrap a DatabaseSync so every server.js code path talks to the same surface
// as with supabase-js / localpg: {data, error} results, never thrown errors
function createSqliteClient(filePath) {
  const DatabaseSyncClass = sqlite(); // throws on Node < 22.13 -> db.js logs + 503s
  // The static file server serves anything inside public/ — a database file
  // (or its -wal/-shm sidecars) placed there would be downloadable by plain
  // GET, leaking every pattern AND every del_token. Refuse loudly here
  // instead of trusting deploy docs; db.js reports the backend unavailable.
  // Case-insensitive filesystems (Windows/NTFS, default macOS) fold
  // PUBLIC\db.sqlite onto the same file while the lexical compare above
  // missed it — fold case on the CASE_FOLD_PLATFORMS above (win32 AND
  // darwin: 默认 APFS 同病), comparing against the REAL parent
  // directory (8.3/symlink aliases resolve there). lib/static.js rejects the
  // *.sqlite/*.db suffixes on the serving side as the second belt.
  const resolved = path.resolve(filePath);
  const underPublic = p => {
    const rel = path.relative(path.resolve(__dirname, '..', 'public'), p);
    return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
  };
  if (underPublic(resolved)) {
    throw new Error('SQLITE_PATH must not live inside the public/ static root (the file and its -wal/-shm sidecars would be downloadable): ' + resolved);
  }
  if (CASE_FOLD_PLATFORMS.has(process.platform)) {
    let real = resolved;
    try {
      // the database file itself may not exist yet (created on demand), so
      // resolve the parent and re-attach the basename; a missing parent
      // falls back to the lexical spelling, which the folded compare below
      // still checks
      real = path.join(fs.realpathSync(path.dirname(resolved)), path.basename(resolved));
    } catch { /* keep lexical */ }
    const rel = path.relative(path.resolve(__dirname, '..', 'public').toLowerCase(), real.toLowerCase());
    if (rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel))) {
      throw new Error('SQLITE_PATH must not live inside the public/ static root (case-insensitive filesystem match): ' + resolved);
    }
  }
  fs.mkdirSync(path.dirname(resolved), { recursive: true });
  // A mid-construction throw (a pragma racing a sibling worker, a read-only
  // volume) must not strand the already-opened handle — db.js's retry loop
  // would leak one fd per attempt while the API sits in its 30s backoff
  let db = null;
  try {
    db = new DatabaseSyncClass(filePath);
    // busy_timeout FIRST: setting journal_mode=WAL needs a brief exclusive
    // lock, and multi-worker cold start used to race that lock with NO wait
    // policy in place yet — SQLITE_BUSY, backoff, one more leaked handle.
    // With the wait armed first, the WAL switch itself queues like any writer.
    // (no DB_TIMEOUT_MS here: the API is synchronous, so there is nothing to
    // abort mid-call). WAL is still single-writer, and node:sqlite waits for
    // the lock SYNCHRONOUSLY — losing the write-lock race pins the worker's
    // whole event loop for the full timeout (every request on it, static
    // files and rate limits included, stalls). Under CLUSTER_WORKERS > 1
    // (multiple workers contending for the one write lock) cap the wait at 2s
    // so a saturated writer surfaces as {error}/503-ish behavior instead of a
    // 10s worker-wide stall; the single-process default keeps the generous 10s.
    // parseWorkerCount (not a bare Number()) so 'max'/'auto'/'0' read as
    // cluster mode exactly like server.js's own worker-count decision.
    const busyTimeoutMs = parseWorkerCount(process.env.CLUSTER_WORKERS, os.cpus().length) > 1 ? 2000 : 10000;
    db.exec('PRAGMA busy_timeout = ' + busyTimeoutMs);
    // WAL: readers never block the (single) writer and vice versa — the mode is
    // a persistent property of the database file, set once per open anyway so a
    // file created by another tool gets upgraded too. synchronous=NORMAL is the
    // documented WAL-safe default.
    db.exec('PRAGMA journal_mode = WAL');
    db.exec('PRAGMA synchronous = NORMAL');
    // Read-path tuning, measured on a 2000-row / ~100MB library (scratch bench,
    // p50 point lookups + the 61-row list query): mmap alone cut point reads
    // 51µs -> 27µs (~-47%) by trading read() syscalls for page mapping; the
    // 32MB page cache keeps the index interior pages plus the hot rows resident
    // (default 2MB thrashes on payload-sized rows) and stacks the list query
    // down to ~70µs. 64MB measured no better; wal_autocheckpoint showed no read
    // effect at our write rate and stays default — only measured pragmas here.
    // mmap pages are file-backed and reclaimable; cache_size is a cap on pages
    // actually touched, so idle memory stays flat.
    db.exec('PRAGMA mmap_size = 1073741824');
    db.exec('PRAGMA cache_size = -32768');
  } catch (e) {
    if (db) try { db.close(); } catch { /* already unusable */ }
    throw e;
  }

  let schemaDone = false;
  const ensureSchema = () => {
    if (schemaDone) return;
    // schema.sqlite.sql as one exec (idempotent CREATE ... IF NOT EXISTS); a
    // failure leaves schemaDone false so the next request retries after a fix
    db.exec(fs.readFileSync(path.join(__dirname, '..', 'schema.sqlite.sql'), 'utf8'));
    schemaDone = true;
  };
  // prepared-statement cache: the app issues a handful of distinct SQL shapes
  // (select-by-id, list+cursor, insert, delete), so a plain Map keyed by SQL
  // text is bounded by the code, not the traffic
  const stmts = new Map();
  const run = (sql, params) => {
    let st = stmts.get(sql);
    if (!st) { st = db.prepare(sql); stmts.set(sql, st); }
    return st.all(...params); // SELECT, and INSERT/DELETE via RETURNING
  };
  return {
    from(table) { return new Builder({ ensureSchema, run }, table); },
    ensureSchema,
    pragma: (name) => db.prepare('PRAGMA ' + ident(name)).get(), // tests/diagnostics
    end() { db.close(); },
  };
}

module.exports = { createSqliteClient, CASE_FOLD_PLATFORMS };
