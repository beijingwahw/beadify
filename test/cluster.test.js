'use strict';
/* lib/cluster.js supervisor (unit: respawn/shutdown/backoff hygiene via a
   fake cluster module) plus an end-to-end multi-process run: server.js with
   CLUSTER_WORKERS=2 and REDIS_URL pointing at the in-process mock. The key
   assertion: the per-IP delete quota is enforced GLOBALLY across both worker
   processes — the 21st delete 429s and the mock's counter for that bucket
   reads exactly 21, proving every decision came from shared Redis rather
   than per-worker maps. A second e2e leg drives a deliberately silent
   worker (never listens) to prove the hung-boot kill + respawn path. */
const assert = require('node:assert');
const http = require('node:http');
const net = require('node:net');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const { spawn } = require('node:child_process');
const { parseWorkerCount, runClusterPrimary } = require('../lib/cluster');
const { WINDOW_SCRIPT } = require('../lib/ratelimit');
const { startMockRedis } = require('./mock-redis');
const { PORTS, dbEnvClean } = require('./helpers');

const sleep = ms => new Promise(r => setTimeout(r, ms));
async function until(fn, ms, what) {
  const deadline = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > deadline) throw new Error('timeout waiting for ' + what);
    await sleep(100);
  }
}
const portFree = port => new Promise(r => {
  const s = net.connect({ host: '127.0.0.1', port }, () => { s.destroy(); r(false); });
  s.on('error', () => r(true));
});

// one DELETE over a fresh socket (agent:false) — no keep-alive pinning, so
// requests spread across workers the way real clients would
function deleteOnce(port, id) {
  return new Promise(resolve => {
    const req = http.request({ host: '127.0.0.1', port, path: '/api/patterns/' + id, method: 'DELETE', agent: false }, res => {
      res.resume();
      res.on('end', () => resolve(res.statusCode));
    });
    req.on('error', () => resolve(0));
    req.end();
  });
}

function testParseWorkerCount() {
  const cpu = 8;
  const cases = [
    [undefined, 1], ['', 1], ['1', 1], ['0', cpu], ['max', cpu], ['auto', cpu],
    ['4', 4], ['2.9', 2], ['-3', 1], ['abc', 1], ['1000', 64],
  ];
  for (const [raw, want] of cases) assert.strictEqual(parseWorkerCount(raw, cpu), want, `parseWorkerCount(${JSON.stringify(raw)})`);
  // CLUSTER_WORKERS unset must keep the historic single-process default
  assert.strictEqual(parseWorkerCount(process.env.CLUSTER_WORKERS, cpu), 1, 'default stays single-process');
}

function makeFakeCluster(forked) {
  let pid = 100;
  return {
    fork() {
      const w = {
        process: { pid: ++pid, kill(sig) { w.killed.push(sig); } },
        killed: [],
        handlers: {},
        on(evt, fn) { this.handlers[evt] = fn; },
      };
      forked.push(w);
      return w;
    },
  };
}

/* 虚拟定时器（P3-10）：此前用真实 setTimeout 钉 respawn 时序的断言全靠
   「sleep 一段 + 两侧余量」存活——CI 一抖就假红，机器一快又测不到关键
   窗口。这里把 globalThis.setTimeout/clearTimeout 整体虚拟化成离散事件
   时钟：定时器只登记（携带到期时刻），advance(ms) 同步推进虚拟时钟并
   依次触发所有到期的定时器（同时刻按创建序，回调里新武装的定时器若已
   到期也在同一轮触发——与真实事件环的语义一致）。退避时长从「被墙钟
   间接观测的对象」变成直接断言的值，sleep 与余量全部消失。 */
function installFakeTimers() {
  const realSetTO = globalThis.setTimeout;
  const realClearTO = globalThis.clearTimeout;
  let now = 0;
  let seq = 0;
  const pending = []; // 创建序：{ id, at, ms, fn, cleared }
  globalThis.setTimeout = (fn, ms, ...rest) => {
    const t = { id: ++seq, at: now + (ms || 0), ms: ms || 0, fn, cleared: false, unref() {}, ref() {} };
    pending.push(t);
    return t;
  };
  globalThis.clearTimeout = t => { if (t && typeof t === 'object' && 'id' in t) t.cleared = true; };
  return {
    // 仍未清除的定时器（创建序），供断言武装时长
    armed() { return pending.filter(t => !t.cleared).map(t => ({ at: t.at, ms: t.ms })); },
    // 推进虚拟时钟并触发所有到期定时器；返回被触发的定时器 ms 列表
    advance(step) {
      now += step;
      const fired = [];
      for (;;) {
        const due = pending.filter(t => !t.cleared && t.at <= now).sort((a, b) => a.at - b.at || a.id - b.id)[0];
        if (!due) break;
        due.cleared = true;
        fired.push(due.ms);
        due.fn();
      }
      return fired;
    },
    restore() {
      globalThis.setTimeout = realSetTO;
      globalThis.clearTimeout = realClearTO;
    },
  };
}

async function testSupervisor() {
  // ---- healthy worker death: replaced immediately (uptime past the floor) ----
  {
    const forked = [];
    const fakeCluster = makeFakeCluster(forked);
    const signals = {};
    const fakeProc = {
      pid: 1, exitCode: undefined, exitCodeSet: false,
      on(evt, fn) { signals[evt] = fn; },
      exit(code) { this.exitCode = code; this.exitCodeSet = true; },
    };
    // minUptimeMs 0: every death counts as a healthy one in this scenario
    runClusterPrimary(fakeCluster, 3, { proc: fakeProc, log: () => {}, redisUrl: 'redis://x', minUptimeMs: 0 });
    assert.strictEqual(forked.length, 3, 'forked 3 workers');

    // a crashed worker is replaced synchronously while the supervisor is healthy
    forked[0].handlers.exit(1, null);
    assert.strictEqual(forked.length, 4, 'crashed worker respawns');

    // SIGTERM: every live worker gets the signal for its graceful drain
    signals.SIGTERM('SIGTERM');
    assert.deepStrictEqual([forked[1].killed, forked[2].killed, forked[3].killed],
      [['SIGTERM'], ['SIGTERM'], ['SIGTERM']], 'shutdown signal forwarded to all workers');
    // during shutdown, exits do NOT respawn
    forked[1].handlers.exit(0, 'SIGTERM');
    forked[2].handlers.exit(0, 'SIGTERM');
    forked[3].handlers.exit(0, 'SIGTERM');
    assert.strictEqual(forked.length, 4, 'no respawn after shutdown begins');
    assert.strictEqual(fakeProc.exitCode, 0, 'primary exits 0 once all workers are gone');
    // second signal is a no-op
    signals.SIGINT('SIGINT');
    assert.strictEqual(forked[3].killed.length, 1, 'double shutdown ignored');
  }

  // ---- crash loop: a worker dying young respawns on exponential backoff,
  // never at fork speed; a pending respawn is cancelled by shutdown ----
  // 虚拟定时器版（P3-10）：退避时长直接成为断言值，不再依赖任何墙钟余量
  {
    const timers = installFakeTimers();
    try {
      const forked = [];
      const fakeCluster = makeFakeCluster(forked);
      const signals = {};
      const fakeProc = {
        pid: 1, exitCode: undefined, exitCodeSet: false,
        on(evt, fn) { signals[evt] = fn; },
        exit(code) { this.exitCode = code; this.exitCodeSet = true; },
      };
      // huge uptime floor (every death counts as young) + an 80ms base
      runClusterPrimary(fakeCluster, 2, { proc: fakeProc, log: () => {}, redisUrl: 'redis://x', minUptimeMs: 60e3, respawnBaseMs: 80, respawnMaxMs: 320 });
      assert.strictEqual(forked.length, 2, 'forked 2 workers');
      forked[0].handlers.exit(1, null); // young death
      assert.strictEqual(forked.length, 2, 'no immediate respawn for a crash-looping worker');
      assert.ok(timers.armed().some(t => t.ms === 80), 'respawn armed on the 80ms base backoff');
      assert.deepStrictEqual(timers.advance(79), [], '推进 79 虚拟 ms：退避未到，不 fork');
      assert.strictEqual(forked.length, 2, 'still nothing before the backoff elapses');
      timers.advance(1); // exactly at the 80ms deadline
      assert.strictEqual(forked.length, 3, 'respawn arrived after the backoff');
      // second young death waits twice as long (160ms) — the ARMED delay is
      // asserted directly, which the old sleep-margin version could never see
      forked[2].handlers.exit(1, null);
      assert.ok(timers.armed().some(t => t.ms === 160), 'doubled backoff armed (160ms)');
      timers.advance(159);
      assert.strictEqual(forked.length, 3, 'doubled backoff not elapsed yet');
      // shutdown cancels the pending respawn instead of surprising us with a fork
      signals.SIGTERM('SIGTERM');
      forked[1].handlers.exit(0, 'SIGTERM');
      assert.strictEqual(fakeProc.exitCode, 0, 'primary exits 0 with the respawn cancelled — no zombie fork follows');
      timers.advance(60 * 1000); // 远超 160ms——被取消的退避永不触发
      assert.strictEqual(forked.length, 3, 'cancelled respawn never forked');
      assert.strictEqual(timers.armed().length, 0, 'shutdown 后无任何残留定时器');
    } finally {
      timers.restore();
    }
  }

  // ---- P2-14: a worker that LISTENS and then stays up past minUptimeMs
  // resets the crash streak — without that, sporadic early deaths accumulate
  // into a permanently raised backoff even while replacements run healthy.
  // Isolation notes: every death below is YOUNG (an old-age death would zero
  // the streak under the OLD code too, hiding the fix), and the final young
  // death's logged multiplier must be back at x1 — it would read x3 if the
  // healthy stretch had not zeroed the streak. 虚拟定时器版（P3-10）：时序
  // 由 advance() 精确驱动，重置的触发（uptime 定时器）不再靠真实 sleep。 ----
  {
    const timers = installFakeTimers();
    try {
      const forked = [];
      const logs = [];
      const fakeCluster = makeFakeCluster(forked);
      const signals = {};
      const fakeProc = {
        pid: 1, exitCode: undefined, exitCodeSet: false,
        on(evt, fn) { signals[evt] = fn; },
        exit(code) { this.exitCode = code; this.exitCodeSet = true; },
      };
      runClusterPrimary(fakeCluster, 2, { proc: fakeProc, log: m => logs.push(m), redisUrl: 'redis://x', minUptimeMs: 200, respawnBaseMs: 100, respawnMaxMs: 400 });
      assert.strictEqual(forked.length, 2, 'forked 2 workers');
      forked[0].handlers.exit(1, null); // young death #1 -> streak 1, respawn @100ms
      forked[1].handlers.exit(1, null); // young death #2 -> streak 2, respawn @200ms
      timers.advance(100); // 第一条退避到期：首个替换 fork
      assert.strictEqual(forked.length, 3, 'first replacement forked');
      forked[2].handlers.listening(); // it comes up healthy and STAYS up...
      timers.advance(100); // 第二条退避（@200ms）到期：第二个替换 fork；
      // …新 worker 的 uptime 定时器（listening 后 200ms）尚未到期
      assert.strictEqual(forked.length, 4, 'second replacement forked');
      timers.advance(199); // survivor 越过 listening+minUptime -> streak reset
      forked[3].handlers.exit(1, null); // young death #3, AFTER the reset fired
      const backoffs = logs.filter(l => l.includes('crash-loop backoff'));
      assert.strictEqual(backoffs.length, 3, 'three young deaths, three backoff lines');
      assert.ok(/crash-loop backoff x1\)$/.test(backoffs[2]),
        'post-reset young death gets the BASE backoff again (got: ' + backoffs[2] + ')');
      assert.ok(timers.armed().some(t => t.ms === 100), '重置后的退避回到基值 100ms（武装值直接断言）');
      // cleanup: cancel the pending respawn and close the survivor out
      signals.SIGTERM('SIGTERM');
      forked[2].handlers.exit(0, 'SIGTERM');
      assert.strictEqual(fakeProc.exitCode, 0, 'scenario closes the primary out');
      timers.advance(1000); // 被取消的退避在虚拟时钟里走到远超到期也不触发
      assert.strictEqual(forked.length, 4, 'cancelled respawn never forked');
    } finally {
      timers.restore();
    }
  }

  // ---- P2-15 (unit half): a fork that NEVER listens is killed at the boot
  // deadline and respawned through the crash backoff, not as a healthy death
  // 虚拟定时器版（P3-10）：boot 定时器由 advance() 精确触发 ----
  {
    const timers = installFakeTimers();
    try {
      const forked = [];
      const fakeCluster = makeFakeCluster(forked);
      const signals = {};
      const fakeProc = {
        pid: 1, exitCode: undefined, exitCodeSet: false,
        on(evt, fn) { signals[evt] = fn; },
        exit(code) { this.exitCode = code; this.exitCodeSet = true; },
      };
      runClusterPrimary(fakeCluster, 1, { proc: fakeProc, log: () => {}, redisUrl: 'redis://x', minUptimeMs: 50, respawnBaseMs: 40, respawnMaxMs: 160 });
      // the worker stays silent — a boot-phase wedge that emits no exit event
      assert.ok(timers.armed().some(t => t.ms === 50), 'boot deadline armed at minUptime');
      timers.advance(50); // boot deadline fires
      assert.ok(forked[0].killed.includes('SIGKILL'), 'silent worker hard-killed at the boot deadline');
      forked[0].handlers.exit(null, 'SIGKILL'); // the OS reports the kill
      // hungBoot 标记让这次死亡走崩溃路径——即使虚拟时钟已越过 minUptime
      assert.strictEqual(forked.length, 1, 'no immediate respawn — a hung boot counts as a crash');
      assert.ok(timers.armed().some(t => t.ms === 40), 'replacement scheduled via the crash backoff (40ms)');
      timers.advance(40);
      assert.strictEqual(forked.length, 2, 'replacement arrives via the crash backoff');
      signals.SIGTERM('SIGTERM');
      forked[1].handlers.exit(1, null);
    } finally {
      timers.restore();
    }
  }

  // ---- P2-16: a signal arriving with ZERO live workers (mid-backoff, only
  // a respawn pending) must still close the primary out — no worker exit
  // event will ever arrive to drive the usual exit path ----
  {
    const timers = installFakeTimers();
    try {
      const forked = [];
      const fakeCluster = makeFakeCluster(forked);
      const signals = {};
      const fakeProc = {
        pid: 1, exitCode: undefined, exitCodeSet: false,
        on(evt, fn) { signals[evt] = fn; },
        exit(code) { this.exitCode = code; this.exitCodeSet = true; },
      };
      runClusterPrimary(fakeCluster, 1, { proc: fakeProc, log: () => {}, redisUrl: 'redis://x', minUptimeMs: 60e3, respawnBaseMs: 40, respawnMaxMs: 160 });
      forked[0].handlers.exit(1, null); // young death -> only a backoff timer pending
      assert.strictEqual(fakeProc.exitCodeSet, false, 'primary still up while the respawn is pending');
      signals.SIGTERM('SIGTERM'); // shutdown lands with workers.size === 0
      assert.strictEqual(fakeProc.exitCode, 0, 'primary closes out immediately instead of lingering on a drained loop');
      timers.advance(60 * 1000); // 被取消的退避在虚拟时钟里永不触发
      assert.strictEqual(forked.length, 1, 'cancelled respawn never forked');
    } finally {
      timers.restore();
    }
  }

  // ---- P3-5: 同一 worker 的重复 listening 事件只入账一次。cluster.Worker
  // 对其每个监听中的 server 各发一次 listening——修复前计数被重复抬高
  // （退出只减一次，日志撒谎），且 uptimeTimer 句柄被覆盖前未 clear
  // （旧定时器仍在跑 = 泄漏句柄 + 迟归零 streak）。虚拟定时器让"到底武装
  // 了几个 uptime 定时器"成为直接断言值。 ----
  {
    const timers = installFakeTimers();
    try {
      const forked = [];
      const logs = [];
      const fakeCluster = makeFakeCluster(forked);
      const signals = {};
      const fakeProc = {
        pid: 1, exitCode: undefined, exitCodeSet: false,
        on(evt, fn) { signals[evt] = fn; },
        exit(code) { this.exitCode = code; this.exitCodeSet = true; },
      };
      runClusterPrimary(fakeCluster, 1, { proc: fakeProc, log: m => logs.push(m), redisUrl: 'redis://x', minUptimeMs: 200, respawnBaseMs: 100, respawnMaxMs: 400 });
      forked[0].handlers.listening();
      forked[0].handlers.listening(); // 第二个监听中的 server（真实 cluster 会这样）
      forked[0].handlers.listening(); // 第三个……
      const ready = logs.filter(l => /listening \(1\/1\)/.test(l));
      assert.strictEqual(ready.length, 1, 'listening 只计一次');
      assert.ok(!logs.some(l => /listening \([2-9]\d*\/1\)/.test(l)), '计数不随重复事件虚高');
      // bootTimer 已清；唯一武装的是那一个 uptime 定时器（旧代码会叠 3 个）
      assert.strictEqual(timers.armed().length, 1, '重复 listening 不叠加 uptime 定时器句柄');
      assert.strictEqual(timers.armed()[0].ms, 200, 'uptime 定时器为 minUptimeMs');
      signals.SIGTERM('SIGTERM');
      forked[0].handlers.exit(0, 'SIGTERM');
    } finally {
      timers.restore();
    }
  }

  // ---- P3-6: 退出间隔早夭判定。仅用 fork 年龄判"健康死亡"时，每个 worker
  // 都恰好活过地板线的系统性故障可全速无限 fork（每次死亡单独看都"健康"，
  // streak 还被逐次清零）。距上次退出不足 minUptime 的死亡同样走退避。
  // 真实时钟场景（间隔/年龄都是 Date.now() 语义，虚拟时钟替代不了）：
  // sleep(60) 是确定性的年龄积累（60 > 50），不是时序余量。 ----
  {
    const forked = [];
    const logs = [];
    const fakeCluster = makeFakeCluster(forked);
    const signals = {};
    const fakeProc = {
      pid: 1, exitCode: undefined, exitCodeSet: false,
      on(evt, fn) { signals[evt] = fn; },
      exit(code) { this.exitCode = code; this.exitCodeSet = true; },
    };
    runClusterPrimary(fakeCluster, 2, { proc: fakeProc, log: m => logs.push(m), redisUrl: 'redis://x', minUptimeMs: 50, respawnBaseMs: 100, respawnMaxMs: 400 });
    forked[0].handlers.listening();
    forked[1].handlers.listening(); // 清掉 boot 定时器，两个 worker 都算"活过地板线"
    await sleep(60); // 年龄确定性越过 50ms 地板线
    forked[0].handlers.exit(1, null); // 首个退出：无前例 -> 健康死亡，立即替换
    assert.strictEqual(forked.length, 3, 'isolated death of an aged worker respawns immediately');
    forked[2].handlers.listening(); // 替补上线（避免 boot 定时器把它标记成 hungBoot）
    forked[1].handlers.exit(1, null); // 年龄同样 >= 50，但距上次退出仅微秒级 -> 退避
    assert.strictEqual(forked.length, 3, 'rapid-succession death (despite adequate age) takes the backoff');
    const backoffs = logs.filter(l => l.includes('crash-loop backoff'));
    assert.strictEqual(backoffs.length, 1, 'the rapid death was logged as a crash-loop one');
    assert.ok(/crash-loop backoff x1\)$/.test(backoffs[0] || ''), 'base backoff (streak was reset by the healthy death)');
    await sleep(60); // 拉开退出间隔（>= minUptime）
    forked[2].handlers.exit(1, null); // 年龄 ~60ms、间隔 ~60ms -> 恢复健康死亡
    assert.strictEqual(forked.length, 4, 'spaced-out death of an aged worker is healthy again (immediate respawn)');
    assert.ok(!/crash-loop/.test(logs[logs.length - 1]), 'its log line is the healthy-respawn one');
  }

  // ---- P2-6: a graceful drain must disarm the force-exit timer. Pre-fix,
  // drain completion set exitCode=0 but left drainTimer armed — whenever
  // other handles kept the primary's loop alive (lingering DB socket, idle
  // keep-alive), 10s later proc.exit(1) overrode the successful code and the
  // orchestrator read a clean shutdown as a crash. A setTimeout/clearTimeout
  // spy (the captured-timer pattern of worker-supervise.test.js) observes
  // the 10s force-exit timer without the test waiting it out; a ref'd
  // stand-in handle pins the loop exactly as the buggy deployment would. ----
  {
    const FORCE_EXIT_MS = 10 * 1000; // mirrors lib/cluster.js
    const realSetTO = globalThis.setTimeout;
    const realClearTO = globalThis.clearTimeout;
    const drainTimers = []; // every FORCE_EXIT_MS timer created in the scenario
    globalThis.setTimeout = (fn, ms, ...rest) => {
      const t = realSetTO(fn, ms, ...rest);
      if (ms === FORCE_EXIT_MS) drainTimers.push({ t, cleared: false });
      return t;
    };
    globalThis.clearTimeout = t => {
      const d = drainTimers.find(x => x.t === t);
      if (d) d.cleared = true;
      return realClearTO(t);
    };
    const loopPin = realSetTO(() => {}, 60 * 1000); // ref'd: the loop stays open, as in production
    try {
      const forked = [];
      const fakeCluster = makeFakeCluster(forked);
      const signals = {};
      const fakeProc = {
        pid: 1, exitCode: undefined, exitCodeSet: false,
        on(evt, fn) { signals[evt] = fn; },
        exit(code) { this.exitCode = code; this.exitCodeSet = true; },
      };
      runClusterPrimary(fakeCluster, 2, { proc: fakeProc, log: () => {}, redisUrl: 'redis://x', minUptimeMs: 60e3 });
      signals.SIGTERM('SIGTERM'); // workers alive: the drain path arms the force-exit timer
      assert.strictEqual(drainTimers.length, 1, 'force-exit timer armed when the drain starts');
      forked[0].handlers.exit(0, 'SIGTERM');
      forked[1].handlers.exit(0, 'SIGTERM'); // both workers finish their graceful drain
      assert.strictEqual(fakeProc.exitCode, 0, 'drain-complete primary reports success (exitCode 0)');
      assert.strictEqual(fakeProc.exitCodeSet, false, 'proc.exit never ran despite the pinned loop');
      assert.strictEqual(drainTimers[0].cleared, true,
        'force-exit timer cleared on drain completion — a pinned loop can no longer flip the exit to 1');
    } finally {
      globalThis.setTimeout = realSetTO;
      globalThis.clearTimeout = realClearTO;
      for (const d of drainTimers) realClearTO(d.t); // hygiene if an assert threw first
      realClearTO(loopPin);
    }
  }
}

async function testEndToEnd() {
  const mock = await startMockRedis();
  const PORT = PORTS.cluster; // per-suite allocation (3989) — 3987 used to collide with dbapi.test.js
  // dbEnvClean strips EVERY backend selector (SQLITE_PATH included): this
  // e2e asserts the db-off path, and a locally exported DATABASE_URL (local
  // pg mode) or SQLITE_PATH (sqlite mode) leaking in flipped health.db to
  // true and failed the assertion far from the root cause — the exact hygiene
  // helpers.js's dbEnvClean exists for (server.test.js already used it)
  const env = Object.assign(dbEnvClean(process.env), {
    PORT: String(PORT), HOST: '127.0.0.1',
    CLUSTER_WORKERS: '2', REDIS_URL: mock.url,
  });
  const srv = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '';
  srv.stdout.on('data', d => { out += d; });
  srv.stderr.on('data', d => { out += d; });
  const exited = new Promise(resolve => srv.on('exit', (code, sig) => resolve({ code, sig })));
  try {
    // wait for a worker to answer health AND report the shared limiter as live
    const health = await until(async () => {
      try {
        const r = await fetch(`http://127.0.0.1:${PORT}/api/health`);
        if (!r.ok) return false;
        const j = await r.json();
        return j.redis === 'shared' ? j : false;
      } catch { return false; }
    }, 15000, 'cluster health with redis shared');
    assert.strictEqual(health.ok, true, 'health ok');
    assert.strictEqual(health.db, false, 'db off in cluster e2e');
    assert.strictEqual(health.redis, 'shared', 'limiter is on the redis backend');

    // A health response only needs one worker. Wait explicitly for the
    // second worker's IPC readiness before sending traffic: on a loaded
    // machine all 21 requests may complete while it is still booting.
    await until(() => /cluster: worker \d+ listening \(2\/2\)/.test(out), 15000,
      'primary logs the full 2/2 worker readiness line');

    // shared delete bucket: limit is 20/hour per IP GLOBALLY across the 2
    // workers — requests 1..20 pass the limiter (401: no token), 21st is 429
    const id = '00000000-0000-0000-0000-000000000000';
    for (let i = 0; i < 20; i++) {
      const st = await deleteOnce(PORT, id);
      assert.strictEqual(st, 401, `shared delete ${i + 1}/20 passes limiter (401 no-token)`);
    }
    assert.strictEqual(await deleteOnce(PORT, id), 429, '21st delete across BOTH workers is rate-limited');

    // every one of those decisions really went through redis
    const dKey = [...mock.store.keys()].find(k => k.startsWith('rl:d:'));
    assert.ok(dKey, 'delete bucket key exists in redis');
    assert.strictEqual(mock.store.get(dKey), '21', 'exactly 21 shared increments — zero per-process counting');
    // count + window arm ran as ONE atomic EVAL (INCR/EXPIRE pairs could be
    // split by a connection death, orphaning a TTL-less counter = permanent
    // ban) — and the script TEXT is pinned too: matching only the command
    // shape (EVAL + key) let a regressed WINDOW_SCRIPT (say, losing the
    // TTL==-1 self-heal arm) pass while every assertion stayed green, the
    // mock's EVAL faithfully executing whatever it was handed
    assert.ok(mock.commands.some(x => x.cmd[0] === 'EVAL' && x.cmd[3] === dKey),
      'shared window armed atomically via the EVAL script');
    assert.ok(mock.commands.some(x => x.cmd[0] === 'EVAL' && x.cmd[1] === WINDOW_SCRIPT && x.cmd[3] === dKey),
      'the EVAL body is exactly lib/ratelimit.js WINDOW_SCRIPT (textual pin)');
    assert.ok(mock.expires.has(dKey) && mock.expires.get(dKey) > Date.now(),
      'delete bucket TTL is armed and counting down');
    // graceful stop: primary exits and no orphaned worker keeps the port
    srv.kill();
    const res = await Promise.race([exited, sleep(15000).then(() => null)]);
    assert.ok(res, 'primary exited after kill');
    // POSIX: SIGTERM drains -> exit 0. Windows: hard terminate reports
    // (code null, 'SIGTERM') or code 1 — neither runs the drain path.
    const acceptable = process.platform === 'win32' ? [0, 1, null] : [0];
    assert.ok(acceptable.includes(res.code), `primary exit code ${res.code} (${process.platform})`);
    await until(() => portFree(PORT), 10000, 'port released (no orphaned workers)');
  } finally {
    if (srv.exitCode === null && srv.signal === null) srv.kill('SIGKILL');
    // belt-and-braces: on a failed run, workers could outlive the killed
    // primary (their disconnect guard should catch it, but a leftover worker
    // would hold PORT and poison every later run) — reap logged worker pids
    for (const m of out.matchAll(/worker (\d+) listening/g)) {
      try { process.kill(Number(m[1]), 'SIGKILL'); } catch { /* already gone */ }
    }
    await mock.close();
  }
}

// ---- P2-15 (e2e half): real processes. A temp worker script whose worker
// role deliberately never listens must be hard-killed at the boot deadline
// and replaced through the crash backoff — proving the unit-level kill hook
// actually fires against node:cluster children, not just the fake module.
async function testHungWorkerE2E() {
  const script = path.join(os.tmpdir(), `beadify-hung-worker-${process.pid}-${Date.now()}.js`);
  fs.writeFileSync(script, [
    "'use strict';",
    "const cluster = require('node:cluster');",
    `const { runClusterPrimary } = require(${JSON.stringify(path.join(__dirname, '..', 'lib', 'cluster'))});`,
    "if (cluster.isPrimary) {",
    "  runClusterPrimary(cluster, 1, { minUptimeMs: 400, respawnBaseMs: 100, respawnMaxMs: 400 });",
    "} else {",
    "  // worker role: a boot-phase wedge — alive, silent, never listening",
    "  process.on('disconnect', () => process.exit(0)); // self-reap with the primary",
    "  setInterval(() => {}, 1000);",
    "}",
  ].join('\n'));
  const child = spawn(process.execPath, [script], { stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '';
  child.stdout.on('data', d => { out += d; });
  child.stderr.on('data', d => { out += d; });
  try {
    // the first hung worker is killed at the 400ms boot deadline...
    const first = await until(() => /worker (\d+) never listened within 400ms/.exec(out),
      10000, 'hung worker killed at the boot deadline');
    // SIGKILL delivery, the child exit event and that exit's stdout message
    // are distinct asynchronous steps. Observe the real backoff of the same
    // process, not whether both lines arrived in one polling turn.
    const backoff = new RegExp('worker ' + first[1] + ' exited after [^\n]*crash-loop backoff x1\\)');
    await until(() => backoff.test(out), 10000, 'that hung boot was counted as a crash-loop death');
    // Require a different real worker to be started and then killed too.
    await until(() => [...out.matchAll(/worker (\d+) never listened within 400ms/g)].some(m => m[1] !== first[1]),
      15000, 'replacement forked and killed too');
  } finally {
    try { child.kill('SIGKILL'); } catch { /* already gone */ }
    // belt-and-braces (same as testEndToEnd): reap workers the primary
    // logged, so a failed run can't leave orphans holding anything
    for (const m of out.matchAll(/worker (\d+) never listened/g)) {
      try { process.kill(Number(m[1]), 'SIGKILL'); } catch { /* already gone */ }
    }
    try { fs.unlinkSync(script); } catch { /* best effort */ }
  }
}

async function main() {
  testParseWorkerCount();
  await testSupervisor();
  await testEndToEnd();
  await testHungWorkerE2E();
}

module.exports = main().then(() => console.log('   cluster supervisor unit (respawn/backoff/streak-reset/hung-boot/empty-shutdown) + 2-worker shared rate-limit e2e + hung-worker e2e'));
