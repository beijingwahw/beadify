'use strict';
const assert = require('node:assert');
const { spawn } = require('node:child_process');
const path = require('node:path');
const http = require('node:http');

const PORT = 3999, BASE = `http://127.0.0.1:${PORT}`;

// raw HTTP request (fetch would normalize/validate the path client-side)
function rawRequest(rawPath) {
  return new Promise(resolve => {
    const req = http.request({ host: '127.0.0.1', port: PORT, path: rawPath, method: 'GET' }, res => {
      let body = '';
      res.on('data', d => body += d);
      res.on('end', () => resolve({ status: res.statusCode, body, headers: res.headers }));
    });
    req.on('error', () => resolve({ status: 0, body: '', headers: {} }));
    req.end();
  });
}

function startServer() {
  return new Promise((resolve, reject) => {
    const p = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], {
      env: Object.assign({}, process.env, { PORT: String(PORT), HOST: '127.0.0.1' }),
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '';
    const t = setTimeout(() => reject(new Error('server start timeout\n' + out)), 5000);
    p.stdout.on('data', d => { out += d; if (out.includes('Beadify server')) { clearTimeout(t); resolve(p); } });
    p.stderr.on('data', d => { out += d; });
    p.on('exit', code => reject(new Error('server exited early: ' + code + '\n' + out)));
  });
}

async function main() {
  // no SUPABASE_* env -> cloud disabled path
  delete process.env.SUPABASE_URL; delete process.env.SUPABASE_ANON_KEY; delete process.env.SUPABASE_INSTANCE_ID;
  const srv = await startServer();
  try {
    // health
    let r = await fetch(BASE + '/api/health');
    assert.strictEqual(r.status, 200, 'health 200');
    assert.deepStrictEqual(await r.json(), { ok: true, db: false }, 'health body (db off)');

    // static
    r = await fetch(BASE + '/');
    assert.strictEqual(r.status, 200, 'index 200');
    assert.ok((await r.text()).includes('Beadify'), 'index html served');
    assert.ok((r.headers.get('cache-control') || '').includes('no-cache'), 'html no-cache');
    r = await fetch(BASE + '/sw.js');
    assert.strictEqual(r.status, 200, 'sw 200');
    assert.ok((r.headers.get('cache-control') || '').includes('no-cache'), 'sw.js no-cache');
    r = await fetch(BASE + '/manifest.webmanifest');
    assert.ok((r.headers.get('cache-control') || '').includes('no-cache'), 'manifest no-cache');
    r = await fetch(BASE + '/js/app.js');
    assert.strictEqual(r.status, 200, 'js served');
    assert.ok((r.headers.get('cache-control') || '').includes('max-age'), 'assets cached');

    // hardened security headers on every response
    const h = r.headers;
    assert.ok((h.get('x-content-type-options') || '').includes('nosniff'), 'nosniff');
    assert.strictEqual(h.get('x-frame-options'), 'DENY', 'x-frame-options');
    assert.strictEqual(h.get('referrer-policy'), 'no-referrer', 'referrer-policy');
    const csp = h.get('content-security-policy') || '';
    assert.ok(csp.includes("default-src 'self'"), 'csp default-src');
    assert.ok(csp.includes("frame-ancestors 'none'"), 'csp frame-ancestors');
    assert.ok(csp.includes('img-src'), 'csp img-src');

    // SPA fallback for extensionless paths
    r = await fetch(BASE + '/some/route');
    assert.strictEqual(r.status, 200, 'spa fallback');

    // path traversal must be blocked (encoded dot-dot survives URL normalization)
    r = await fetch(BASE + '/%2e%2e/server.js');
    assert.ok(r.status === 403 || r.status === 404, 'traversal blocked, got ' + r.status);
    r = await fetch(BASE + '/js/%2e%2e/%2e%2e/server.js');
    assert.ok(r.status === 403 || r.status === 404, 'nested traversal blocked, got ' + r.status);

    // malformed percent-encoding must NOT crash the server (URIError guard)
    r = await rawRequest('/%zz');
    assert.strictEqual(r.status, 400, 'malformed percent -> 400, got ' + r.status);
    // null bytes rejected (fs would throw on them)
    r = await rawRequest('/a%00b.png');
    assert.strictEqual(r.status, 400, 'null byte -> 400, got ' + r.status);
    // encoded traversal resolves to the SPA shell or an error — never a leaked file
    r = await rawRequest('/%2e%2e/%2e%2e/server.js');
    assert.ok(r.status === 403 || r.status === 404 || /<title>Beadify/.test(r.body),
      'deep traversal neutralized, got ' + r.status);
    r = await fetch(BASE + '/api/health');
    assert.strictEqual(r.status, 200, 'server alive after malformed requests');

    // unknown API routes return JSON 404, never the SPA shell
    r = await fetch(BASE + '/api/nope');
    assert.strictEqual(r.status, 404, 'unknown api -> 404');
    assert.ok((r.headers.get('content-type') || '').includes('json'), 'unknown api -> JSON');

    // POST validation (all before DB -> 400 even with cloud disabled)
    r = await fetch(BASE + '/api/patterns', { method: 'POST', body: 'not json' });
    assert.strictEqual(r.status, 400, 'invalid JSON -> 400');
    r = await fetch(BASE + '/api/patterns', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ gridW: 0, gridH: 10, data: 'AAAA' }),
    });
    assert.strictEqual(r.status, 400, 'bad grid -> 400');
    r = await fetch(BASE + '/api/patterns', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ gridW: 2, gridH: 2, data: 'AA==' }), // wrong length for 4 cells
    });
    assert.strictEqual(r.status, 400, 'data length mismatch -> 400');
    // v2 length WITHOUT the 'v2:' prefix is invalid (would decode as corrupt v1)
    r = await fetch(BASE + '/api/patterns', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ gridW: 2, gridH: 2, data: 'AAAAAAAAAAAAAAA' }), // 15 chars = v2 length, no prefix
    });
    assert.strictEqual(r.status, 400, 'v2-length without prefix -> 400');
    // 'v2:' prefix with wrong body length is invalid too
    r = await fetch(BASE + '/api/patterns', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ gridW: 2, gridH: 2, data: 'v2:AAAA' }),
    });
    assert.strictEqual(r.status, 400, 'v2 prefix wrong length -> 400');

    // oversized body (> 6MB) -> 413 with the connection kept writable
    r = await fetch(BASE + '/api/patterns', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ gridW: 256, gridH: 256, data: 'A'.repeat(6 * 1024 * 1024 + 1024) }),
    });
    assert.strictEqual(r.status, 413, 'oversized POST -> 413 (got ' + r.status + ')');
    assert.strictEqual((await r.json()).error, 'payload too large', '413 body');

    // well-formed POST but DB disabled -> 503 db-disabled (v1 and v2 shapes)
    const v1 = btoa('\x00\x01\x02\xff'); // 4 cells -> 8 chars base64
    const v2 = 'v2:' + btoa('\x00\x00\x01\x00\x02\x00\xff\xff'); // 4 cells -> 8 bytes -> 12 chars
    const good = { name: 't', gridW: 2, gridH: 2, mode: 'perfect', brand: 'mard', tier: 96, data: v1 };
    r = await fetch(BASE + '/api/patterns', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(good),
    });
    assert.strictEqual(r.status, 503, 'valid POST without db -> 503');
    assert.strictEqual((await r.json()).code, 'db-disabled', 'db-disabled code');
    r = await fetch(BASE + '/api/patterns', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify(Object.assign({}, good, { data: v2 })),
    });
    assert.strictEqual(r.status, 503, 'valid v2 POST without db -> 503');

    // GET also 503 without db
    r = await fetch(BASE + '/api/patterns');
    assert.strictEqual(r.status, 503, 'list without db -> 503');
    // single GET by id also 503 without db (validation happens on DB path)
    r = await fetch(BASE + '/api/patterns/00000000-0000-0000-0000-000000000000');
    assert.strictEqual(r.status, 503, 'single GET without db -> 503');
    // unsupported method -> deterministic 405 even with DB disabled
    r = await fetch(BASE + '/api/patterns', { method: 'PUT' });
    assert.strictEqual(r.status, 405, 'PUT -> 405 (got ' + r.status + ')');
    assert.ok((r.headers.get('content-type') || '').includes('json'), '405 is JSON');

    // DELETE with malformed id -> 400
    r = await fetch(BASE + '/api/patterns/not-a-uuid', { method: 'DELETE' });
    assert.strictEqual(r.status, 400, 'bad delete id -> 400');
    // DELETE with a valid id but no delete token -> 401 (token check precedes DB)
    r = await fetch(BASE + '/api/patterns/00000000-0000-0000-0000-000000000000', { method: 'DELETE' });
    assert.strictEqual(r.status, 401, 'delete without token -> 401');

    // delete rate limit is a separate bucket (20/hour); the 2 DELETEs above
    // already counted, so 18 more pass then the 21st is rejected
    const del = '00000000-0000-0000-0000-000000000000';
    let dlast = null;
    for (let i = 0; i < 18; i++) {
      dlast = await fetch(BASE + '/api/patterns/' + del, { method: 'DELETE' });
      assert.strictEqual(dlast.status, 401, 'delete bucket ' + (i + 3) + ' still accepted');
    }
    dlast = await fetch(BASE + '/api/patterns/' + del, { method: 'DELETE' });
    assert.strictEqual(dlast.status, 429, '21st delete within an hour -> 429 (got ' + dlast.status + ')');
    assert.ok(dlast.headers.get('retry-after'), 'delete retry-after present');

    // write rate limit: 10/hour per IP; the 8 POSTs above already counted
    let last = null;
    for (let i = 0; i < 4; i++) {
      last = await fetch(BASE + '/api/patterns', {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(good),
      });
      if (i < 2) assert.strictEqual(last.status, 503, 'writes 9-10 still accepted (503 no-db)');
    }
    assert.strictEqual(last.status, 429, '11th write within an hour -> 429 (got ' + last.status + ')');
    assert.ok(last.headers.get('retry-after'), 'retry-after present');
    // forged X-Forwarded-For must NOT bypass the rate limit (TRUST_PROXY off by default)
    const forged = await fetch(BASE + '/api/patterns', {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': '8.8.8.8' },
      body: JSON.stringify(good),
    });
    assert.strictEqual(forged.status, 429, 'forged XFF still rate-limited (got ' + forged.status + ')');
    // forged XFF must not bypass the read path either (same socket -> db-disabled 503, not a fresh-IP free pass)
    const forgedRead = await fetch(BASE + '/api/patterns', { headers: { 'x-forwarded-for': '8.8.8.8' } });
    assert.strictEqual(forgedRead.status, 503, 'forged XFF read still on same socket (got ' + forgedRead.status + ')');
  } finally {
    srv.kill();
  }
}

module.exports = main().then(() =>
  console.log('   health/static/security-headers/traversal/validation/413/405/503/rate-limits/XFF-spoof'));
