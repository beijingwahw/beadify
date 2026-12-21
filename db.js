/* Beadify · database clients (anon-key, per-page tenant routing)
   Three mutually exclusive backends (first match wins):
   - SUPABASE_URL (+SUPABASE_ANON_KEY/SUPABASE_INSTANCE_ID): hosted Supabase
     over PostgREST, with a separate service-role client for DELETE
   - DATABASE_URL: a local PostgreSQL via lib/localpg.js (same query-builder
     surface; schema.local.sql is applied automatically)
   - SQLITE_PATH: an embedded SQLite file via lib/sqlite.js (node:sqlite, WAL;
     schema.sqlite.sql is applied automatically) — zero-dependency, in-process,
     µs-level reads even on a cold response cache
   When none is configured (plan without database), getDb() returns null
   and the API degrades to 503 — the client app stays fully functional offline. */
'use strict';

// fail-fast integer env parsing, shared with server.js/dev-server.js (required
// from here — a separate module would be its own file, and requiring server.js
// would boot the HTTP listener). `Number(env) || default` silently swallowed
// typos: PORT="808O" became 3000 and a misconfigured deploy just looked like a
// different port; DB_TIMEOUT_MS=0 was unreachable (`0 || default`). An invalid
// or out-of-bounds value now exits loudly with the variable named. Fractions
// are rejected too: PORT=3000.5 used to sail through and detonate later as a
// bare synchronous RangeError inside listen() — below the async 'error' event,
// so the unified error handler could never see it.
function intEnv(name, def, opts = {}) {
  const raw = process.env[name];
  // whitespace-only is UNSET, not zero: `DB_TIMEOUT_MS=' '` used to reach
  // Number(' ') === 0 — an integer that sailed through the min:0 gate as an
  // explicit 0 (every db call timing out instantly). A blank value falls back
  // to the default; surrounding spaces on a real number still parse fine.
  if (raw === undefined || raw.trim() === '') return def;
  const n = Number(raw);
  if (!Number.isInteger(n) || (opts.min !== undefined && n < opts.min) || (opts.max !== undefined && n > opts.max)) {
    console.error('invalid ' + name + '=' + raw);
    process.exit(1);
  }
  return n;
}
// protective floors (server.js socket hygiene) used to be `Math.max(floor, …)`
// — an explicitly configured low value was silently rewritten (MAX_CONNECTIONS=8
// quietly became 16), violating the loud-config rule above. floorEnv() keeps
// the floor but names the clamp in the log, so the operator can see their knob
// was moved for them.
function floorEnv(name, def, opts, floor) {
  const v = intEnv(name, def, opts);
  if (v >= floor) return v;
  console.error('config: ' + name + '=' + process.env[name] + ' is below the safe floor ' + floor + ' — clamped (unset it or set >= ' + floor + ')');
  return floor;
}

const supabaseUrl = process.env.SUPABASE_URL;
const supabaseAnonKey = process.env.SUPABASE_ANON_KEY;
const supabaseInstanceId = process.env.SUPABASE_INSTANCE_ID;
// service-role key: server-side only, bypasses RLS. Used exclusively for the
// DELETE endpoint — anon no longer holds DELETE privileges (schema.sql), so a
// leaked anon key can't drop rows even with the app-level gate bypassed
const supabaseServiceKey = process.env.SUPABASE_SERVICE_KEY;
// local PostgreSQL mode (no Supabase): point DATABASE_URL at your own instance
const databaseUrl = process.env.DATABASE_URL;
// embedded SQLite mode (no server at all): a file path, created on demand
const sqlitePath = process.env.SQLITE_PATH;
// DB calls must not hang the API forever — abort after a timeout (default 15s,
// tunable via DB_TIMEOUT_MS; the TimeoutError normalizes into a 504 in server.js)
const DB_TIMEOUT_MS = intEnv('DB_TIMEOUT_MS', 15000, { min: 0 });
const timeoutFetch = (url, opts) => fetch(url, Object.assign({}, opts, { signal: AbortSignal.timeout(DB_TIMEOUT_MS) }));

let client = null;
let svcClient = null;
let lastAttempt = 0;
let warnedRemoteDb = false;
// latched by closeDbs() during graceful shutdown: getDb() must stop
// re-creating clients once the drain has begun, or a late request would
// re-open the pool the shutdown is trying to close
let closed = false;
// A broken SDK require isn't a one-way latch anymore: retry periodically so a
// fixed node_modules / redeploy recovers without a restart
const RETRY_MS = 30 * 1000;
function create(url, key) {
  // lazy require so the server starts even if the SDK isn't installed yet;
  // a missing/broken SDK degrades to cloud-off instead of crashing the process
  const { createClient } = require('@supabase/supabase-js');
  return createClient(url, key, {
    global: { headers: { 'X-Instance-ID': supabaseInstanceId }, fetch: timeoutFetch },
    auth: { persistSession: false, autoRefreshToken: false },
  });
}
// which backend is live — 'supabase' | 'local' | 'sqlite' | null (logs/tests)
function dbMode() {
  if (supabaseUrl && supabaseAnonKey && supabaseInstanceId) return 'supabase';
  if (databaseUrl) return 'local';
  if (sqlitePath) return 'sqlite';
  return null;
}
function getDb() {
  if (client) return client;
  if (closed) return null;
  const mode = dbMode();
  if (!mode) return null;
  if (Date.now() - lastAttempt < RETRY_MS) return null; // backoff between attempts
  lastAttempt = Date.now();
  try {
    if (mode === 'local') {
      const { createLocalClient, isLocalDatabaseUrl } = require('./lib/localpg');
      // local mode has no RLS/role split — the del_token gate is the ONLY delete
      // protection. Warn once when the database isn't on this host, since that
      // model was never meant to face a network-reachable database
      if (!isLocalDatabaseUrl(databaseUrl) && !warnedRemoteDb) {
        warnedRemoteDb = true;
        console.warn('DATABASE_URL points at a non-local host: local mode has no RLS/anon-role split, DELETE protection is only the del_token gate. Restrict the database to trusted networks (IP whitelist / VPC + SSL verify-full) or use the Supabase backend.');
      }
      client = createLocalClient(databaseUrl);
    } else if (mode === 'sqlite') {
      // lazy require keeps node:sqlite (Node >= 22.13) optional: on an older
      // runtime the require throws here and storage degrades to 503, exactly
      // like a broken supabase/pg SDK
      const { createSqliteClient } = require('./lib/sqlite');
      client = createSqliteClient(sqlitePath);
    } else {
      client = create(supabaseUrl, supabaseAnonKey);
    }
  } catch (e) {
    console.error('DB client unavailable (' + mode + '), storage disabled:', e.message);
    return null;
  }
  return client;
}
// elevated client for DELETE. Supabase: service-role key required (null, and
// the endpoint 503s with a clear code, until SUPABASE_SERVICE_KEY is set).
// Local/sqlite mode: the single app role already owns the table/database
// file — same client, the del_token gate in server.js stays the protection.
function getSvcDb() {
  // the closeDbs() latch applies here too (it always did via getDb() on the
  // local/sqlite legs): without it, a DELETE arriving during the drain would
  // rebuild the service-role client the shutdown just tore down
  if (closed) return null;
  const mode = dbMode();
  if (mode === 'local' || mode === 'sqlite') return getDb();
  if (svcClient) return svcClient;
  if (!supabaseUrl || !supabaseInstanceId || !supabaseServiceKey) return null;
  try {
    svcClient = create(supabaseUrl, supabaseServiceKey);
  } catch (e) {
    console.error('Supabase service client unavailable:', e.message);
    return null;
  }
  return svcClient;
}
function isReady() { return getDb() !== null; }
// how much of the retry-backoff window is still holding the API back: >0 means
// a backend IS configured but its client creation failed and db.js is waiting
// out RETRY_MS before trying again — a very different condition from "no
// backend configured", which server.js surfaces as 503 db-backoff vs db-disabled
function backoffRemainMs() {
  if (closed || client || !dbMode()) return 0;
  const remain = RETRY_MS - (Date.now() - lastAttempt);
  return remain > 0 ? remain : 0;
}
// graceful shutdown: close the localpg pool (ref'd TCP sockets pin the event
// loop past the drain) / the sqlite handle, and latch closed. Supabase mode is
// fetch-based — its client has no end(), and the optional-call covers it.
async function closeDbs() {
  closed = true;
  const c = client;
  client = null;
  svcClient = null;
  try { if (c && typeof c.end === 'function') await c.end(); }
  catch (e) { console.error('DB close failed:', e && e.message); }
}

module.exports = { getDb, isReady, getSvcDb, dbMode, closeDbs, intEnv, floorEnv, backoffRemainMs };
