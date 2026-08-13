/* Beadify · Node.js server: static + cloud API
   Patterns are stored as compact base64 (1 byte per cell) in Supabase.
   Without DB credentials the API returns 503 and the app stays client-only. */
'use strict';
const http = require('node:http');
const path = require('node:path');
const crypto = require('node:crypto');
const { URL } = require('node:url');
const { getDb, isReady } = require('./db');
const { serveStatic } = require('./lib/static');

const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || '0.0.0.0';
const PUBLIC_DIR = path.join(__dirname, 'public');
const MAX_BODY = 6 * 1024 * 1024;
const BRAND_RE = /^[a-z0-9]{1,16}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// pagination cursor: "<id>@<created_at>" — id disambiguates same-timestamp rows
const CURSOR_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}@\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/i;
// per-IP rate limit table (retrySec feeds the Retry-After header)
const RATE_LIMITS = {
  write: { limit: 10, windowMs: 60 * 60 * 1000, retrySec: 3600 },
  delete: { limit: 20, windowMs: 60 * 60 * 1000, retrySec: 3600 },
  read: { limit: 300, windowMs: 10 * 60 * 1000, retrySec: 600 },
};
// Trust X-Forwarded-For ONLY when explicitly enabled (behind a reverse proxy).
// Default: rate limiting keys off the socket address so clients can't spoof.
const TRUST_PROXY = process.env.TRUST_PROXY === '1';

// Hardened default headers on every response (callers may override via headers)
const SECURITY_HEADERS = {
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'referrer-policy': 'no-referrer',
  'content-security-policy': [
    "default-src 'self'",
    "script-src 'self' 'unsafe-inline'",
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' https://fonts.gstatic.com",
    "img-src 'self' data: blob:",
    "connect-src 'self'",
    "worker-src 'self'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join('; '),
};

function send(res, code, body, type, cache, headers) {
  const buf = Buffer.isBuffer(body) ? body : Buffer.from(String(body));
  const h = Object.assign({
    'content-type': type || 'application/json; charset=utf-8',
    'content-length': buf.length,
    'cache-control': cache || 'no-cache',
  }, SECURITY_HEADERS, headers || {});
  res.writeHead(code, h);
  res.end(buf);
}
const sendJSON = (res, code, obj, headers) =>
  send(res, code, JSON.stringify(obj), 'application/json; charset=utf-8', 'no-cache', headers);

function readBody(req, limit = MAX_BODY) {
  return new Promise((resolve, reject) => {
    let len = 0; const chunks = [];
    req.on('data', c => {
      if (len > limit) return; // keep draining so the socket stays writable for the 413 reply
      len += c.length;
      if (len > limit) { const e = new Error('payload too large'); e.code = 'PAYLOAD_TOO_LARGE'; reject(e); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

// ---- per-IP rate limiting (in-memory; per-process) ----
// Rate limiting keys off the socket address unless TRUST_PROXY=1 is set, in
// which case the X-Forwarded-For header is honored (spoofable, but only
// trusted when the app sits behind a proxy that overwrites it).
const RL = new Map();
setInterval(() => { const now = Date.now(); for (const [k, e] of RL) if (now > e.reset) RL.delete(k); }, 10 * 60 * 1000).unref();
function rateLimit(key, limit, windowMs) {
  const now = Date.now();
  let e = RL.get(key);
  if (!e || now > e.reset) { e = { count: 0, reset: now + windowMs }; RL.set(key, e); }
  e.count++;
  return e.count <= limit;
}
function ipOf(req) {
  if (TRUST_PROXY) {
    const xf = req.headers['x-forwarded-for'];
    if (xf) return String(xf).split(',')[0].trim();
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

// run a DB op: supabase returns { error } instead of throwing, but a broken
// connection/abort does throw — normalize both into { error } so callers
// handle one shape and reply 500 via dbFail()
async function dbSafe(op) {
  try {
    const r = await op();
    return (r && r.error) ? { error: r.error } : r;
  } catch (e) {
    console.error('API error:', e.message);
    return { error: e };
  }
}
function dbFail(res, e) {
  console.error('API error:', e && e.message);
  return sendJSON(res, 500, { error: 'server error' });
}

// static files: shared implementation (lib/static.js) with security headers attached
function serveStaticApp(req, res, urlPath) {
  serveStatic(req, res, urlPath, PUBLIC_DIR, {
    send: (res2, code, type, cache, body) => send(res2, code, body, type, cache),
  });
}

// expected base64 payload length for a grid (rejects mismatched/corrupt data);
// v2 payloads MUST carry the 'v2:' prefix, v1 payloads must not
function validPatternData(data, cells) {
  if (typeof data !== 'string') return false;
  if (data.startsWith('v2:')) return data.length === 3 + 4 * Math.ceil((cells * 2) / 3); // 2 bytes/cell
  return data.length === 4 * Math.ceil(cells / 3);                                       // 1 byte/cell
}

// ---- API ----
async function apiPatterns(req, res, method, idSeg, ip, query) {
  // Validate request shape BEFORE checking DB — reject malformed input regardless.
  if (method === 'POST') {
    if (!rateLimit('w:' + ip, RATE_LIMITS.write.limit, RATE_LIMITS.write.windowMs)) return rateLimited(res, RATE_LIMITS.write.retrySec);
    let body;
    try { body = JSON.parse((await readBody(req)).toString()); }
    catch (e) { return sendJSON(res, e && e.code === 'PAYLOAD_TOO_LARGE' ? 413 : 400, { error: e && e.code === 'PAYLOAD_TOO_LARGE' ? 'payload too large' : 'invalid JSON' }); }
    const gw = Number(body.gridW), gh = Number(body.gridH);
    if (!body.data || !Number.isInteger(gw) || !Number.isInteger(gh) || gw < 1 || gh < 1 || gw > 256 || gh > 256) {
      return sendJSON(res, 400, { error: 'invalid grid dimensions' });
    }
    // payload length is already bounded by MAX_BODY in readBody; validPatternData
    // rejects any data that cannot match the declared grid size
    if (!validPatternData(body.data, gw * gh)) {
      return sendJSON(res, 400, { error: 'invalid pattern data' });
    }
    if (!isReady()) return sendJSON(res, 503, { error: 'database unavailable', code: 'db-disabled' });
    const db = getDb();
    const tier = Number(body.tier);
    const mc = Number(body.maxColors);
      // del_token is the owner credential for DELETE (returned to the creator,
      // never exposed in list/GET responses)
      const delToken = crypto.randomUUID();
      const row = {
        name: (typeof body.name === 'string' ? body.name : '').slice(0, 80) || '未命名图纸',
        grid_w: gw, grid_h: gh,
        mode: ['perfect','medium','basic'].includes(body.mode) ? body.mode : 'perfect',
        // palette context — REQUIRED to decode indices correctly on load
        brand: (typeof body.brand === 'string' && BRAND_RE.test(body.brand)) ? body.brand : 'mard',
        tier: (Number.isInteger(tier) && tier >= 1 && tier <= 1024) ? tier : 96,
        nospec: body.nospec === false ? false : true,
        max_colors: (Number.isInteger(mc) && mc >= 0 && mc <= 1024) ? mc : 0,
        data: body.data, palette: body.palette || null, thumb: body.thumb || null,
        del_token: delToken,
      };
      const r = await dbSafe(() => db.from('patterns').insert(row).select('id, created_at').single());
      if (r.error) return dbFail(res, r.error);
      return sendJSON(res, 201, { id: r.data.id, createdAt: r.data.created_at, delToken });
  }
  if (method === 'DELETE' && idSeg) {
    if (!rateLimit('d:' + ip, RATE_LIMITS.delete.limit, RATE_LIMITS.delete.windowMs)) return rateLimited(res, RATE_LIMITS.delete.retrySec);
    if (!UUID_RE.test(idSeg)) return sendJSON(res, 400, { error: 'invalid id' });
    // deletion requires the creator's token — a share link alone is not enough
    const token = String(req.headers['x-delete-token'] || '').trim();
    if (!token) return sendJSON(res, 401, { error: 'missing delete token' });
    if (!isReady()) return sendJSON(res, 503, { error: 'database unavailable', code: 'db-disabled' });
    const db = getDb();
    const r = await dbSafe(() => db.from('patterns').select('del_token').eq('id', idSeg).maybeSingle());
    if (r.error) return dbFail(res, r.error);
    if (!r.data) return sendJSON(res, 404, { error: 'not found' });
    if (!r.data.del_token || !tokenMatches(r.data.del_token, token)) return sendJSON(res, 403, { error: 'forbidden' });
    const d = await dbSafe(() => db.from('patterns').delete().eq('id', idSeg));
    if (d.error) return dbFail(res, d.error);
    return sendJSON(res, 200, { ok: true });
  }
  if (!rateLimit('r:' + ip, RATE_LIMITS.read.limit, RATE_LIMITS.read.windowMs)) return rateLimited(res, RATE_LIMITS.read.retrySec);
  // unsupported methods get a deterministic 405 before the DB check
  if (method !== 'GET') return sendJSON(res, 405, { error: 'method not allowed' });
  if (!isReady()) return sendJSON(res, 503, { error: 'database unavailable', code: 'db-disabled' });
  const db = getDb();
  if (idSeg) {
    const r = await dbSafe(() => db.from('patterns')
      .select('id,name,grid_w,grid_h,mode,brand,tier,nospec,max_colors,data,palette,thumb,created_at')
      .eq('id', idSeg).maybeSingle());
    if (r.error) return dbFail(res, r.error);
    if (!r.data) return sendJSON(res, 404, { error: 'not found' });
    return sendJSON(res, 200, {
      id: r.data.id, name: r.data.name, gridW: r.data.grid_w, gridH: r.data.grid_h,
      mode: r.data.mode,
      brand: r.data.brand || 'mard', tier: r.data.tier || 96,
      nospec: r.data.nospec !== false, maxColors: r.data.max_colors || 0,
      data: r.data.data, palette: r.data.palette, thumb: r.data.thumb,
      createdAt: r.data.created_at,
    });
  }
  // list with (created_at, id) composite cursor — no skipped/duplicated rows
  // when several patterns share the same timestamp
  const LIMIT = 60;
  let q = db.from('patterns')
    .select('id,name,grid_w,grid_h,mode,thumb,created_at')
    .order('created_at', { ascending: false })
    .order('id', { ascending: false })
    .limit(LIMIT + 1); // fetch one extra row to detect "has more"
  const cursor = query ? query.get('cursor') : null;
  if (cursor) {
    if (!CURSOR_RE.test(cursor)) return sendJSON(res, 400, { error: 'invalid cursor' });
    const [cid, cts] = cursor.split('@');
    q = q.or(`created_at.lt.${cts},and(created_at.eq.${cts},id.lt.${cid})`);
  }
  const r = await dbSafe(() => q);
  if (r.error) return dbFail(res, r.error);
  const page = r.data || [];
  const hasMore = page.length > LIMIT;
  const items = hasMore ? page.slice(0, LIMIT) : page;
  const last = items[items.length - 1];
  const next = hasMore && last ? `${last.id}@${last.created_at}` : null;
  return sendJSON(res, 200, { patterns: items, next });
}

const server = http.createServer((req, res) => {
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
      if (pathname === '/api/health') return sendJSON(res, 200, { ok: true, db: isReady() });
      if (pathname === '/api/patterns' || pathname.startsWith('/api/patterns/')) {
        const idSeg = pathname.startsWith('/api/patterns/') ? pathname.slice('/api/patterns/'.length) : null;
        return apiPatterns(req, res, req.method, idSeg, ipOf(req), query);
      }
      if (pathname.startsWith('/api/')) return sendJSON(res, 404, { error: 'not found' });
      return serveStaticApp(req, res, pathname);
    })
    .catch(e => {
      console.error('Request error:', e && e.message);
      try {
        // oversized bodies are answered 413 upstream (readBody → typed error);
        // never throw here — the socket may already be gone
        if (!res.headersSent && !req.destroyed) sendJSON(res, 500, { error: 'server error' });
      } catch {}
      try { res.end(); } catch {}
    });
});

server.listen(PORT, HOST, () => {
  console.log(`Beadify server on http://${HOST}:${PORT} (db: ${isReady() ? 'ready' : 'off — cloud disabled'})`);
});
