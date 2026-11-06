'use strict';
/* lib/ratelimit.js 入参防御的专项套件（P3-4）。hit() 曾对 limit/windowMs
   零校验：windowMs=0 在内存后端让每次命中都开出 reset<=now 的新窗口、
   在 Redis 后端让 PEXPIRE 0 变成错误回复走 degrade——两条路都把限流
   静默降级成 no-op。本套件钉住：坏入参在第一个请求上抛 TypeError（配置
   bug 必须炸出来，而不是默默放行），好入参行为不变。共享计数/降级/自愈
   等语义仍由 redis.test.js 覆盖，这里只做防御面。 */
const assert = require('node:assert');
const { createLimiter } = require('../lib/ratelimit');
const { startMockRedis } = require('./mock-redis');

async function main() {
  // ---- 内存后端：每一类坏入参都必须在首跳抛出，而不是静默放行 ----
  const mem = createLimiter(null);
  // windowMs=0 是审计点名的失效向量：修复前它不抛也不限流——每次命中都
  // 开新窗口，limit 永不触发。现在它是 TypeError。
  await assert.rejects(() => mem.hit('w:x', 5, 0), TypeError, 'windowMs=0 -> TypeError (曾是静默 no-op)');
  await assert.rejects(() => mem.hit('w:x', 5, -1000), TypeError, '负 windowMs -> TypeError');
  await assert.rejects(() => mem.hit('w:x', 5, 60000.5), TypeError, '非整数 windowMs -> TypeError（PEXPIRE 也不接受）');
  await assert.rejects(() => mem.hit('w:x', 0, 60000), TypeError, 'limit=0 -> TypeError（0 是配置 bug，不是"全拒"开关）');
  await assert.rejects(() => mem.hit('w:x', -1, 60000), TypeError, '负 limit -> TypeError');
  await assert.rejects(() => mem.hit('w:x', 2.5, 60000), TypeError, '非整数 limit -> TypeError');
  await assert.rejects(() => mem.hit('', 5, 60000), TypeError, '空 key -> TypeError');
  await assert.rejects(() => mem.hit(null, 5, 60000), TypeError, '非字符串 key -> TypeError');
  // 坏入参不污染状态：同实例随后用合法入参仍正常限流
  assert.strictEqual(await mem.hit('w:ok', 1, 60000), true, '合法命中 1 放行');
  assert.strictEqual(await mem.hit('w:ok', 1, 60000), false, '合法命中 2 拒绝——防御失败后语义完好');
  assert.strictEqual(mem.state(), 'off');
  mem.close();

  // ---- Redis 后端：校验发生在后端分派之前，坏入参根本到不了 EVAL ----
  const mock = await startMockRedis();
  try {
    const shared = createLimiter(mock.url, { redis: { execTimeoutMs: 1500 } });
    await assert.rejects(() => shared.hit('w:x', 5, 0), TypeError, 'redis 后端同样首跳抛出');
    // 合法入参仍走 WINDOW_SCRIPT（证明校验没有拦住正常路径）
    assert.strictEqual(await shared.hit('w:good', 1, 60000), true, 'redis 后端合法命中 1 放行');
    assert.strictEqual(await shared.hit('w:good', 1, 60000), false, 'redis 后端合法命中 2 拒绝');
    assert.ok(mock.commands.some(x => x.cmd[0] === 'EVAL' && x.cmd[3] === 'rl:w:good'),
      '合法命中确实跑了 EVAL（windowMs=0 的那条从未上线路）');
    // windowMs=0 没有产生任何 EVAL：坏入参被挡在门外而不是交给服务端报错
    assert.ok(!mock.commands.some(x => x.cmd[0] === 'EVAL' && x.cmd[4] === '0'),
      'windowMs=0 从未到达 redis（否则 degrade 循环会开始）');
    shared.close();
  } finally {
    await mock.close();
  }
}

module.exports = main().then(() => console.log('   ratelimit hit() 入参防御（windowMs=0/limit/key 首跳 TypeError，好入参语义不变）'));
