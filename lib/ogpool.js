/* Beadify · OG render thread pool (worker_threads wrapper around ogimage.js)
   renderOg is fully synchronous CPU — a ~756k-pixel loop plus a sync deflate
   (~50-300ms) — so running it on the main thread froze the event loop for the
   duration of EVERY render, request handling and keep-alive sockets included.
   This pool moves it onto N worker threads (lib/ogthread.js) so the loop only
   pays the message round-trip:
   - workers spawn LAZILY on the first render (cloud-off processes and tests
     that never hit /api/og pay nothing) and stay for the process lifetime
   - render() resolves the exact Buffer renderOg returns (byte-identical:
     same module, same tables, PNG moved via transferable — zero copies);
     render-level throws reject with the original message, matching the old
     `try { renderOg(row) } catch` call-site shape
   - concurrency is bounded by the pool size itself: excess jobs queue in the
     main thread and flow to the next idle worker (server.js's OG_RENDER_
     CONCURRENCY cap stays the single source for the size)
   - a worker that dies mid-job rejects that job; if the pool had already
     served renders (so the code path is known-good) the next render respawns
     a replacement, otherwise the pool latches into permanent SYNC fallback —
     a boot-time failure (bad deploy, missing file) degrades to the old
     blocking-but-correct behavior instead of 404-ing every OG image
   - stop() lets queued+active jobs drain for a bounded window (in-flight
     requests behind them deserve their PNG), then terminates every thread —
     worker handles are ref'd, so without this the drain's natural exit would
     never happen; renders submitted after stop() reject (server answers 404). */
'use strict';
const { Worker } = require('node:worker_threads');
const path = require('node:path');
const { renderOg } = require('./ogimage.js');

function createOgPool(opts) {
  const o = opts || {};
  const size = Math.max(1, Math.floor(o.size || 2));
  // o.threadFile exists for the tests (a deliberately broken / one-shot
  // thread script exercises the boot-failure and crash-respawn paths); the
  // default is the real entry beside this file
  const THREAD_FILE = o.threadFile || path.join(__dirname, 'ogthread.js');
  const stopDeadlineMs = Math.max(0, o.stopDeadlineMs == null ? 2000 : o.stopDeadlineMs);
  // slot = { worker, jobs: Map<id, {row}> } — reply id routes back to the job
  const slots = [];
  const queue = []; // { row, resolve, reject } — FIFO into idle workers
  let nextId = 1;
  let servedOk = false; // at least one render round-tripped through a thread
  let syncOnly = false; // thread boot failed before ANY success: stay sync
  let stopped = false;
  let stopping = null;

  function rejectJob(j, err) { try { j.reject(err); } catch (e) { /* resolver threw */ } }

  // retire a slot. rescue=true (only on the never-booted-thread path): jobs
  // the slot already owes resolve through the SYNC path instead of rejecting —
  // no thread can ever answer them, and the fallback exists to keep OG images
  // flowing. terminate() is fire-and-forget: the dead flag keeps 'exit' below
  // from double-handling the jobs
  function killSlot(slot, reason, rescue) {
    const owed = Array.from(slot.jobs.values());
    slot.dead = true;
    // terminate() 返回的 promise 无人消费：worker 已退出时它可能 REJECT，
    // 悬空的拒绝在 Node 默认策略下直接崩进程（P3）。后续清场由 'exit'
    // 事件 / 上面的 dead 标记负责，这里的拒绝只需吞掉并记录。
    try {
      const tp = slot.worker.terminate();
      if (tp && typeof tp.catch === 'function') tp.catch(() => {});
    } catch (e) { /* already gone */ }
    slot.jobs.clear();
    const at = slots.indexOf(slot);
    if (at >= 0) slots.splice(at, 1);
    for (const j of owed) {
      if (rescue) { try { j.resolve(renderOg(j.row)); } catch (err) { j.reject(err); } }
      else rejectJob(j, new Error('og pool: ' + reason));
    }
    // dispatch: queued jobs may fit on another (or a fresh) worker — dispatch
    // itself refuses to spawn during the stop window, so this stays safe there
    dispatch();
  }

  // latch permanent sync fallback (boot/spawn failed before ANY success) and
  // drain everything through the blocking path: jobs already posted to the
  // dead slot AND jobs whose dispatch stalled at the size cap — neither can
  // be answered by a thread, and neither may hang until stop()
  function latchSync(reason, e, slot) {
    if (syncOnly) return;
    syncOnly = true;
    console.error('og pool:', reason, '— sync fallback:', e ? (e.message || String(e)) : 'unknown');
    if (slot) killSlot(slot, reason, true);
    for (const j of queue.splice(0)) {
      try { j.resolve(renderOg(j.row)); } catch (err) { j.reject(err); }
    }
  }

  function spawn() {
    let slot;
    try {
      const w = new Worker(THREAD_FILE);
      slot = { worker: w, jobs: new Map(), dead: false };
    } catch (e) {
      // resource exhaustion / bad path. Same gate as the boot-error handler
      // below: a pool that has already served renders is known-good, so ONE
      // transient spawn failure (EMFILE/ENOMEM) must not permanently latch
      // sync fallback (every future render back on the blocking main-thread
      // path, no recovery) — log it and let the next dispatch retry the
      // spawn. Only a failure before ANY success (bad deploy, broken thread
      // entry) degrades to the sync path, keeping OG images flowing.
      if (!servedOk) {
        latchSync('thread spawn failed', e, null);
        return null;
      }
      console.error('og pool: thread spawn failed:', e ? (e.message || String(e)) : 'unknown');
      return null;
    }
    slots.push(slot);
    slot.worker.on('message', (m) => {
      const job = slot.jobs.get(m.id);
      if (job === undefined) return; // reply to an already-rejected job
      slot.jobs.delete(m.id);
      servedOk = true;
      if (m.error) job.reject(new Error(m.error));
      else job.resolve(m.png == null ? null : Buffer.from(m.png.buffer, m.png.byteOffset, m.png.byteLength));
      if (!slot.dead && slot.jobs.size === 0 && queue.length > 0) dispatch();
    });
    slot.worker.on('error', (e) => {
      // thread-level failure (boot error, OOM): this slot can never answer
      if (!servedOk) {
        latchSync('worker thread failed to boot', e, slot);
        return;
      }
      console.error('og pool: worker thread error:', e ? (e.message || String(e)) : 'unknown');
      killSlot(slot, 'worker crashed');
    });
    slot.worker.on('exit', (code) => {
      if (slot.dead) return; // killSlot already settled this slot
      killSlot(slot, 'worker exited (' + code + ')');
    });
    return slot;
  }

  function dispatch() {
    if (syncOnly) return;
    while (queue.length > 0) {
      let slot = slots.find(s => !s.dead && s.jobs.size === 0);
      if (!slot) {
        // during the stop window the drain may REUSE idle workers but never
        // mints fresh threads (a shutdown must not spawn replacements); the
        // stopDeadlineMs clock is the bound for whatever stays queued
        if (slots.length >= size || stopped) return;
        slot = spawn();
        if (!slot) return; // spawn failed (sync fallback latches inside)
      }
      const job = queue.shift();
      const id = nextId++;
      slot.jobs.set(id, job);
      try {
        slot.worker.postMessage({ id, row: job.row });
      } catch (e) {
        // 僵尸 slot（P3）：worker 已退出/已 terminate，但 'exit' 事件还没轮
        // 到主线程——端口已关，postMessage 同步抛 ERR_CLOSED_PORT。修复前
        // 这个异常沿 dispatch() 冒进 render() 的 Promise 执行器：该次 render
        // 以裸 ERR_CLOSED_PORT 拒绝（不是 'og pool:' 形状），队列里其余
        // job 全部滞留到下一次 dispatch。这条消息从未到达 worker，把 job
        // 放回队头、按已死清理 slot，交给其它/新 worker 重投（无副作用）。
        slot.jobs.delete(id);
        queue.unshift(job);
        killSlot(slot, 'worker port closed');
        return; // killSlot 尾部的 dispatch() 已接管剩余队列
      }
    }
  }

  function render(row) {
    if (stopped) return Promise.reject(new Error('og pool: stopped'));
    if (syncOnly) return Promise.resolve().then(() => renderOg(row)); // old blocking path
    return new Promise((resolve, reject) => {
      queue.push({ row, resolve, reject });
      dispatch();
    });
  }

  function stop() {
    if (stopping) return stopping;
    stopped = true; // no NEW renders; queued+active keep draining below
    dispatch(); // queued jobs flow onto idle workers right away (the header's
                // contract — they used to be rejected on the spot, stranding
                // requests whose PNG was one slot away)
    stopping = new Promise((resolve) => {
      const deadline = Date.now() + stopDeadlineMs;
      const poll = () => {
        const busy = slots.some(s => s.jobs.size > 0) || queue.length > 0;
        if (!busy || Date.now() >= deadline) {
          // deadline hit with work left: whatever never reached a worker is
          // rejected (its requester sees the render-level 404 path)
          for (const j of queue.splice(0)) rejectJob(j, new Error('og pool: stopped'));
          for (const s of slots.slice()) killSlot(s, 'pool stopped');
          resolve();
          return;
        }
        setTimeout(poll, 20);
      };
      poll();
    });
    return stopping;
  }

  return {
    render,
    stop,
    // observability for tests/health: how many threads exist / are mid-render
    stats() { return { threads: slots.length, busy: slots.reduce((n, s) => n + s.jobs.size, 0), queued: queue.length, syncOnly, stopped }; },
  };
}

module.exports = { createOgPool };
