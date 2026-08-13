/* Beadify · no-cache static server for dev testing.
   Pure static (no API/DB) on purpose: serves public/ with no-cache headers
   so dev edits are picked up instantly. Keep the MIME table in sync with
   server.js. */
'use strict';
const http = require('node:http'), fs = require('node:fs'), path = require('node:path');
const PORT = Number(process.env.PORT) || 3000;
const DIR = path.join(__dirname, 'public');
const MIME = {
  '.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8',
  '.js':'text/javascript; charset=utf-8','.svg':'image/svg+xml',
  '.json':'application/json','.webmanifest':'application/manifest+json',
  '.png':'image/png','.ico':'image/x-icon','.woff':'font/woff','.woff2':'font/woff2',
};
http.createServer((req, res) => {
  let p;
  try { p = decodeURIComponent(new URL(req.url, 'http://x').pathname); } catch (e) { res.writeHead(400); res.end('400'); return; }
  if (p.indexOf('\u0000') >= 0) { res.writeHead(400); res.end('400'); return; }
  if (p === '/') p = '/index.html';
  const fp = path.normalize(path.join(DIR, p));
  if (fp !== DIR && !fp.startsWith(DIR + path.sep)) { res.writeHead(403); res.end('403'); return; }
  fs.readFile(fp, (e, b) => {
    if (e) { res.writeHead(404); res.end('404'); return; }
    res.writeHead(200, {
      'content-type': MIME[path.extname(fp).toLowerCase()] || 'application/octet-stream',
      'cache-control': 'no-store',
    });
    res.end(b);
  });
}).listen(PORT, '0.0.0.0', () => console.log('nocache server on ' + PORT));
