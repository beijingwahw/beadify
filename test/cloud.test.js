'use strict';
const assert = require('node:assert');
// require(esm): public/js modules are real ESM (node >= 20.19)
const { Cloud: C } = require('../public/js/cloud.js');
assert.ok(C, 'Cloud exported');

function mulberry32(seed){return function(){seed|=0;seed=seed+0x6D2B79F5|0;let t=Math.imul(seed^seed>>>15,1|seed);t=t+Math.imul(t^t>>>7,61|t)^t;return((t^t>>>14)>>>0)/4294967296}}
const rnd = mulberry32(7);

// v1 roundtrip: indices 0..253 + transparent(-1)
{
  const n=1000, idx=new Int32Array(n);
  for(let i=0;i<n;i++){const r=rnd();idx[i]=r<0.1?-1:Math.floor(rnd()*254)}
  const enc=C.encode(idx);
  assert.ok(!enc.startsWith('v2:'),'small indices use v1');
  const dec=C.decode(enc,n);
  assert.deepStrictEqual(Array.from(dec),Array.from(idx),'v1 roundtrip');
}
// v2 roundtrip: large palette indices (>253) + transparent
{
  const n=500, idx=new Int32Array(n);
  for(let i=0;i<n;i++){const r=rnd();idx[i]=r<0.1?-1:Math.floor(rnd()*65535)}
  const enc=C.encode(idx);
  assert.ok(enc.startsWith('v2:'),'large indices use v2');
  const dec=C.decode(enc,n);
  assert.deepStrictEqual(Array.from(dec),Array.from(idx),'v2 roundtrip');
}
// boundary: max v1 index 253 stays v1; 254 forces v2
{
  const a=new Int32Array([0,253,-1,253]);
  assert.ok(!C.encode(a).startsWith('v2:'),'253 fits v1');
  const b2=new Int32Array([0,254,-1]);
  assert.ok(C.encode(b2).startsWith('v2:'),'254 needs v2');
  assert.deepStrictEqual(Array.from(C.decode(C.encode(b2),3)),[0,254,-1],'254 roundtrip');
}
// v1 decoder also handles legacy plain base64 produced elsewhere
{
  const bytes=new Uint8Array([0,1,2,255,253]);
  let bin='';for(const v of bytes)bin+=String.fromCharCode(v);
  const dec=C.decode(btoa(bin),5);
  assert.deepStrictEqual(Array.from(dec),[0,1,2,-1,253],'legacy decode');
}
// palettePayload shape
{
  const PAL=[{name:'白',code:'A1',hex:'#fff'},{name:'黑',code:'A2',hex:'#000'}];
  const pl=C.palettePayload([[0,3],[1,5]],PAL);
  assert.deepStrictEqual(pl,[{idx:0,name:'白',code:'A1',hex:'#fff',count:3},{idx:1,name:'黑',code:'A2',hex:'#000',count:5}],'palettePayload');
}
// corrupt payloads must throw (never silent zero-fill)
{
  assert.throws(()=>C.decode(btoa('\x00\x01'),5),'truncated v1 throws');
  assert.throws(()=>C.decode('v2:'+btoa('\x00\x00\x01\x00'),5),'truncated v2 throws');
  assert.throws(()=>C.decode(null,4),'null throws');
  assert.throws(()=>C.decode('!!!not-base64!!!',4),'invalid base64 throws');
}
console.log('   v1/v2 encode-decode roundtrips + boundary + legacy + palettePayload + corrupt-rejection');

// delete-token surface: localStorage lookup + explicit override (the IndexedDB
// vault in localdb.js rescues tokens through remove(id, token))
module.exports = (async () => {
  const saved = {};
  // save/restore (NOT delete): node's global fetch is a lazy getter — deleting
  // it would poison this process's own async tails. run.js gives each suite
  // its own child process, so the finally-restore is repo-wide hygiene (a
  // failed assertion must not leak the never-resolving hangFetch), not a
  // cross-suite concern
  const prevFetch = global.fetch, prevLS = global.localStorage;
  // ref'd heartbeat holding AbortSignal.timeout's internal timer alive — must
  // also die in the finally, or a mid-test failure would hang the process
  let hb = null;
  try {
    global.localStorage = {
      getItem: k => (k in saved ? saved[k] : null),
      setItem: (k, v) => { saved[k] = String(v); },
      removeItem: k => { delete saved[k]; },
    };
    saved['beadify:delTokens:v1'] = JSON.stringify({ 'id-1': 'tok-local' });
    assert.strictEqual(C.getToken('id-1'), 'tok-local', 'getToken reads the localStorage copy');
    assert.strictEqual(C.getToken('id-2'), null, 'unknown token -> null');

    const calls = [];
    global.fetch = (u, o) => {
      calls.push(o);
      return Promise.resolve({ ok: true, headers: { get: () => 'application/json' }, json: () => Promise.resolve({ ok: true }) });
    };
    await C.remove('id-1');
    assert.strictEqual(calls[0].headers['x-delete-token'], 'tok-local', 'remove falls back to the stored token');
    await C.remove('id-2', 'tok-vault');
    assert.strictEqual(calls[1].headers['x-delete-token'], 'tok-vault', 'explicit token overrides the store');
    assert.strictEqual(calls.length, 2, 'exactly two DELETEs issued');
    // no token at all -> no header, server will answer 401 (owner's problem)
    await C.remove('id-3');
    assert.ok(!('x-delete-token' in calls[2].headers), 'missing token sends no header');

    // ---- saveToken LRU: a re-save refreshes the insertion position ----
    // oldest-first eviction keys off Object key order; a plain re-assignment
    // kept the ORIGINAL position, so the cap could evict a just-re-saved
    // token while a stale one survived
    saved['beadify:delTokens:v1'] = JSON.stringify({ 'id-a': 't1', 'id-b': 't2' });
    C.saveToken('id-a', 't1-new');
    assert.deepStrictEqual(
      Object.keys(JSON.parse(saved['beadify:delTokens:v1'])),
      ['id-b', 'id-a'],
      're-saved token moves to the freshest (last) position');
    assert.strictEqual(
      JSON.parse(saved['beadify:delTokens:v1'])['id-a'], 't1-new',
      're-save also updates the token value');

    // ---- save/load/list/sharedId: direct surface (audit: 零覆盖) ----
    {
      const seen = [];
      global.fetch = (u, o) => {
        seen.push({ url: u, opts: o });
        return Promise.resolve({ ok: true, headers: { get: () => 'application/json' }, json: () => Promise.resolve({ ok: true, id: 'sv-1', delToken: 'tok-save' }) });
      };
      const payload = { gridW: 2, gridH: 2, mode: 'perfect', data: 'QUJD', palette: [], thumb: null };
      const res = await C.save('测试图纸', payload);
      assert.strictEqual(res.id, 'sv-1', 'save resolves the server reply');
      assert.strictEqual(seen[0].url, '/api/patterns', 'save POSTs /api/patterns');
      assert.strictEqual(seen[0].opts.method, 'POST', 'save is a POST');
      assert.strictEqual(seen[0].opts.headers['content-type'], 'application/json', 'save sends JSON');
      const body = JSON.parse(seen[0].opts.body);
      assert.strictEqual(body.name, '测试图纸', 'save body carries the name');
      assert.strictEqual(body.data, 'QUJD', 'save body carries the payload');
      assert.strictEqual(C.getToken('sv-1'), 'tok-save', 'save vaults the returned delete token');

      await C.load('x&y');
      assert.strictEqual(seen[1].url, '/api/patterns/x%26y', 'load GETs the URL-ENCODED id (a raw & would truncate the query)');

      await C.list();
      assert.strictEqual(seen[2].url, '/api/patterns', 'list without a cursor is the bare path');
      await C.list('cur@1');
      assert.strictEqual(seen[3].url, '/api/patterns?cursor=cur%401', 'list passes the composite cursor through, encoded');
    }
    // list() shape mapping: passthrough + missing-field defaults
    {
      global.fetch = () => Promise.resolve({ ok: true, headers: { get: () => 'application/json' }, json: () => Promise.resolve({ ok: true, patterns: [{ id: 'p1' }], next: 'c2' }) });
      assert.deepStrictEqual(await C.list(), { patterns: [{ id: 'p1' }], next: 'c2' }, 'list maps the reply shape verbatim');
      global.fetch = () => Promise.resolve({ ok: true, headers: { get: () => 'application/json' }, json: () => Promise.resolve({ ok: true }) });
      assert.deepStrictEqual(await C.list(), { patterns: [], next: null }, 'absent patterns/next default to []/null');
    }
    // sharedId: the ?p= query drives URL auto-load (plain object stub for
    // location — node has no global location)
    {
      const prevLoc = global.location;
      global.location = { search: '?p=abc%2Fdef' };
      assert.strictEqual(C.sharedId(), 'abc/def', 'sharedId reads and DECODES ?p=');
      global.location = { search: '' };
      assert.strictEqual(C.sharedId(), null, 'no ?p= -> null (no auto-load)');
      if (prevLoc === undefined) delete global.location; else global.location = prevLoc;
    }

    // ---- bounded fetch: a stalled network must reject, not hang the UI ----
    // hangFetch mimics real fetch abort semantics: forever-pending until the
    // signal fires, then rejects with the signal's reason (TimeoutError for
    // AbortSignal.timeout)
    function hangFetch(url, opts) {
      calls.push(opts);
      return new Promise((_, rej) => {
        if (opts && opts.signal) {
          opts.signal.addEventListener('abort', () => rej(opts.signal.reason
            || Object.assign(new Error('aborted'), { name: 'TimeoutError' })));
        }
      });
    }
    global.fetch = hangFetch;
    // AbortSignal.timeout's internal timer does not keep the event loop alive —
    // hold it with a ref'd heartbeat so the abort actually fires under the runner
    hb = setInterval(() => {}, 20);
    let err = null;
    try { await C.api('/hang', { timeoutMs: 60 }); } catch (e) { err = e; }
    assert.ok(err && err.name === 'TimeoutError', 'stalled call rejects via the timeout signal');
    clearInterval(hb);
    // caller's own signal wins over the built-in deadline (plain AbortSignal
    // stub: cloud.js only passes it through, hangFetch only reads it)
    const sig = {
      reason: null,
      addEventListener(_, fn) { this._fire = fn; },
      abort(reason) { this.reason = reason; if (this._fire) this._fire(); },
    };
    const withCtl = C.api('/hang', { timeoutMs: 5000, signal: sig }).catch(e => e);
    sig.abort(Object.assign(new Error('user navigated away'), { name: 'AbortError' }));
    const aborted = await withCtl;
    assert.strictEqual(aborted.name, 'AbortError', 'caller-provided signal takes precedence');
    // environments without AbortSignal.timeout (old evergreen): api() builds a
    // manual AbortController + timer fallback — the signal must NEVER be
    // undefined (a signal-less fetch could hang forever); the call still works
    const prevTO = AbortSignal.timeout;
    AbortSignal.timeout = undefined;
    try {
      global.fetch = (u, o) => { calls.push(o); return Promise.resolve({ ok: true, headers: { get: () => null }, text: () => Promise.resolve('') }); };
      const body = await C.api('/hang');
      assert.strictEqual(body, '', 'no AbortSignal.timeout -> manual fallback, no crash');
      const sent = calls[calls.length - 1].signal;
      assert.ok(sent && sent.aborted === false, 'fallback arms a live signal (never undefined)');
      // OLD-ENGINE reclassification (audit: abort(reason) 被旧引擎忽略): an
      // engine without abort(reason) downgrades our TimeoutError reason to a
      // generic AbortError — api() must restore the native-path semantics or
      // the UI shows 「网络请求已取消」 (user-cancel copy) for a factual timeout
      global.fetch = (u, o) => new Promise((_, rej) => {
        o.signal.addEventListener('abort', () => rej(Object.assign(new Error('aborted'), { name: 'AbortError' })));
      });
      let terr = null;
      try { await C.api('/slow', { timeoutMs: 50 }); } catch (e) { terr = e; }
      assert.ok(terr && terr.name === 'TimeoutError', 'a manual-deadline AbortError from an old engine reclassifies to TimeoutError');
    } finally {
      AbortSignal.timeout = prevTO;
    }

    console.log('   delete-token lookup + remove() override + tokenless DELETE + save/load/list/sharedId direct + bounded-fetch timeout/abort + old-engine TimeoutError reclassification');
  } finally {
    if (hb) clearInterval(hb);
    global.fetch = prevFetch; global.localStorage = prevLS;
  }
})();
