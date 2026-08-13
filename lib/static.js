/* Beadify · shared static-file serving for server.js and dev-server.js.
   MIME table, URL decoding, containment checks and the SPA fallback live
   here once, so dev and prod behave identically (dev only differs in
   cache-control via the `cache` option). */
'use strict';
const fs = require('node:fs');
const path = require('node:path');

const MIME = {
  '.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8',
  '.js':'text/javascript; charset=utf-8','.svg':'image/svg+xml',
  '.png':'image/png','.json':'application/json','.webmanifest':'application/manifest+json',
  '.ico':'image/x-icon','.woff':'font/woff','.woff2':'font/woff2',
};

// app shell + update-critical files must never be served stale
const NO_CACHE_FILES = new Set(['sw.js', 'manifest.webmanifest']);
const DEFAULT_CACHE = (ext, base) =>
  (ext === '.html' || NO_CACHE_FILES.has(base)) ? 'no-cache' : 'public, max-age=3600';

// Decode + normalize + containment-check a request path against publicDir.
// Returns { file } on success, or { code: 400 | 403 } for malformed/escaped input.
function resolvePublic(publicDir, urlPath) {
  let p;
  try { p = decodeURIComponent(urlPath); } catch { return { code: 400 }; }
  if (p.includes('\u0000')) return { code: 400 };
  if (p === '/' || p === '') p = '/index.html';
  const resolved = path.normalize(path.join(publicDir, p));
  // strict containment check (startsWith alone would match sibling dirs like public-evil)
  if (resolved !== publicDir && !resolved.startsWith(publicDir + path.sep)) return { code: 403 };
  return { file: resolved };
}

// opts: { cache(ext, baseName) -> cache-control, send(res, code, type, cache, body) }
// send() lets callers attach security headers etc.; the default writes plain JSON.
function serveStatic(req, res, urlPath, publicDir, opts) {
  opts = opts || {};
  const cacheFor = opts.cache || DEFAULT_CACHE;
  const send = opts.send || ((res2, code, type, cache, body) => {
    res2.writeHead(code, { 'content-type': type, 'cache-control': cache });
    res2.end(body);
  });
  const error = (code, msg) => send(res, code, 'application/json; charset=utf-8', 'no-cache', JSON.stringify({ error: msg }));
  const r = resolvePublic(publicDir, urlPath);
  if (r.code) return error(r.code, r.code === 403 ? 'forbidden' : 'bad request');
  fs.readFile(r.file, (err, buf) => {
    if (err) {
      // SPA fallback: extensionless paths resolve to the shell
      if (err.code === 'ENOENT' && !path.extname(r.file)) {
        return fs.readFile(path.join(publicDir, 'index.html'), (err2, b2) => {
          if (err2) return error(404, 'not found');
          send(res, 200, MIME['.html'], cacheFor('.html', 'index.html'), b2);
        });
      }
      return error(404, 'not found');
    }
    const ext = path.extname(r.file).toLowerCase();
    send(res, 200, MIME[ext] || 'application/octet-stream', cacheFor(ext, path.basename(r.file)), buf);
  });
}

module.exports = { MIME, resolvePublic, serveStatic, DEFAULT_CACHE };