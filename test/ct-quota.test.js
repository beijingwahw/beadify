'use strict';
/* P1-1 (15-RE-AUDIT): the Content-Type gate must run BEFORE the write
   rate limiter. A cross-site no-cors POST with text/plain is exactly the
   threat model the CT gate documents — if those 400s burn rate-limit
   tokens, any hostile page can spend all 10 hourly write tokens on the
   visitor's IP and lock their real saves out for the whole window. This
   suite drives 12 bogus-CT POSTs at a db-off server and then proves a
   well-formed JSON POST is still admitted by the limiter (503 = db off,
   NOT 429). Under the old ordering the 12 rejects exhausted the bucket and
   the 13th request was 429.
   P3-2 extends the same discipline to the id-format gate on GET/DELETE
   (see the legs below). */
const assert = require('node:assert');
const path = require('node:path');
const { PORTS, dbEnvClean, killTree, startServer } = require('./helpers');

const PORT = PORTS.ctquota;
const BASE = `http://127.0.0.1:${PORT}`;

async function main() {
  // helpers.startServer kills the child's whole tree on any start failure —
  // the hand-copied wrapper's timeout reject used to leak an orphan (P2-28)
  const srv = await startServer({
    script: path.join(__dirname, '..', 'server.js'),
    env: dbEnvClean(Object.assign({}, process.env, { PORT: String(PORT), HOST: '127.0.0.1' })),
  });
  try {
    let r = await fetch(BASE + '/api/health');
    assert.strictEqual(r.status, 200, 'health 200');

    // 12 cross-site-shaped POSTs (more than the 10/hour write limit): every
    // one must bounce on the CT gate with 400
    for (let i = 0; i < 12; i++) {
      r = await fetch(BASE + '/api/patterns', {
        method: 'POST', headers: { 'content-type': 'text/plain' }, body: 'not json',
      });
      assert.strictEqual(r.status, 400, `bogus-CT POST #${i + 1} -> 400`);
    }

    // the limiter must NOT have spent a single token on those rejects: a
    // well-formed JSON POST passes the bucket and reaches the (absent) DB.
    // 429 here is the regression signature of the old ordering
    r = await fetch(BASE + '/api/patterns', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ gridW: 2, gridH: 2, data: 'AAAAAAAA' }),
    });
    assert.notStrictEqual(r.status, 429, 'CT-rejected POSTs must not consume the write quota');
    assert.strictEqual(r.status, 503, 'db-off JSON POST reaches the DB layer (503), not the limiter');

    // ---- P3-2: the cheap id-format gate runs BEFORE the limiter (GET/DELETE) ----
    // Same discipline as the CT gate: a malformed id is a stateless 400 and
    // must not burn the per-IP quota — a hostile page can point img/href at
    // /api/patterns/<garbage> and ride the visitor's read/delete buckets.
    // Proof: saturate a bucket with WELL-FORMED ids until it answers 429,
    // then a malformed id must still answer 400 — under the old ordering
    // (limiter first) it answered 429 and every reject had cost a token.
    // Delete bucket (20/hour): well-formed ids without a token answer 401
    // AFTER consuming one; drive until saturated, then the malformed probe.
    const del = '00000000-0000-0000-0000-000000000000';
    let dSat = false, dguard = 0;
    while (!dSat && dguard < 40) {
      dguard++;
      r = await fetch(BASE + '/api/patterns/' + del, { method: 'DELETE' });
      assert.ok(r.status === 401 || r.status === 429, `delete drive ${dguard}: only 401/429, got ${r.status}`);
      if (r.status === 429) dSat = true;
    }
    assert.ok(dSat && dguard < 40, `delete bucket reached 429 after ${dguard} well-formed deletes`);
    r = await fetch(BASE + '/api/patterns/not-a-uuid', { method: 'DELETE' });
    assert.strictEqual(r.status, 400, 'malformed-id DELETE -> 400 even on a saturated bucket (gate precedes limiter)');
    // Read bucket (300/10min): well-formed single GETs answer 503 (db off)
    // with a token consumed each; then the malformed probe
    let rSat = false, rguard = 0;
    while (!rSat && rguard < 340) {
      rguard++;
      r = await fetch(BASE + '/api/patterns/' + del);
      assert.ok(r.status === 503 || r.status === 429, `read drive ${rguard}: only 503/429, got ${r.status}`);
      if (r.status === 429) rSat = true;
    }
    assert.ok(rSat && rguard < 340, `read bucket reached 429 after ${rguard} well-formed GETs`);
    r = await fetch(BASE + '/api/patterns/not-a-uuid');
    assert.strictEqual(r.status, 400, 'malformed-id GET -> 400 even on a saturated bucket (gate precedes limiter)');
  } finally {
    // P3-19: whole-tree kill + BOUNDED exit wait — the bare srv.kill() with
    // an unbounded `await exit` hung the suite until the runner's 120s
    // watchdog whenever the child wedged; killTree matches helpers'
    // discipline and the 5s cap turns a wedged child into a delayed finish
    killTree(srv);
    await new Promise(resolve => {
      const t = setTimeout(resolve, 5000);
      srv.once('exit', () => { clearTimeout(t); resolve(); });
    });
  }
  console.log('   ct-quota: CT gate + id-format gate precede their limiters (12x text/plain 400 + bad-id 400 on saturated buckets)');
}

module.exports = main().catch(e => { console.error(e); process.exit(1); });
