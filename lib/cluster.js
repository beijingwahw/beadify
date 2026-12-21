/* Beadify · cluster supervisor (node:cluster, multi-process mode).
   server.js calls runClusterPrimary() in the primary when CLUSTER_WORKERS > 1:
   it forks N server workers sharing the listen port, restarts crashed ones,
   and on SIGTERM/SIGINT asks every worker to drain gracefully (the workers run
   server.js's own drain handler), force-exiting only after a deadline.
   Respawns are uptime-aware: a worker that dies within MIN_UPTIME_MS of being
   forked is crash-looping (bad deploy, port clash, boot-time throw), so its
   replacement waits on an exponential backoff — a broken build costs 1
   fork/15s worst case instead of a max-speed fork storm. A worker that lived
   longer than that was healthy and is replaced immediately, and a worker that
   LISTENS and stays up past MIN_UPTIME_MS resets the crash streak (sporadic
   early deaths no longer accumulate into a permanently raised backoff). The
   young-death judgment also weighs EXIT SPACING: a death within MIN_UPTIME_MS
   of the previous exit counts as a crash even if that worker itself outlived
   the floor — otherwise a fault that reliably kills workers just past the
   deadline forks at full speed forever with the streak reset every time. A
   fork that never listens at all within MIN_UPTIME_MS is killed and respawned
   through the same backoff — a wedged boot emits no exit event, so without
   this the worker would silently occupy its slot forever.
   Default remains single-process (CLUSTER_WORKERS unset or 1) so behavior,
   tests and deploys are unchanged unless multi-process is asked for. */
'use strict';

const FORCE_EXIT_MS = 10 * 1000; // worker's own drain force-exits at 5s; primary waits longer
const MIN_UPTIME_MS = 10 * 1000; // shorter life = crash loop, back the respawn off
const RESPAWN_BASE_MS = 250;
const RESPAWN_MAX_MS = 15 * 1000;

/* '' / undefined -> 1 (single process, the default); '0'/'max'/'auto' -> all
   cores; otherwise a positive integer (capped — a typo like 1000 shouldn't
   fork a process storm). Invalid values fall back to 1. */
function parseWorkerCount(raw, cpuCount) {
  if (raw == null || String(raw).trim() === '') return 1;
  const v = String(raw).trim().toLowerCase();
  if (v === 'max' || v === 'auto' || v === '0') return Math.max(1, cpuCount || 1);
  const n = Math.floor(Number(v));
  if (!Number.isFinite(n) || n < 1) return 1;
  return Math.min(n, 64);
}

/* Supervise `count` workers. `cluster` is the node:cluster module (injected so
   tests can drive respawn/shutdown with a fake), `proc` the process object.
   opts.minUptimeMs/respawnBaseMs/respawnMaxMs exist so tests can exercise the
   backoff without real-time waits. */
function runClusterPrimary(cluster, count, opts = {}) {
  const log = opts.log || console.log;
  const proc = opts.proc || process;
  const minUptimeMs = opts.minUptimeMs != null ? opts.minUptimeMs : MIN_UPTIME_MS;
  const respawnBaseMs = opts.respawnBaseMs != null ? opts.respawnBaseMs : RESPAWN_BASE_MS;
  const respawnMaxMs = opts.respawnMaxMs != null ? opts.respawnMaxMs : RESPAWN_MAX_MS;
  const workers = new Set();
  const respawnTimers = new Set(); // pending crash-loop respawns (cancelled on shutdown)
  let shuttingDown = false;
  let drainTimer = null;
  let crashStreak = 0; // consecutive young deaths; reset by a healthy worker
  let lastExitAt = null; // 上次任一 worker 退出的时刻——退出间隔早夭判定（见 exit 处理器）

  let listening = 0;
  const forkOne = () => {
    const w = cluster.fork();
    const forkedAt = Date.now();
    let listened = false; // only a worker that listened may decrement the count
    let uptimeTimer = null; // armed on listening; resets crashStreak (below)
    // "forked but never listening" has no exit event to react to: a worker
    // wedged in boot (hung require, stuck native init) silently occupies its
    // slot forever, and enough of those is a silent whole-site outage. If it
    // has not listened within minUptimeMs of the fork, kill it — the exit
    // handler then routes it through the crash-loop backoff like any young
    // death. hungBoot marks the kill so the elapsed-time check below cannot
    // misread it as a healthy death (the deadline makes the age ambiguous).
    let hungBoot = false;
    const bootTimer = setTimeout(() => {
      if (listened || shuttingDown) return;
      hungBoot = true;
      log(`cluster: worker ${w.process.pid} never listened within ${minUptimeMs}ms, killing (treating as a crash)`);
      try { w.process.kill('SIGKILL'); } catch { /* already gone: exit event handles it */ }
    }, minUptimeMs);
    if (bootTimer.unref) bootTimer.unref();
    workers.add(w);
    w.on('listening', () => {
      // 同一 worker 的 listening 事件可能不止一次（cluster.Worker 对其每个
      // 监听中的 server 各发一次）：计数和 uptimeTimer 只能按首个事件入账。
      // 修复前重复事件把 `listening` 计数一次次抬高而退出只减一次（计数
      // 虚高、日志撒谎），且 uptimeTimer 句柄被覆盖前未 clear——旧定时器
      // 仍在跑，成为泄漏的句柄并可能迟归零 crashStreak。
      if (listened) return;
      listened = true;
      clearTimeout(bootTimer);
      listening++;
      log(`cluster: worker ${w.process.pid} listening (${listening}/${count})`);
      // crashStreak used to be reset only by a worker DYING after minUptimeMs,
      // so sporadic early deaths — each hours apart — accumulated into a
      // permanently elevated backoff even though every replacement then ran
      // healthy for hours. A worker that listens AND stays up past
      // minUptimeMs has proven the deploy boots: zero the streak then. The
      // timer is cleared on exit, so a worker dying in between never gets
      // to reward the crash loop.
      uptimeTimer = setTimeout(() => { crashStreak = 0; }, minUptimeMs);
      if (uptimeTimer.unref) uptimeTimer.unref();
    });
    w.on('exit', (code, signal) => {
      clearTimeout(bootTimer);
      if (uptimeTimer) clearTimeout(uptimeTimer);
      workers.delete(w);
      if (listened) listening = Math.max(0, listening - 1);
      if (shuttingDown) {
        if (workers.size === 0 && respawnTimers.size === 0) {
          log('cluster: all workers exited');
          // the drain completed inside the deadline: disarm the force-exit
          // timer, or — whenever other handles keep the primary's loop alive
          // (lingering DB socket, idle keep-alive) — it would later call
          // proc.exit(1) and override the successful exit code, making the
          // orchestrator read a clean shutdown as a crash
          if (drainTimer) { clearTimeout(drainTimer); drainTimer = null; }
          proc.exitCode = 0; // natural exit — nothing listens in the primary
        }
        return;
      }
      // 退出间隔早夭判定（P3）：只用 fork 年龄判"健康死亡"可以绕过退避——
      // 在"每个 worker 都恰好活过地板线"的系统性故障里（慢启动 + 启动后
      // 即崩），每次死亡单独看都"健康"，crashStreak 还被逐次清零，主进程
      // 以全速无限 fork、永不退避。距上次退出不足 minUptime 的死亡同样按
      // 早夭处理：退出在快速连续发生本身就是系统性故障的证据，与单个
      // 进程各自活了多久无关（误判代价仅是一次基础退避的延迟）。
      const exitedAt = Date.now();
      const rapidSuccession = lastExitAt !== null && exitedAt - lastExitAt < minUptimeMs;
      lastExitAt = exitedAt;
      if (!hungBoot && !rapidSuccession && exitedAt - forkedAt >= minUptimeMs) {
        // healthy worker that died (OOM, crash on a request): replace now
        crashStreak = 0;
        log(`cluster: worker ${w.process.pid} exited (code ${code}, signal ${signal || 'none'}), respawning`);
        forkOne();
        return;
      }
      // died young (or killed for never listening): crash loop — respawn on a
      // capped exponential backoff so a broken deploy can't fork at full speed
      crashStreak++;
      const delay = Math.min(respawnBaseMs * 2 ** (crashStreak - 1), respawnMaxMs);
      log(`cluster: worker ${w.process.pid} exited after ${Date.now() - forkedAt}ms (code ${code}, signal ${signal || 'none'}), respawning in ${delay}ms (crash-loop backoff x${crashStreak})`);
      const t = setTimeout(() => { respawnTimers.delete(t); forkOne(); }, delay);
      respawnTimers.add(t);
    });
  };
  for (let i = 0; i < count; i++) forkOne();
  log(`cluster: primary ${proc.pid} forking ${count} worker(s)`);
  if (!opts.redisUrl) {
    log(`cluster: REDIS_URL not set — rate limits are per-worker (effective quota × ${count}); set REDIS_URL to share them`);
  }

  function shutdown(signal) {
    if (shuttingDown) return;
    shuttingDown = true;
    log(`cluster: ${signal} received, draining ${workers.size} worker(s)…`);
    // pending crash-loop respawns are cancelled: "all workers exited" must not
    // be followed by a surprise fork, and the primary should not linger for a
    // backoff that no longer has a purpose
    for (const t of respawnTimers) { clearTimeout(t); respawnTimers.delete(t); }
    // with zero live workers there will never be another exit event to drive
    // the "all workers exited" path below (e.g. every worker died young and
    // only respawn timers were pending when the signal arrived) — the primary
    // would sit on a drained event loop with no log and no explicit exit
    // code. Close the shutdown out here instead.
    if (workers.size === 0) {
      log('cluster: all workers exited');
      // belt: drainTimer cannot be armed on this path (it is set below),
      // but every exitCode=0 site disarms it symmetrically so a future
      // reordering can't resurrect the force-exit-after-success bug
      if (drainTimer) { clearTimeout(drainTimer); drainTimer = null; }
      proc.exitCode = 0; // natural exit — nothing listens in the primary
      return;
    }
    // SIGTERM runs each worker's graceful drain (POSIX). On Windows
    // process.kill() is a hard terminate — the force timer bounds the wait,
    // and idle workers die instantly either way.
    for (const w of workers) {
      try { w.process.kill(signal); } catch { /* already gone: exit event handles it */ }
    }
    drainTimer = setTimeout(() => {
      log('cluster: drain deadline exceeded, forcing exit');
      proc.exit(1);
    }, FORCE_EXIT_MS);
    drainTimer.unref();
  }
  proc.on('SIGTERM', () => shutdown('SIGTERM'));
  proc.on('SIGINT', () => shutdown('SIGINT'));
}

module.exports = { parseWorkerCount, runClusterPrimary };
