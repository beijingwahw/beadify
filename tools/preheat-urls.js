#!/usr/bin/env node
'use strict';
/* Beadify · ESA 缓存预热 URL 清单 + 发版流水线预热（见 README「国内部署」）
   时点：npm run version:bump → 部署重启 → GET /api/health 验证通过之后运行。
   两种用法：
   - 清单（控制台）：stdout 每行一个绝对 URL，整段贴进 ESA 控制台「缓存预热」
     （URL 方式，标准版 5 万条额度，本站几十条绰绰有余）；
   - `--warm`（流水线）：工具自己把清单里每个 URL 按 Accept-Encoding: br 与
     zstd 各拉一次——控制台贴清单无法指定请求头，变体只有自己拉才点得着火；
     逐响应校验（200 / 编码头 / 解码后逐字节等于磁盘），任何硬失败退出 1。
     ci.yml 的 preheat job 在发版后以 workflow_dispatch 跑的就是它
     （等价手跑：`PUBLIC_ORIGIN=https://… npm run preheat:warm`）。

   清单分层（为什么恰好是这些 URL）：
   1. 版本化引用会进边缘一年 immutable 存储——index.html 的
      js/app.js?v=…、js/intake-shell.js?v=… 与 css/style.css?v=…、app.js 里 new Worker('js/worker.js?v=…')。
      发版后 ?v= 全变，各省边缘全冷，这是预热的主目标；
   2. HTML 入口 `/`：边缘仅 s-maxage=60+SWR，预热只惠及发版后第一分钟的
      首访，但成本一行 URL；
   3. 全部 modulepreload 目标：bump-version.js 从入口静态 import 图生成的
      块（此处直接解析该块——图的单源在 bump-version.js，块的新鲜度由
      version.test.js / bump-version --check 把门）。裸 URL 无 ?v=，源站
      no-cache（防部署窗口混版，见 lib/static.js），但边缘对 no-cache 是
      「存了但每请求回源再验证」：响应带 Vary: Accept-Encoding，边缘按
      编码分键存变体——预热 br/zstd 两个变体意味着再验证命中时边缘直接
      用同编码变体应答，不再多拉一份别的表示。故列入清单并双变体 warm。

   双变体语义：lib/static.js 静态层与 server.js API 层同序协商
     zstd > br > gzip（特性检测，Node < 23.8 回落 br/gzip）。warm 的 zstd 拉取
     在源站不支持 zstd 时会得到 identity——按软警告处理（流水线不该因能力
     版本差而红），stderr 如实记录「zstd 变体未进缓存」。
     warm 重试（P3）：瞬时故障（5xx/429/传输错误）按线性退避最多试 3 次——
     「边缘刚重启的第一秒」不该被误报成硬失败；确定性故障（3xx 跳转、4xx、
     响应体超上限）重试也必败，不重试。退避基数可用环境变量
     PREHEAT_RETRY_DELAY_MS 覆盖（默认 400ms；测试注入 1ms）。

   提取正则与哈希规范化是 tools/bump-version.js 的镜像（REF / WORKER_REF /
   app.js 哈希前剥掉 worker 查询串）——改那边必须同步这里。生成前逐个复核
   提取到的 ?v= 等于磁盘内容 sha256 前 8 位：版本过期（忘了 bump 就部署）
   拒绝生成并退出 1，避免预热一批部署后立即被替换/混版的 URL。--warm 再把
   同一不变式延伸到线上：拉回字节逐位等于磁盘，否则说明边缘/源站仍持旧版
   （部署没真完成），同样退出 1。

   Usage:
     node tools/preheat-urls.js --origin https://doutu.design
     node tools/preheat-urls.js --origin … --warm [--concurrency 4]
     PUBLIC_ORIGIN=https://doutu.design npm run preheat[:warm]（env 兜底，--origin 优先）
     node tools/preheat-urls.js --origin … --public <dir>（默认仓库 public/，测试用） */
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const http = require('node:http');
const https = require('node:https');
const zlib = require('node:zlib');

const args = process.argv.slice(2);
const argVal = (name) => {
  const i = args.indexOf(name);
  return i >= 0 && i + 1 < args.length ? args[i + 1] : null;
};
const PUB = path.resolve(argVal('--public') || path.join(__dirname, '..', 'public'));
const origin = argVal('--origin') || process.env.PUBLIC_ORIGIN || '';
const WARM = args.includes('--warm');
// 并发上限 32：清单最多几十 URL × 2 变体，更大会打穿回源；非法值显式报错
// 而非静默回落（吞错的默认值会让 "打穿回源" 与 "没生效" 都不可见）
const CONCURRENCY_MAX = 32;
const concArg = argVal('--concurrency');
let CONCURRENCY = 4;
if (concArg != null) {
  const n = Number(concArg);
  if (!Number.isInteger(n) || n < 1 || n > CONCURRENCY_MAX) {
    console.error(`preheat-urls: --concurrency 必须是 1..${CONCURRENCY_MAX} 的整数（得到 "${concArg}"）`);
    process.exit(1);
  }
  CONCURRENCY = n;
}
const FETCH_TIMEOUT_MS = 15000;
// 响应体大小上限（P3）：warm 校验的是自家静态资产（最大的 og-default.png
// 也只有几十 KB）——异常大的响应（边缘配错/恶意源）不得靠无限攒 chunk 拖死
// 内存；8MiB 已是最大资产的两个数量级余量，超限即掐断且不重试（确定性故障）
const MAX_BODY_BYTES = 8 * 1024 * 1024;
// 与 lib/static.js 的 MIN_COMPRESS 同值：小于它的文件协商不出编码，warm 的
// 编码头断言必须放行 identity（两处改动需同步——故意不 import，工具零依赖）
const MIN_COMPRESS = 1400;
// warm 的有限重试（P3）：至多 3 次尝试，退避线性递增；PREHEAT_RETRY_DELAY_MS
// 只改退避基数（测试注入 1ms），不改次数
const WARM_RETRY_ATTEMPTS = 3;
const RETRY_DELAY_MS = Number(process.env.PREHEAT_RETRY_DELAY_MS) > 0
  ? Number(process.env.PREHEAT_RETRY_DELAY_MS) : 400;
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

const fail = (msg) => { console.error('preheat-urls: ' + msg); process.exit(1); };

if (!/^https?:\/\//.test(origin)) {
  fail('missing origin —— 请传 --origin https://<域名>（或设 PUBLIC_ORIGIN；预热需要绝对 URL）');
}
const base = origin.replace(/\/+$/, '');

// —— bump-version.js 的镜像：版本引用提取正则与 app.js 哈希规范化 ——
const REF = /((?:src|href)="((?:js|css)\/[^"?]+\.(?:js|css)))\?v=?[A-Za-z0-9]+/g;
const WORKER_REF = /(new Worker\('js\/(worker\.js))(\?v=?[A-Za-z0-9]+)?'/;
const PRELOAD_BLOCK = /<!--modulepreload-start-->([\s\S]*?)<!--modulepreload-end-->/;
const PRELOAD_HREF = /<link rel="modulepreload" href="([^"]+)">/g;

const hash8 = (b) => crypto.createHash('sha256').update(b).digest('hex').slice(0, 8);
// app.js 以「剥掉 worker 查询串」的形态参与哈希：否则改写 worker URL 会连锁
// 改变 app.js 自己的版本号，永不收敛（同 bump-version.js）
function contentHash(rel) {
  let buf = fs.readFileSync(path.join(PUB, rel));
  if (rel === 'js/app.js') {
    buf = Buffer.from(buf.toString('utf8').replace(WORKER_REF, "new Worker('js/$2'"));
  }
  return hash8(buf);
}

const indexHtml = fs.readFileSync(path.join(PUB, 'index.html'), 'utf8');
const appSrc = fs.readFileSync(path.join(PUB, 'js', 'app.js'), 'utf8');

// ---- 清单第一层：版本化入口（提取顺序 = 外壳文档序，worker 殿后）----
const versioned = new Map(); // rel -> '?v…'（引用处的现状，待复核）
for (const m of indexHtml.matchAll(REF)) versioned.set(m[2], m[0].slice(m[1].length));
const wref = appSrc.match(WORKER_REF);
if (!wref) fail("app.js must reference the Worker as new Worker('js/worker.js?v…', …)");
versioned.set('js/' + wref[2], wref[3] || '');
if (!versioned.has('js/app.js')) fail('index.html 未找到 js/app.js?v=… 入口引用');

// ---- 复核：?v= 必须等于磁盘内容哈希（过期=拒生成，绝不点错火）----
const stale = [];
for (const [rel, cur] of versioned) {
  if (!fs.existsSync(path.join(PUB, rel))) fail(`引用了不存在的资产 "${rel}"`);
  const want = '?v=' + contentHash(rel);
  if (cur !== want) stale.push(`  ${rel}  ${cur || '(none)'}  !=  ${want}`);
}
if (stale.length) {
  console.error('版本过期（将要点火的 URL 与部署内容不一致）——先 `npm run version:bump` 提交并部署，再预热：\n' + stale.join('\n'));
  process.exit(1);
}

// ---- 清单第二层：HTML 入口；第三层：modulepreload 全部目标（bump-version
// 从入口静态 import 图生成的块——图的单源在那边，这里只读其产物）----
const block = indexHtml.match(PRELOAD_BLOCK);
if (!block) fail('index.html is missing the <!--modulepreload-start-->…<!--modulepreload-end--> block');
const preloads = [...block[1].matchAll(PRELOAD_HREF)].map(m => m[1]);
if (!preloads.length) fail('modulepreload block is empty — run `npm run version:bump`');

// urlPath -> 磁盘文件（warm 校验用）；顺序即输出序：HTML → 版本化入口 → 图
const entries = [{ url: '/', file: 'index.html' }];
for (const [rel] of versioned) entries.push({ url: '/' + rel + versioned.get(rel), file: rel });
for (const rel of preloads) {
  if (!fs.existsSync(path.join(PUB, rel))) fail(`modulepreload 引用了不存在的模块 "${rel}"`);
  entries.push({ url: '/' + rel, file: rel });
}
const urls = entries.map(e => base + e.url);

process.stdout.write(urls.join('\n') + '\n');
console.error(`preheat-urls: ${urls.length} 个 URL 已列到 stdout（1 HTML + ${versioned.size} 版本化入口 + ${preloads.length} modulepreload 目标；版本与磁盘哈希一致）`);

// ---- --warm：按 br/zstd 各拉一次变体并校验（发版流水线收尾步）----
if (!WARM) {
  console.error('preheat-urls: 清单模式——贴入 ESA 控制台「缓存预热」，或用 --warm 由本工具直接点火');
  process.exit(0);
}

const zstdDecompressSync = typeof zlib.zstdDecompressSync === 'function' ? zlib.zstdDecompressSync.bind(zlib) : null;

function fetchRaw(url, acceptEnc) {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const mod = u.protocol === 'https:' ? https : http;
    const startedAt = Date.now(); // 总时限起点：空闲超时挡不住慢速滴流拖死 CI
    const req = mod.request({
      hostname: u.hostname,
      port: u.port || (u.protocol === 'https:' ? 443 : 80),
      path: u.pathname + u.search,
      headers: { 'accept-encoding': acceptEnc, 'user-agent': 'beadify-preheat/1' },
    }, res => {
      // Node 的 http.request 不跟随重定向：apex→www 之类的 3xx 会以非 200 到达。
      // 给出指名跳转的报错（保持硬失败语义）而不是一句笼统的 "HTTP 301"
      if (res.statusCode >= 300 && res.statusCode < 400) {
        res.destroy();
        // code 标记确定性故障：跳转重试也必败，warmOne 不重试
        reject(Object.assign(
          new Error(`origin 配置了跳转（HTTP 3xx：${res.statusCode} -> ${res.headers.location || '?'}），preheat 需直连最终源`),
          { code: 'ORIGIN_REDIRECT' }
        ));
        return;
      }
      const chunks = [];
      let received = 0;
      res.on('data', c => {
        if (Date.now() - startedAt > FETCH_TIMEOUT_MS) {
          res.destroy(new Error(`total deadline of ${FETCH_TIMEOUT_MS}ms exceeded (slow drip?)`));
          return;
        }
        received += c.length;
        if (received > MAX_BODY_BYTES) {
          // destroy(err) → 'error' 事件 → reject；code 标记确定性故障不重试
          res.destroy(Object.assign(
            new Error(`response body exceeds ${MAX_BODY_BYTES} bytes cap (${(MAX_BODY_BYTES / 1024 / 1024) | 0}MiB)——异常大响应，边缘配错？`),
            { code: 'BODY_TOO_LARGE' }
          ));
          return;
        }
        chunks.push(c);
      });
      res.on('error', reject); // 响应流本身的错误（中途断流）也要进失败路径
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
    });
    req.setTimeout(FETCH_TIMEOUT_MS, () => req.destroy(new Error(`timeout after ${FETCH_TIMEOUT_MS}ms`)));
    req.on('error', reject);
    req.end();
  });
}

// 返回 null = 解码器不可用（本机 zlib 无 zstd），交给调用方降级
function decodeBody(enc, body) {
  if (!enc) return body;
  if (enc === 'br') return zlib.brotliDecompressSync(body);
  if (enc === 'gzip') return zlib.gunzipSync(body);
  if (enc === 'zstd') return zstdDecompressSync ? zstdDecompressSync(body) : null;
  throw new Error('unexpected content-encoding "' + enc + '"');
}

async function warmOne(entry, enc, warn) {
  const url = base + entry.url;
  const disk = fs.readFileSync(path.join(PUB, entry.file));
  const small = disk.length < MIN_COMPRESS; // 与源站 MIN_COMPRESS 同阈值：小编码不出变体
  // P3：有限重试——传输类失败（超时/断流）与瞬时 5xx/429 退避后再试；确定性
  // 故障（3xx 跳转 ORIGIN_REDIRECT / 响应体超上限 BODY_TOO_LARGE / 4xx）
  // 重试必败，直接判死。每次尝试成功即进入同一套校验
  for (let attempt = 1; ; attempt++) {
    if (attempt > 1) await sleep(RETRY_DELAY_MS * (attempt - 1));
    let r;
    try {
      r = await fetchRaw(url, enc);
    } catch (e) {
      const deterministic = e.code === 'BODY_TOO_LARGE' || e.code === 'ORIGIN_REDIRECT';
      if (!deterministic && attempt < WARM_RETRY_ATTEMPTS) {
        warn(`${url} [${enc}] 第 ${attempt}/${WARM_RETRY_ATTEMPTS} 次尝试失败（${e.message}），退避后重试`);
        continue;
      }
      return `${url} [${enc}] 请求失败: ${e.message}`;
    }
    if (r.status !== 200) {
      const retryable = r.status >= 500 || r.status === 429;
      if (retryable && attempt < WARM_RETRY_ATTEMPTS) {
        warn(`${url} [${enc}] HTTP ${r.status}（第 ${attempt}/${WARM_RETRY_ATTEMPTS} 次尝试），退避后重试`);
        continue;
      }
      return `${url} [${enc}] HTTP ${r.status}（边缘/源站没就绪？）`;
    }
    return verifyWarmed(url, enc, r, disk, small, warn);
  }
}

// 一次成功（HTTP 200）拉取的校验：编码头 + 解码 + 与磁盘逐字节一致
function verifyWarmed(url, enc, r, disk, small, warn) {
  const got = r.headers['content-encoding'] || '';
  // 小文件不协商编码：identity 且字节相等即合格
  if (small && !got) {
    return r.body.equals(disk) ? null : `${url} [${enc}] identity 字节与磁盘不一致（部署没真完成？）`;
  }
  if (got === enc) {
    let plain;
    try {
      plain = decodeBody(got, r.body);
    } catch (e) {
      // 损坏的压缩体只记该 URL 失败（与其它 per-URL 失败同路径汇总），
      // 不能炸掉整个 warm 让已完成的校验结果全部丢失
      return `${url} [${enc}] 响应体解码失败（${e.message}）——边缘/源站返回了损坏的 ${enc} 体`;
    }
    if (plain === null) {
      warn(`${url} [${enc}] 变体已点火，但本机 zlib 无 ${enc} 解码器——字节未校验`);
      return null;
    }
    return plain.equals(disk) ? null : `${url} [${enc}] 解码后字节与磁盘不一致（边缘仍持旧版？）`;
  }
  if (enc === 'zstd' && !got) {
    // 源站 Node < 23.8：zstd 特性检测关闭，identity 回落——能力差不算失败
    warn(`${url} [zstd] 源站未协商 zstd（Node<23.8？）——zstd 变体未进缓存，已按 identity 校验`);
    return r.body.equals(disk) ? null : `${url} [zstd] identity 字节与磁盘不一致（部署没真完成？）`;
  }
  return `${url} [${enc}] 期望 content-encoding ${small ? 'identity|' + enc : enc}，得到 "${got || 'identity'}"`;
}

(async () => {
  const warns = [];
  const warn = (m) => warns.push(m);
  // 简单有界并发池：54 次拉取串行太慢，无限并发会打穿回源
  const jobs = [];
  for (const e of entries) for (const enc of ['br', 'zstd']) jobs.push([e, enc]);
  const failures = [];
  let next = 0;
  async function worker() {
    while (next < jobs.length) {
      const [e, enc] = jobs[next++];
      const err = await warmOne(e, enc, warn);
      if (err) failures.push(err);
    }
  }
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, jobs.length) }, worker));
  for (const w of warns) console.error('preheat-urls: 警告 ' + w);
  if (failures.length) {
    console.error(`preheat-urls: warm 失败 ${failures.length}/${jobs.length}：\n  ` + failures.join('\n  '));
    process.exit(1);
  }
  console.error(`preheat-urls: warm 完成——${entries.length} URL × br/zstd = ${jobs.length} 次变体拉取全部通过（警告 ${warns.length}）`);
})().catch(e => fail('warm 异常: ' + (e && e.message)));
