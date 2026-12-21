/* Beadify · Node.js server: static + cloud API
   Patterns are stored as compact base64 (1 byte per cell) in Supabase.
   Without DB credentials the API returns 503 and the app stays client-only. */
'use strict';
// multi-process opt-in: with CLUSTER_WORKERS > 1 the primary process forks N
// workers running this same file and only supervises them (respawn + graceful
// drain); it must NOT also start a server, so it returns early here — a
// top-level return is legal in CommonJS. Workers (and the default
// single-process mode) fall through and listen as before.
const cluster = require('node:cluster');
const os = require('node:os');
const { parseWorkerCount, runClusterPrimary } = require('./lib/cluster');
const WORKER_COUNT = parseWorkerCount(process.env.CLUSTER_WORKERS, os.cpus().length);
if (cluster.isPrimary && WORKER_COUNT > 1) {
  runClusterPrimary(cluster, WORKER_COUNT, { redisUrl: process.env.REDIS_URL });
  return;
}

const http = require('node:http');
const path = require('node:path');
const crypto = require('node:crypto');
const fs = require('node:fs');
const fsP = require('node:fs/promises');
const { URL } = require('node:url');
const { getDb, isReady, getSvcDb, dbMode, closeDbs, intEnv, floorEnv, backoffRemainMs: dbBackoffRemainMs } = require('./db');
const {
  serveStatic, HTML_CC, makeEtag, cachedCompress, pickEnc, ifNoneMatch, encStats,
  // MIN_COMPRESS is the single source for "below this, compression framing
  // costs more than it saves"; parseXfpProto is the shared rightmost-token
  // x-forwarded-proto parser (both used by hstsAllowed/shareOrigin here and
  // lib/static.js there — one definition so they cannot drift)
  MIN_COMPRESS, parseXfpProto,
} = require('./lib/static');
const { createOgPool } = require('./lib/ogpool');
const { createLimiter } = require('./lib/ratelimit');
// the pattern data-length law lives in its own module so tests (schema.sql
// parity in test/migrate.test.js) require the REAL rule instead of a copy —
// requiring server.js itself would boot the HTTP server
const { validPatternData } = require('./lib/pattern-data');

const PORT = intEnv('PORT', 3000, { min: 1, max: 65535 });
const HOST = process.env.HOST || '0.0.0.0';
const PUBLIC_DIR = path.join(__dirname, 'public');
const SHELL_PATH = path.join(PUBLIC_DIR, 'index.html'); // share/SPA shell file (compress-cache key)
// 512KB: the largest LEGAL body is data for a 256x256 v2 grid (3 + 4*ceil(
// 65536*2/3) ≈ 175KB) + thumb (≤100KB) + palette (≤65KB) + name/meta overhead
// ≈ 350KB — 512KB leaves headroom while cutting the worst-case in-flight
// buffering (maxConnections × MAX_BODY) from ~3GB to ~256MB on a 4G box.
const MAX_BODY = 512 * 1024;
// brand ids are lowercase slugs; the mixed palette form 'mix:brand+a+b' (up
// to 6 members) is accepted so shared patterns rebuild the same union palette
const BRAND_RE = /^[a-z0-9]{1,16}(?::[a-z0-9]{1,12}(?:\+[a-z0-9]{1,12}){0,5})?$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// pagination cursor: "<id>@<created_at>" — id disambiguates same-timestamp rows
const CURSOR_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}@\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/i;
// per-IP rate limit table (retrySec feeds the Retry-After header). health is
// its own generous bucket: the endpoint is cheap (limiter.state() is sync) but
// used to be the ONLY unmetered route — a zero-cost hammer for anyone.
const RATE_LIMITS = {
  write: { limit: 10, windowMs: 60 * 60 * 1000, retrySec: 3600 },
  delete: { limit: 20, windowMs: 60 * 60 * 1000, retrySec: 3600 },
  read: { limit: 300, windowMs: 10 * 60 * 1000, retrySec: 600 },
  health: { limit: 600, windowMs: 10 * 60 * 1000, retrySec: 600 },
};
// Trust X-Forwarded-* ONLY when explicitly enabled, and then only for as many
// proxy HOPS as actually sit in front of us. TRUST_PROXY is that hop count:
//   1 — one trusted reverse proxy (plain nginx). The limiter keys off the
//       RIGHTMOST XFF entry, i.e. the one OUR proxy appended: a client-forged
//       prefix ("X-Forwarded-For: 1.2.3.4" arriving as "1.2.3.4, <real>")
//       can no longer mint fresh buckets.
//   2 — two chained proxies (edge CDN + nginx, the deploy/nginx.conf shape):
//       the real client is second-from-right; everything left of the trusted
//       window was written by parties we don't trust.
// Unset/0 — socket address only; nothing a client sends is believed.
// SECURITY NOTE: an invalid TRUST_PROXY value now fails fast at boot instead
// of silently degrading to 0 — which was fail-safe (trust nothing) but hid
// the misconfiguration: a raised-but-typo'd hop count looked exactly like
// "no proxy trust", and XFF/XFP were quietly ignored in a deployment that
// depends on them for per-IP limiting behind nginx.
const TRUST_PROXY = Math.max(0, Math.floor(intEnv('TRUST_PROXY', 0, { min: 0 })));

// Hardened default headers on every response (callers may override via headers)
const SECURITY_HEADERS = {
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'referrer-policy': 'no-referrer',
  'cross-origin-opener-policy': 'same-origin',
  // blocks other origins from embedding our bytes (icons, OG PNGs, JSON) via
  // no-cors loads; zero cost — nothing here is designed for cross-site embedding
  'cross-origin-resource-policy': 'same-origin',
  'permissions-policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
  // NOTE: no Cross-Origin-Embedder-Policy on purpose. COEP would require every
  // subresource (fonts, icons, the versioned JS graph) to carry matching CORP
  // headers AND breaks any future cross-origin embed; this app gains nothing
  // from cross-origin isolation (no SharedArrayBuffer use), so the risk/benefit
  // is all downside.
  'content-security-policy': [
    "default-src 'self'",
    "script-src 'self'",
    // fonts are self-hosted (css/fonts.css + fonts/*.woff2) — no third-party
    // font origins left, which CN users could not reach anyway
    "style-src 'self' 'unsafe-inline'",
    "font-src 'self'",
    "img-src 'self' data: blob:",
    "connect-src 'self'",
    "worker-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join('; '),
};

// Strict-Transport-Security ONLY on responses that actually arrived over TLS:
// direct https (socket.encrypted) or X-Forwarded-Proto: https behind a proxy
// we explicitly trust. The old code attached it unconditionally, which sent
// HSTS over plain HTTP (spec-violating noise; browsers ignore it there anyway).
function hstsAllowed(req) {
  // strictly '1' (the .env.example documents 置 1 禁用): bare truthiness read
  // DISABLE_HSTS=0 — the template's own shipped value — as "disabled", so a
  // TLS deployment copied from the template silently lost HSTS. Every other
  // value, including '0' and '', leaves HSTS on.
  if (process.env.DISABLE_HSTS === '1') return false;
  if (req.socket && req.socket.encrypted) return true;
  if (TRUST_PROXY) {
    // rightmost proto: chained proxies append, so the entry added by OUR
    // nearest trusted proxy is the authoritative one (same trust window as
    // the XFF handling in ipOf) — parseXfpProto is the shared parser
    return parseXfpProto(req.headers['x-forwarded-proto']) === 'https';
  }
  return false;
}

function send(res, code, body, type, cache, headers) {
  // 204/304 and null bodies (static 304 path) must not carry a body — a naive
  // Buffer.from(String(null)) would emit content-length: 4 with "null"
  const noBody = body == null || code === 204 || code === 304;
  const buf = noBody ? null : (Buffer.isBuffer(body) ? body : Buffer.from(String(body)));
  const h = Object.assign({
    'content-type': type || 'application/json; charset=utf-8',
    'cache-control': cache || 'no-cache',
  }, noBody ? {} : { 'content-length': buf.length }, SECURITY_HEADERS, headers || {});
  // preload: eligible for inclusion in the browser preload lists (still
  // opt-in at hstsallow.org — the header merely makes the site QUALIFY);
  // DISABLE_HSTS keeps its kill switch
  if (res._hsts) h['strict-transport-security'] = 'max-age=31536000; includeSubDomains; preload';
  res.writeHead(code, h);
  if (noBody) res.end(); else res.end(buf);
}
const sendJSON = (res, code, obj, headers) =>
  send(res, code, JSON.stringify(obj), 'application/json; charset=utf-8', 'no-cache', headers);

// wall-clock cap on one body read: a slow-drip upload must not hold its
// buffered chunks (and the handler awaiting them) for minutes. requestTimeout
// backstops the whole request, but only indirectly and at a much larger
// default — this expires the read itself and kills the connection, since no
// reply can usefully reach a client that dribbles at this pace. Generous
// enough for a 512KB body on a slow mobile uplink. Tunable (READ_BODY_TIMEOUT_
// MS) so an operator can tighten it and the regression test can drive the
// timeout path deterministically; floor 500ms keeps a typo from disarming it.
const READ_BODY_TIMEOUT_MS = floorEnv('READ_BODY_TIMEOUT_MS', 60 * 1000, { min: 0 }, 500);
function readBody(req, limit = MAX_BODY) {
  return new Promise((resolve, reject) => {
    // a client that disconnects mid-body fires 'close' WITHOUT 'end' or
    // 'error' — without the settled guard the promise (and the request handler
    // awaiting it) would hang forever, pinning its buffered chunks
    let settled = false;
    const ok = b => { if (!settled) { settled = true; teardown(); resolve(b); } };
    const fail = e => { if (!settled) { settled = true; teardown(); reject(e); } };
    // AbortSignal.timeout(): a one-shot timer that does not keep the event
    // loop alive; the listener is removed on settle so a normal completion is
    // never followed by a stray destroy of a healthy keep-alive socket
    const bodyTimer = AbortSignal.timeout(READ_BODY_TIMEOUT_MS);
    const onBodyTimeout = () => {
      // typed code so the POST handler can tell a dead connection from a
      // genuinely malformed body (see its catch) — a bare Error mapped to
      // "invalid JSON" both mislabeled the failure and left it unlogged
      const e = new Error('request body timeout'); e.code = 'BODY_TIMEOUT';
      fail(e);
      req.destroy(); // the connection is dead to us — no reply can reach it
    };
    const teardown = () => bodyTimer.removeEventListener('abort', onBodyTimeout);
    bodyTimer.addEventListener('abort', onBodyTimeout, { once: true });
    // a declared-too-large Content-Length is rejected before buffering a single
    // byte; resume() keeps draining (and discarding) the upload so the socket
    // stays readable and the 413 reply actually reaches the client
    const declared = Number(req.headers['content-length']);
    if (Number.isFinite(declared) && declared > limit) {
      const e = new Error('payload too large'); e.code = 'PAYLOAD_TOO_LARGE';
      req.resume(); fail(e); return;
    }
    let len = 0; const chunks = [];
    req.on('data', c => {
      if (len > limit) return; // keep draining so the socket stays writable for the 413 reply
      len += c.length;
      if (len > limit) { const e = new Error('payload too large'); e.code = 'PAYLOAD_TOO_LARGE'; fail(e); return; }
      chunks.push(c);
    });
    req.on('end', () => ok(Buffer.concat(chunks)));
    req.on('error', fail);
    // typed code, same reason as BODY_TIMEOUT: the POST handler must tell a
    // vanished peer apart from a genuinely malformed body
    req.on('close', () => { const e = new Error('client aborted request'); e.code = 'CLIENT_ABORTED'; fail(e); }); // no-op after a normal 'end'
  });
}

// ---- per-IP rate limiting ----
// Rate limiting keys off the socket address unless TRUST_PROXY=N is set, in
// which case the client is taken from the X-Forwarded-For chain — counting N
// entries from the RIGHT (the hop window our own proxies appended); entries
// left of that window were written by the client and are untrusted.
// Counters live in Redis when REDIS_URL is set — shared across ALL cluster
// workers — and in a per-process Map otherwise (or while Redis is failing);
// the Redis round trip makes hit() async, which every call site awaits.
const limiter = createLimiter(process.env.REDIS_URL);
const rateLimit = (key, limit, windowMs) => limiter.hit(key, limit, windowMs);
function ipOf(req) {
  if (TRUST_PROXY > 0) {
    const xf = req.headers['x-forwarded-for'];
    if (xf) {
      const parts = String(xf).split(',');
      // A chain SHORTER than the trusted hop count means a layer was bypassed
      // (outer edge down, firewall opened, TRUST_PROXY raised early) — the
      // left-of-window entries are exactly the client-writable positions, so
      // the safe degenerate is the RIGHTMOST entry (the append by our nearest
      // proxy), never parts[0]: a forged prefix must not mint fresh buckets
      const i = parts.length - TRUST_PROXY;
      const v = parts[i >= 0 ? i : parts.length - 1].trim();
      if (v) return v;
    }
  }
  return req.socket.remoteAddress || '?';
}
function rateLimited(res, retrySec) {
  return sendJSON(res, 429, { error: 'rate limited' }, { 'retry-after': String(retrySec) });
}

// constant-time delete-token comparison (tokens are random UUIDs)
function tokenMatches(a, b) {
  const ab = Buffer.from(String(a)), bb = Buffer.from(String(b));
  return ab.length === bb.length && crypto.timingSafeEqual(ab, bb);
}

// ---- delete-token storage: hashed at rest ----
// del_token used to be stored verbatim, so the schema.sql "patterns public
// read" RLS policy handed every plaintext credential to anyone holding the
// anon key (PostgREST select=del_token) — and the public DELETE endpoint
// accepts exactly those tokens. The column now stores 'sha256:<hex>' and the
// hash of the provided token is compared, so a leaked anon key — or a full
// DB dump — yields no usable delete credential on any backend. Legacy
// plaintext rows (values without the 'sha256:' prefix) still delete with
// their original token as a TRANSITIONAL fallback: schema.sql's one-time
// backfill UPDATE rewrites them to the hashed form, after which that branch
// is dead code kept purely as defense in depth.
function hashDelToken(token) {
  return 'sha256:' + crypto.createHash('sha256').update(String(token), 'utf8').digest('hex');
}
function storedTokenMatches(stored, token) {
  if (!stored) return false;
  if (typeof stored === 'string' && stored.startsWith('sha256:')) return tokenMatches(stored, hashDelToken(token));
  return tokenMatches(stored, token); // legacy plaintext row
}

// run a DB op: supabase returns { error } instead of throwing, but a broken
// connection/abort does throw — normalize both into { error } and classify
// the failure so callers can reply the right status
function classifyDbError(e) {
  if (!e) return 500;
  // undici reports AbortSignal.timeout() expiry as TimeoutError (not AbortError)
  // and wraps socket failures in "TypeError: fetch failed" with the real errno
  // on e.cause — without these branches every DB outage collapsed into a 500
  // node-pg reports a server-side statement_timeout cancellation as SQLSTATE
  // 57014 (query_canceled) — same outcome as the fetch abort, so 504 too
  if (e.name === 'AbortError' || e.name === 'TimeoutError' || e.code === 'ETIMEDOUT' || e.code === '57014') return 504; // gateway timeout
  const c = e.cause && e.cause.code;
  if (e.code === 'ECONNREFUSED' || e.code === 'ENOTFOUND' || e.code === 'EAI_AGAIN'
    || c === 'ECONNREFUSED' || c === 'ENOTFOUND' || c === 'EAI_AGAIN') return 503; // unreachable
  return 500;
}
async function dbSafe(op) {
  try {
    const r = await op();
    return (r && r.error) ? { error: r.error } : r;
  } catch (e) {
    return { error: e };
  }
}
function dbFail(res, e) {
  console.error('API error:', e && (e.message || e));
  return sendJSON(res, classifyDbError(e), { error: 'database error', code: 'db-error' });
}
// guard for endpoints that need the DB; replies 503 when cloud storage is off.
// Two distinct 503 codes: 'db-disabled' (no backend configured at all) vs
// 'db-backoff' (a backend IS configured but client creation failed and db.js
// is inside its retry window — check the deployment/node_modules, not the env)
function requireDb(res) {
  if (!isReady()) {
    const backoffMs = dbBackoffRemainMs();
    if (backoffMs > 0) {
      sendJSON(res, 503, { error: 'database unavailable', code: 'db-backoff', retryAfterSec: Math.ceil(backoffMs / 1000) });
      return null;
    }
    sendJSON(res, 503, { error: 'database unavailable', code: 'db-disabled' });
    return null;
  }
  return getDb();
}

// default palette context (mirrors the client: brand 'mard', tier 96, no specials)
const DEFAULTS = { brand: 'mard', tier: 96, maxColors: 0 };

// ---- Early Hints (103) + Link preload headers on HTML responses ----
// The shell's <head> already carries the modulepreload block and the versioned
// entry <script>; Link headers surface the same two critical resources one
// layer earlier: (a) browsers preload from Link on the final response, (b)
// Early-Hints-capable edges (ESA/Cloudflare style) replay cached Link
// headers as 103 BEFORE contacting the origin, and (c) the origin itself
// emits 103 on the share-page path (see serveShellWithOG), overlapping the
// per-pattern og:title lookup — tens of ms on the network-DB backends.
function htmlHints(html) {
  const js = /src="(js\/app\.js\?v=[a-f0-9]{8})"/.exec(html);
  const css = /href="(css\/style\.css\?v=[a-f0-9]{8})"/.exec(html);
  const parts = [];
  if (js) parts.push('</' + js[1] + '>; rel=modulepreload');
  if (css) parts.push('</' + css[1] + '>; rel=preload; as=style');
  return parts.length ? parts : null; // array: writeEarlyHints wants links individually
}

// ONE stat-validated shell cache (mtime+size guard, single shared entry): the
// raw buffer (readShell, async — share/SPA path) AND the Link hints derived
// from the same uncompressed bytes (shellHints, sync — static send wrapper,
// which only ever sees already-compressed bodies). It used to be two separate
// caches with their own mtime/size stamps plus lib/static.js's fallback copy;
// now any read refreshes both views together and can never serve hints from a
// different shell version than the bytes. ?v= refs change only on deploy, so
// the stat check keeps re-reads off the hot path.
let SHELL_CACHE = null; // { mtimeMs, size, buf, hints, header }
function buildShellCache(buf, st) {
  const arr = htmlHints(buf);
  return { mtimeMs: st.mtimeMs, size: st.size, buf, hints: arr, header: arr ? arr.join(', ') : null };
}
function shellHints() {
  // ONE fd for stat AND read (lib/static.js:131-145 fixed this same class):
  // separate statSync/readFileSync handles could straddle a deploy swap and
  // pair one file's mtime/size stamp with another file's bytes. fstatSync
  // cannot lie about the bytes readFileSync(fd) returns from the same open.
  let fd = -1;
  try {
    fd = fs.openSync(SHELL_PATH, 'r');
    const st = fs.fstatSync(fd);
    if (SHELL_CACHE && SHELL_CACHE.mtimeMs === st.mtimeMs && SHELL_CACHE.size === st.size) return SHELL_CACHE;
    SHELL_CACHE = buildShellCache(fs.readFileSync(fd), st);
  } catch {
    return null; // stat/read failure: no hints — the response itself is unaffected
  } finally {
    if (fd !== -1) try { fs.closeSync(fd); } catch { /* already gone */ }
  }
  return SHELL_CACHE;
}

// static files: shared implementation (lib/static.js) with security headers attached
function serveStaticApp(req, res, urlPath, query) {
  serveStatic(req, res, urlPath, PUBLIC_DIR, {
    // immutable year-long caching is only for true content-addressed refs
    // (?v=<sha256-8>, what tools/bump-version.js writes): an empty or junk
    // value passing a bare has('v') would pin a stale module for a year — the
    // exact mixed-version deploy hazard the version-single-source invariant
    // exists to prevent
    versioned: !!(query && /^[a-f0-9]{8}$/.test(query.get('v') || '')),
    send: (res2, code, type, cache, body, extra) => {
      // the HTML shell rides with its critical-resource hints (from the
      // stat-validated cache — `body` here may already be gzip/brotli bytes)
      if (code === 200 && type.startsWith('text/html')) {
        const sh = shellHints();
        if (sh && sh.header) extra = Object.assign({ link: sh.header }, extra);
      }
      send(res2, code, body, type, cache, extra);
    },
  });
}

// ---- GET /api/patterns/:id response caching (L0 edge + L1 in-process) ----
// A pattern row never changes after insert, so the response body is frozen
// bytes for the id's lifetime — cache it at every layer:
// - L0: browsers/CDNs keep the response for a year (immutable): repeat visits
//   never revalidate, zero origin traffic
// - L1: this process caches the pre-serialized body (the OG-image LRU
//   precedent): a hit sends the Buffer directly, skipping the DB query and
//   the parse/stringify round trip entirely
// Entries drop when the pattern is DELETEd. Cluster workers each keep their
// own L1 (like the OG LRU), so a sibling worker may serve its copy until LRU
// churn retires it; CDN copies can outlive the row — that permanence is the
// documented immutable tradeoff, and DELETE stays token-gated. DELETE is
// therefore NOT a recall: this process stops serving the pattern immediately,
// but sibling-worker and CDN/edge copies have no purge path and can keep
// serving it for an unbounded time.
const IMMUTABLE_CC = 'public, max-age=31536000, immutable';
const PAT_CACHE = new Map(); // id -> {raw, enc, name} (LRU, byte-budgeted; name feeds the og:title fast path)
// budgets sized for a 4G box with the DB in-process: entry count binds for
// small patterns, bytes for v2 max-size grids (~350KB raw each); hit/miss is
// observable via /api/health `cache` — tune there, with data, if it ever binds
const PAT_CACHE_MAX = 256;                // entries
const PAT_CACHE_BYTES = 96 * 1024 * 1024; // total cached payload bytes (raw + memoized variants)
let patCacheBytes = 0;
const patStats = { hits: 0, misses: 0 }; // per-process; /api/health reports them
function patCacheGet(id) {
  if (!PAT_CACHE.has(id)) return null;
  const entry = PAT_CACHE.get(id);
  PAT_CACHE.delete(id); PAT_CACHE.set(id, entry); // refresh LRU position
  return entry;
}
// an entry's resident bytes: the raw buffer plus every compressed variant
// that has LANDED (in-flight compressions join the budget on resolution —
// see patVariant). Without this the ~3x expansion from gzip/br/zstd variants
// sat outside the budget and the 96MB cap silently meant ~290MB resident.
function entryBytes(entry) { return entry.raw.length + (entry.variantBytes || 0); }
function patEvict() {
  // evict oldest until inside both budgets; the newest entry always survives
  // (same cache-unconditionally stance as the OG LRU). Variants count like
  // raw — they are resident buffers on the same entry.
  while (PAT_CACHE.size > 1 && (PAT_CACHE.size > PAT_CACHE_MAX || patCacheBytes > PAT_CACHE_BYTES)) {
    const oldest = PAT_CACHE.keys().next().value;
    patCacheBytes -= entryBytes(PAT_CACHE.get(oldest));
    PAT_CACHE.delete(oldest);
  }
}
function patCacheSet(id, entry) {
  if (PAT_CACHE.has(id)) { patCacheBytes -= entryBytes(PAT_CACHE.get(id)); PAT_CACHE.delete(id); }
  PAT_CACHE.set(id, entry); patCacheBytes += entry.raw.length;
  patEvict();
}
function patCacheDel(id) {
  if (!PAT_CACHE.has(id)) return;
  patCacheBytes -= entryBytes(PAT_CACHE.get(id));
  PAT_CACHE.delete(id);
}
// variant residency for /api/health: bytes memoized across live entries (the
// slice of patCacheBytes that is compressed variants, observable for tuning)
function patVariantBytes() {
  let n = 0;
  for (const e of PAT_CACHE.values()) n += e.variantBytes || 0;
  return n;
}

// ---- delete tombstones: same-process GET/DELETE TOCTOU guard ----
// A GET miss whose db select is in flight while a DELETE commits would, once
// the select resolves, re-implant the dead row via patCacheSet — patCacheDel
// had nothing to remove at DELETE time (the cache was still a miss). A
// short-lived tombstone closes that window: patCacheSet (and ogCacheSet)
// refuse tombstoned ids, so the stale GET answers its already-fetched bytes
// once but never re-caches them. Bounded without a timer: constant TTL makes
// insertion order == expiry order, so the front of the Map is swept lazily;
// the entry cap bounds a delete burst. A re-inserted id becomes cacheable
// again when its tombstone lapses (POST also clears its id explicitly).
const PAT_TOMB_TTL_MS = 60 * 1000;
const PAT_TOMB_MAX = 1024;
const PAT_TOMB = new Map(); // id -> expiry ms
function patTombstone(id) {
  const now = Date.now();
  while (PAT_TOMB.size && PAT_TOMB.values().next().value <= now) {
    PAT_TOMB.delete(PAT_TOMB.keys().next().value);
  }
  PAT_TOMB.set(id, now + PAT_TOMB_TTL_MS);
  if (PAT_TOMB.size > PAT_TOMB_MAX) PAT_TOMB.delete(PAT_TOMB.keys().next().value);
}
function patTombstoned(id) {
  const t = PAT_TOMB.get(id);
  if (t === undefined) return false;
  if (t <= Date.now()) { PAT_TOMB.delete(id); return false; }
  return true;
}

// ---- API payload compression (lossless — the wire is what's left) ----
// Static assets already negotiate gzip/brotli (lib/static.js); API JSON did
// not, and pattern payloads (~100KB+ of base64) compress 28-58%. Decoding is
// bit-exact — image quality and response semantics are untouched by design.
// Negotiation mirrors static.js: br preferred over gzip, identity otherwise.
const zlib = require('node:zlib');
const { promisify } = require('node:util');
const gzipP = promisify(zlib.gzip);
const brotliP = promisify(zlib.brotliCompress);
// zstd: the newest standardized content encoding (every 2024+ browser sends
// `Accept-Encoding: zstd`). Measured honestly: its RATIO on our payloads is
// identical to brotli-5 (same entropy floor — kept on record), so the win is
// compress CPU (3-6x, compounds on the per-request list path) plus a faster
// client decode. Feature-detected: Node < 23.8 keeps serving br/gzip unchanged
// (same version note as lib/static.js — zstd landed in 23.8 and backports vary).
const zstdP = typeof zlib.zstdCompress === 'function' ? promisify(zlib.zstdCompress) : null;
// single source shared with lib/static.js (imported at the top): below this
// the framing overhead isn't worth compressing
const API_MIN_COMPRESS = MIN_COMPRESS;
// frozen = L1 variants, computed once per pattern per worker -> deeper settings;
// live = the mutable gallery list, recompressed per request -> fastest settings
const ENC_FROZEN = {
  gzip: { level: 6 },
  br: { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 5 } },
  zstd: { level: 13 },
};
const ENC_LIVE = {
  gzip: { level: 1 },
  br: { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 1 } },
  zstd: { level: 3 },
};
function pickEncoding(req) {
  // shared with lib/static.js: q-value aware (`zstd;q=0` is a REFUSAL, not a
  // preference — the old substring match served exactly what the client
  // disabled), wildcard-aware, newest first
  return pickEnc(req.headers['accept-encoding']);
}
function compressWith(enc, buf, levels) {
  if (enc === 'zstd') return zstdP(buf, levels.zstd);
  if (enc === 'br') return brotliP(buf, levels.br);
  return gzipP(buf, levels.gzip);
}
// L1 encoding variants, memoized per entry. The PROMISE is cached (never the
// resolved Buffer — lib/static.js's ENC_CACHE lesson), so burst callers share
// one in-flight compression; a failure drops the slot and the next request
// retries (or falls back to identity in sendEntry). A LANDED variant joins
// patCacheBytes (and re-runs the eviction check) — but only when this entry
// is still the live one under the id: a resolution racing an eviction or a
// re-insert accounts to nothing, since its bytes died with the old entry.
function patVariant(id, entry, enc) {
  if (!entry.enc[enc]) {
    entry.enc[enc] = compressWith(enc, entry.raw, ENC_FROZEN)
      .then(buf => {
        if (PAT_CACHE.get(id) === entry) {
          entry.variantBytes = (entry.variantBytes || 0) + buf.length;
          patCacheBytes += buf.length;
          patEvict();
        }
        return buf;
      })
      .catch(e => { entry.enc[enc] = null; throw e; });
  }
  return entry.enc[enc];
}
// send a frozen pattern entry with the negotiated encoding. Vary rides on
// every variant (identity included): the response DOES vary by
// Accept-Encoding, and a shared cache must key on it — especially with the
// immutable L0 header inviting CDNs to store variants.
async function sendEntry(req, res, id, entry, headers) {
  let body = entry.raw;
  const h = Object.assign({ vary: 'Accept-Encoding' }, headers);
  const enc = pickEncoding(req);
  if (enc && entry.raw.length >= API_MIN_COMPRESS) {
    try { body = await patVariant(id, entry, enc); h['content-encoding'] = enc; }
    catch { body = entry.raw; delete h['content-encoding']; } // zlib broken ≠ request broken: identity
  }
  return send(res, 200, body, 'application/json; charset=utf-8', IMMUTABLE_CC, h);
}
// ---- gallery list micro-cache ----
// The list recompresses ~100KB+ of thumbs on EVERY request (fastest levels,
// but still CPU) and answers no-cache, so a crawler re-walking the same pages
// pays full price each time. A tiny TTL response cache absorbs exactly that
// repeated-(cursor, encoding) traffic: key is cursor + negotiated encoding,
// value the FINAL wire bytes, TTL short enough that the no-cache semantics
// stay honest for humans (5s), entry cap hard-bounds memory. POST/DELETE
// invalidate wholesale — the list shape changed. X-List-Cache marks replays.
const LIST_CACHE_TTL_MS = 5 * 1000;
const LIST_CACHE_MAX = 32;
// Byte budget, same discipline as PAT/OG: the entry cap alone let an adversary
// seed max-size thumbs via POST (100k chars × 60 rows/page ≈ 6MB wire) and pin
// ~32 of those pages with cursor replays — ~192MB resident per worker. The
// budget evicts oldest-first regardless of entry count.
const LIST_CACHE_BYTES = 16 * 1024 * 1024;
let listCacheBytes = 0;
const LIST_CACHE = new Map(); // `cursor|enc` -> { at, buf, enc }
function listKeyOf(req, cursor) {
  return (cursor || '') + '|' + (pickEncoding(req) || 'identity');
}
function listCacheGet(key) {
  const e = LIST_CACHE.get(key);
  if (!e) return null;
  if (Date.now() - e.at > LIST_CACHE_TTL_MS) { listCacheBytes -= e.buf.length; LIST_CACHE.delete(key); return null; }
  return e;
}
function listCacheSet(key, buf, enc) {
  const now = Date.now();
  for (const [k, e] of LIST_CACHE) if (now - e.at > LIST_CACHE_TTL_MS) { listCacheBytes -= e.buf.length; LIST_CACHE.delete(k); }
  if (LIST_CACHE.has(key)) { listCacheBytes -= LIST_CACHE.get(key).buf.length; LIST_CACHE.delete(key); }
  LIST_CACHE.set(key, { at: now, buf, enc }); // (re-)insert at the MRU end
  listCacheBytes += buf.length;
  while (LIST_CACHE.size > 1 && (LIST_CACHE.size > LIST_CACHE_MAX || listCacheBytes > LIST_CACHE_BYTES)) {
    const oldest = LIST_CACHE.keys().next().value;
    listCacheBytes -= LIST_CACHE.get(oldest).buf.length;
    LIST_CACHE.delete(oldest);
  }
}
function sendListHit(res, hit) {
  const h = { vary: 'Accept-Encoding', 'x-list-cache': 'hit' };
  if (hit.enc) h['content-encoding'] = hit.enc;
  return send(res, 200, hit.buf, 'application/json; charset=utf-8', 'no-cache', h);
}
// wholesale invalidation (POST/DELETE changed the list shape). MUST reset
// listCacheBytes too: a bare LIST_CACHE.clear() used to leave the byte
// accounting resident as a ghost — after one write the eviction loop then
// trimmed every later cache back down to a single entry forever (the budget
// believed it still held the pre-clear bytes; the entries were gone)
function listCacheClear() {
  LIST_CACHE.clear();
  listCacheBytes = 0;
}
async function sendList(req, res, key, enc, buf) {
  let body = buf; let wireEnc = null;
  if (enc && buf.length >= API_MIN_COMPRESS) {
    try { body = await compressWith(enc, buf, ENC_LIVE); wireEnc = enc; }
    catch { body = buf; wireEnc = null; } // identity fallback (not cached under a bogus enc)
  }
  listCacheSet(key, body, wireEnc);
  const h = { vary: 'Accept-Encoding' };
  if (wireEnc) h['content-encoding'] = wireEnc;
  return send(res, 200, body, 'application/json; charset=utf-8', 'no-cache', h);
}

// ---- API ----
async function apiPatterns(req, res, method, idSeg, ip, query) {
  // Validate request shape BEFORE checking DB — reject malformed input regardless.
  if (method === 'POST') {
    // Content-Type must be application/json (parameters like `; charset=utf-8`
    // tolerated). Not pedantry: without the gate any Content-Type was parsed,
    // which let a hostile page cross-site write via fetch(no-cors) + text/plain
    // bodies riding the visitor's IP. DELETE needs a custom header and was
    // never affected; POST now rejects before buffering anything.
    // Checked BEFORE the write quota (same ordering discipline as the 405/read
    // gates further down): a no-cors cross-site POST with a bogus Content-Type
    // is a zero-cost stateless 400 here — letting it reach rateLimit would let
    // any hostile page burn all 10 hourly tokens on the victim's IP and lock
    // their real saves out for the whole window.
    const ct = String(req.headers['content-type'] || '').trim().toLowerCase();
    if (!/^application\/json(;|$)/.test(ct)) {
      return sendJSON(res, 400, { error: 'content-type must be application/json' });
    }
    if (!(await rateLimit('w:' + ip, RATE_LIMITS.write.limit, RATE_LIMITS.write.windowMs))) return rateLimited(res, RATE_LIMITS.write.retrySec);
    let body;
    try { body = JSON.parse((await readBody(req)).toString()); }
    catch (e) {
      if (e && e.code === 'PAYLOAD_TOO_LARGE') return sendJSON(res, 413, { error: 'payload too large' });
      // A read that died on timeout/abort/transport error is NOT "invalid
      // JSON": only JSON.parse throws SyntaxError, so anything else here is a
      // connection-class failure whose socket is already gone (readBody
      // destroyed it on BODY_TIMEOUT; the peer closed it on CLIENT_ABORTED) —
      // a 400 could never reach the client and only mislabeled the failure,
      // silently (nothing was logged). One diagnostic line each, no reply.
      if (!(e instanceof SyntaxError)) {
        console.warn(`POST /api/patterns: ${e && e.code ? e.code : 'read error'} from ${ip}: ${e && e.message}`);
        return;
      }
      return sendJSON(res, 400, { error: 'invalid JSON' });
    }
    // JSON may be valid but not an object (null / number / string) — reject as 400
    if (typeof body !== 'object' || body === null || Array.isArray(body)) {
      return sendJSON(res, 400, { error: 'invalid JSON' });
    }
    const gw = Number(body.gridW), gh = Number(body.gridH);
    if (!body.data || !Number.isInteger(gw) || !Number.isInteger(gh) || gw < 1 || gh < 1 || gw > 256 || gh > 256) {
      return sendJSON(res, 400, { error: 'invalid grid dimensions' });
    }
    // payload length is already bounded by MAX_BODY in readBody; validPatternData
    // rejects any data that cannot match the declared grid size
    if (!validPatternData(body.data, gw * gh)) {
      return sendJSON(res, 400, { error: 'invalid pattern data' });
    }
    // thumbs ride along on every gallery list item (60/page) — require the
    // data-URL image form and cap the size so one list page can't be bloated
    const thumb = body.thumb;
    if (thumb != null && (typeof thumb !== 'string' || !thumb.startsWith('data:image/') || thumb.length > 100000)) {
      return sendJSON(res, 400, { error: 'invalid thumb' });
    }
    // palette is echoed back verbatim by GET /:id — cap entry count and
    // serialized size so one row can't bloat every subsequent load
    const palette = body.palette;
    let paletteOk = palette == null;
    if (!paletteOk) {
      try {
        const ps = JSON.stringify(palette);
        paletteOk = Array.isArray(palette) && palette.length <= 1024 && ps.length <= 65536;
      } catch { paletteOk = false; }
    }
    if (!paletteOk) return sendJSON(res, 400, { error: 'invalid palette' });
    const db = requireDb(res);
    if (!db) return;
    const tier = Number(body.tier);
    const mc = Number(body.maxColors);
      // del_token is the owner credential for DELETE (returned to the creator,
      // never exposed in list/GET responses). Only the hash is stored — see
      // storedTokenMatches above for why the plaintext never touches the DB
      const delToken = crypto.randomUUID();
      const row = {
        // codepoint-safe truncation: .slice(0, 80) cuts by UTF-16 code units
        // and can split a surrogate pair, storing an unpaired surrogate
        // (JSON-legal, semantically broken). Spread iterates code points.
        name: [...(typeof body.name === 'string' ? body.name : '')].slice(0, 80).join('') || '未命名图纸',
        grid_w: gw, grid_h: gh,
        mode: ['perfect','medium','basic'].includes(body.mode) ? body.mode : 'perfect',
        // palette context — REQUIRED to decode indices correctly on load
        brand: (typeof body.brand === 'string' && BRAND_RE.test(body.brand)) ? body.brand : DEFAULTS.brand,
        tier: (Number.isInteger(tier) && tier >= 1 && tier <= 1024) ? tier : DEFAULTS.tier,
        nospec: body.nospec === false ? false : true,
        max_colors: (Number.isInteger(mc) && mc >= 0 && mc <= 1024) ? mc : DEFAULTS.maxColors,
        data: body.data, palette: palette || null, thumb: thumb || null,
        del_token: hashDelToken(delToken),
      };
      const r = await dbSafe(() => db.from('patterns').insert(row).select('id, created_at').single());
      if (r.error) return dbFail(res, r.error);
      // a (re-)inserted id is cacheable again — clear any tombstone it carries
      // (API ids are fresh UUIDs today; this covers explicit-id re-inserts)
      PAT_TOMB.delete(r.data.id);
      listCacheClear(); // the list gained a row: cached pages are stale
      return sendJSON(res, 201, { id: r.data.id, createdAt: r.data.created_at, delToken });
  }
  if (method === 'DELETE' && idSeg) {
    // id format BEFORE the delete quota (same ordering discipline as POST's
    // Content-Type gate above): the check is stateless and free while rateLimit
    // is metered per-IP — checking after the limiter let a hostile page burn
    // the visitor's hourly delete tokens with garbage-id requests that never
    // touch the database
    if (!UUID_RE.test(idSeg)) return sendJSON(res, 400, { error: 'invalid id' });
    if (!(await rateLimit('d:' + ip, RATE_LIMITS.delete.limit, RATE_LIMITS.delete.windowMs))) return rateLimited(res, RATE_LIMITS.delete.retrySec);
    idSeg = idSeg.toLowerCase(); // canonical form for eq()/cache keys (see GET)
    // deletion requires the creator's token — a share link alone is not enough
    const token = String(req.headers['x-delete-token'] || '').trim();
    if (!token) return sendJSON(res, 401, { error: 'missing delete token' });
    const db = requireDb(res);
    if (!db) return;
    const r = await dbSafe(() => db.from('patterns').select('del_token').eq('id', idSeg).maybeSingle());
    if (r.error) return dbFail(res, r.error);
    if (!r.data) return sendJSON(res, 404, { error: 'not found' });
    // hashed-at-rest compare (legacy plaintext rows fall back to a direct
    // constant-time compare — see storedTokenMatches)
    if (!storedTokenMatches(r.data.del_token, token)) return sendJSON(res, 403, { error: 'forbidden' });
    // the removal itself runs on the service-role client: anon no longer holds
    // DELETE privileges (see schema.sql), so a leaked anon key cannot mass-drop
    // rows even though the app-level token gate was bypassed
    const svc = getSvcDb();
    if (!svc) {
      // getSvcDb() is null either because the Supabase service key is missing
      // or because local/sqlite getDb() hit its closed/backoff window — the
      // same 503 must not tell a local deploy to configure Supabase
      const mode = dbMode();
      const err = mode === 'local' || mode === 'sqlite'
        ? 'delete unavailable — local backend busy, retry shortly'
        : 'delete unavailable — set SUPABASE_SERVICE_KEY';
      return sendJSON(res, 503, { error: err, code: 'svc-disabled' });
    }
    const d = await dbSafe(() => svc.from('patterns').delete().eq('id', idSeg));
    if (d.error) return dbFail(res, d.error);
    // the id's frozen bytes (response L1 + OG PNG) are dead — drop them so
    // this process stops serving the deleted pattern immediately, and tomb-
    // stone the id so a GET whose select is still in flight cannot re-implant
    // the dead row after this point (TOCTOU: the cache was a miss at DELETE
    // time, so patCacheDel above had nothing to remove for that GET)
    patCacheDel(idSeg);
    ogCacheDel(idSeg);
    patTombstone(idSeg);
    listCacheClear(); // the list lost a row: cached pages are stale
    return sendJSON(res, 200, { ok: true });
  }
  // unsupported methods get a deterministic 405 before consuming read quota —
  // otherwise junk PUT traffic could starve the same IP's legitimate reads
  if (method !== 'GET') return sendJSON(res, 405, { error: 'method not allowed' }, { allow: 'GET, POST, DELETE' });
  // same cheap-gate-first discipline for reads (see DELETE above): a malformed
  // id 400s for free instead of burning the IP's read quota — the old ordering
  // let any hostile page lock a visitor's real GETs out with zero-cost
  // garbage-id requests. The check also still precedes the DB, so a bad id
  // never surfaces as a PostgREST 22P2 error (500).
  if (idSeg && !UUID_RE.test(idSeg)) return sendJSON(res, 400, { error: 'invalid id' });
  if (!(await rateLimit('r:' + ip, RATE_LIMITS.read.limit, RATE_LIMITS.read.windowMs))) return rateLimited(res, RATE_LIMITS.read.retrySec);
  if (idSeg) {
    // canonical lowercase: Postgres' uuid type is case-insensitive but SQLite
    // compares TEXT byte-wise — normalizing keeps every backend (and the L1
    // cache key) answering identically for upper/lowercase ids
    idSeg = idSeg.toLowerCase();
    // L1 hit: frozen response bytes, no DB round trip at all. X-Cache says
    // which layer answered (CDN convention) so hit rate is observable.
    const hit = patCacheGet(idSeg);
    if (hit) { patStats.hits++; return sendEntry(req, res, idSeg, hit, { 'x-cache': 'HIT' }); }
    patStats.misses++;
    const db = requireDb(res);
    if (!db) return;
    const r = await dbSafe(() => db.from('patterns')
      .select('id,name,grid_w,grid_h,mode,brand,tier,nospec,max_colors,data,palette,thumb,created_at')
      .eq('id', idSeg).maybeSingle());
    if (r.error) return dbFail(res, r.error);
    if (!r.data) return sendJSON(res, 404, { error: 'not found' });
    // serialize once and freeze: the L1 entry and every cold-path response
    // are byte-identical, and L0 lets browsers/CDNs keep them for a year
    const entry = { raw: Buffer.from(JSON.stringify({
      id: r.data.id, name: r.data.name, gridW: r.data.grid_w, gridH: r.data.grid_h,
      mode: r.data.mode,
      brand: r.data.brand || DEFAULTS.brand, tier: r.data.tier || DEFAULTS.tier,
      nospec: r.data.nospec !== false, maxColors: r.data.max_colors || DEFAULTS.maxColors,
      data: r.data.data, palette: r.data.palette, thumb: r.data.thumb,
      createdAt: r.data.created_at,
    })), enc: {}, name: r.data.name };
    // name: the og:title fast path in serveShellWithOG reads it DB-free — rows
    // are immutable, so the cached title is authoritative for this id (the
    // ~80-char string rides outside patCacheBytes by design: noise next to raw)
    // tombstoned (deleted while this GET's select was in flight): serve the
    // fetched bytes once but never re-implant them into L1
    if (!patTombstoned(idSeg)) patCacheSet(idSeg, entry);
    return sendEntry(req, res, idSeg, entry, { 'x-cache': 'MISS' });
  }
  // list with (created_at, id) composite cursor — no skipped/duplicated rows
  // when several patterns share the same timestamp
  const LIMIT = 60;
  const cursor = query ? query.get('cursor') : null;
  let orFilter = null;
  if (cursor) {
    if (!CURSOR_RE.test(cursor)) return sendJSON(res, 400, { error: 'invalid cursor' });
    const [cidRaw, cts] = cursor.split('@');
    // canonical lowercase id half (same reason as GET /:id: SQLite TEXT is
    // byte-wise, and an upper-cased cursor must page the same rows)
    const cid = cidRaw.toLowerCase();
    // the regex allows syntactically-valid but non-existent times ("+99:99") —
    // those must 400 instead of turning into a PostgREST 500
    if (Number.isNaN(Date.parse(cts))) return sendJSON(res, 400, { error: 'invalid cursor' });
    orFilter = `created_at.lt.${cts},and(created_at.eq.${cts},id.lt.${cid})`;
  }
  // micro-cache lookup AFTER cursor validation (a malformed cursor must 400,
  // never replay) and BEFORE the DB: repeated (cursor, encoding) traffic —
  // crawler re-walks — skips the query AND the recompression entirely
  const listEnc = pickEncoding(req);
  const listKey = listKeyOf(req, cursor);
  const listHit = listCacheGet(listKey);
  if (listHit) return sendListHit(res, listHit);
  const db = requireDb(res);
  if (!db) return;
  let q = db.from('patterns')
    .select('id,name,grid_w,grid_h,mode,thumb,created_at')
    .order('created_at', { ascending: false })
    .order('id', { ascending: false })
    .limit(LIMIT + 1); // fetch one extra row to detect "has more"
  if (orFilter) q = q.or(orFilter);
  const r = await dbSafe(() => q);
  if (r.error) return dbFail(res, r.error);
  const page = r.data || [];
  const hasMore = page.length > LIMIT;
  const items = hasMore ? page.slice(0, LIMIT) : page;
  const last = items[items.length - 1];
  const next = hasMore && last ? `${last.id}@${last.created_at}` : null;
  // thumbs dominate the wire (60 data-URLs/page) — losslessly compressed,
  // no-cache (the list is mutable: posts prepend, deletes edit mid-page; the
  // 5s micro-cache rides on top and is invalidated by every POST/DELETE)
  return sendList(req, res, listKey, listEnc, Buffer.from(JSON.stringify({ patterns: items, next })));
}

// ---- OG preview image: /api/og/<uuid>.png ----
// Social crawlers fetch this from og:image; the pattern is immutable so the
// response caches hard. Rendered server-side with zero dependencies (lib/).
// Renders are LRU-cached per pattern id: the PNG never changes, and repeat
// crawler hits used to re-run a ~2.3MB render + sync deflate every time.
const OG_PATH_RE = /^\/api\/og\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.png$/i;
// renders are LRU-cached per pattern id under BOTH an entry count and a byte
// budget: a 1200x630 PNG of a dense grid runs into hundreds of KB, and the
// entry cap alone let a crawler walk 64 distinct ids into tens of MB of
// resident buffers. Same budget discipline as PAT_CACHE below; observable in
// /api/health alongside the response-cache stats.
const OG_CACHE = new Map(); // id -> PNG Buffer (LRU, byte-budgeted)
const OG_CACHE_MAX = 64;
const OG_CACHE_BYTES = 8 * 1024 * 1024;
let ogCacheBytes = 0;
function ogCacheDel(id) {
  const b = OG_CACHE.get(id);
  if (b) { ogCacheBytes -= b.length; OG_CACHE.delete(id); }
}
function ogCacheSet(id, png) {
  if (OG_CACHE.has(id)) ogCacheDel(id);
  OG_CACHE.set(id, png); ogCacheBytes += png.length;
  // evict oldest until inside both budgets; the newest entry always survives
  while (OG_CACHE.size > 1 && (OG_CACHE.size > OG_CACHE_MAX || ogCacheBytes > OG_CACHE_BYTES)) {
    ogCacheDel(OG_CACHE.keys().next().value);
  }
}
// ---- OG render scheduling: inflight dedup + concurrency cap ----
// Rendering runs on worker_threads (lib/ogpool.js — ogimage.js's ~756k-pixel
// loop + sync deflate no longer block the event loop), so concurrent renders
// cost threads, not responsiveness. Two guards stay at the call site: (a)
// concurrent requests for the SAME id join one in-flight render — a burst of
// crawler hits on a fresh share link renders once; (b) at most
// OG_RENDER_CONCURRENCY renders run at a time (the pool size — excess
// callers queue inside the pool and flow to the next idle thread).
const OG_RENDER_CONCURRENCY = 2;
const ogPool = createOgPool({ size: OG_RENDER_CONCURRENCY });
const OG_INFLIGHT = new Map(); // id -> Promise<Buffer|null>
let ogRenderActive = 0;
const ogRenderQueue = [];
function ogRender(id, row) {
  const existing = OG_INFLIGHT.get(id);
  if (existing) return existing;
  const p = (async () => {
    if (ogRenderActive >= OG_RENDER_CONCURRENCY) await new Promise(r => ogRenderQueue.push(r));
    ogRenderActive++;
    try {
      let png = null;
      // rejects carry render-level throws AND pool-infrastructure failures
      // (worker crash, pool stopped) — both log and answer 404 below
      try { png = await ogPool.render(row); } catch (e) { console.error('OG render error:', e && e.message); }
      // same TOCTOU guard as the response L1: a DELETE that committed while
      // this render's select was in flight must not get the PNG re-cached
      if (png && !patTombstoned(id)) ogCacheSet(id, png);
      return png;
    } finally {
      ogRenderActive--;
      const next = ogRenderQueue.shift();
      if (next) next(); // hand the slot straight to the next waiter
    }
  })();
  OG_INFLIGHT.set(id, p);
  p.finally(() => { if (OG_INFLIGHT.get(id) === p) OG_INFLIGHT.delete(id); }).catch(() => {});
  return p;
}
async function apiOgImage(req, res, pathname, ip) {
  if (req.method !== 'GET') return sendJSON(res, 405, { error: 'method not allowed' }, { allow: 'GET' });
  const m = pathname.match(OG_PATH_RE);
  if (!m) return sendJSON(res, 400, { error: 'invalid id' });
  m[1] = m[1].toLowerCase(); // canonical cache/eq() key (SQLite TEXT is case-sensitive)
  if (!(await rateLimit('r:' + ip, RATE_LIMITS.read.limit, RATE_LIMITS.read.windowMs))) return rateLimited(res, RATE_LIMITS.read.retrySec);
  // L1 BEFORE requireDb — same ordering discipline as the pattern L1 above:
  // cached bytes are answerable while the DB sits in its 30s retry backoff,
  // and the hit costs no read-quota DB round trip. requireDb() also consumes
  // nothing on the hit path now (it used to 503 an in-cache PNG during
  // backoff, and that 503 was unmetered noise for a frozen-bytes answer).
  if (OG_CACHE.has(m[1])) {
    const hit = OG_CACHE.get(m[1]);
    OG_CACHE.delete(m[1]); OG_CACHE.set(m[1], hit); // refresh LRU position (bytes unchanged)
    return send(res, 200, hit, 'image/png', 'public, max-age=604800, immutable');
  }
  const db = requireDb(res);
  if (!db) return;
  const r = await dbSafe(() => db.from('patterns')
    .select('data,grid_w,grid_h,brand,tier,nospec').eq('id', m[1]).maybeSingle());
  if (r.error) return dbFail(res, r.error);
  if (!r.data) return sendJSON(res, 404, { error: 'not found' });
  const png = await ogRender(m[1], r.data);
  if (!png) return sendJSON(res, 404, { error: 'not found' });
  return send(res, 200, png, 'image/png', 'public, max-age=604800, immutable');
}

// ---- share-link shell: inject per-pattern og: meta for crawlers ----
// index.html carries an <!--OG--> placeholder; requests to /?p=<uuid> get it
// replaced with og:image (the render endpoint above) + og:title (pattern name
// when the DB can provide it — image URL is injectable even with cloud off).
const escHtml = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
// Host is raw attacker-controlled input: Node's parser happily forwards quotes
// and angle brackets, which used to land unescaped inside content="…". Only a
// strict host:port shape is honored; everything else falls back to localhost.
const HOST_RE = /^[a-zA-Z0-9.-]+(?::\d+)?$/;
// Without PUBLIC_ORIGIN the og:image absolute URL is keyed on the request's
// Host header. escHtml + HOST_RE stop injection; what remains is a cache-
// poisoning SURFACE (a CDN caching per-URL but keying og crawls per-Host can
// pin a poisoned origin). Known design for LAN/private deploys — but anyone
// accidentally public deserves one loud line, once, pointing at the fix.
let warnedHostOrigin = false;
function shareOrigin(req) {
  // PUBLIC_ORIGIN wins when set — it also fixes the https scheme behind TLS
  // proxies, where the old hardcoded http:// made crawlers drop og:image
  if (process.env.PUBLIC_ORIGIN) return String(process.env.PUBLIC_ORIGIN).replace(/\/+$/, '');
  const host = String(req.headers.host || 'localhost');
  if (!warnedHostOrigin && HOST_RE.test(host) && !/^localhost(?::\d+)?$/.test(host)) {
    warnedHostOrigin = true;
    console.warn('PUBLIC_ORIGIN is unset: og:image URLs are derived from the request Host header. Set PUBLIC_ORIGIN on any public/CDN-fronted deploy to keep crawler caches from being keyed on a client-controlled value.');
  }
  // rightmost XFP entry = the claim by OUR nearest trusted proxy — parseXfpProto
  // is the shared parser so this and hstsAllowed can never drift apart
  const proto = (req.socket && req.socket.encrypted)
    || (TRUST_PROXY > 0 && parseXfpProto(req.headers['x-forwarded-proto']) === 'https')
    ? 'https' : 'http';
  return HOST_RE.test(host) ? proto + '://' + host : 'http://localhost';
}
// index.html only changes on deploy — revalidate the shared SHELL_CACHE with
// a cheap stat() instead of re-reading the file on every share/SPA hit. The
// whole entry (stat included) is returned: callers answer conditional GETs and
// negotiate compression off the same mtime/size evidence, no extra stat.
// Same cache as shellHints(): whichever path reads a changed shell first
// refreshes buffer AND hints together (see SHELL_CACHE above).
async function readShell() {
  // single-fd twin of shellHints() above (one open() carries the fstat AND
  // the read — no stat/read handle skew across a deploy swap); errors still
  // propagate to serveShellWithOG's catch, and the finally always closes
  let fh = null;
  try {
    fh = await fsP.open(SHELL_PATH, 'r');
    const st = await fh.stat();
    if (SHELL_CACHE && SHELL_CACHE.mtimeMs === st.mtimeMs && SHELL_CACHE.size === st.size) return SHELL_CACHE;
    SHELL_CACHE = buildShellCache(await fh.readFile(), st);
  } finally {
    if (fh) await fh.close().catch(() => {});
  }
  return SHELL_CACHE;
}
async function serveShellWithOG(req, res, query, ip) {
  // a share hit costs a DB lookup — same read bucket as the gallery/OG routes,
  // so random-UUID crawls can't hammer PostgREST unmetered
  if (!(await rateLimit('r:' + ip, RATE_LIMITS.read.limit, RATE_LIMITS.read.windowMs))) return rateLimited(res, RATE_LIMITS.read.retrySec);
  let p = String(query.get('p') || '');
  // canonical lowercase before the lookup AND the og:image URL: Postgres' uuid
  // cast is case-insensitive but SQLite compares TEXT byte-wise (an upper-cased
  // share link missed og:title), and a mixed-case p mints a second og:metaHash
  // → a duplicate compressed-shell cache variant + ETag per casing
  if (UUID_RE.test(p)) p = p.toLowerCase();
  let meta = '';
  try {
    const shell = await readShell(); // cached buffer + stat (mtime-validated)
    const html = shell.buf;
    const hints = shell.hints; // derived from the same cached bytes (SHELL_CACHE)
    // 103 Early Hints: hand the browser the entry-module + stylesheet hints
    // BEFORE the og:title lookup below — on the network-DB backends that
    // fetch is tens of ms, and the shell's critical resources can already be
    // in flight. Node's writeEarlyHints emits the interim response (verified
    // on the wire); proxies/edges that swallow 1xx cost nothing — the final
    // response repeats the Link header.
    if (UUID_RE.test(p) && hints && typeof res.writeEarlyHints === 'function') {
      res.writeEarlyHints({ link: hints }); // array form — a joined string is rejected
    }
    if (UUID_RE.test(p)) {
      const origin = escHtml(shareOrigin(req));
      let title = 'Beadify · 拼豆图纸';
      // og:title fast path: rows are immutable, so a PAT_CACHE entry's name is
      // authoritative — a warm revalidation computes the ETag and answers 304
      // with NO PostgREST round trip (the old flow paid one per If-None-Match).
      // Plain .get (not patCacheGet): a share-page hit is not API traffic and
      // must not refresh the response cache's LRU. Built from the same field
      // the DB path reads, so both paths mint a byte-identical meta → the SAME
      // ETag — cold and warm answers can never flap 200/304 across requests.
      // Cold cache falls through to the DB below; DELETE evicts the entry, so a
      // deleted pattern's next hit reverts to the default title (new tag).
      const cached = PAT_CACHE.get(p);
      if (cached && cached.name) {
        title = 'Beadify · ' + cached.name;
      } else {
        const db = getDb();
        if (db) {
          const r = await dbSafe(() => db.from('patterns').select('name').eq('id', p).maybeSingle());
          if (!r.error && r.data && r.data.name) title = 'Beadify · ' + r.data.name;
        }
      }
      meta = `<meta property="og:title" content="${escHtml(title)}">`
        + `<meta property="og:image" content="${origin}/api/og/${p}.png">`
        + `<meta name="twitter:card" content="summary_large_image">`;
    }
    // function replacer: meta contains user text, and '$&'/'$'' in a string
    // replacement would be expanded as patterns, splicing raw document source
    const out = meta ? Buffer.from(html.toString('utf8').replace('<!--OG-->', () => meta)) : html;
    // conditional GET + compression — the shell used to leave here as identity
    // bytes with no validator, so every edge revalidation of every ?p=ID
    // re-pulled the full ~35KB (crawler traffic scales that by URL count) and
    // browser revisits re-fetched it too. The shell is a deploy-frozen file,
    // so a stat-derived weak ETag (makeEtag's mtime+size form) turns those
    // revalidations into 304s; share hits fold a short hash of the injected
    // og meta into the tag — pattern rows are immutable, so a LIVE pattern's
    // tag is stable across revalidations, but deleting one reverts og:title
    // to the default, which mints a NEW tag so the documented 60s stale
    // window still converges on the corrected body instead of pinning 304s.
    // sha256 (not md5) purely to stop security scanners flagging a weak-hash
    // finding on a non-security use: this is a content-addressing key folded
    // into the ETag, and any 12 hex chars of any hash serve identically
    const metaHash = meta ? crypto.createHash('sha256').update(meta).digest('hex').slice(0, 12) : '';
    const base = makeEtag(shell, shell.size);
    const etag = metaHash ? base.slice(0, -1) + '-' + metaHash + '"' : base;
    if (ifNoneMatch(req.headers['if-none-match'], etag)) {
      return send(res, 304, null, 'text/html; charset=utf-8', HTML_CC, { etag, vary: 'Accept-Encoding' });
    }
    const headers = { etag, vary: 'Accept-Encoding' };
    if (hints) headers.link = hints.join(', ');
    // same edge policy as the static shell (each ?p=ID is its own cache key,
    // so per-pattern og meta stays correct). Tradeoff: a deleted pattern's
    // share page keeps serving HTML up to 60s (+SWR window) after the DELETE.
    // Compression rides lib/static.js's ENC_CACHE: the no-meta body IS the
    // shell file, so it shares the cache entry (and ETag) with direct / hits;
    // og-injected variants key on the meta hash — per-pattern bytes, bounded
    // by the cache's LRU like any other entry.
    const enc = pickEncoding(req);
    if (enc && out.length >= API_MIN_COMPRESS) {
      try {
        const body = await cachedCompress(out, shell, metaHash ? SHELL_PATH + '|og:' + metaHash : SHELL_PATH, enc);
        headers['content-encoding'] = enc;
        return send(res, 200, body, 'text/html; charset=utf-8', HTML_CC, headers);
      } catch { /* zlib failure ≠ request failure: identity below */ }
    }
    return send(res, 200, out, 'text/html; charset=utf-8', HTML_CC, headers);
  } catch (e) {
    // shell stat/read/OG failures must leave a trace — this is the highest
    // -traffic HTML path and a silent 500 is undiagnosable (dbFail logs too)
    console.error('shell error:', e && (e.stack || e.message || e));
    return sendJSON(res, 500, { error: 'server error' });
  }
}

// connection hygiene: cap concurrent sockets and how long a request may take
// to fully arrive — Node's 300s default let slow-drip POSTs pin megabytes of
// buffered body per connection for minutes at a time
const server = http.createServer((req, res) => {
  // RFC 9110 §9.3.2: HEAD is GET minus the body. Routing used to leave it as
  // its own method, so /api/patterns* and /api/og/* 405'd a perfectly legal
  // HEAD while /api/health quietly allowed it. Normalize at the entry: every
  // handler sees GET and computes full headers (content-length included — the
  // RFC-correct HEAD representation); Node suppresses the body bytes itself
  // (res._hasBody was latched off the original method at construction).
  if (req.method === 'HEAD') req.method = 'GET';
  // before ANY early return (URL-parse 400s included): every response from
  // this server must decide HSTS the same way, or a malformed request would
  // be the one TLS response without the header
  res._hsts = hstsAllowed(req); // send() attaches the HSTS header only when true
  // Never let a malformed request crash the process (defensive: host header is
  // attacker-controlled and req.url may carry odd percent-encoding).
  let pathname, query;
  try {
    const u = new URL(req.url, 'http://localhost');
    pathname = u.pathname;
    query = u.searchParams;
  } catch {
    return sendJSON(res, 400, { error: 'bad request' });
  }
  Promise.resolve()
    .then(() => {
      if (pathname === '/api/health') {
        // cheap endpoint, but no longer unmetered: its own generous bucket so
        // a polling flood can't use it as a free hammer (see RATE_LIMITS)
        return (async () => {
          if (!(await rateLimit('h:' + ipOf(req), RATE_LIMITS.health.limit, RATE_LIMITS.health.windowMs))) {
            return rateLimited(res, RATE_LIMITS.health.retrySec);
          }
          const backoffMs = dbBackoffRemainMs();
          return sendJSON(res, 200, Object.assign({
            ok: true, db: isReady(), redis: limiter.state(),
            // L1 response-cache stats for this worker (per-process, like the cache);
            // `variants` is the compressed-variant slice of `bytes`
            cache: { hits: patStats.hits, misses: patStats.misses, entries: PAT_CACHE.size, bytes: patCacheBytes, variants: patVariantBytes() },
            // OG PNG LRU for this worker (entry cap + byte budget, same discipline)
            og: { entries: OG_CACHE.size, bytes: ogCacheBytes },
            // list response cache (same discipline): `bytes` MUST read 0
            // right after a POST/DELETE — a non-zero value there is the
            // ghost-accounting signature listCacheClear() exists to prevent
            list: { entries: LIST_CACHE.size, bytes: listCacheBytes },
            // static compression cache: `og` is the per-pattern share-variant count
            // — the eviction policy keeps hot assets resident while og churns
            enc: encStats(),
          }, backoffMs > 0 ? { dbBackoffMs: backoffMs } : {}));
          // dbBackoffMs is only present while a configured backend sits in its
          // retry window (503 db-backoff): exact-shape consumers keep a stable
          // body in every healthy/degraded state, and ops gets the one extra
          // field exactly when it matters
        })();
      }
      if (pathname.startsWith('/api/og/')) return apiOgImage(req, res, pathname, ipOf(req));
      if (pathname === '/api/patterns' || pathname.startsWith('/api/patterns/')) {
        const idSeg = pathname.startsWith('/api/patterns/') ? pathname.slice('/api/patterns/'.length) : null;
        return apiPatterns(req, res, req.method, idSeg, ipOf(req), query);
      }
      if (pathname.startsWith('/api/')) return sendJSON(res, 404, { error: 'not found' });
      // share links (/?p=ID): inject per-pattern og:image/og:title for crawlers
      if (pathname === '/' && query && query.get('p')) return serveShellWithOG(req, res, query, ipOf(req));
      return serveStaticApp(req, res, pathname, query);
    })
    .catch(e => {
      // stack first: e.message alone has sent too many hunts for ghosts — the
      // frames identify WHICH await/then boundary actually threw.
      // This catch is also the OTHER half of rateLimit's fail-loud contract
      // (lib/ratelimit.js hit() throws TypeError on misconfigured limits —
      // pinned first-throw by test/ratelimit.test.js): the throw rejects this
      // very chain and lands here as a logged 500 instead of either crashing
      // the worker or silently disabling limiting. No route-level wrapper
      // needed; decision recorded in .audit/24-HANDOVER.md.
      console.error('Request error:', e && (e.stack || e.message));
      try {
        // oversized bodies are answered 413 upstream (readBody → typed error);
        // never throw here — the socket may already be gone
        if (!res.headersSent && !req.destroyed) sendJSON(res, 500, { error: 'server error' });
      } catch {}
      try { res.end(); } catch {}
    });
});
server.maxConnections = floorEnv('MAX_CONNECTIONS', 512, { min: 1 }, 16);
server.requestTimeout = floorEnv('REQUEST_TIMEOUT_MS', 120000, { min: 0 }, 1000);
// keep idle keep-alive sockets warm for nginx's upstream pool (deploy/nginx.conf
// keepalive_timeout 30s): Node's 5s default tears connections down inside
// nginx's reuse window, forcing a fresh TCP handshake per dynamic request.
// Must stay above nginx's 30s; headersTimeout must in turn stay above this.
server.keepAliveTimeout = floorEnv('KEEPALIVE_TIMEOUT_MS', 35000, { min: 0 }, 1000);
server.headersTimeout = Math.max(60000, server.keepAliveTimeout + 5000);

server.listen(PORT, HOST, () => {
  console.log(`Beadify server on http://${HOST}:${PORT} (db: ${isReady() ? (dbMode() === 'local' ? 'ready (local pg)' : dbMode() === 'sqlite' ? 'ready (sqlite)' : 'ready') : 'cloud disabled'}, redis: ${process.env.REDIS_URL ? 'shared' : 'off'}${cluster.isWorker ? `, worker ${cluster.worker.id}` : ''})`);
});
// bind failures (EADDRINUSE, EACCES) must exit clean-and-loud, not detonate as
// an uncaught 'error' event mid-stack — and in cluster mode a clean nonzero
// exit feeds the primary's respawn backoff instead of a max-speed fork storm
server.on('error', e => {
  console.error(`Server failed to listen on ${HOST}:${PORT}: ${e && (e.code || e.message)}`);
  process.exit(1);
});

// graceful shutdown: stop accepting, drain in-flight requests, then exit
let shuttingDown = false;
function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`Received ${signal}, draining connections…`);
  const force = setTimeout(() => { console.error('Forced exit'); process.exit(1); }, 5000);
  force.unref();
  // idle keep-alive sockets would hold close() open until timeout — drop them
  if (typeof server.closeIdleConnections === 'function') server.closeIdleConnections();
  // exit NATURALLY after the drain instead of process.exit(0): an explicit
  // exit skips the V8 coverage dump, which hid server.js from `npm run
  // coverage` (tests spawn this file). All periodic handles are unref'd, so
  // the loop empties here; the 5s force timer above remains the backstop.
  server.close(() => { console.log('All connections closed, bye'); });
  // the Redis socket is a ref'd handle — it would outlive the drain and pin
  // the event loop; close it so the natural exit above can happen
  limiter.close();
  // same for the localpg pool: idle clients hold ref'd TCP sockets for
  // idleTimeoutMillis (30s) — in DATABASE_URL mode every SIGTERM used to hit
  // the 5s force exit with code 1 because the loop never emptied. closeDbs()
  // also latches closed so a late getDb() during the drain can't re-create
  // the pool (supabase mode is fetch-based and sqlite is in-process — no-op)
  closeDbs();
  // OG render threads are ref'd handles too — they would pin the loop and
  // defeat the natural exit above. stop() gives in-flight renders a bounded
  // drain window (they sit behind HTTP responses server.close is waiting
  // for), then terminates every thread; the 5s force timer stays the backstop
  ogPool.stop();
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
// cluster workers outlive a hard-killed primary on some platforms (notably
// Windows force-terminate): exit as soon as the supervision channel dies so a
// killed primary never leaves orphaned listeners behind
if (cluster.isWorker) process.on('disconnect', () => process.exit(0));
