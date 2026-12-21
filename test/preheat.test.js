'use strict';
/* preheat-urls.js 契约（全量版）：
   1) 清单 = HTML 入口 `/` + 四处版本化引用（应用、首屏照片接收、样式、主 Worker）+ index.html modulepreload 块的全部目标（bump-version.js
      从入口 import 图生成的块），复核 ?v= 等于磁盘内容哈希后输出绝对 URL
      （stdout 纯 URL，人读信息走 stderr）；
   2) --warm：每个 URL 按 Accept-Encoding: br / zstd 各拉一次，200 + 编码头
      + 解码后逐字节等于磁盘才算点火成功；瞬时故障（5xx/429/传输错误）按
      退避有限重试（PREHEAT_RETRY_DELAY_MS 覆盖退避基数），确定性故障
      （3xx/4xx/响应体超上限）不重试；
   3) 过期 / 缺 origin / 断引用 / 拉取失败一律退出 1——预热清单宁可拒绝
      生成，不可点错火。 */
const assert = require('node:assert');
const { spawn, spawnSync } = require('node:child_process');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const http = require('node:http');
const crypto = require('node:crypto');
const { serveStatic } = require('../lib/static');

const root = path.join(__dirname, '..');
const TOOL = path.join(root, 'tools', 'preheat-urls.js');
const ORIGIN = 'https://cdn.example.com';
const hasZstd = typeof require('node:zlib').zstdCompress === 'function';
// warm 重试的退避基数压到 1ms：重试用例才不至于把套件拖成秒级等待
const FAST_RETRY_ENV = { PREHEAT_RETRY_DELAY_MS: '1' };

const run = (args, env) => spawnSync(process.execPath, [TOOL, ...args], { encoding: 'utf8', timeout: 60000, env });
// spawnSync 会冻结本进程事件循环——warm 的目标源站就起在本测试进程里，
// 同步等子工具等于让源站永远无法应答；warm 路径必须异步等退出
const runAsync = (args, env) => new Promise(resolve => {
  const p = spawn(process.execPath, [TOOL, ...args], env ? { env: { ...process.env, ...env } } : undefined);
  let out = '', err = '';
  p.stdout.on('data', d => { out += d; });
  p.stderr.on('data', d => { err += d; });
  const killer = setTimeout(() => p.kill('SIGKILL'), 60000);
  p.on('close', (code, sig) => { clearTimeout(killer); resolve({ status: code, signal: sig, stdout: out, stderr: err }); });
});

// modulepreload 块 = bump-version.js 模块图的产物（测试与工具各解析一次互证）
const indexSrc = fs.readFileSync(path.join(root, 'public', 'index.html'), 'utf8');
const block = indexSrc.match(/<!--modulepreload-start-->([\s\S]*?)<!--modulepreload-end-->/);
assert.ok(block, 'index.html carries the modulepreload block');
const preloads = [...block[1].matchAll(/<link rel="modulepreload" href="([^"]+)">/g)].map(m => m[1]);
const versionedPaths=['css/style.css','js/intake-shell.js','js/app.js','js/worker.js'];
const expectedCount=1+versionedPaths.length+preloads.length;
assert.ok(preloads.length >= 20, 'the real graph has 20+ modules, got ' + preloads.length);

async function main() {

// —— 1) 仓库真实树：版本新鲜（version.test.js 同套件把门），应当干净生成 ——
const real = run(['--origin', ORIGIN]);
assert.strictEqual(real.status, 0, 'fresh tree must produce a preheat list\n' + real.stderr);
const lines = real.stdout.split('\n').filter(Boolean);
// HTML 入口打头，随后四处版本化引用，随后全部 modulepreload 目标（裸 URL）
assert.strictEqual(lines[0], ORIGIN + '/', 'list opens with the HTML entry');
assert.strictEqual(lines.length, expectedCount, '1 HTML + every versioned entry + all modulepreload targets');
assert.strictEqual(new Set(lines).size, lines.length, 'no duplicate URLs (entry/worker are never preloaded)');
for (const u of lines) assert.ok(u.startsWith(ORIGIN + '/'), 'absolute URL under origin');
for (const file of versionedPaths) assert.ok(lines.some(u => u.startsWith(`${ORIGIN}/${file}?v=`)),file+' versioned URL present');
const intakeHash=crypto.createHash('sha256').update(fs.readFileSync(path.join(root,'public/js/intake-shell.js'))).digest('hex').slice(0,8);
assert.ok(lines.includes(`${ORIGIN}/js/intake-shell.js?v=${intakeHash}`),'the pre-boot script also carries its content hash');
for (const p of preloads) assert.ok(lines.includes(`${ORIGIN}/${p}`), 'modulepreload target listed bare: ' + p);

// app.js 的 URL 版本必须等于磁盘内容哈希（剥 worker 查询串后第三算复核）。
// P3：规范化正则不再手抄——脚本体无法 require 导出，改为从 preheat-urls.js
// 源码提取 WORKER_REF 声明行构造（测试与工具单源），并与 bump-version.js
// 的镜像行逐字符互证（preheat-urls.js 头注声明「改那边必须同步这里」）
const toolSrc = fs.readFileSync(TOOL, 'utf8');
const wrDecl = toolSrc.match(/^const WORKER_REF = (\/.+\/)([a-z]*);$/m);
assert.ok(wrDecl, 'preheat-urls.js declares const WORKER_REF = /…/;');
const WORKER_REF = new RegExp(wrDecl[1].slice(1, -1), wrDecl[2]);
const bumpSrc = fs.readFileSync(path.join(root, 'tools', 'bump-version.js'), 'utf8');
assert.ok(bumpSrc.includes(wrDecl[1] + wrDecl[2] + ';'),
  'bump-version.js carries the byte-identical WORKER_REF literal (documented mirror pair)');
const appSrc = fs.readFileSync(path.join(root, 'public', 'js', 'app.js'), 'utf8');
const norm = appSrc.replace(WORKER_REF, "new Worker('js/$2'");
const appHash = crypto.createHash('sha256').update(norm).digest('hex').slice(0, 8);
assert.ok(lines.includes(`${ORIGIN}/js/app.js?v=${appHash}`), 'app.js URL carries its content hash');

// —— 隔离 fixture（整棵 public/：modulepreload 块引用了全部模块）——
// P3：tmp 创建与后续所有断言都包进同一个 try/finally——旧结构里 tmp 在 try
// 外、中间用例（2/2b/3/4）的断言一旦抛出，tmp 目录与本地源站全部泄漏
let tmp = null;
let srv = null, dead = null, jumping = null, corrupt = null, flaky = null, huge = null;
try {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'beadify-preheat-'));
  const pub = path.join(tmp, 'public');
  fs.cpSync(path.join(root, 'public'), pub, { recursive: true });

  // 2) 新鲜 fixture：照常生成
  const ok = run(['--origin', ORIGIN, '--public', pub]);
  assert.strictEqual(ok.status, 0, ok.stderr);
  assert.strictEqual(ok.stdout.split('\n').filter(Boolean).length, expectedCount);

  // 2b) --concurrency 非法值（NaN / <=0 / >32）显式报错退出 1，合法上限 32 放行：
  //     静默回落会让「打穿回源」与「参数没生效」都不可见。放在篡改 fixture 之前
  //     ——32 的放行用例需要一份版本新鲜的树才能走到清单生成
  for (const bad of ['0', '-1', 'abc', '4.5', '33', '10000']) {
    const p = run(['--origin', ORIGIN, '--public', pub, '--concurrency', bad]);
    assert.strictEqual(p.status, 1, `--concurrency ${bad} must be refused`);
    assert.match(p.stderr, /--concurrency/, `--concurrency ${bad} names the offending flag`);
  }
  const capped = run(['--origin', ORIGIN, '--public', pub, '--concurrency', '32']);
  assert.strictEqual(capped.status, 0, '--concurrency 32 (upper bound) accepted in list mode');

  // 3) 版本过期：篡改 style.css 的哈希 → 退出 1、stderr 指路 version:bump、不输出清单
  const idxPath = path.join(pub, 'index.html');
  fs.writeFileSync(idxPath, fs.readFileSync(idxPath, 'utf8').replace(/(css\/style\.css\?v=)[a-f0-9]{8}/, '$1deadbeef'));
  const stale = run(['--origin', ORIGIN, '--public', pub]);
  assert.strictEqual(stale.status, 1, 'stale versions must be refused');
  assert.match(stale.stderr, /version:bump/);
  assert.strictEqual(stale.stdout.trim(), '', 'no URLs are emitted when stale');
  // 过期同样拦得住 --warm（清单门在任何网络动作之前）
  const staleWarm = run(['--origin', ORIGIN, '--public', pub, '--warm'], FAST_RETRY_ENV);
  assert.strictEqual(staleWarm.status, 1, 'stale+warm must be refused before any fetch');
  assert.match(staleWarm.stderr, /version:bump/);

  // 4) 缺 origin（--origin 与 PUBLIC_ORIGIN 都不给）：退出 1 并说明用法
  const bareEnv = { ...process.env, ...FAST_RETRY_ENV };
  delete bareEnv.PUBLIC_ORIGIN;
  const noOrigin = spawnSync(process.execPath, [TOOL, '--public', pub], { encoding: 'utf8', timeout: 60000, env: bareEnv });
  assert.strictEqual(noOrigin.status, 1, 'missing origin must be refused');
  assert.match(noOrigin.stderr, /--origin/);

  // —— 5) --warm 端到端：本地起一个与 server.js 同款静态源站，录制每个 URL
  //    实际收到的 Accept-Encoding；工具应逐 URL × {br, zstd} 点火并全部通过。
  //    版本门已在 cases 1-3 对真实树验证过；warm 用「新鲜临时副本」驱动，
  //    与真实树是否恰好处于发版间隙解耦 ——
  const pubWarm = path.join(tmp, 'warm-public');
  fs.cpSync(path.join(root, 'public'), pubWarm, { recursive: true });
  const serveFrom = (d) => (req, res) => {
    const u = new URL(req.url, 'http://127.0.0.1');
    serveStatic(req, res, u.pathname, d, { versioned: u.searchParams.has('v') });
  };
  const seen = new Map(); // urlPath -> Set(accept-encoding)
  srv = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://127.0.0.1');
    const ae = req.headers['accept-encoding'] || '';
    if (!seen.has(u.pathname + u.search)) seen.set(u.pathname + u.search, new Set());
    seen.get(u.pathname + u.search).add(ae);
    serveFrom(pubWarm)(req, res);
  });
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  const warmOrigin = `http://127.0.0.1:${srv.address().port}`;

  const warm = await runAsync(['--origin', warmOrigin, '--public', pubWarm, '--warm'], FAST_RETRY_ENV);
  assert.strictEqual(warm.status, 0, 'warm against a healthy origin must pass\n' + warm.stderr);
  assert.match(warm.stderr, /warm 完成/, 'summary line present');
  assert.match(warm.stderr, new RegExp(`${expectedCount} URL × br/zstd`), 'fetch count = URLs × 2 variants');
  assert.strictEqual(warm.stdout.split('\n').filter(Boolean).length, expectedCount, 'stdout stays the paste-able URL list');
  // 每个 URL 恰好被 br 与 zstd 各请求一次（不管源站是否支持 zstd）
  for (const [p, aes] of seen) assert.ok(aes.has('br') && aes.has('zstd'), `both variants fetched: ${p}`);
  assert.strictEqual(seen.size, expectedCount, 'every listed URL was actually warmed');
  // zstd 能力差是软警告：源站（同进程 node）无 zstd 时如实记录，不失败
  if (hasZstd) assert.ok(!/未协商 zstd/.test(warm.stderr), 'zstd-capable origin: no fallback warning');
  else assert.match(warm.stderr, /未协商 zstd/, 'zstd-less origin: fallback is warned, not failed');

  // 6) warm 失败门：源站一律 500 → 重试用尽（每变体恰好 3 次尝试）后退出 1
  //    并点名 HTTP 状态
  const JOBS = (expectedCount) * 2;
  let deadReqs = 0;
  dead = http.createServer((req, res) => { deadReqs++; res.writeHead(500); res.end('boom'); });
  await new Promise(r => dead.listen(0, '127.0.0.1', r));
  const deadOrigin = `http://127.0.0.1:${dead.address().port}`;
  const failed = await runAsync(['--origin', deadOrigin, '--public', pubWarm, '--warm'], FAST_RETRY_ENV);
  assert.strictEqual(failed.status, 1, 'warm failures must fail the pipeline');
  assert.match(failed.stderr, /HTTP 500/);
  assert.strictEqual(deadReqs, JOBS * 3, '5xx is retried: exactly 3 attempts per URL×variant');

  // 7) 3xx：Node 客户端不跟随重定向——跳转必须以指名文案硬失败（apex→www
  //    之类的配置错误不该被误读成「边缘没就绪」），且属确定性故障不重试
  let jumpReqs = 0;
  jumping = http.createServer((req, res) => {
    jumpReqs++;
    res.writeHead(301, { location: 'https://www.example.com' + req.url });
    res.end();
  });
  await new Promise(r => jumping.listen(0, '127.0.0.1', r));
  const jumpOrigin = `http://127.0.0.1:${jumping.address().port}`;
  const jumped = await runAsync(['--origin', jumpOrigin, '--public', pubWarm, '--warm'], FAST_RETRY_ENV);
  assert.strictEqual(jumped.status, 1, 'a redirecting origin must fail the warm');
  assert.match(jumped.stderr, /origin 配置了跳转（HTTP 3xx：301/, 'error names the redirect explicitly');
  assert.match(jumped.stderr, /直连最终源/, 'error tells the operator to hit the final origin');
  assert.strictEqual(jumpReqs, JOBS, '3xx is deterministic: exactly 1 attempt per URL×variant (no retry)');

  // 8) 损坏的压缩体：content-encoding 声明 br 但 body 不是合法 brotli —— 解码
  //    异常必须记为该 URL 的失败条目（与其它 per-URL 失败同路径汇总），而不是
  //    冒泡炸掉整个 warm；200 已到手属确定性结果，不重试
  let corruptReqs = 0;
  corrupt = http.createServer((req, res) => {
    corruptReqs++;
    res.writeHead(200, { 'content-encoding': 'br' });
    res.end('this is definitely not brotli');
  });
  await new Promise(r => corrupt.listen(0, '127.0.0.1', r));
  const corruptOrigin = `http://127.0.0.1:${corrupt.address().port}`;
  const corrupted = await runAsync(['--origin', corruptOrigin, '--public', pubWarm, '--warm'], FAST_RETRY_ENV);
  assert.strictEqual(corrupted.status, 1, 'corrupt bodies must fail the warm');
  assert.match(corrupted.stderr, /解码失败/, 'the failing URL is reported as a decode failure');
  assert.ok(!/warm 异常/.test(corrupted.stderr), 'decode errors are per-URL entries, not a whole-run crash');
  assert.strictEqual(corruptReqs, JOBS, 'decode failure is deterministic: no retry');

  // 9) warm 有限重试（P3）：每个 URL×变体的第一次请求 503、第二次正常 ——
  //    「边缘刚重启的第一秒」必须被退避重试救回，warm 整体通过
  const flakySeen = new Map(); // url|enc -> 请求次数
  flaky = http.createServer((req, res) => {
    const key = req.url + '|' + (req.headers['accept-encoding'] || '');
    const n = (flakySeen.get(key) || 0) + 1;
    flakySeen.set(key, n);
    if (n === 1) { res.writeHead(503); res.end('transient'); return; }
    serveFrom(pubWarm)(req, res);
  });
  await new Promise(r => flaky.listen(0, '127.0.0.1', r));
  const flakyOrigin = `http://127.0.0.1:${flaky.address().port}`;
  const flakyRes = await runAsync(['--origin', flakyOrigin, '--public', pubWarm, '--warm'], FAST_RETRY_ENV);
  assert.strictEqual(flakyRes.status, 0, 'transient 503s must be retried into an all-green warm\n' + flakyRes.stderr);
  assert.match(flakyRes.stderr, /退避后重试/, 'the retry is visible as a soft warning line');
  assert.strictEqual(flakySeen.size, JOBS, 'every URL×variant was attempted');
  for (const [k, n] of flakySeen) assert.strictEqual(n, 2, `one 503 + one success for ${k}`);

  // 10) 响应体大小上限（P3）：8MiB 之上的异常大响应必须掐断并判死，且属
  //     确定性故障不重试（每变体恰好 1 次请求）。上限详见 fetchRaw 的
  //     MAX_BODY_BYTES——warm 校验的是自家几十 KB 级静态资产，超限即边缘
  //     配错/恶意源，不得靠无限攒 chunk 拖死内存
  const HUGE_PATH = '/' + preloads[0]; // 一个真实存在的 modulepreload 目标
  const hugeBuf = Buffer.alloc(8 * 1024 * 1024 + 4096, 0x61); // 超过 8MiB 上限
  let hugeReqs = 0;
  huge = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://127.0.0.1');
    if (u.pathname === HUGE_PATH) {
      hugeReqs++;
      res.writeHead(200, { 'content-type': 'application/javascript' });
      res.end(hugeBuf);
      return;
    }
    serveFrom(pubWarm)(req, res);
  });
  await new Promise(r => huge.listen(0, '127.0.0.1', r));
  const hugeOrigin = `http://127.0.0.1:${huge.address().port}`;
  const hugeRes = await runAsync(['--origin', hugeOrigin, '--public', pubWarm, '--warm'], FAST_RETRY_ENV);
  assert.strictEqual(hugeRes.status, 1, 'an oversized body must fail the warm');
  assert.match(hugeRes.stderr, /exceeds/, 'failure names the size cap');
  assert.match(hugeRes.stderr, new RegExp(HUGE_PATH.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')), 'failure names the offending URL');
  assert.strictEqual(hugeReqs, 2, 'BODY_TOO_LARGE is deterministic: br/zstd 各 1 次、零重试');
} finally {
  for (const s of [srv, dead, jumping, corrupt, flaky, huge]) {
    if (s) {
      // 断言中途失败时可能留着在途响应（如超大体），close() 会等连接排干——
      // 先掐连接再关监听，失败路径也能及时退出
      if (typeof s.closeAllConnections === 'function') s.closeAllConnections();
      await new Promise(r => s.close(r));
    }
  }
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
}
}

module.exports = main().then(() =>
  console.log(`   preheat-urls: HTML + ${versionedPaths.length} versioned + ${preloads.length} modulepreload targets; warm × br/zstd verified; stale/500(retried ×3)/3xx/corrupt/refused, 503-retry recovered, 8MiB cap enforced; --concurrency gated`));
