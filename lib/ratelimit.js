/* Beadify · fixed-window rate limiter with two interchangeable backends.
   Without REDIS_URL the counters live in a per-process Map — exactly the
   single-process semantics Beadify always had. With REDIS_URL the counters
   live in Redis (one atomic Lua step: INCR + PEXPIRE, see WINDOW_SCRIPT), so
   every cluster worker enforces the SAME per-IP budget instead of limit ×
   workers. Redis failures (unreachable, timeout, protocol error) degrade to
   the in-memory table for DEGRADE_MS — the protection level of single-process
   mode — then Redis is retried, mirroring db.js's periodic-retry pattern.

   DESIGN TRADEOFF — fixed windows burst 2× at a window boundary: a client can
   spend the full quota at the END of one window and the full quota again at
   the START of the next (e.g. 10 writes at :59 and 10 more at :01 = 20 writes
   in ~2 minutes against a 10/hour limit). Known and accepted: the limits are
   coarse anti-abuse budgets, not exact quotas, and a fixed window costs ONE
   round trip (the atomic EVAL) with zero per-request state — a sliding window
   or token bucket would need multi-key bookkeeping on the hot path for a
   threat model (crawler floods, junk writes) that a 2× transient doesn't
   change. Both backends share the behavior, so a degraded cluster never
   switches semantics mid-flight. */
'use strict';
const { RedisClient } = require('./redis');

const DEGRADE_MS = 5 * 1000;   // after a Redis failure, skip it for this long
const KEY_PREFIX = 'rl:';      // all buckets share one prefix; namespace via REDIS_URL db index

/* Count + window-arm as ONE atomic server-side step. The old pipelined
   INCR + EXPIRE NX pair could be split by a connection death between the two
   commands: the INCR had already applied, so the key existed with NO TTL — a
   counter that never resets, i.e. that IP is banned forever. A script can't
   be split. It also self-heals keys a past incident already orphaned: TTL
   reads -1 exactly when no expiry is armed, so the first hit re-arms the
   window instead of extending a permanent ban. PEXPIRE (ms) matches the
   in-memory backend's window precision. */
const WINDOW_SCRIPT =
  'local n = redis.call("INCR", KEYS[1]) ' +
  'if n == 1 or redis.call("TTL", KEYS[1]) == -1 then ' +
  'redis.call("PEXPIRE", KEYS[1], ARGV[1]) end ' +
  'return n';

function createLimiter(redisUrl, opts = {}) {
  const mem = new Map(); // key -> { count, reset } (fallback backend)
  // hard ceiling on the fallback table: the sweep bounds it by unique keys
  // per window, but a hostile identity rotation (IPv6 sweep) turns that into
  // an allocation primitive. Past the cap the oldest first-seen keys go.
  const MEM_MAX_KEYS = opts.memMaxKeys || 16384;
  let client = null;
  let degradeUntil = 0;  // while Date.now() < degradeUntil, use the Map
  let sweepTimer = null, sweepMs = 0, sweepIntervalMs = 0;

  if (redisUrl) {
    // an invalid REDIS_URL must not take the server down: log once, run on the
    // Map backend (state 'degraded' makes the misconfiguration visible)
    try { client = new RedisClient(redisUrl, opts.redis || {}); }
    catch (e) { console.error('REDIS_URL invalid, shared rate limiting off:', e.message); client = null; }
    // best-effort warmup: open the connection NOW so the first rate-limited
    // request doesn't pay the connect, and health reports 'shared' at boot
    if (client) client.exec([['PING']]).catch(() => {});
  }

  function memHit(key, limit, windowMs) {
    const now = Date.now();
    let e = mem.get(key);
    if (!e || now > e.reset) {
      // bounded key space (see MEM_MAX_KEYS): a still-live evicted key just
      // restarts its window early, which loosens one small window slightly —
      // vastly better than the unbounded-growth alternative
      if (mem.size >= MEM_MAX_KEYS) {
        for (const k of mem.keys()) {
          if (mem.size < MEM_MAX_KEYS) break;
          if (k === key) continue;
          mem.delete(k);
        }
      }
      e = { count: 0, reset: now + windowMs }; mem.set(key, e);
    }
    e.count++;
    return e.count <= limit;
  }

  // stale entries never linger: one sweep timer at half the largest window
  // seen (min 1s; windows are static config, first hit creates the timer).
  // A LARGER window seen later must SHRINK the interval — setInterval's delay
  // is fixed at creation, so the timer is rebuilt whenever the derived
  // interval changes (the old "sized to the largest window seen" claim was
  // only true for the FIRST window; a 1h window arriving after the 10min read
  // window never got its sweep). Expiry-on-access (memHit) and MEM_MAX_KEYS
  // bound the damage either way; this only shortens resident lifetime.
  function ensureSweep(windowMs) {
    if (windowMs > sweepMs) sweepMs = windowMs;
    const interval = Math.max(sweepMs / 2, 1000);
    if (sweepTimer && sweepIntervalMs === interval) return;
    if (sweepTimer) clearInterval(sweepTimer);
    sweepIntervalMs = interval;
    sweepTimer = setInterval(() => {
      const now = Date.now();
      for (const [k, e] of mem) if (now > e.reset) mem.delete(k);
    }, interval);
    sweepTimer.unref();
  }

  async function redisHit(key, limit, windowMs) {
    const k = KEY_PREFIX + key;
    // one round trip, one atomic step (WINDOW_SCRIPT above); a fixed window
    // that starts at the first hit — same as the in-memory backend. EVAL ships
    // the ~120-byte body inline: no EVALSHA/NOSCRIPT round trip bookkeeping
    // for a script called at most once per request
    const [n] = await client.exec([
      ['EVAL', WINDOW_SCRIPT, '1', k, String(windowMs)],
    ]);
    return n <= limit;
  }

  async function hit(key, limit, windowMs) {
    // 入参严格校验（P3）：windowMs=0 曾让两个后端都静默失效——内存侧
    // `now + 0 <= now`，每次命中都开新窗口，limit 永不触发；Redis 侧
    // PEXPIRE 0 是错误回复，每次命中都 degrade，同样不限流。limit=0/
    // 负数（或非整数）同属配置 bug。调用点全部传 server.js 的静态
    // RATE_LIMITS 常量，所以这里首跳就抛（TypeError），让配置错误在
    // 第一个请求上炸出来，而不是把限流变成 no-op 默默放行。
    if (typeof key !== 'string' || key.length === 0) throw new TypeError('hit: key must be a non-empty string');
    if (!Number.isInteger(limit) || limit < 1) throw new TypeError('hit: limit must be an integer >= 1');
    if (!Number.isInteger(windowMs) || windowMs < 1) throw new TypeError('hit: windowMs must be an integer >= 1');
    ensureSweep(windowMs);
    if (!client) return memHit(key, limit, windowMs);
    if (Date.now() < degradeUntil) return memHit(key, limit, windowMs);
    try {
      return await redisHit(key, limit, windowMs);
    } catch {
      degradeUntil = Date.now() + DEGRADE_MS; // stop paying the timeout per request
      return memHit(key, limit, windowMs);
    }
  }

  // 'off'      no REDIS_URL — per-process counters
  // 'shared'   Redis configured, connected and currently in use
  // 'degraded' Redis configured but failing — Map fallback active, retry pending
  function state() {
    if (!client) return 'off';
    if (!client.connected || Date.now() < degradeUntil) return 'degraded';
    return 'shared';
  }

  function close() {
    if (sweepTimer) { clearInterval(sweepTimer); sweepTimer = null; }
    if (client) client.close();
  }

  // fallback-table occupancy (tests + /api/health observability)
  function memSize() { return mem.size; }

  return { hit, state, close, memSize };
}

// WINDOW_SCRIPT exported for test/cluster.test.js: the atomic-window
// assertion pins the SCRIPT TEXT itself, not just "some EVAL ran" — a
// regressed script (e.g. losing the TTL==−1 self-heal arm) must fail the
// suite even though every command-shape check still passes
module.exports = { createLimiter, WINDOW_SCRIPT };
