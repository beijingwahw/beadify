'use strict';
/* lib/redis.js (RESP2 client) + lib/ratelimit.js (shared/memory limiter)
   exercised against an in-process mock Redis (test/mock-redis.js) that speaks
   the real wire protocol — so protocol framing, pipeline ordering, error
   replies, offline rejection and reconnect are all covered without a real
   server. Shared-count semantics use two limiter instances over one mock
   server, which is exactly the multi-worker topology of cluster mode.
   rediss:// runs against an in-process TLS stub with a pinned test-only CA
   pair (trust leg spawns a child with NODE_EXTRA_CA_CERTS — the env var is
   read at process start, so the in-process client can never be made to trust
   it after boot; untrusted leg stays in-process). */
const assert = require('node:assert');
const net = require('node:net');
const tls = require('node:tls');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { RedisClient } = require('../lib/redis');
const { createLimiter } = require('../lib/ratelimit');
const { startMockRedis } = require('./mock-redis');

// 一次性生成、随套件钉死的测试专用 CA/服务器密钥对（SAN=127.0.0.1,
// localhost，有效期至 2126 年）。密钥只存在于本文件，无任何安全含义——
// 它唯一的作用是让 rediss:// 的"信任建立/验证失败"两个分支可以离线、
// 确定性地测试（openssl 现场生成在 CI 上不可依赖）。
const TLS_CA = `-----BEGIN CERTIFICATE-----
MIIDFzCCAf+gAwIBAgIUdlAo733KclHm/ZLrQEvx2GNnxUcwDQYJKoZIhvcNAQEL
BQAwGjEYMBYGA1UEAwwPQmVhZGlmeSBUZXN0IENBMCAXDTI2MTEwNjIxNDkyNVoY
DzIxMjYxMDEzMjE0OTI1WjAaMRgwFgYDVQQDDA9CZWFkaWZ5IFRlc3QgQ0EwggEi
MA0GCSqGSIb3DQEBAQUAA4IBDwAwggEKAoIBAQDAcTWqNOiyyNgOQhfDMUZvb10B
L4vOVEYwuDGcD+G07Da1lw12Hg8yUx5Rtt2LknWnXnsWUvuMAT6ieOGpmlX4MstB
UKgfonAsgXrg8v6zIJ2yekMo3Xrplruvv9OnUJE8gX3KBRVZtB0C1bSQhjsXkHfg
NhbCVRZtYniXgMldd8TlCivN9KEm+WApCgEjcpUq7hb60gZTf8u23lkPpizCguXv
sAGGU/XGy2kwOdCY2hGFNAuKUcrG7eVQ/WcwJHy6kxf9JSVKcWZjaHJZvUVCKFlx
rE1PZweQ4H7JnJfydOxc2ipbarumKYj0VUIoWnK4hMQt/fVRUC52sxtaQSzNAgMB
AAGjUzBRMB0GA1UdDgQWBBSvvn38XxSkSws8d4MCmrDjzd5mnDAfBgNVHSMEGDAW
gBSvvn38XxSkSws8d4MCmrDjzd5mnDAPBgNVHRMBAf8EBTADAQH/MA0GCSqGSIb3
DQEBCwUAA4IBAQC6X6anbszr4htVqUP0dI1FSnbSg5aIpMpdqj+DpOa3s52Aft3w
1hN/8JVPpe9d4LaPldHmEKq5YJX1y2B6Cop/SMRUfuVzLY3zWcjhVfwPV2nuraT3
qxNnS9U5LjGcK9GiTzsErWve9OstVQvFG02nCaJgoCYpeoZkYpckrRscNU59sepp
FizNdtEVRS208xow06i2rkce2iXgP6ofxQ0MEcq9DAXnquThi0JG6PROKrcKAJsJ
+zK78CoA2wRbD47jmIz3BA6qjCo/trPGn+U9Sn5CGQ8tkWsa6vV4M9lNj9OJpyNb
VruujD7Tv+TquYNOKxcHyFP8lDT3j6Nc/J7L
-----END CERTIFICATE-----`;
const TLS_CERT = `-----BEGIN CERTIFICATE-----
MIIDSzCCAjOgAwIBAgIUQMzTrnfhtK96RtwcyKYGKvy0n+MwDQYJKoZIhvcNAQEL
BQAwGjEYMBYGA1UEAwwPQmVhZGlmeSBUZXN0IENBMCAXDTI2MTEwNjIxNDkyNVoY
DzIxMjYxMDEzMjE0OTI1WjAUMRIwEAYDVQQDDAkxMjcuMC4wLjEwggEiMA0GCSqG
SIb3DQEBAQUAA4IBDwAwggEKAoIBAQDAnphj6r1gxj0q4AfWb9AZbLJQoMfKiO8x
wYI9IfMQC+/MB6sjQpnG5Fcbywms26wfKrS94uia1yRIoeJg9BDuW0tNODtfMjJq
UfEOCsSbORHyYy8K1KCwNXMHl7RgozIJDm3RhxSd0ufzmJNzf6FLPrc5MkaUZJci
3N734EwsrDAOX3+3bAqYzSKy/6SWCX1H8+2UEKNwJFPB++Ng6p8qGs9bWdh86SdZ
9mIvBzhxHETykBODZCbYNt1hGXnVCfF034IYIPaH5UvlisrGpdm50xo0qAE/IfUv
qWvYrGYpBOla1M9B+gQWlKkjP0iRAJSfzVIu5xQcqXeHZztObxE/AgMBAAGjgYww
gYkwGgYDVR0RBBMwEYcEfwAAAYIJbG9jYWxob3N0MAkGA1UdEwQCMAAwCwYDVR0P
BAQDAgWgMBMGA1UdJQQMMAoGCCsGAQUFBwMBMB0GA1UdDgQWBBS7jF7l5ccakmJG
tGGKiW0YA7uuXzAfBgNVHSMEGDAWgBSvvn38XxSkSws8d4MCmrDjzd5mnDANBgkq
hkiG9w0BAQsFAAOCAQEAJSkwV7uOPpgePPSjKcSKQXo4ZQXUf4M50lIZIqKucGpg
T14o7dbhkWF280/JKn3t904oJSggwbQ2RekaY5EylpBLMc1soLVEKQ391bSI5MOE
/dPEGabwXHbNTRFqkkBipXYlTvHzS+ea59Q1JaULfT927aC/acOI8x+mVBVKVytQ
rf7bVQp+71giEbA5Q6XGNnjgXzKG4pusHxDDkBLMv36CqKfqL+qSPLEg5HupFhu0
DiDrpYzbD9+yi1fYJfT02UxLTonEMQBOd1k3iIEIdjpvuLX/AUSTCTFjzcs5tKDO
ggHrwHUxKX89rQFbwTnv7cs1G4SHwm8slD+7ROfolg==
-----END CERTIFICATE-----`;
const TLS_KEY = `-----BEGIN PRIVATE KEY-----
MIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSjAgEAAoIBAQDAnphj6r1gxj0q
4AfWb9AZbLJQoMfKiO8xwYI9IfMQC+/MB6sjQpnG5Fcbywms26wfKrS94uia1yRI
oeJg9BDuW0tNODtfMjJqUfEOCsSbORHyYy8K1KCwNXMHl7RgozIJDm3RhxSd0ufz
mJNzf6FLPrc5MkaUZJci3N734EwsrDAOX3+3bAqYzSKy/6SWCX1H8+2UEKNwJFPB
++Ng6p8qGs9bWdh86SdZ9mIvBzhxHETykBODZCbYNt1hGXnVCfF034IYIPaH5Uvl
isrGpdm50xo0qAE/IfUvqWvYrGYpBOla1M9B+gQWlKkjP0iRAJSfzVIu5xQcqXeH
ZztObxE/AgMBAAECggEAA4os+xYmoHSe1mmBFgj6MfAVQ75BMN/QExc8+3HAxdlr
X9G6yn9kdmSrYUVoXXoFt8SCHKsWAMANdovXDDR5nj6tdCZlskEgMzB0pKJRjtPD
j/fL6hVWs9QmBtkxa9YmDyVHxQiZOijdOggmvL27d+rkf7FI7rHKZ8WCMf3iup1n
aqWJoEpUcGSb+R0G06Go9bxEC9RDDV8OqtrxepU/4Y7tOot0luqjVukMMH56n/gK
8mxzj3O/JmMIYSPLSQG2xveveJ5IaBD/gsjIZVUHbp1IpgBEtW+E1tH4YUQ/UqNZ
0KSE+q1tfAKuagI+JDNbhg8JEQD8SnkDmfE/Cg+DtQKBgQDnl0NQfzIeA+Lw3C4M
AcgtJ5xs9mEd+U48vsse48kS4pvv2Qdle5iFDBQXqqNtxNr1g5tbYxJc4uxSdeE+
IlrbaKTWcdgySufRCr3zNAB2XLdZVtwMQxxA/xZAqShgAIV1y4rQ4e2IEpalMTXX
Cx1AzqxqmdyhibSP2nzBCJ6q0wKBgQDU69CwYRUhgRY+ic7wBV4+hTBcIKnM5DQR
jAjFTEr9l+CC/OMwKTiEjowiL4kZWGLI+3cmPRPMheRqMMDs1L5HzgyX7idGqV3J
3B6Pt6Pt2CRKwddtENVGIAHkHng+UAEQ8o+zmOg1ZSV/KVNnUziWS4sZ7BSChJC3
hMZGhvAkZQKBgAHYOJcJjFKk4Ufd2RgLY5bIe/x6MefVNoRRWLjUQ6O83lUYu3BZ
fauBnx9ZIpgbO0s9Ux11Oo422H8HpVWjXGnm+Xkjyv8LjbEijsTDI0XOEz/I61PF
rRHvdjPppQKuvmFjz6U+R3AQBdcm/zDJS+BaRRFMTG+U8zU6HkhDU1A1AoGAZbwv
QLeCcznMuSD7oa/O8iyNiNeKin3XazLv1eW4RydUfQH8Q7zOZnf9+S+hYFzdBo8w
xTKVzTmEhEC7Te3w5TpMxiNi3N58E8F7UMw8JZ8K6DVqi5Bpd1I/1RHB/nQXrlNX
2kaLXUfw/KtwUIRxG08JLd+hhSN2SlnEq1o6UAkCgYEAr5WNz+JzsItHf5tZBGvr
hQrNqVw7GNlnonKcn4SMUkmTNNE4Dkrm2HSu1UgSEu1L6WNPREBSiS3a6w+NgDfZ
IjQ5SImfoEwZDhMvaE64PBVnwBbjSobk93TIl6ibGVKUhBRWZv2FpNT4VqIcE65S
jcAWlq1GKArj1MsuYGwooEI=
-----END PRIVATE KEY-----`;

const sleep = ms => new Promise(r => setTimeout(r, ms));
async function until(fn, ms, what) {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    if (fn()) return true;
    await sleep(50);
  }
  throw new Error('timeout waiting for ' + what);
}

async function main() {
  const mock = await startMockRedis();
  try {
    // ---- client: handshake + pipelined commands over the real protocol ----
    const c = new RedisClient(mock.url, { execTimeoutMs: 2000, reconnectBaseMs: 100, keepAliveMs: 0 });
    // connections open lazily on first exec — fire one to trigger the connect
    const hello = c.exec([['PING']]).catch(() => {});
    await until(() => c.connected, 2000, 'connect + PING handshake');
    await hello;
    let r = await c.exec([['INCR', 'a'], ['EXPIRE', 'a', '60', 'NX']]);
    assert.deepStrictEqual(r, [1, 1], 'INCR creates (1) and EXPIRE NX sets TTL (1)');
    r = await c.exec([['INCR', 'a'], ['EXPIRE', 'a', '60', 'NX']]);
    assert.deepStrictEqual(r, [2, 0], 'second EXPIRE NX is a no-op (0) — TTL set exactly once');
    r = await c.exec([['GET', 'a']]);
    assert.strictEqual(r[0].toString(), '2', 'bulk-string reply decodes');
    // the NX argument really crossed the wire framed as one command argument
    const expires = mock.commands.filter(x => x.cmd[0] === 'EXPIRE');
    assert.ok(expires.length >= 2 && expires.every(x => x.cmd.includes('NX')), 'EXPIRE ... NX arrived intact');
    // error replies reject the batch with the server's message
    await assert.rejects(() => c.exec([['NOSUCH', 'x']]), /unknown command/i, '-ERR rejects');
    // 50-deep pipeline: replies must come back in exact request order
    const batch = [];
    for (let i = 0; i < 50; i++) batch.push(['INCR', 'seq']);
    r = await c.exec(batch);
    assert.strictEqual(r.length, 50, 'pipeline length');
    for (let i = 0; i < 50; i++) assert.strictEqual(r[i], i + 1, 'pipeline reply order at ' + i);

    // ---- reply parser unit: every RESP2 scalar type + byte-by-byte feeding ----
    const { createReplyParser } = require('../lib/redis');
    const p = createReplyParser();
    assert.deepStrictEqual(p.feed(Buffer.from('+OK\r\n-ERR x\r\n:42\r\n')).map(x => [x.type, x.value]),
      [['ok', 'OK'], ['err', 'ERR x'], ['int', 42]], 'simple/error/integer replies');
    assert.strictEqual(p.feed(Buffer.from('$-1\r\n'))[0].value, null, 'null bulk (GET miss)');
    assert.throws(() => createReplyParser().feed(Buffer.from('*1\r\n$1\r\na\r\n')),
      /array/i, 'array replies are a protocol desync for this client — rejected');
    assert.throws(() => createReplyParser().feed(Buffer.from('X?\r\n')), /bad RESP/i, 'garbage type rejected');
    // corrupt bulk lengths (crashed/MITM'd server): NaN used to pass the
    // completeness check untouched while subarray(NaN) rewound the buffer to
    // frame start — feed() then re-parsed the same bytes forever, hanging the
    // worker synchronously. They must now throw and take the connection down
    assert.throws(() => createReplyParser().feed(Buffer.from('$abc\r\n')), /bulk length/i, 'non-integer bulk length rejected');
    assert.throws(() => createReplyParser().feed(Buffer.from('$-2\r\n')), /bulk length/i, 'negative (non -1) bulk length rejected');
    assert.throws(() => createReplyParser().feed(Buffer.from('$1.5\r\nx')), /bulk length/i, 'fractional bulk length rejected');
    // non-integer INTEGER replies (P2-B): `:abc` parsed to NaN and flowed into
    // ratelimit's `n <= limit` (false for NaN) — the key fail-closed with zero
    // protocol error anywhere. Same loud-garbage rule as bulk lengths now.
    assert.throws(() => createReplyParser().feed(Buffer.from(':abc\r\n')), /bad RESP integer/i, 'non-integer integer-reply rejected');
    assert.throws(() => createReplyParser().feed(Buffer.from(':1.5\r\n')), /bad RESP integer/i, 'fractional integer-reply rejected');
    // 超出安全整数范围的整数回复（P3）：400 位数字串通过 /^-?\d+$/ 但
    // Number() 解析成 Infinity，`n <= limit` 对一切 limit 为假——计数键
    // fail-closed 且看似健康。必须按协议错误处理（throw → destroy 路径）
    assert.ok(Number('9'.repeat(400)) === Infinity, '前提自检：400 位数字串确实解析为 Infinity');
    assert.throws(() => createReplyParser().feed(Buffer.from(':' + '9'.repeat(400) + '\r\n')),
      /safe range/i, '400 位整数回复按协议错误处理（曾以 Infinity 流入限流判定）');
    assert.deepStrictEqual(p.feed(Buffer.from(':-7\r\n'))[0].value, -7, 'negative integers still parse');

    // ---- input hardening (P2-B): bad URLs and malformed batches ----
    const { parseUrl } = require('../lib/redis');
    assert.throws(() => parseUrl('redis://us%zz:p@127.0.0.1:6379/0'), /invalid REDIS_URL/i,
      'bad percent-encoding in credentials names REDIS_URL (not a bare URIError)');
    try { parseUrl('redis://u:p%40x@127.0.0.1:6379/0'); } catch (e) { throw new Error('valid %-encoded password must parse: ' + e.message); }
    // a bare-string command used to iterate char-by-char into mis-framed
    // writes whose replies never lined up with the slots — reject at the door
    await assert.rejects(() => c.exec(['PING']), /non-empty array/i, 'string command rejected as a batch');
    await assert.rejects(() => c.exec([[]]), /non-empty array/i, 'empty inner command rejected');
    // 单批命令数上界（P3）：maxPending 只限制批数，一条含百万命令的 exec
    // 仍会铸造百万 slot + 一次巨型写。超界批在门口拒绝（ER_BATCH），
    // 恰好在上界的批仍然合法
    await assert.rejects(() => c.exec(Array.from({ length: 257 }, () => ['PING'])),
      e => e.code === 'ER_BATCH', '257 条命令的批被拒（默认上界 256）');
    const atCap = await c.exec(Array.from({ length: 256 }, () => ['PING']));
    assert.strictEqual(atCap.length, 256, '恰好 256 条的批仍被接受（边界含端点）');
    assert.ok(atCap.every(v => v === 'PONG'), '上界内的批照常应答');
    // typed errors (P2-B): every rejection class carries a machine-readable code
    await assert.rejects(() => c.exec([['NOSUCH', 'x']]), e => e.code === 'ER_RESP', 'server -ERR reply -> ER_RESP');
    await assert.rejects(() => c.exec(['PING']), e => e.code === 'ER_BATCH', 'batch-shape failure -> ER_BATCH');
    const closed = new RedisClient(mock.url);
    closed.close();
    await assert.rejects(() => closed.exec([['PING']]), e => e.code === 'ER_CLOSED', 'closed client -> ER_CLOSED');
    // TCP fragmentation: one reply split at EVERY byte boundary must still
    // parse (the parser must never consume a partial frame)
    const wire = Buffer.from('+OK\r\n:7\r\n$3\r\nxyz\r\n');
    const p2 = createReplyParser();
    let got = [];
    for (const byte of wire) got = got.concat(p2.feed(Buffer.from([byte])));
    assert.deepStrictEqual(got.map(x => x.value).map(v => (Buffer.isBuffer(v) ? v.toString() : v)),
      ['OK', 7, 'xyz'], 'byte-by-byte split replies parse identically');

    // ---- late replies after an exec timeout must not de-phase the slot FIFO ----
    const lc = new RedisClient(mock.url, { execTimeoutMs: 250, reconnectBaseMs: 100, keepAliveMs: 0 });
    await until(() => { lc.exec([['PING']]).catch(() => {}); return lc.connected; }, 2000, 'tight client connects');
    mock.hold(); // accept commands, answer nothing
    await assert.rejects(() => lc.exec([['INCR', 'late']]), /timeout/i, 'held reply outlives the exec deadline');
    mock.release(); // the withheld INCR reply finally arrives, past its deadline
    // the very next command must still map to ITS OWN reply — a naive slot
    // purge would shift this INCR's answer off by one
    r = await lc.exec([['INCR', 'late'], ['GET', 'late']]);
    assert.strictEqual(r[0], 2, 'post-timeout reply mapping intact (count is 2, not shifted)');
    assert.strictEqual(r[1].toString(), '2', 'GET agrees with INCR');
    lc.close();

    // ---- keepalive PINGs flow on an idle-but-open connection ----
    // (11-#13) the handshake PING + our own PING are excluded from the count
    // and the wait is until-based with a 2s budget: the old fixed 250ms sleep
    // + ">=3 including handshake" was wall-clock fragile on slow machines
    const kc = new RedisClient(mock.url, { execTimeoutMs: 2000, reconnectBaseMs: 100, keepAliveMs: 60 });
    await kc.exec([['PING']]).catch(() => {});
    await until(() => kc.connected, 2000, 'keepalive client connects');
    const basePings = mock.commands.filter(x => x.cmd[0] === 'PING').length; // handshake + our own
    await until(() => mock.commands.filter(x => x.cmd[0] === 'PING').length - basePings >= 2, 2000,
      'two keepalive PINGs beyond the handshake');
    kc.close();

    // ---- failed AUTH (wrong password): handshake rejects, exec stays failed.
    // The silent retry loop must also SAY so (P2-7): capture console.error and
    // expect [redis] lines naming the credential problem, deduped by the
    // backoff period. The dedupe BOUND is asserted with an injected clock
    // (P3-9): the old "sleep 400ms then <=2 lines" let the bound depend on how
    // many real reconnect cycles a machine happened to fit in the window — a
    // frozen clock makes "exactly one line, however many retries" the
    // deterministic outcome, and a stepped clock re-opens the window on demand.
    const authLogs = [];
    const realErr = console.error;
    console.error = (...a) => { authLogs.push(a.join(' ')); };
    let ac;
    try {
      let fakeNow = 1_000_000; // 去重门的注入时钟：冻结 → 窗口永不重开
      ac = new RedisClient(mock.url.replace('redis://', 'redis://:wrongpass@'),
        { execTimeoutMs: 400, reconnectBaseMs: 50, now: () => fakeNow });
      // (11-#3) deterministic split: a failed AUTH never settles the entry —
      // the ONLY way this exec can reject is the exec deadline, so pin that
      // exactly. The credential CAUSE is discriminated by the [redis] log
      // assertions below, which name it deterministically.
      await assert.rejects(() => ac.exec([['PING']]), /redis exec timeout/i,
        'bad AUTH: entry settles via the deadline (handshake rejects never settle it)');
      const authAttempts = () => mock.commands.filter(x => x.cmd[0] === 'AUTH').length;
      ac.exec([['PING']]).catch(() => {}); // 维持重连循环（挂起项保活重连节奏）
      // 冻结时钟下无论真实重试多少次（事件驱动地等到 >=3 次），去重窗口
      // 永不重开——恰好一行。这是与机器速度无关的紧上界
      await until(() => authAttempts() >= 3, 5000, 'three wrong-password AUTH attempts');
      let lines = authLogs.filter(s => s.includes('[redis]'));
      assert.strictEqual(lines.length, 1, 'frozen clock: exactly one line no matter how many retries');
      assert.ok(/credential|password|auth/i.test(lines[0] || ''), 'log names the credential failure (not self-healing)');
      // 推进假时钟越过退避上限：下一次失败允许再记一行——且只此一行
      fakeNow += 60_000;
      const seen = authAttempts();
      await until(() => authAttempts() >= seen + 1, 5000, 'one more AUTH attempt after the clock jump');
      lines = authLogs.filter(s => s.includes('[redis]'));
      assert.strictEqual(lines.length, 2, 'clock step past the backoff re-opens the window exactly once more');
    } finally {
      if (ac) ac.close();
      console.error = realErr;
    }

    // ---- 握手变体（P3-9：此前零覆盖的分支）----
    // SELECT db>0：握手真的发了 SELECT n，且随后的命令照常工作
    {
      const sel = new RedisClient(mock.url.replace(/\/0$/, '/3'), { execTimeoutMs: 2000, reconnectBaseMs: 100, keepAliveMs: 0 });
      const rsel = await sel.exec([['INCR', 'db3']]);
      assert.strictEqual(rsel[0], 1, 'SELECT 3 握手后命令照常');
      assert.ok(mock.commands.some(x => x.cmd[0] === 'SELECT' && x.cmd[1] === '3'),
        '握手发送了 SELECT 3（db>0 分支）');
      sel.close();
    }
    // 带用户名 AUTH：非 default 用户名走 AUTH user pass 三参形式
    {
      const au = new RedisClient(mock.url.replace('redis://', 'redis://alice:secret@'),
        { execTimeoutMs: 2000, reconnectBaseMs: 100, keepAliveMs: 0 });
      const rau = await au.exec([['PING']]);
      assert.strictEqual(rau[0], 'PONG', '带用户名的 AUTH 握手成功');
      assert.ok(mock.commands.some(x => x.cmd.length === 3 && x.cmd[0] === 'AUTH' && x.cmd[1] === 'alice' && x.cmd[2] === 'secret'),
        '握手发送了 AUTH alice secret（三参形式）');
      au.close();
    }
    // 非认证类握手失败也必须留痕（P3-1）：SELECT 越界走同一个 close→backoff
    // 循环——修复前只有 WRONGPASS 类有日志，这类失败一行都不会打。冻结时钟
    // 顺带钉死去重：三次尝试只允许一行
    {
      const hsLogs = [];
      const realErr2 = console.error;
      console.error = (...a) => { hsLogs.push(a.join(' ')); };
      let hc;
      try {
        hc = new RedisClient(mock.url.replace(/\/0$/, '/99'),
          { execTimeoutMs: 300, reconnectBaseMs: 50, keepAliveMs: 0, now: () => 5_000_000 });
        hc.exec([['PING']]).catch(() => {}); // 触发首个连接（懒连接）
        await until(() => mock.commands.filter(x => x.cmd[0] === 'SELECT' && x.cmd[1] === '99').length >= 3,
          5000, '三次越界 SELECT 尝试');
        hc.close();
      } finally {
        console.error = realErr2;
      }
      const hs = hsLogs.filter(s => s.includes('[redis]'));
      assert.strictEqual(hs.length, 1, '非认证握手失败被记录且去重为一行（冻结时钟）');
      assert.ok(/DB index is out of range/.test(hs[0] || ''), '日志带出服务端错误原文');
      assert.ok(/retrying/.test(hs[0] || ''), '非认证类标注为"将持续重试"（可自愈类）');
    }
    // ER_FULL：离线排队上限。maxPending=1 时第二条批立刻拒绝（同步判定，
    // 不依赖拨号时序）；重启后第一条批经重连冲刷照常完成
    {
      await mock.stop();
      const full = new RedisClient(mock.url, { maxPending: 1, execTimeoutMs: 800, reconnectBaseMs: 50, keepAliveMs: 0 });
      const q1 = full.exec([['INCR', 'full']]);
      q1.catch(() => {});
      await assert.rejects(() => full.exec([['INCR', 'x']]), e => e.code === 'ER_FULL',
        '排队上限已满：第二条批 ER_FULL（不是无限堆积）');
      await mock.restart();
      await q1; // 重连后冲刷完成（失败会让套件红）
      full.close();
      await until(() => c.connected, 5000, '主客户端在 mock 重启后重连');
    }
    // connectTimeout 拨号超时：对不可路由的 TEST-NET 地址拨号，connectTimer
    // 必须在时限内摧毁悬置的 socket 并进入重连节奏。拨号计数经 net.connect
    // 包装观察（同 ogpool.test.js 包装 Worker 的先例）——窗口内 >=2 次拨号
    // 证明每次拨号都被超时收割，而不是悬死一次
    {
      const realConnect = net.connect;
      let dials = 0;
      net.connect = (...a) => { dials++; return realConnect(...a); };
      let ct;
      try {
        ct = new RedisClient('redis://192.0.2.1:6379/0', { connectTimeoutMs: 300, execTimeoutMs: 2000, reconnectBaseMs: 50, keepAliveMs: 0 });
        await assert.rejects(() => ct.exec([['PING']]), /redis exec timeout/i, '黑洞拨号期间 exec 按自身超时拒绝');
        assert.ok(dials >= 2, 'connectTimeout 收割了悬置拨号并重试（' + dials + ' 次拨号）');
      } finally {
        net.connect = realConnect;
        if (ct) ct.close();
      }
    }

    // ---- a batch already on a dying wire is rejected, never re-executed ----
    mock.hold();
    const inFlight = c.exec([['INCR', 'wire']]); // written; its reply withheld
    await sleep(50);
    await mock.stop(); // sever the connection with the reply outstanding
    await assert.rejects(() => inFlight, /connection lost/i,
      'written-but-unanswered batch rejects on socket death (never replayed -> no double INCR)');
    await mock.restart();
    await until(() => c.connected, 5000, 'reconnect after wire loss');
    r = await c.exec([['GET', 'wire']]);
    assert.strictEqual(r[0].toString(), '1', 'exactly one INCR applied across the whole episode');

    // ---- queued-while-offline batch: re-sent exactly once after reconnect;
    // if its reply then stalls past the exec deadline (entry already left
    // `pending` via the flush), the late reply must be discarded without
    // de-phasing the slot FIFO ----
    await mock.stop();
    await until(() => !c.connected, 2000, 'client notices the severed link');
    const queued = c.exec([['INCR', 'offline']]); // queues while disconnected
    await sleep(50);
    await mock.restart();
    mock.hold(); // data-plane stall; PING exempt so the handshake completes
    await assert.rejects(() => queued, /timeout/i, 'flushed batch trips its deadline while the server stalls');
    mock.release(); // the withheld INCR reply arrives, long past its deadline
    r = await c.exec([['GET', 'offline'], ['INCR', 'offline'], ['GET', 'offline']]);
    assert.strictEqual(r[0].toString(), '1', 'offline batch executed exactly once via the reconnect flush');
    assert.strictEqual(r[1], 2, 'late reply discarded — the next INCR maps to its OWN answer');
    assert.strictEqual(r[2].toString(), '2', 'GET agrees with INCR');

    // ---- outage: exec rejects after its deadline, then reconnects + resumes ----
    await mock.stop();
    await until(() => !c.connected, 2000, 'client notices the outage');
    await assert.rejects(() => c.exec([['INCR', 'a']]), /timeout/i, 'exec while down rejects');
    assert.ok(!c.connected, 'state flips to disconnected');
    await mock.restart();
    await until(() => c.connected, 5000, 'auto-reconnect after outage');
    r = await c.exec([['INCR', 'a']]);
    assert.strictEqual(r[0], 3, 'counting resumes from shared state after reconnect');
    c.close();

    // ---- P2-5: the reconnect timer's ref state is RE-evaluated when the
    // pending queue empties. A queued exec refs the armed reconnect timer
    // (its own deadline is unref'd); when that exec times out with Redis
    // still down, the now-empty queue must return the timer to unref —
    // pre-fix the ref latched at enqueue time and an otherwise-idle client
    // pinned the loop for the backoff cap (~10s) plus a doomed connect
    // attempt. hasRef() pins the invariant directly. ----
    const rc = new RedisClient(mock.url, { execTimeoutMs: 150, reconnectBaseMs: 5000, keepAliveMs: 0 });
    rc.exec([['PING']]).catch(() => {});
    await until(() => rc.connected, 2000, 'refcheck client connects');
    await mock.stop();
    await until(() => !rc.connected, 2000, 'refcheck client notices the outage');
    assert.ok(rc.reconnectTimer, 'reconnect timer armed after the outage');
    assert.strictEqual(rc.reconnectTimer.hasRef(), false, 'armed timer starts unref\'d with nothing queued');
    const doomed = rc.exec([['INCR', 'refpin']]); // queues against the armed timer
    doomed.catch(() => {});
    await sleep(60); // let the entry queue (and the doomed connect attempt fail)
    assert.ok(rc.reconnectTimer && rc.reconnectTimer.hasRef(), 'queued work refs the armed reconnect timer');
    await assert.rejects(() => doomed, /redis exec timeout/i, 'queued exec times out while redis is down');
    // queue is empty again — the armed timer must be back to unref (P2-5):
    // pre-fix it stayed ref'd and pinned the loop until the backoff cap fired
    assert.ok(rc.reconnectTimer && !rc.reconnectTimer.hasRef(),
      'empty queue unrefs the armed reconnect timer (idle client never pins the loop)');
    const again = rc.exec([['PING']]); // enqueue path re-evaluates too
    again.catch(() => {});
    assert.ok(rc.reconnectTimer && rc.reconnectTimer.hasRef(), 'new work re-refs the armed timer');
    rc.close();
    await assert.rejects(() => again, e => e.code === 'ER_CLOSED', 'close rejects the re-queued entry');
    await mock.restart(); // leave the mock listening for the limiter legs below

    // ---- limiter: two instances (two "workers") share ONE budget via Redis ----
    const l1 = createLimiter(mock.url, { redis: { execTimeoutMs: 1500 } });
    const l2 = createLimiter(mock.url, { redis: { execTimeoutMs: 1500 } });
    await until(() => l1.state() === 'shared' && l2.state() === 'shared', 3000, 'limiters warm up');
    let allowed = 0;
    for (let i = 0; i < 8; i++) {
      const ok = i % 2 === 0 ? await l1.hit('w:9.9.9.9', 5, 60000) : await l2.hit('w:9.9.9.9', 5, 60000);
      if (ok) allowed++;
    }
    assert.strictEqual(allowed, 5, 'interleaved hits from two limiters consume one shared 5-hit budget');
    assert.strictEqual(mock.store.get('rl:w:9.9.9.9'), '8', 'all 8 hits counted in redis, not per-process');
    // count + TTL arm is ONE atomic EVAL (a pipelined INCR+EXPIRE could be
    // split by a connection death mid-batch — the orphaned TTL-less counter
    // banned that IP forever)
    const evals = mock.commands.filter(x => x.cmd[0] === 'EVAL' && x.cmd[3] === 'rl:w:9.9.9.9');
    assert.ok(evals.length >= 8, 'every hit ran the window script (' + evals.length + ' EVALs)');
    const probe = new RedisClient(mock.url, { execTimeoutMs: 1500, keepAliveMs: 0 });
    const pttl = (await probe.exec([['PTTL', 'rl:w:9.9.9.9']]))[0];
    assert.ok(pttl > 0 && pttl <= 60000, 'window armed exactly once, still counting down (' + pttl + 'ms)');
    assert.strictEqual(mock.expires.size, 1, 'repeat hits never re-arm the window');
    probe.close();
    l1.close(); l2.close();

    // ---- orphan self-heal: a TTL-less counter (pre-fix incident residue)
    // gets its window re-armed by the first hit instead of banning forever ----
    mock.store.set('rl:w:orphan', '5');       // count stuck at 5, NO expiry
    mock.expires.delete('rl:w:orphan');
    const oh = createLimiter(mock.url, { redis: { execTimeoutMs: 1500 } });
    await until(() => oh.state() === 'shared', 3000, 'orphan-test limiter warms up');
    assert.strictEqual(await oh.hit('w:orphan', 100, 60000), true, 'orphan hit counted (6 <= 100)');
    assert.ok(mock.expires.has('rl:w:orphan') && mock.expires.get('rl:w:orphan') > Date.now(),
      'TTL-less orphan re-armed — the ban now ends with the window');
    oh.close();

    // ---- mock 惰性过期语义（P3-8）：GET 读不到已过期键、INCR/EVAL 在过期
    // 键上从 0 重算——修复前过期只由 TTL/PTTL 路径顺手清理，GET 一直读得
    // 到死值、INCR 在过期计数上继续累加，mock 与真 Redis 语义有差距 ----
    {
      const pc = new RedisClient(mock.url, { execTimeoutMs: 1500, reconnectBaseMs: 100, keepAliveMs: 0 });
      await pc.exec([['INCR', 'exp']]); // 1，无 TTL
      // 用 EVAL 语义给 'exp' 装 120ms 窗口（脚本体 mock 不解释，只认 key/ms）
      const [n] = await pc.exec([['EVAL', 'x', '1', 'exp', '120']]);
      assert.strictEqual(n, 2, 'EVAL 在活键上累加并装上窗口');
      await sleep(170); // 窗口已过
      r = await pc.exec([['GET', 'exp'], ['INCR', 'exp'], ['GET', 'exp'], ['PTTL', 'exp']]);
      assert.strictEqual(r[0], null, '过期键 GET 即 miss（$-1）');
      assert.strictEqual(r[1], 1, '过期键 INCR 从 0 重算（不在死值上累加）');
      assert.strictEqual(r[2].toString(), '1', '重算后的值可读回');
      assert.strictEqual(r[3], -1, '重算键无 TTL（与真 Redis 一致：INCR 不会复活旧窗口）');
      pc.close();
    }

    // ---- dead-link: written-but-unanswered execs destroy the socket, then
    // the client reconnects and resumes (a black-holed link used to stay
    // 'connected' forever, charging every caller the full exec timeout) ----
    const dc = new RedisClient(mock.url, { execTimeoutMs: 200, reconnectBaseMs: 50, keepAliveMs: 0 });
    dc.exec([['PING']]).catch(() => {});
    await until(() => dc.connected, 2000, 'dead-link client connects');
    mock.hold();
    await assert.rejects(() => dc.exec([['INCR', 'dl1']]), /timeout/i, 'first unanswered exec times out');
    await sleep(30); // replies still withheld: a PING keepalive or any stray reply would reset the streak
    await assert.rejects(() => dc.exec([['INCR', 'dl2']]), /timeout|connection lost/i, 'second unanswered exec');
    await until(() => !dc.connected, 2000, 'two suspicions destroyed the dead link');
    mock.release();
    await until(() => dc.connected, 5000, 'reconnects once the link is torn down');
    r = await dc.exec([['PING']]);
    assert.strictEqual(r[0], 'PONG', 'client fully recovered after dead-link detection');
    dc.close();

    // ---- corrupt $<len> on the wire: destroy-on-garbage, never a parser hang ----
    // the server injects a raw "$abc" bulk header; pre-fix that fed len=NaN
    // into feed() and wedged the worker in a synchronous loop (the bounded
    // waits below never even ran). Post-fix the frame throws inside the data
    // handler, the socket is destroyed, and the written batch rejects
    const gfc = new RedisClient(mock.url, { execTimeoutMs: 1000, reconnectBaseMs: 60000, keepAliveMs: 0 });
    gfc.exec([['PING']]).catch(() => {});
    await until(() => gfc.connected, 2000, 'garbage-frame client connects');
    mock.hold(); // keep the INCR reply withheld so the garbage frame is the killer
    const gInFlight = gfc.exec([['INCR', 'gf']]); // written; answer held server-side
    await sleep(30); // let the command reach the server
    mock.sendRaw(Buffer.from('$abc\r\n'));
    await until(() => !gfc.connected, 2000, 'corrupt bulk length destroys the socket');
    await assert.rejects(() => gInFlight, /connection lost/i, 'written batch rejects after the destroy');
    mock.release(); // withheld replies die with their (gone) connection — no replay
    gfc.close();

    // ---- unbounded parser buffer (P2-6): >1MB of CRLF-less '+' bytes must
    // destroy the link within the deadline instead of accumulating toward OOM
    // (pre-fix: feed()'s Buffer.concat grew `buf` without bound) ----
    const ubc = new RedisClient(mock.url, { execTimeoutMs: 1000, reconnectBaseMs: 60000, keepAliveMs: 0 });
    ubc.exec([['PING']]).catch(() => {});
    await until(() => ubc.connected, 2000, 'unbounded-buffer client connects');
    mock.sendRaw(Buffer.alloc(1024 * 1024 + 64, 0x2b)); // '+' forever, never a CRLF
    await until(() => !ubc.connected, 2000, '1MB+ frame-less stream destroys the socket within 2s');
    ubc.close();

    // ---- mem fallback cap: a hostile identity rotation cannot grow the
    // per-process table without bound (evicts oldest first-seen keys) ----
    const capped = createLimiter(null, { memMaxKeys: 4 });
    for (let i = 0; i < 6; i++) await capped.hit('w:k' + i, 10, 60000);
    assert.strictEqual(capped.memSize(), 4, 'table clamped at memMaxKeys (6 keys seen)');
    // k0 was evicted (oldest first-seen): its next hit starts a fresh window
    // — the loosening is one small window for one key, never an OOM
    assert.strictEqual(await capped.hit('w:k0', 10, 60000), true);
    assert.ok(capped.memSize() <= 4, 'cap holds across refreshes');
    capped.close();

    // ---- degrade: unreachable redis falls back to in-memory semantics ----
    const dead = createLimiter('redis://127.0.0.1:1/0', { redis: { execTimeoutMs: 300, reconnectBaseMs: 50 } });
    assert.strictEqual(await dead.hit('w:x', 2, 60000), true, 'degraded hit 1 allowed');
    assert.strictEqual(await dead.hit('w:x', 2, 60000), true, 'degraded hit 2 allowed');
    assert.strictEqual(await dead.hit('w:x', 2, 60000), false, 'degraded hit 3 denied — memory fixed-window still enforced');
    assert.strictEqual(dead.state(), 'degraded', 'state reports degraded');
    dead.close();

    // ---- no REDIS_URL: pure in-memory, state 'off' (single-process default) ----
    const off = createLimiter(null);
    assert.strictEqual(off.state(), 'off');
    assert.strictEqual(await off.hit('w:y', 1, 60000), true, 'memory hit 1');
    assert.strictEqual(await off.hit('w:y', 1, 60000), false, 'memory hit 2 denied');
    off.close();

    // ---- invalid REDIS_URL must not throw at construction ----
    const bad = createLimiter('not a url at all');
    assert.strictEqual(bad.state(), 'off', 'invalid url degrades to off, server still runs');
    bad.close();

    // ---- rediss:// TLS（P3-9：此前零覆盖）。进程内起一个说 RESP 子集的
    // TLS stub（证书为文件头钉死的测试专用对）。两条腿：
    // (A) 信任链成立——子进程带 NODE_EXTRA_CA_CERTS 启动（该变量只在进程
    //     启动时读取，进程内注入无效，见文件头注释），完整握手 + 命令往返；
    // (B) 证书不受信任——进程内客户端在 TLS 层被拒，必须进入重连循环而
    //     永不 connected，exec 按自身超时拒绝 ----
    {
      const tlsSeen = { secure: 0, clientErrors: 0 };
      const tlsStore = new Map();
      const CRLF2 = Buffer.from('\r\n');
      const tlsSrv = tls.createServer({ key: TLS_KEY, cert: TLS_CERT }, s => {
        tlsSeen.secure++;
        let b = Buffer.alloc(0);
        s.on('data', chunk => {
          b = Buffer.concat([b, chunk]);
          for (;;) { // 逐条解析 RESP 数组命令并应答 PING/INCR/GET
            const eol = b.indexOf(CRLF2);
            if (eol < 0 || b[0] !== 0x2a) return;
            const n = Number(b.toString('utf8', 1, eol));
            if (!Number.isInteger(n)) return;
            let off = eol + 2, complete = true;
            const cmd = [];
            for (let i = 0; i < n; i++) {
              const le = b.indexOf(CRLF2, off);
              if (le < 0 || b[off] !== 0x24) { complete = false; break; }
              const len = Number(b.toString('utf8', off + 1, le));
              if (!Number.isInteger(len) || len < 0 || b.length < le + 2 + len + 2) { complete = false; break; }
              cmd.push(b.toString('utf8', le + 2, le + 2 + len));
              off = le + 2 + len + 2;
            }
            if (!complete) return; // 帧未到齐，等待更多字节
            b = b.subarray(off);
            const op = String(cmd[0] || '').toUpperCase();
            if (op === 'PING') s.write('+PONG\r\n');
            else if (op === 'INCR') {
              const v = (tlsStore.get(cmd[1]) || 0) + 1;
              tlsStore.set(cmd[1], v);
              s.write(':' + v + '\r\n');
            } else if (op === 'GET') {
              const v = tlsStore.get(cmd[1]);
              s.write(v === undefined ? '$-1\r\n' : '$' + String(v).length + '\r\n' + v + '\r\n');
            } else s.write("-ERR unknown command '" + op + "'\r\n");
          }
        });
      });
      tlsSrv.on('tlsClientError', () => { tlsSeen.clientErrors++; });
      await new Promise(res => tlsSrv.listen(0, '127.0.0.1', res));
      const tlsPort = tlsSrv.address().port; // 内核临时端口，不占 PORTS 注册表
      const caFile = path.join(os.tmpdir(), `beadify-redis-ca-${process.pid}.pem`);
      const probe = path.join(os.tmpdir(), `beadify-redis-tls-${process.pid}.js`);
      try {
        fs.writeFileSync(caFile, TLS_CA);
        fs.writeFileSync(probe, [
          "'use strict';",
          "const { RedisClient } = require(process.env.RJS);",
          "const c = new RedisClient('rediss://127.0.0.1:' + process.env.TLS_PORT + '/0',",
          "  { execTimeoutMs: 5000, reconnectBaseMs: 100, keepAliveMs: 0 });",
          "c.exec([['PING'], ['INCR', 'tls'], ['GET', 'tls']])",
          "  .then(r => { console.log('TLS_OK', r[0], r[1], r[2] == null ? 'null' : r[2].toString()); process.exit(0); })",
          "  .catch(e => { console.log('TLS_FAIL', e && e.message); process.exit(1); });",
        ].join('\n'));
        // 腿 A：CA 受信任的子进程完成 TLS 握手并跑通数据面
        const outA = await new Promise(res => {
          const cp = spawn(process.execPath, [probe], {
            env: Object.assign({}, process.env, {
              NODE_EXTRA_CA_CERTS: caFile, TLS_PORT: String(tlsPort),
              RJS: require.resolve('../lib/redis'),
            }),
            stdio: ['ignore', 'pipe', 'pipe'],
          });
          let s = '';
          cp.stdout.on('data', d => { s += d; });
          cp.stderr.on('data', d => { s += d; });
          cp.on('exit', code => res({ code, s }));
        });
        assert.strictEqual(outA.code, 0, 'rediss:// 子进程退出码 0（信任链成立）: ' + outA.s.trim());
        assert.ok(/TLS_OK PONG 1 1/.test(outA.s), 'rediss:// 全链路：握手 + PING/INCR/GET 往返');
        // 腿 B：进程内客户端不信任该证书——TLS 层被拒，重连循环永不 connected
        const nc = new RedisClient('rediss://127.0.0.1:' + tlsPort + '/0',
          { execTimeoutMs: 800, reconnectBaseMs: 50, keepAliveMs: 0 });
        const dead = nc.exec([['PING']]);
        await until(() => tlsSeen.clientErrors + tlsSeen.secure >= 3, 5000, 'TLS stub 看到 >=3 次连接尝试');
        assert.ok(!nc.connected, '证书不受信任：TLS 握手失败，客户端永不 connected');
        await assert.rejects(() => dead, /redis exec timeout/i, 'rediss:// 验证失败时 exec 按自身超时拒绝');
        nc.close();
      } finally {
        await new Promise(res => tlsSrv.close(() => res()));
        try { fs.unlinkSync(caFile); } catch { /* best effort */ }
        try { fs.unlinkSync(probe); } catch { /* best effort */ }
      }
    }
  } finally {
    await mock.close();
  }
}

module.exports = main().then(() => console.log('   resp2 client/pipeline/reconnect + shared-vs-memory limiter'));
