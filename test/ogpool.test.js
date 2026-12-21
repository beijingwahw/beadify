'use strict';
/* OG render thread pool (lib/ogpool.js): renders byte-identical to the
   synchronous core, threads spawn lazily and stay capped at pool size,
   parallel renders all stay exact, malformed rows resolve null (the server
   404s), the event loop stays live while a render grinds (the whole point of
   the worker_threads move), and stop() terminates every thread and rejects
   renders submitted after it. The end-to-end server path (route + LRU +
   in-flight dedupe on top of this pool) is exercised by test/dbapi.test.js. */
const assert = require('node:assert');
const path = require('node:path');
const { Cloud: C } = require('../public/js/cloud.js'); // require(esm)
const OG = require('../lib/ogimage.js');
const { createOgPool } = require('../lib/ogpool.js');

// deterministic row: LCG indices over a dense grid (C.encode picks v2 as soon
// as indices exceed the v1 1-byte alphabet), values kept inside tier-96 so
// most cells are real beads
function makeRow(seed, gw, gh) {
  let s = (seed >>> 0) || 1;
  const idx = new Int32Array(gw * gh);
  for (let i = 0; i < idx.length; i++) {
    s = (s * 1664525 + 1013904223) >>> 0;
    idx[i] = s % 90;
  }
  return { data: C.encode(idx), grid_w: gw, grid_h: gh, brand: 'mard', tier: 96, nospec: true };
}

async function main() {
  // ---- 1. lazy spawn: no thread exists until the first render asks ----
  const pool = createOgPool({ size: 2 });
  assert.strictEqual(pool.stats().threads, 0, 'no threads before first render');

  // ---- 2. byte-identical to the synchronous core (same module, transferable PNG) ----
  const row = makeRow(42, 48, 48);
  const direct = OG.renderOg(row);
  assert.ok(direct, 'sync reference render');
  const viaPool = await pool.render(row);
  assert.ok(Buffer.isBuffer(viaPool), 'render resolves a Buffer');
  assert.ok(viaPool.equals(direct), 'pool PNG byte-identical to renderOg');
  assert.ok(pool.stats().threads >= 1 && pool.stats().threads <= 2, 'threads spawned on demand, capped at size');

  // ---- 3. parallel: 8 distinct rows on a size-2 pool, every result exact ----
  const rows = Array.from({ length: 8 }, (_, i) => makeRow(1000 + i, 32, 32));
  const expected = rows.map(r => OG.renderOg(r));
  const got = await Promise.all(rows.map(r => pool.render(r)));
  got.forEach((g, i) => assert.ok(g.equals(expected[i]), `parallel render ${i} byte-identical`));

  // ---- 4. malformed row resolves null (server 404s) — not a rejection ----
  assert.strictEqual(await pool.render({ data: 'AAAA', grid_w: 0, grid_h: 2 }), null, 'bad dims -> null');

  // ---- 5. the event loop stays live while a render grinds ----
  // 确定性版（P3-11）：旧写法先同步校准单张最重渲染的成本，syncMs < 16ms
  // 的快机直接跳过排序断言——断言写成快机器上永不触发的形状。这里改由
  // 校准值推出"波数"：size-1 池串行渲染 W 张（W = ceil(48/syncMs)，下界
  // 2），worker 侧总时长有远超定时器粒度的下界；同时武装一个 1ms 定时
  // 器。渲染真在 worker 线程上（主循环空闲）时定时器早早触发；若回归成
  // 主线程同步渲染（syncOnly 形状），微任务链会饿死定时器到全部渲染结
  // 束之后——Promise.all 的 await 续体也是微任务、先于任何定时器回调，
  // 于是在两种世界里该断言的真相必然相反，任何机器上都可触发、可分辨。
  {
    const p5 = createOgPool({ size: 1 });
    const heavy = makeRow(7, 256, 256);
    const cal0 = Date.now();
    const syncHeavy = OG.renderOg(heavy);
    const syncMs = Math.max(Date.now() - cal0, 1);
    const waves = Math.max(2, Math.ceil(48 / syncMs));
    let timerAt = 0;
    const t0 = Date.now();
    setTimeout(() => { timerAt = Date.now(); }, 1);
    const renders = [];
    for (let i = 0; i < waves; i++) renders.push(p5.render(heavy));
    const pngs = await Promise.all(renders);
    const renderDone = Date.now();
    pngs.forEach((g, i) => assert.ok(g.equals(syncHeavy), `liveness render ${i} byte-identical`));
    assert.ok(timerAt > 0, 'the 1ms timer fired during the render batch');
    assert.ok(timerAt <= renderDone,
      `1ms timer fired at ${timerAt - t0}ms while ${waves} renders resolved at ${renderDone - t0}ms `
      + `(sync cost ~${syncMs}ms each) — event loop stayed free during worker renders`);
    await p5.stop();
  }

  // ---- 6. stop(): settles, terminates threads, rejects new renders ----
  await pool.stop();
  assert.strictEqual(pool.stats().threads, 0, 'stop terminates every thread');
  await assert.rejects(() => pool.render(row), /og pool: stopped/, 'render after stop rejects');

  // ---- 6b. stop() DRAINS queued jobs (the header's contract): a size-1 pool
  // with job #2 still queued must finish it inside the stop window — the old
  // code rejected every queued job on the spot, stranding requests whose PNG
  // was one worker slot away ----
  {
    const pdr = createOgPool({ size: 1, stopDeadlineMs: 8000 });
    const rows2 = [makeRow(31, 64, 64), makeRow(32, 64, 64)];
    const expect = rows2.map(r => OG.renderOg(r));
    const slow = pdr.render(rows2[0]);
    const queued = pdr.render(rows2[1]); // parks behind the busy single slot
    await new Promise(r => setTimeout(r, 5)); // let the first reach the worker
    const stopP = pdr.stop();               // drains instead of rejecting
    const [a, b] = await Promise.all([slow, queued]);
    assert.ok(a.equals(expect[0]), 'active render resolved through the drain window');
    assert.ok(b.equals(expect[1]), 'QUEUED render drained too (not rejected by stop)');
    await stopP;
    assert.strictEqual(pdr.stats().threads, 0, 'drain pool terminated cleanly');
  }

  // ---- 7. thread boot failure latches SYNC fallback: renders keep flowing ----
  // (a broken deploy of the thread entry must degrade to the old blocking
  // path with byte-identical output, never 404 the OG images)
  const fs = require('node:fs');
  const os = require('node:os');
  const tmp = (name, body) => {
    const f = path.join(os.tmpdir(), `beadify-ogpool-${name}-${process.pid}.js`);
    fs.writeFileSync(f, body);
    return f;
  };
  const broken = tmp('broken', "throw new Error('boot bomb');\n");
  try {
    const p2 = createOgPool({ threadFile: broken });
    const r = await p2.render(row);
    assert.ok(r && r.equals(direct), 'sync fallback render is byte-identical');
    assert.strictEqual(p2.stats().syncOnly, true, 'pool latched sync fallback');
    await p2.stop();
  } finally { try { fs.unlinkSync(broken); } catch (e) { /* already gone */ } }

  // ---- 8. crash after success: the job rejects, the pool respawns, next render ok ----
  // one-shot thread: renders exactly one job, then exits on the second
  const ogimagePath = require.resolve('../lib/ogimage.js');
  const once = tmp('once', `'use strict';
const { parentPort } = require('node:worker_threads');
const { renderOg } = require(${JSON.stringify(ogimagePath)});
let n = 0;
parentPort.on('message', (m) => {
  if (++n > 1) process.exit(7);
  let png = null, error = null;
  try { png = renderOg(m.row); } catch (e) { error = String((e && e.message) || e); }
  if (png == null) return parentPort.postMessage({ id: m.id, png: null, error });
  const u = new Uint8Array(png.length); u.set(png);
  parentPort.postMessage({ id: m.id, png: u, error: null }, [u.buffer]);
});
`);
  try {
    const p3 = createOgPool({ size: 1, threadFile: once });
    const a = await p3.render(makeRow(11, 16, 16));
    assert.ok(a && a.length > 100, 'first render on the one-shot thread succeeds');
    await assert.rejects(() => p3.render(makeRow(12, 16, 16)), /og pool: worker exited/, 'job on a crashing worker rejects');
    const c = await p3.render(makeRow(13, 16, 16));
    assert.ok(c && c.length > 100, 'pool respawned a replacement thread and rendered again');
    assert.strictEqual(p3.stats().syncOnly, false, 'a crash after success never latches the sync fallback');
    await p3.stop();
  } finally { try { fs.unlinkSync(once); } catch (e) { /* already gone */ } }

  // ---- 9. P2-7: spawn-failure latch gating. A single transient `new Worker`
  // failure (EMFILE/ENOMEM) in a pool that has ALREADY served renders must
  // not permanently latch syncOnly — the pool is known-good, the next render
  // retries the spawn — while a failure before ANY success still latches
  // (bad deploy -> blocking-but-correct, never 404). The worker_threads
  // Worker constructor is wrapped for a re-required copy of the module (the
  // pool captures the binding at require time), injecting one deterministic
  // sync throw into an otherwise healthy pool. ----
  {
    const wt = require('node:worker_threads');
    const RealWorker = wt.Worker;
    const spawnFailures = []; // queue of errors the next new Worker throws
    // a plain function is fine under `new`: returning the RealWorker
    // instance makes it the construction result
    wt.Worker = function (f, o) {
      if (spawnFailures.length) throw spawnFailures.shift();
      return new RealWorker(f, o);
    };
    delete require.cache[require.resolve('../lib/ogpool.js')];
    const { createOgPool: createPatchedPool } = require('../lib/ogpool.js');
    wt.Worker = RealWorker; // the patched copy already captured the wrapper
    try {
      // arm 1: a spawn failure BEFORE any success still latches sync fallback
      spawnFailures.push(new Error('simulated spawn bomb'));
      const pSync = createPatchedPool({ size: 1 });
      const rs = await pSync.render(row);
      assert.ok(rs && rs.equals(direct), 'pre-success spawn failure sync-resolves byte-identically');
      assert.strictEqual(pSync.stats().syncOnly, true, 'failure before ANY success latches sync fallback');
      await pSync.stop();

      // arm 2: one transient failure in an already-serving pool must NOT
      // latch — and the next render's dispatch must retry the spawn. The
      // one-shot thread (dies on its 2nd job) forces a fresh spawn after
      // the first successful serve, exactly like a mid-flight crash would.
      const once2 = tmp('once2', `'use strict';
const { parentPort } = require('node:worker_threads');
const { renderOg } = require(${JSON.stringify(ogimagePath)});
let n = 0;
parentPort.on('message', (m) => {
  if (++n > 1) process.exit(7); // die on the 2nd job: forces the next spawn
  let png = null, error = null;
  try { png = renderOg(m.row); } catch (e) { error = String((e && e.message) || e); }
  if (png == null) return parentPort.postMessage({ id: m.id, png: null, error });
  const u = new Uint8Array(png.length); u.set(png);
  parentPort.postMessage({ id: m.id, png: u, error: null }, [u.buffer]);
});
`);
      let p4;
      try {
        p4 = createPatchedPool({ size: 2, threadFile: once2 });
        const a = await p4.render(makeRow(21, 16, 16)); // served by a real thread
        assert.ok(a && a.length > 100, 'first render served through a thread (pool is known-good)');
        spawnFailures.push(new Error('simulated EMFILE'));
        await assert.rejects(() => p4.render(makeRow(22, 16, 16)), /og pool: worker exited/,
          'one-shot thread dies on its second job — the next render needs a spawn');
        // the replacement spawn throws synchronously; servedOk=true must keep
        // the latch OFF and leave the render parked (not sync-drained, not rejected)
        const stranded = p4.render(makeRow(23, 16, 16));
        stranded.catch(() => {}); // failure-path hygiene: stop() may reject it
        assert.strictEqual(p4.stats().syncOnly, false, 'transient spawn failure after success does NOT latch sync fallback');
        assert.strictEqual(p4.stats().threads, 0, 'failed spawn left no thread behind');
        assert.strictEqual(p4.stats().queued, 1, 'the render is parked for the retry, not sync-drained');
        // the NEXT render retries the spawn: both jobs land on fresh threads
        const follow = p4.render(makeRow(24, 16, 16));
        follow.catch(() => {});
        const [s1, s2] = await Promise.all([stranded, follow]);
        assert.ok(s1 && s1.length > 100 && s2 && s2.length > 100, 'next spawn attempt proceeded — both queued jobs rendered');
        assert.strictEqual(p4.stats().syncOnly, false, 'pool still thread-backed after the transient failure');
      } finally {
        if (p4) await p4.stop();
        try { fs.unlinkSync(once2); } catch (e) { /* already gone */ }
      }
    } finally {
      spawnFailures.length = 0; // never leak a bomb into anything later
    }
  }

  // ---- 10. P3-7 两条回归：僵尸 slot 与悬空 terminate 拒绝。沿用 §9 的
  // Worker 包装先例（池在 require 时捕获绑定，重取一份打补丁的模块副本）。
  // (a) 僵尸 slot：worker 已退出、exit 事件尚未送达主线程的窗口里端口已
  //     关，postMessage 同步抛 ERR_CLOSED_PORT——修复前该异常沿 dispatch()
  //     冒进 render() 的 Promise 执行器：本次 render 以裸 ERR_CLOSED_PORT
  //     拒绝（非 'og pool:' 形状）、队列其余 job 滞留。修复后 job 从未到
  //     达 worker：放回队头、slot 按已死清理、其它/新 worker 重投。
  // (b) terminate() 的 promise 无人消费：worker 已退出时可能 REJECT，悬空
  //     的拒绝在 Node 默认策略下直接崩进程——清场路径必须吞掉它。 ----
  {
    const wt = require('node:worker_threads');
    const RealWorker = wt.Worker;
    let portBomb = false;        // 下一次 postMessage 同步抛（模拟已关端口）
    let rejectTerminate = false; // 下一次 terminate() 返回被拒绝的 promise
    wt.Worker = function (f, o) {
      const w = new RealWorker(f, o);
      const realPost = w.postMessage.bind(w);
      const realTerm = w.terminate.bind(w);
      w.postMessage = (m, tl) => {
        if (portBomb) {
          portBomb = false;
          const e = new Error('The port is closed and cannot be used');
          e.code = 'ERR_CLOSED_PORT';
          throw e;
        }
        return realPost(m, tl);
      };
      w.terminate = () => {
        const tp = realTerm(); // 无论是否注入拒绝，真实终止都必须发生——
        // 否则线程句柄钉住事件环，套件进程永不退出
        if (rejectTerminate) {
          rejectTerminate = false;
          tp.catch(() => {});
          return Promise.reject(new Error('simulated terminate rejection'));
        }
        return tp;
      };
      return w;
    };
    delete require.cache[require.resolve('../lib/ogpool.js')];
    const { createOgPool: createZombiePool } = require('../lib/ogpool.js');
    wt.Worker = RealWorker; // 副本已捕获包装
    try {
      const pz = createZombiePool({ size: 2 });
      const a = await pz.render(row); // 先证明池健康（真实线程完成一次渲染）
      assert.ok(a && a.equals(direct), 'pre-bomb render byte-identical');
      portBomb = true;
      const b = await pz.render(makeRow(41, 32, 32)); // 命中僵尸端口
      assert.ok(b && b.length > 100, 'job on the zombie port was re-dispatched and rendered (not stranded, not raw-rejected)');
      assert.strictEqual(pz.stats().queued, 0, 'queue drained after the zombie-slot recovery');
      assert.strictEqual(pz.stats().threads, 1, 'dead slot removed, exactly one replacement thread');
      // (b) 悬空 terminate 拒绝：stop() 的清理路径触发一次被拒绝的
      // terminate()——修复前这是无人处理的 rejection，Node 默认策略下
      // 直接崩掉整个套件进程
      rejectTerminate = true;
      await pz.stop();
      assert.strictEqual(pz.stats().threads, 0, 'stop terminated the surviving thread');
    } finally {
      portBomb = false;
      rejectTerminate = false;
    }
  }
}

main().then(
  () => console.log('   byte-identical renders + lazy spawn + bounded parallelism + live event loop + clean stop'),
  (e) => { console.error(e); process.exit(1); }
);
