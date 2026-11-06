/* Beadify · no-cache static server for dev testing.
   Pure static (no API/DB) on purpose: serves public/ with no-store headers
   so dev edits are picked up instantly. Shared serving logic lives in
   lib/static.js (same MIME table, containment checks and SPA fallback as
   server.js — the only difference is cache-control). */
'use strict';
const http = require('node:http'), path = require('node:path');
const { serveStatic } = require('./lib/static');
// only for the shared intEnv fail-fast env parser — requiring ./db creates no
// client and touches no backend (getDb() is never called here)
const { intEnv, floorEnv } = require('./db');
const PORT = intEnv('PORT', 3000, { min: 1, max: 65535 });
const DIR = path.join(__dirname, 'public');
// baseline security header on EVERY response path (the custom send below and
// the two inline JSON branches used to ship none at all)
const NOSNIFF = { 'x-content-type-options': 'nosniff' };
const server = http.createServer((req, res) => {
  // never let a malformed request crash the dev process
  let pathname;
  try {
    pathname = new URL(req.url, 'http://x').pathname;
  } catch {
    res.writeHead(400, Object.assign({ 'content-type': 'application/json; charset=utf-8' }, NOSNIFF));
    res.end('{"error":"bad request"}');
    return;
  }
  // dev has no API backend: answer /api/* with a JSON 404 instead of the SPA
  // shell, so API debugging gets an honest signal
  if (pathname.startsWith('/api/')) {
    res.writeHead(404, Object.assign({ 'content-type': 'application/json; charset=utf-8' }, NOSNIFF));
    res.end('{"error":"not found"}');
    return;
  }
  serveStatic(req, res, pathname, DIR, {
    cache: () => 'no-store',
    send: (res2, code, type, cache, body, extra) => {
      // content-length like prod's send() — dev used to ship EVERY response
      // chunked, so HEAD/proxy/preload semantics observed against prod could
      // not be reproduced here (dev/prod drift, invisible until it bit)
      const noBody = body == null || code === 204 || code === 304;
      const buf = noBody ? null : (Buffer.isBuffer(body) ? body : Buffer.from(String(body)));
      res2.writeHead(code, Object.assign(
        { 'content-type': type, 'cache-control': cache },
        noBody ? {} : { 'content-length': buf.length },
        NOSNIFF, extra));
      res2.end(buf);
    },
  });
});
// same hygiene as server.js: bind failures (a second dev server, a running
// prod instance) must exit clean-and-loud, not detonate as an unhandled
// 'error' stack — and slow-loris idling shouldn't outlive Node's 300s default
const HOST = process.env.HOST || '127.0.0.1';
// this server has NO auth and NO rate limiting — an operator pointing HOST at
// a non-loopback address must hear about it before the port opens
if (!['127.0.0.1', 'localhost', '::1'].includes(HOST)) {
  console.warn(`[dev] HOST=${HOST} is NOT loopback — nocache server has no auth/rate-limiting; refusing to be exposed accidentally is on you.`);
}
server.requestTimeout = floorEnv('REQUEST_TIMEOUT_MS', 120000, { min: 0 }, 1000);
server.keepAliveTimeout = floorEnv('KEEPALIVE_TIMEOUT_MS', 35000, { min: 0 }, 1000);
server.headersTimeout = Math.max(60000, server.keepAliveTimeout + 5000);
server.on('error', e => {
  console.error(`dev server failed to listen on ${HOST}:${PORT}: ${e && (e.code || e.message)}`);
  process.exit(1);
});
server.listen(PORT, HOST, () =>
  console.log('nocache server on http://' + HOST + ':' + PORT));
