'use strict';
/* Minimal in-process Redis server speaking the RESP2 subset Beadify's client
   uses (PING/AUTH/SELECT/INCR/EXPIRE NX/EVAL/PTTL/GET/DEL/QUIT). Every
   connection shares ONE keyspace — that sharing is precisely what the
   multi-process rate-limit tests assert. Also records every received command
   so tests can prove the server actually consulted Redis (vs silently falling
   back to memory).
   Not named *.test.js on purpose: test/run.js only picks that suffix up. */
const net = require('node:net');

const CRLF = Buffer.from('\r\n');
const encSimple = s => Buffer.from('+' + s + '\r\n');
const encInt = n => Buffer.from(':' + n + '\r\n');
const encErr = s => Buffer.from('-' + s + '\r\n');
const encBulk = b => b == null
  ? Buffer.from('$-1\r\n')
  : Buffer.concat([Buffer.from('$' + b.length + '\r\n'), b, CRLF]);

function startMockRedis(port = 0) {
  const store = new Map();   // key -> string value (INCR keeps numerics here too)
  const ttlSet = new Set();  // keys whose TTL was set (EXPIRE NX bookkeeping)
  const expires = new Map(); // key -> absolute ms deadline (PEXPIRE/EVAL bookkeeping)
  const commands = [];       // { conn, cmd: string[] } — append-only log
  const conns = new Set();
  let connSeq = 0;
  let stopped = false;
  // remaining ms on a key's expiry (-1 = no TTL, -2 = key gone), expired
  // entries read as missing — the semantics real Redis gives TTL/PTTL
  const ttlOf = k => {
    if (!store.has(k)) return -2;
    const at = expires.get(k);
    if (at === undefined) return -1;
    const left = at - Date.now();
    if (left <= 0) { store.delete(k); expires.delete(k); ttlSet.delete(k); return -2; }
    return left;
  };
  // 惰性过期（P3-8）：真 Redis 里带 TTL 的键到期即消失，任何命令都读不
  // 到它。此前过期只由 TTL/PTTL/EVAL 路径顺手清理——GET 读得到已过期的
  // 值、INCR/EVAL 还会在过期计数上继续累加，与真服务端语义有差距。所
  // 有"读值"路径先过这道闸。
  const purgeIfExpired = k => {
    if (!store.has(k)) return;
    const at = expires.get(k);
    if (at !== undefined && at - Date.now() <= 0) {
      store.delete(k); expires.delete(k); ttlSet.delete(k);
    }
  };

  const server = net.createServer(sock => {
    const conn = ++connSeq;
    conns.add(sock);
    sock.on('close', () => conns.delete(sock));
    sock.on('error', () => {}); // destroyed connections are part of the tests
    let buf = Buffer.alloc(0);
    sock.on('data', chunk => {
      buf = Buffer.concat([buf, chunk]);
      for (;;) {
        const parsed = parseCommand();
        if (!parsed) break;
        const { cmd, rest } = parsed;
        buf = rest;
        commands.push({ conn, cmd });
        const reply = apply(cmd);
        if (reply === QUIT) { sock.end(encSimple('OK')); return; }
        // hold() swallows replies to simulate a stalled-but-open server;
        // release() flushes them late (tests late-reply handling). PING stays
        // answered so client handshakes can complete while data replies stall.
        // The SOCKET rides along: real Redis answers each connection's own
        // commands — broadcasting held replies to everyone (the old behavior)
        // silently misaligned reply/slot pairing the moment a second client
        // connected during a hold.
        if (holding && String(cmd[0]).toUpperCase() !== 'PING') held.push({ sock, reply });
        else sock.write(reply);
      }
    });
    // parse exactly one RESP array of bulk strings off `buf`, else null
    // (null = incomplete frame, wait for more bytes; empty buffer is NOT an
    // error — the loop calls this again between commands)
    function parseCommand() {
      let b = buf;
      if (b.length === 0) return null;
      if (b[0] !== 0x2a) return badFrame('*');
      const arrEnd = b.indexOf(CRLF);
      if (arrEnd < 0) return null;
      const n = Number(b.toString('utf8', 1, arrEnd));
      if (!Number.isInteger(n) || n < 1 || n > 64) return badFrame('count');
      b = b.subarray(arrEnd + 2);
      const cmd = [];
      for (let i = 0; i < n; i++) {
        if (b.length === 0) return null;
        if (b[0] !== 0x24) return badFrame('$');
        const lenEnd = b.indexOf(CRLF);
        if (lenEnd < 0) return null;
        const len = Number(b.toString('utf8', 1, lenEnd));
        if (!Number.isInteger(len) || len < 0 || len > 65536) return badFrame('len');
        if (b.length < lenEnd + 2 + len + 2) return null; // payload incomplete
        cmd.push(b.toString('utf8', lenEnd + 2, lenEnd + 2 + len));
        b = b.subarray(lenEnd + 2 + len + 2);
      }
      return { cmd, rest: b };
    }
    function badFrame(what) {
      sock.write(encErr('BADFRAME ' + what));
      sock.destroy();
      return null;
    }
  });

  const QUIT = Symbol('quit');
  let held = [];           // replies withheld while `holding` is true
  let holding = false;
  function apply(cmd) {
    const op = String(cmd[0] || '').toUpperCase();
    switch (op) {
      case 'PING': return encSimple('PONG');
      case 'AUTH': return cmd[cmd.length - 1] === 'wrongpass'
        ? encErr('ERR invalid password')
        : encSimple('OK');
      // 真 Redis 默认 16 个 db：越界 SELECT 是错误回复（也是握手失败测试
      // 用来构造"非认证类"握手失败的确定性手段）
      case 'SELECT': {
        const n = Number(cmd[1]);
        return Number.isInteger(n) && n >= 0 && n <= 15 ? encSimple('OK')
          : encErr('ERR DB index is out of range');
      }
      case 'INCR': {
        const k = cmd[1];
        purgeIfExpired(k); // 真 Redis：过期键的 INCR 从 0 重新计数
        const n = (parseInt(store.get(k) || '0', 10) || 0) + 1;
        store.set(k, String(n));
        return encInt(n);
      }
      case 'GET': {
        purgeIfExpired(cmd[1]); // 真 Redis：过期即 miss（$-1）
        const v = store.get(cmd[1]);
        return v === undefined ? encBulk(null) : encBulk(Buffer.from(v));
      }
      case 'EXPIRE': {
        const k = cmd[1];
        const opts = cmd.slice(3).map(String);
        if (opts.includes('NX') && ttlSet.has(k)) return encInt(0);
        ttlSet.add(k);
        return encInt(1);
      }
      // EVAL implements the limiter's WINDOW_SCRIPT semantics (INCR + arm
      // PEXPIRE exactly once / re-arm TTL-less orphans) rather than a Lua
      // interpreter: enough for the client to be exercised over the real wire
      case 'EVAL': {
        if (String(cmd[2]) !== '1') return encErr('ERR mock supports only 1-key scripts');
        const k = cmd[3], ms = Number(cmd[4]);
        if (!Number.isFinite(ms) || ms <= 0) return encErr('ERR bad pexpire arg');
        purgeIfExpired(k); // 窗口到期的计数键从 1 重新起算，而非续在旧值上
        const n = (parseInt(store.get(k) || '0', 10) || 0) + 1;
        store.set(k, String(n));
        if (n === 1 || ttlOf(k) === -1) expires.set(k, Date.now() + ms);
        return encInt(n);
      }
      case 'TTL': {
        const t = ttlOf(cmd[1]);
        return encInt(t === -2 ? -2 : t === -1 ? -1 : Math.ceil(t / 1000));
      }
      case 'PTTL': {
        return encInt(ttlOf(cmd[1]));
      }
      case 'DEL': {
        let n = 0;
        for (const k of cmd.slice(1)) if (store.delete(k)) { ttlSet.delete(k); n++; }
        return encInt(n);
      }
      case 'QUIT': return QUIT;
      default: return encErr("ERR unknown command '" + op + "'");
    }
  }

  return new Promise(resolve => {
    server.on('error', () => {}); // port races during tests shouldn't throw
    server.listen(port, '127.0.0.1', () => {
      const boundPort = server.address().port;
      const api = {
        port: boundPort,
        url: `redis://127.0.0.1:${boundPort}/0`,
        commands,
        store,
        expires,
        // stall replies: hold() accepts commands but answers nothing until
        // release() flushes every withheld reply — an open-but-stuck server
        hold() { holding = true; },
        release() {
          holding = false;
          // each withheld reply goes back to ITS connection (see hold() above)
          for (const h of held.splice(0)) h.sock.write(h.reply);
        },
        // simulate an outage: stop listening AND sever live connections
        // (withheld replies die with their connections — dropping them keeps
        // a later release() from replaying stale bytes onto fresh sockets)
        stop: () => new Promise(r => {
          stopped = true;
          holding = false;
          held = [];
          for (const c of conns) c.destroy();
          server.close(() => r());
        }),
        // write pre-framed raw bytes to every live connection — garbage-frame
        // tests use this to feed a corrupt $<len> line straight to the client
        // parser (bypasses hold()/apply(): it is not a command reply)
        sendRaw(buf) { for (const s of conns) s.write(buf); },
        // come back on the SAME port; keyspace survives (it lives in this closure)
        restart: () => new Promise((r, j) => {
          stopped = false;
          server.listen(boundPort, '127.0.0.1', () => r()).once('error', e => j(e));
        }),
        close: () => new Promise(r => {
          for (const c of conns) c.destroy();
          server.close(() => r());
          if (stopped) r(); // already stopped — close() on a closed server is a no-op callback
        }),
      };
      resolve(api);
    });
  });
}

module.exports = { startMockRedis };
