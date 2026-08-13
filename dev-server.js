/* Beadify · no-cache static server for dev testing.
   Pure static (no API/DB) on purpose: serves public/ with no-store headers
   so dev edits are picked up instantly. Shared serving logic lives in
   lib/static.js (same MIME table, containment checks and SPA fallback as
   server.js — the only difference is cache-control). */
'use strict';
const http = require('node:http'), path = require('node:path');
const { serveStatic } = require('./lib/static');
const PORT = Number(process.env.PORT) || 3000;
const DIR = path.join(__dirname, 'public');
http.createServer((req, res) => {
  const pathname = new URL(req.url, 'http://x').pathname;
  serveStatic(req, res, pathname, DIR, {
    cache: () => 'no-store',
    send: (res2, code, type, cache, body) => {
      res2.writeHead(code, { 'content-type': type, 'cache-control': cache });
      res2.end(body);
    },
  });
}).listen(PORT, '0.0.0.0', () => console.log('nocache server on ' + PORT));