'use strict';
/* LocalDB v3 (pattern library + token vault) tests over a deterministic
   in-memory IndexedDB mock — no real browser needed. Covers:
   - library roundtrip: add/list (light, ts-desc, thumbs kept)/get (history
     joined)/remove — list streams via openCursor
   - automatic v1 -> v3 migration of the legacy single 'current' record,
     INCLUDING dropping the legacy store in the same upgrade transaction;
     deterministic legacy ids ('legacy:<ts>' / 'legacy:current'); a fault
     injected MID-migration rolls the upgrade back wholesale (v1 data intact,
     no partial stores) and a later open retries cleanly
   - cross-tab versionchange steps aside, abnormal onclose resets the handle
   - token vault put/get
   - localStorage fallback when IndexedDB is absent: newest-FB_MAX cap, no
     history, quota pressure sheds oldest patterns but never the tokens, a
     record too big to fit even alone REJECTS the save (no wipe-as-success),
     returned rows are DEEP clones (shared references would poison the store)
   - available() probes one real open (500ms-bounded), not just the identifier
   - error paths (injected open failure / tx abort / request error / blocked):
     every failure REJECTS the operation (never hangs) and resets the cached
     handle so a retry can succeed; a blocked open that NEVER releases fails
     within a bounded wait (typed BlockedError, close-other-tabs message) */
const assert = require('node:assert');

// ---- minimal IndexedDB mock (only the surface localdb.js touches) ----
// stores live in `databases`; a seeded entry simulates a pre-v3 database.
// `ctl` injects failures (all optional):
//   failOpens: N     the next N open() calls fire onerror (open error paths)
//   hangOpen: true   open() never fires any event (availability probe timeout)
//   fireBlocked      upgrading opens fire onblocked before proceeding
//   blockHold        upgrading opens fire onblocked and NEVER settle (an old
//                    tab holding the previous version); ctl.held keeps the
//                    pending request so a test can release it late
//   abortStore       readwrite transactions touching this store ABORT
//   failReqStore     requests against this store fire onerror (until cleared)
// inside VERSIONCHANGE transactions a failed request aborts the upgrade and
// rolls it back wholesale (version bump, created stores, migrated rows) —
// real IDB semantics the migration-atomicity test relies on.
function createMockIDB(databases, ctl = {}) {
  const defer = (fn) => Promise.resolve().then(fn);
  function makeDB(entry) {
    const db = {
      get version() { return entry.version; },
      objectStoreNames: { contains: (n) => entry.stores.has(n) },
      createObjectStore(n, opts) { entry.stores.set(n, { keyPath: opts && opts.keyPath, map: new Map() }); return {}; },
      // only legal during upgradeneeded (real IDB throws elsewhere); the v3
      // upgrade calls it to finally drop the lingering v1 'patterns' store
      deleteObjectStore(n) { entry.stores.delete(n); },
      transaction(names, mode) {
        // real IDB: a CLOSED connection refuses new transactions
        // (InvalidStateError). Without this the mock's close() had no
        // invalidation semantics — localdb code that kept transacting on a
        // closed handle stayed green (audit: close 无失效语义)
        if (db.__closed) throw Object.assign(new Error('InvalidStateError: connection is closed'), { name: 'InvalidStateError' });
        return makeTx(entry, names, mode);
      },
      // close() + connection bookkeeping: real IDB fires 'versionchange' on
      // open handles when another tab wants to upgrade, and the upgrade can
      // only proceed once every old handle has called close(). 'close' (the
      // abnormal-closure event) is armed by localdb but fired by the browser.
      close() { entry.openConns.delete(db); db.__closed = true; },
      onversionchange: null,
      onclose: null,
      __closed: false,
    };
    entry.openConns = entry.openConns || new Set();
    entry.openConns.add(db);
    entry.openCount = (entry.openCount || 0) + 1;
    return db;
  }
  function maybeComplete(tx) {
    if (tx.__pending === 0 && !tx.__fired) {
      tx.__fired = true;
      defer(() => { if (tx.oncomplete) tx.oncomplete(); });
    }
  }
  function makeTx(entry, names, mode) {
    const nameList = Array.isArray(names) ? names : [names];
    // injectable abort: the tx fires onabort+onerror and every one of its
    // requests fails with the tx error — exercises localdb's rejection branches
    const doomed = mode === 'readwrite' && !!ctl.abortStore && nameList.includes(ctl.abortStore);
    const tx = {
      mode,
      oncomplete: null, onerror: null, onabort: null,
      error: doomed ? new Error('InjectedAbortError') : null,
      __pending: 0, __fired: false,
    };
    if (doomed) defer(() => { if (tx.onabort) tx.onabort({ target: tx }); if (tx.onerror) tx.onerror({ target: tx }); });
    tx.objectStore = (n) => {
      const st = entry.stores.get(n);
      if (!st) throw new Error('NoSuchStore: ' + n);
      const op = (run) => {
        const rq = { result: undefined, error: null, onsuccess: null, onerror: null };
        tx.__pending++;
        defer(() => {
          if (doomed) { // aborted transactions reject their requests
            rq.error = tx.error;
            if (rq.onerror) rq.onerror({ target: rq });
            tx.__pending--; maybeComplete(tx);
            return;
          }
          if (ctl.failReqStore === n) { // injectable request-level failure
            rq.error = new Error('InjectedRequestError');
            // real IDB: an un-preventDefaulted request error aborts the whole
            // version-change transaction — the upgrade must roll back
            if (tx.mode === 'versionchange') { tx.__aborted = true; tx.__err = rq.error; }
            if (rq.onerror) rq.onerror({ target: rq });
            tx.__pending--; maybeComplete(tx);
            return;
          }
          try { run(rq); if (rq.onsuccess) rq.onsuccess({ target: rq }); }
          catch (e) { rq.error = e; if (rq.onerror) rq.onerror({ target: rq }); }
          tx.__pending--;
          maybeComplete(tx);
        });
        return rq;
      };
      return {
        put(val, key) {
          return op(rq => {
            const k = key != null ? key : (st.keyPath ? val[st.keyPath] : undefined);
            if (k == null) throw new Error('DataError: no key');
            st.map.set(k, val); rq.result = k;
          });
        },
        get(key) { return op(rq => { rq.result = st.map.get(key); }); },
        delete(key) { return op(rq => { st.map.delete(key); }); },
        getAll() { return op(rq => { rq.result = [...st.map.values()]; }); },
        // primary-key order cursor; continuations are deferred but not counted
        // against tx completion (no localdb path awaits oncomplete of a cursor)
        openCursor() {
          const rq = { result: null, error: null, onsuccess: null, onerror: null };
          tx.__pending++;
          defer(() => {
            try {
              const keys = [...st.map.keys()];
              let i = 0;
              const step = () => {
                rq.result = i < keys.length
                  ? { value: st.map.get(keys[i++]), continue() { defer(step); } }
                  : null;
                if (rq.onsuccess) rq.onsuccess({ target: rq });
              };
              step();
            } catch (e) {
              rq.error = e; if (rq.onerror) rq.onerror({ target: rq });
            } finally {
              tx.__pending--; maybeComplete(tx);
            }
          });
          return rq;
        },
        clear() { return op(rq => { st.map.clear(); }); },
      };
    };
    return tx;
  }
  return {
    open(name, ver) {
      const entry = databases[name] || (databases[name] = { version: 0, stores: new Map() });
      const req = { result: null, error: null, transaction: null, onupgradeneeded: null, onsuccess: null, onerror: null, onblocked: null };
      if (ctl.failOpens > 0) {
        ctl.failOpens--;
        defer(() => { req.error = new Error('InjectedOpenError'); if (req.onerror) req.onerror({ target: req }); });
        return req;
      }
      defer(() => {
        if (ctl.hangOpen) return; // never settles — the probe's timeout branch
        if (ver != null && ver > entry.version) {
          if (ctl.blockHold) {
            // another tab never releases the old version: fire onblocked and
            // never settle — localdb's blocked timeout must reject; ctl.held
            // lets the test release the block (fire success) late
            ctl.held = req;
            if (req.onblocked) req.onblocked({ target: req });
            return;
          }
          const old = entry.version; entry.version = ver;
          // real IDB rolls the WHOLE upgrade back (version bump, created
          // stores, migrated rows) when a request inside the version-change
          // transaction errors and nothing preventDefaults it — snapshot the
          // pre-upgrade state so the mock can model that atomicity
          const preStores = new Map([...entry.stores].map(([n, s]) => [n, { keyPath: s.keyPath, map: new Map(s.map) }]));
          req.result = makeDB(entry);
          // real IDB exposes the version-change transaction on the open
          // request during upgradeneeded, and localdb issues the legacy
          // carry-over requests against it
          const utx = makeTx(entry, [], 'versionchange');
          req.transaction = utx;
          if (ctl.fireBlocked && req.onblocked) req.onblocked({ target: req });
          if (req.onupgradeneeded) req.onupgradeneeded({ target: req, oldVersion: old, newVersion: ver });
          req.transaction = null;
          // real IDB fires the open success only AFTER the version-change
          // transaction commits — the carry-over puts queued inside
          // onupgradeneeded must land before anyone sees the connection
          const settle = () => {
            if (utx.__pending > 0) { defer(settle); return; }
            if (utx.__aborted) { // errored request -> tx aborted -> wholesale rollback
              entry.version = old;
              entry.stores = preStores;
              entry.openConns.delete(req.result);
              if (utx.onabort) utx.onabort({ target: utx });
              if (utx.onerror) utx.onerror({ target: utx });
              req.error = utx.__err || new Error('InjectedUpgradeAbort');
              if (req.onerror) req.onerror({ target: req });
              return;
            }
            if (req.onsuccess) req.onsuccess({ target: req });
          };
          defer(settle);
        } else {
          req.result = makeDB(entry);
          if (req.onsuccess) req.onsuccess({ target: req });
        }
      });
      return req;
    },
  };
}

// ---- localStorage mocks ----
function createMockLS() {
  const m = new Map();
  return {
    getItem: k => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => { m.set(k, String(v)); },
    removeItem: k => { m.delete(k); },
  };
}
// quota-limited variant: total stored characters bounded by `budget`
function createQuotaLS(budget) {
  const m = new Map(); let used = 0;
  const len = v => String(v).length;
  return {
    getItem: k => (m.has(k) ? m.get(k) : null),
    setItem(k, v) {
      v = String(v); const old = m.has(k) ? len(m.get(k)) : 0;
      if (used - old + len(v) > budget) throw new Error('QuotaExceededError');
      m.set(k, v); used = used - old + len(v);
    },
    removeItem(k) { if (m.has(k)) { used -= len(m.get(k)); m.delete(k); } },
  };
}

const { LocalDB } = require('../public/js/localdb.js');
const snap = (name, ts, extra) => Object.assign(
  { v: 3, gridW: 4, gridH: 4, mode: 'perfect', tier: 96, brand: 'mard', nospec: true, maxColors: 0, name, data: 'AAAAAAAA', ts }, extra);

module.exports = (async () => {
  // save originals for restore (never delete: node globals are lazy getters).
  // run.js gives every suite its OWN child process, so the finally-restore is
  // not about later suites — it keeps a failed assertion from leaking mocks
  // into this process's own teardown/async tails and matches the repo-wide
  // test hygiene convention
  const prevIDB = global.indexedDB, prevLS = global.localStorage;
  try {
    // ---- 1. library roundtrip over IndexedDB ----
    const databases = {};
    global.indexedDB = createMockIDB(databases);
    global.localStorage = createMockLS();
    LocalDB._reset();
    assert.strictEqual(await LocalDB.available(), true, 'available with a working IndexedDB (probe open succeeds)');

    const idA = await LocalDB.addPattern(snap('A', 1000, { undo: [{ w: 4, h: 4, d: 'BBBBBBBB' }], redo: [] }));
    const idB = await LocalDB.addPattern(snap('B', 2000, { thumb: 'data:image/png,x' }));
    assert.notStrictEqual(idA, idB, 'records get distinct ids');

    const rows = await LocalDB.listPatterns();
    assert.deepStrictEqual(rows.map(r => r.name), ['B', 'A'], 'list (cursor-streamed) is newest-first');
    assert.ok(!('undo' in rows[0]) && !('redo' in rows[0]), 'library records are light (no history)');
    assert.strictEqual(rows[0].thumb, 'data:image/png,x', 'thumbs stay in list rows (gallery cards render them)');
    assert.ok(!('data' in rows[0]), 'list rows never carry the pattern payload — the local gallery must not materialize every archive\'s grid just to render cards (payloads lazy-load via getPattern)');

    const full = await LocalDB.getPattern(idA);
    assert.strictEqual(full.name, 'A', 'getPattern returns the record');
    assert.deepStrictEqual(full.undo, [{ w: 4, h: 4, d: 'BBBBBBBB' }], 'history is joined back on get');
    assert.strictEqual((await LocalDB.getPattern('nope')), null, 'unknown id -> null');

    await LocalDB.removePattern(idA);
    assert.strictEqual((await LocalDB.getPattern(idA)), null, 'removed record is gone');
    assert.strictEqual((await LocalDB.listPatterns()).length, 1, 'one record left');
    const dbEntry = databases.beadify;
    assert.ok(!dbEntry.stores.get('library').map.has(idA), 'library row deleted');
    assert.ok(!dbEntry.stores.get('history').map.has(idA), 'history row deleted too');

    // ---- 2. v1 -> v3 migration of the legacy single-record store ----
    LocalDB._reset();
    const legacy = { v: 3, gridW: 2, gridH: 2, name: 'Legacy', data: 'AAAA', ts: 123, undo: [{ w: 2, h: 2, d: 'BB' }], redo: [] };
    const seeded = { beadify: { version: 1, stores: new Map([['patterns', { keyPath: null, map: new Map([['current', legacy]]) }]]) } };
    global.indexedDB = createMockIDB(seeded);
    const migrated = await LocalDB.listPatterns();
    assert.strictEqual(seeded.beadify.version, 3, 'database upgraded to DBV 3');
    assert.strictEqual(migrated.length, 1, 'legacy record migrated into the library');
    assert.strictEqual(migrated[0].name, 'Legacy', 'migrated record content intact');
    assert.strictEqual(migrated[0].gridW, 2, 'migrated record dims intact');
    assert.strictEqual(migrated[0].id, 'legacy:123', 'legacy id is deterministic (ts form)');
    assert.ok(!seeded.beadify.stores.has('patterns'), 'legacy STORE dropped at the upgrade (v2 could only delete the record)');
    const mfull = await LocalDB.getPattern(migrated[0].id);
    assert.deepStrictEqual(mfull.undo, [{ w: 2, h: 2, d: 'BB' }], 'legacy history carried over');
    assert.strictEqual((await LocalDB.listPatterns()).length, 1, 're-listing does not duplicate the migration');

    // ts-less legacy record: the deterministic id keeps two racing tabs from
    // forking the library into duplicate 'legacy:<random>' entries
    LocalDB._reset();
    const legacyNoTs = { v: 3, gridW: 2, gridH: 2, name: 'NoTs', data: 'AAAA' };
    const seeded2 = { beadify: { version: 1, stores: new Map([['patterns', { keyPath: null, map: new Map([['current', legacyNoTs]]) }]]) } };
    global.indexedDB = createMockIDB(seeded2);
    const mig2 = await LocalDB.listPatterns();
    assert.strictEqual(mig2.length, 1, 'ts-less legacy record migrated');
    assert.strictEqual(mig2[0].id, 'legacy:current', 'ts-less legacy id is the fixed legacy:current');
    assert.ok(!seeded2.beadify.stores.has('patterns'), 'store dropped here as well');

    // ---- 2.7 v1->v3 migration FAULT INJECTION (audit P2-34a): a request
    //          failing MID-migration must roll the upgrade back wholesale
    //          (the atomicity localdb.js's header claims) and a later open
    //          must retry the migration cleanly ----
    LocalDB._reset();
    const faultRec = { v: 3, gridW: 2, gridH: 2, name: 'Fault', data: 'AAAA', ts: 77, undo: [{ w: 2, h: 2, d: 'B' }], redo: [] };
    const migDBs = { beadify: { version: 1, stores: new Map([['patterns', { keyPath: null, map: new Map([['current', faultRec]]) }]]) } };
    const migCtl = { failReqStore: 'library' }; // carry-over GET ok, LIBRARY put fails mid-flight
    global.indexedDB = createMockIDB(migDBs, migCtl);
    await assert.rejects(() => LocalDB.listPatterns(), /InjectedRequestError/, 'a mid-migration request failure fails the whole open');
    const mEntry = migDBs.beadify;
    assert.strictEqual(mEntry.version, 1, 'version bump rolled back (still v1)');
    assert.ok(mEntry.stores.has('patterns'), 'legacy store restored by the rollback');
    assert.strictEqual(mEntry.stores.get('patterns').map.get('current').name, 'Fault', 'v1 data intact');
    assert.ok(!mEntry.stores.has('library') && !mEntry.stores.has('history'), 'no partially-migrated stores survive');
    // the fault clears -> the next open retries the migration from scratch
    migCtl.failReqStore = null;
    LocalDB._reset();
    const retried = await LocalDB.listPatterns();
    assert.strictEqual(mEntry.version, 3, 'retry upgrades to v3');
    assert.deepStrictEqual(retried.map(r => r.id), ['legacy:77'], 'retry migrates the legacy record exactly once');
    assert.ok(!mEntry.stores.has('patterns'), 'legacy store dropped on the clean retry');

    // ---- 2.5 cross-tab version change + abnormal close: the cached handle
    // must step aside in BOTH cases ----
    // A future DBV bump must not deadlock against old tabs: when the browser
    // fires versionchange on our cached connection, localdb closes it (letting
    // the other tab's upgrade proceed) and re-opens on the next operation
    // instead of keeping transactions on a dead handle.
    LocalDB._reset();
    // seed at v1 with no stores: the open() upgrade creates the v3 stores
    const vchDBs = { beadify: { version: 1, stores: new Map() } };
    global.indexedDB = createMockIDB(vchDBs);
    await LocalDB.putToken('vc', 't'); // opens + caches the v3 handle
    const vEntry = vchDBs.beadify;
    assert.strictEqual(vEntry.openCount, 1, 'one connection open');
    const firstConn = [...vEntry.openConns][0];
    assert.strictEqual(typeof firstConn.onversionchange, 'function', 'onsuccess armed onversionchange');
    firstConn.onversionchange(); // another tab is upgrading — the browser's signal
    assert.strictEqual(firstConn.__closed, true, 'cached handle closed so the upgrade can proceed');
    assert.strictEqual(vEntry.openConns.size, 0, 'nothing holds the old version open');
    // close() invalidates: the closed handle refuses transactions outright,
    // so the re-open below is the ONLY way the next op can succeed — if
    // localdb ever latched a closed handle, this line would throw first
    assert.throws(() => firstConn.transaction('tokens', 'readonly'), { name: 'InvalidStateError' },
      'a closed handle refuses new transactions (mock models real close() invalidation)');
    await LocalDB.putToken('vc2', 't2'); // next op re-opens transparently
    assert.strictEqual(vEntry.openCount, 2, 'a fresh connection was made (no dead-handle reuse)');
    assert.strictEqual(await LocalDB.getToken('vc'), 't', 'data intact across the connection swap');
    // abnormal 'close' (corruption / forced reclaim — not our own close()):
    // without the onclose handler the cache kept a dead handle forever
    const secondConn = [...vEntry.openConns][0];
    assert.strictEqual(typeof secondConn.onclose, 'function', 'onsuccess armed onclose');
    secondConn.onclose();
    await LocalDB.putToken('vc3', 't3'); // must re-open, not fail InvalidStateError
    assert.strictEqual(vEntry.openCount, 3, 'abnormal close also resets the cached handle');
    assert.strictEqual(await LocalDB.getToken('vc'), 't', 'data intact after the abnormal-close re-open');

    // ---- 3. token vault ----
    await LocalDB.putToken('uuid-1', 'tok-1');
    assert.strictEqual(await LocalDB.getToken('uuid-1'), 'tok-1', 'vault roundtrip');
    assert.strictEqual(await LocalDB.getToken('uuid-2'), null, 'unknown token -> null');

    // ---- 4. localStorage fallback (no IndexedDB at all) ----
    LocalDB._reset();
    global.indexedDB = undefined;
    global.localStorage = createMockLS();
    assert.strictEqual(await LocalDB.available(), true, 'available via localStorage fallback');
    for (let i = 1; i <= 5; i++) await LocalDB.addPattern(snap('F' + i, i * 100, { thumb: 'data:image/png,F' + i, undo: [{ w: 4, h: 4, d: 'X' }] }));
    const fbRows = await LocalDB.listPatterns();
    assert.strictEqual(fbRows.length, 3, 'fallback caps the library at FB_MAX=3');
    assert.deepStrictEqual(fbRows.map(r => r.name), ['F5', 'F4', 'F3'], 'fallback keeps the NEWEST records');
    const fbFull = await LocalDB.getPattern(fbRows[0].id);
    assert.deepStrictEqual(fbFull.undo, [], 'fallback stores no undo history (documented degradation)');

    // fallback rows are DEEP clones — the IndexedDB path isolates records via
    // structured clone at the storage boundary, and the fallback must honor
    // the same surface: mutating a returned record used to poison fbCache and
    // flush the corruption back to localStorage. List rows are metadata-only
    // (the payload projection above), so the nested-field check rides on
    // thumb; the data payload itself is verified through getPattern below
    fbRows[0].name = 'poisoned'; fbRows[0].thumb = 'x'; fbRows[0].data = 'CORRUPTED';
    const again = await LocalDB.listPatterns();
    assert.strictEqual(again[0].name, 'F5', 'list rows are not shared with the fallback store');
    assert.strictEqual(again[0].thumb, 'data:image/png,F5', 'nested fields survive caller mutation unpoisoned');
    assert.strictEqual(again[0].data, undefined, 'fallback list rows are metadata-only too (identical surface in both modes)');
    const g1 = await LocalDB.getPattern(fbRows[0].id);
    g1.data = 'CORRUPTED'; g1.undo.push({ rogue: true });
    const g2 = await LocalDB.getPattern(fbRows[0].id);
    assert.strictEqual(g2.data, 'AAAAAAAA', 'get rows are not shared with the fallback store');
    assert.strictEqual(g2.undo.length, 0, 'joined undo defaults are fresh arrays');

    await LocalDB.putToken('uuid-fb', 'tok-fb');
    assert.strictEqual(await LocalDB.getToken('uuid-fb'), 'tok-fb', 'tokens survive in fallback mode');
    await LocalDB.removePattern(fbRows[0].id);
    assert.strictEqual((await LocalDB.listPatterns()).length, 2, 'fallback remove works');

    // quota pressure: oldest patterns go first (newest survives), tokens last
    LocalDB._reset();
    global.localStorage = createQuotaLS(800); // fits ONE big record, not two
    const big = 'x'.repeat(500);
    await LocalDB.addPattern(snap('small-1', 10));
    await LocalDB.addPattern(snap('small-2', 20));
    await LocalDB.putToken('keep', 'tok-keep');
    await LocalDB.addPattern(snap('huge', 30, { data: big }));
    let q = await LocalDB.listPatterns();
    assert.deepStrictEqual(q.map(r => r.name), ['huge'], 'quota sheds the OLDEST patterns, newest survives');
    assert.strictEqual(await LocalDB.getToken('keep'), 'tok-keep', 'tokens are never shed for patterns');
    // a record that cannot fit even ALONE (quota never clears): the save must
    // REJECT — the old code shed every older pattern, wrote an EMPTY state as
    // a success and resolved with an id, so the UI toasted 已保存到本地画廊
    // over a pattern that was silently gone (audit P2-9). The previously
    // stored entries must survive the failed save.
    await assert.rejects(
      () => LocalDB.addPattern(snap('oversize', 40, { data: big + big })),
      err => err.name === 'QuotaExceededError' && /存储空间不足/.test(err.message),
      'an oversize save rejects with the typed quota error instead of wiping to a fake success');
    q = await LocalDB.listPatterns();
    assert.deepStrictEqual(q.map(r => r.name), ['huge'], 'the previously stored record survives the failed save');
    assert.strictEqual(await LocalDB.getToken('keep'), 'tok-keep', 'tokens outlive a failed oversize save');
    assert.strictEqual(JSON.parse(global.localStorage.getItem('beadify:libFallback:v1')).patterns.length, 1,
      'storage itself never got wiped to the empty state');

    // ---- 5. neither storage available ----
    LocalDB._reset();
    global.localStorage = undefined;
    assert.strictEqual(await LocalDB.available(), false, 'available() false without any storage');

    // ---- 6. error paths: injected failures REJECT (never hang) and reset
    //         state so a later call can retry (audit 11-#4) ----
    LocalDB._reset();
    const ctl = {};
    const errDBs = {};
    global.indexedDB = createMockIDB(errDBs, ctl);
    global.localStorage = createMockLS();

    // open failure at the AVAILABILITY probe: IndexedDB counts as unusable
    // and available() falls back to the localStorage verdict
    ctl.failOpens = 1;
    assert.strictEqual(await LocalDB.available(), true, 'probe failure falls back to lsUsable()');
    // open failure at an OPERATION: rejects, resets the cached handle, and a
    // retry once the failure clears succeeds (no latched dead handle)
    LocalDB._reset();
    ctl.failOpens = 1;
    await assert.rejects(() => LocalDB.putToken('e1', 't1'), /InjectedOpenError/, 'open failure rejects the op');
    await LocalDB.putToken('e1', 't1'); // retry succeeds: dbp was reset, not kept dead
    assert.strictEqual(await LocalDB.getToken('e1'), 't1', 'retry after a failed open works');

    // transaction ABORT: every op of the doomed readwrite tx rejects and the
    // tx itself fires onabort/onerror -> the operation rejects
    LocalDB._reset();
    ctl.abortStore = 'library';
    await assert.rejects(() => LocalDB.addPattern(snap('X', 1)), /InjectedAbortError/, 'aborted tx rejects addPattern');
    await assert.rejects(() => LocalDB.removePattern('nobody'), /InjectedAbortError/, 'aborted tx rejects removePattern');
    ctl.abortStore = null;
    await LocalDB.addPattern(snap('X', 1)); // same call succeeds once un-doomed
    assert.strictEqual((await LocalDB.listPatterns()).length, 1, 'library holds only the post-abort write');

    // request-level FAILURE: the get itself errors -> the op rejects
    ctl.failReqStore = 'tokens';
    await assert.rejects(() => LocalDB.getToken('e1'), /InjectedRequestError/, 'request error rejects the op');
    ctl.failReqStore = null;
    assert.strictEqual(await LocalDB.getToken('e1'), 't1', 'request errors clear with the injection');

    // onblocked that RESOLVES (the other tab closes in time): still completes
    // normally — the blocked timer must not outlive a successful open
    LocalDB._reset();
    const blockedDBs = {};
    global.indexedDB = createMockIDB(blockedDBs, { fireBlocked: true });
    await LocalDB.putToken('b1', 't');
    assert.strictEqual(await LocalDB.getToken('b1'), 't', 'open completes despite an onblocked event');

    // a blocked open that NEVER releases (audit P2-14: an old tab running a
    // pre-onversionchange bundle holds the old version forever): must reject
    // within a bounded wait instead of hanging the save forever. setTimeout is
    // captured (never auto-fires) so the bound costs no real test time; the
    // requested delay is asserted to sit in the 5-10s window.
    LocalDB._reset();
    const heldDBs = {};
    const heldCtl = { blockHold: true };
    global.indexedDB = createMockIDB(heldDBs, heldCtl);
    const prevST = globalThis.setTimeout;
    const armed = [];
    let lateClosed = false;
    globalThis.setTimeout = (fn, ms) => { armed.push({ fn, ms }); return armed.length };
    try {
      const pending = LocalDB.putToken('bh', 't').then(() => 'resolved', e => e);
      await new Promise(r => prevST(r, 0)); // let the deferred mock events run
      assert.strictEqual(armed.length, 1, 'the blocked open armed exactly one timeout');
      assert.ok(armed[0].ms >= 5000 && armed[0].ms <= 10000, 'the blocked wait is bounded to 5-10s: ' + armed[0].ms);
      armed[0].fn(); // the timer fires while the old tab still holds the version
      const err = await pending;
      assert.ok(err instanceof Error, 'the blocked open rejects (no eternal hang)');
      assert.strictEqual(err.name, 'BlockedError', 'typed BlockedError');
      assert.ok(/请关闭其他.*标签页/.test(err.message), 'actionable close-other-tabs message: ' + err.message);
      // the block releases AFTER the open already failed: the late success
      // must close its connection instead of leaking it
      const heldReq = heldCtl.held;
      heldReq.result = { close() { lateClosed = true }, onversionchange: null, onclose: null };
      heldReq.onsuccess({ target: heldReq });
      assert.strictEqual(lateClosed, true, 'a late open success closes its connection (no leaked handle)');
      // the cached handle was reset: the NEXT op re-attempts the open (and,
      // still blocked, fails again) rather than latching the old rejection
      const pending2 = LocalDB.putToken('bh2', 't2').then(() => 'resolved', e => e);
      await new Promise(r => prevST(r, 0));
      assert.strictEqual(armed.length, 2, 'a later op re-attempts the open after the failed one');
      armed[armed.length - 1].fn();
      assert.strictEqual((await pending2).name, 'BlockedError', 'the retry rejects too while still blocked');
    } finally {
      globalThis.setTimeout = prevST;
    }

    // a STUCK open (no event ever): the probe's 500ms bound resolves instead
    // of hanging forever, and with no localStorage either, available() is false
    LocalDB._reset();
    const stuckDBs = {};
    global.indexedDB = createMockIDB(stuckDBs, { hangOpen: true });
    global.localStorage = undefined;
    assert.strictEqual(await LocalDB.available(), false, 'a stuck open times out to unavailable');

    console.log('   library roundtrip + v1->v3 migration (store dropped, fault-injected rollback) + versionchange/onclose + token vault + fallback/quota(degrade-keep, oversize-reject)/deep-clone + probe + error paths + blocked-open timeout');
  } finally {
    // restore globals (suite runs in its own child process — this keeps the
    // file's async tails clean and honors the repo-wide hygiene convention)
    global.indexedDB = prevIDB; global.localStorage = prevLS;
  }
})();
