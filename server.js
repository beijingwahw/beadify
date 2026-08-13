/* Beadify · Node.js server: static + cloud API
   Patterns are stored as compact base64 (1 byte per cell) in Supabase.
   Without DB credentials the API returns 503 and the app stays client-only. */
'use strict';
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { URL } = require('node:url');
const { getDb, isReady } = require('./db');

const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || '0.0.0.0';
const PUBLIC_DIR = path.join(__dirname, 'public');
const MAX_BODY = 6 * 1024 * 1024;
const BRAND_RE = /^[a-z0-9]{1,16}$/;
// Trust X-Forwarded-For ONLY when explicitly enabled (behind a reverse proxy).
// Default: rate limiting keys off the socket address so clients can't spoof.
const TRUST_PROXY = process.env.TRUST_PROXY === '1';

const MIME = {
  '.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8',
  '.js':'text/javascript; charset=utf-8','.svg':'image/svg+xml',
  '.png':'image/png','.json':'application/json','.webmanifest':'application/manifest+json',
  '.ico':'image/x-icon','.woff':'font/woff','.woff2':'font/woff2',
};
// app shell + update-critical files must never be served stale
const NO_CACHE_FILES = new Set(['sw.js', 'manifest.webmanifest']);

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

function serveStatic(req, res, urlPath) {
  let p;
  try { p = decodeURIComponent(urlPath); } catch { return sendJSON(res, 400, { error: 'bad request' }); }
  if (p.includes('\u0000')) return sendJSON(res, 400, { error: 'bad request' });
  if (p === '/' || p === '') p = '/index.html';
  // also serve service worker / manifest at root (they live in public/)
  const resolved = path.normalize(path.join(PUBLIC_DIR, p));
  // strict containment check (startsWith alone would match sibling dirs like public-evil)
  if (resolved !== PUBLIC_DIR && !resolved.startsWith(PUBLIC_DIR + path.sep)) {
    return sendJSON(res, 403, { error: 'forbidden' });
  }
  fs.readFile(resolved, (err, buf) => {
    if (err) {
      if (err.code === 'ENOENT' && !path.extname(p)) return serveStatic(req, res, '/index.html');
      return sendJSON(res, 404, { error: 'not found' });
    }
    const ext = path.extname(resolved).toLowerCase();
    const base = path.basename(resolved);
    const cache = (ext === '.html' || NO_CACHE_FILES.has(base))
      ? 'no-cache'
      : 'public, max-age=3600';
    send(res, 200, buf, MIME[ext] || 'application/octet-stream', cache);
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
    if (!rateLimit('w:' + ip, 10, 60 * 60 * 1000)) return rateLimited(res, 3600);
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
    try {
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
      const { data, error } = await db.from('patterns').insert(row).select('id, created_at').single();
      if (error) throw error;
      return sendJSON(res, 201, { id: data.id, createdAt: data.created_at, delToken });
    } catch (e) {
      console.error('API error:', e.message);
      return sendJSON(res, 500, { error: 'server error' });
    }
  }
  if (method === 'DELETE' && idSeg) {
    if (!rateLimit('d:' + ip, 20, 60 * 60 * 1000)) return rateLimited(res, 3600);
    if (!/^[0-9a-f-]{36}$/i.test(idSeg)) return sendJSON(res, 400, { error: 'invalid id' });
    // deletion requires the creator's token — a share link alone is not enough
    const token = String(req.headers['x-delete-token'] || '').trim();
    if (!token) return sendJSON(res, 401, { error: 'missing delete token' });
    if (!isReady()) return sendJSON(res, 503, { error: 'database unavailable', code: 'db-disabled' });
    const db = getDb();
    try {
      const { data: row, error } = await db.from('patterns').select('del_token').eq('id', idSeg).maybeSingle();
      if (error) throw error;
      if (!row) return sendJSON(res, 404, { error: 'not found' });
      if (!row.del_token || !tokenMatches(row.del_token, token)) return sendJSON(res, 403, { error: 'forbidden' });
      const { error: delError } = await db.from('patterns').delete().eq('id', idSeg);
      if (delError) throw delError;
      return sendJSON(res, 200, { ok: true });
    } catch (e) {
      console.error('API error:', e.message);
      return sendJSON(res, 500, { error: 'server error' });
    }
  }
  if (!rateLimit('r:' + ip, 300, 10 * 60 * 1000)) return rateLimited(res, 600);
  // unsupported methods get a deterministic 405 before the DB check
  if (method !== 'GET') return sendJSON(res, 405, { error: 'method not allowed' });
  if (!isReady()) return sendJSON(res, 503, { error: 'database unavailable', code: 'db-disabled' });
  const db = getDb();
  try {
    if (idSeg) {
      const { data, error } = await db.from('patterns')
        .select('id,name,grid_w,grid_h,mode,brand,tier,nospec,max_colors,data,palette,thumb,created_at')
        .eq('id', idSeg).maybeSingle();
      if (error) throw error;
      if (!data) return sendJSON(res, 404, { error: 'not found' });
      return sendJSON(res, 200, {
        id: data.id, name: data.name, gridW: data.grid_w, gridH: data.grid_h,
        mode: data.mode,
        brand: data.brand || 'mard', tier: data.tier || 96,
        nospec: data.nospec !== false, maxColors: data.max_colors || 0,
        data: data.data, palette: data.palette, thumb: data.thumb,
        createdAt: data.created_at,
      });
    }
    if (method === 'GET') {
      const LIMIT = 60;
      let q = db.from('patterns')
        .select('id,name,grid_w,grid_h,mode,thumb,created_at')
        .order('created_at', { ascending: false })
        .limit(LIMIT + 1); // fetch one extra row to detect "has more"
      const cursor = query ? query.get('cursor') : null;
      if (cursor && !isNaN(Date.parse(cursor))) q = q.lt('created_at', new Date(cursor).toISOString());
      const { data, error } = await q;
      if (error) throw error;
      const page = data || [];
      const hasMore = page.length > LIMIT;
      const items = hasMore ? page.slice(0, LIMIT) : page;
      const next = hasMore && items.length ? items[items.length - 1].created_at : null;
      return sendJSON(res, 200, { patterns: items, next });
    }
  } catch (e) {
    console.error('API error:', e.message);
    return sendJSON(res, 500, { error: 'server error' });
  }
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
      return serveStatic(req, res, pathname);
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
