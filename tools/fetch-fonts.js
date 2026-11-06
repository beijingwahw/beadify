#!/usr/bin/env node
'use strict';
/* Beadify · 自托管 Web 字体抓取（一次性/偶发更新用，需外网）
   从 Google Fonts CSS2 API 拉 Fraunces + Spline Sans 的 @font-face（woff2 UA），
   下载全部子集到 public/fonts/，并生成 public/css/fonts.css（本地 URL 重写，
   保留 unicode-range/font-display 与子集/许可注释）。国内部署不再依赖
   fonts.googleapis.com / fonts.gstatic.com（首屏字体即刻可用而非回退系统字体）。
   用法： node tools/fetch-fonts.js [--public <dir>]   重新抓取并重写 fonts.css
          （--public 重定向静态根，测试在临时目录驱动，默认仓库 public/）
   网络： css2 与每个字体下载各最多 3 次尝试（仅对瞬时 5xx/429/网络错误
          退避重试，4xx 不重试）；启动时清扫 fonts/ 与 css/ 里上次崩溃
          遗留的 *.tmp / *.tmp-<pid> 残留
   幂等： 相同上游内容生成相同文件名（子集名命名；撞名时按基名独立递增
          序号并循环复查唯一），且 woff2 引用带 ?v=<sha256-8> 内容寻址
          （内容未变 → URL 未变 → 服务端可发 immutable 长缓存，见
          lib/static.js DEFAULT_CACHE）。
   两阶段落盘：先全部下载进内存并校验齐全（gstatic 白名单 + woff2 魔数），
   再统一提交字体文件、最后写 fonts.css——下载阶段中断不碰磁盘，不会留下
   「新字节配旧 ?v=」的混合态（immutable 年缓存会把这种混合态钉一年）。 */
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const hash8 = b => crypto.createHash('sha256').update(b).digest('hex').slice(0, 8);

const CSS_API = 'https://fonts.googleapis.com/css2?family=Fraunces:opsz,wght@9..144,300;9..144,500;9..144,700;9..144,900&family=Spline+Sans:wght@400;500;600;700&display=swap';
// 必须带现代 UA：老 UA 会拿到 ttf，新 UA 拿 woff2 + unicode-range 子集
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';
const FETCH_TIMEOUT_MS = 30000; // 两处 fetch 都带总超时：网络挂起不许永久挂起工具
const RETRY_ATTEMPTS = 3;       // 有限重试：css2 与每个字体下载各最多 3 次尝试
const RETRY_DELAY_MS = 400;     // 退避基数（线性递增；测试可注入缩小）
// 下载白名单：解析出的 URL 只允许 https://fonts.gstatic.com/（CSS/DNS 被劫持
// 时不得向任意 https 主机发请求）
const ALLOWED_FONT_HOST = 'fonts.gstatic.com';
// 上游字段进 CSS 前剔除的字符：引号/反斜杠/分号/花括号可注入破坏生成样式
const CSS_FIELD_STRIP = /['"\\;{}]/g;
const sanitizeCssField = v => String(v).replace(CSS_FIELD_STRIP, '');

// 解析 Google CSS：子集注释 + @font-face 块体（字段序不保证，逐字段正则取）
function parseCss(css) {
  const blocks = [];
  const re = /\/\*\s*([\w-]+)\s*\*\/\s*@font-face\s*\{([^}]+)\}/g;
  let m;
  while ((m = re.exec(css)) !== null) {
    const body = m[2];
    const field = (name) => (body.match(new RegExp(name + ':\\s*([^;]+);')) || [])[1] || '';
    const url = (body.match(/url\((https:[^)]+)\)/) || [])[1];
    blocks.push({
      subset: m[1],
      family: field('font-family').replace(/^['"]|['"]$/g, ''),
      style: field('font-style') || 'normal',
      weight: field('font-weight') || '400',
      stretch: field('font-stretch'),
      display: field('font-display') || 'swap',
      range: field('unicode-range'),
      url,
    });
  }
  return blocks;
}

const slug = s => s.toLowerCase().replace(/[^a-z0-9]+/g, '-');

// 下载 URL 白名单（P2-16）：只信 Google 字体 CDN
function assertAllowedFontUrl(url) {
  let u;
  try { u = new URL(url); } catch { throw new Error('font URL 无法解析: ' + url); }
  if (u.protocol !== 'https:' || u.hostname !== ALLOWED_FONT_HOST) {
    throw new Error(`拒绝下载非 ${ALLOWED_FONT_HOST} 的字体 URL（上游 CSS 被篡改？）: ${url}`);
  }
}

// 唯一文件名：撞名按「基名独立递增序号 + 循环复查唯一」——序号只随该基名
// 递增，不受全局条目数（抓取顺序）影响，且 -2 后缀不会与天然名再撞
function makeNameAllocator() {
  const used = new Set();
  const lastSuffix = new Map(); // base -> 最后一次使用的序号
  return (base) => {
    if (!used.has(base + '.woff2')) { used.add(base + '.woff2'); return base + '.woff2'; }
    let n = (lastSuffix.get(base) || 1) + 1;
    while (used.has(`${base}-${n}.woff2`)) n++;
    lastSuffix.set(base, n);
    used.add(`${base}-${n}.woff2`);
    return `${base}-${n}.woff2`;
  };
}

// 写临时文件 + rename 逐个提交：消灭「写了一半」的部分文件窗口。tmp 名带
// pid（P3：固定 .tmp 名在两份并发抓取间互踩），失败路径立即自清；崩溃残留
// 由启动清扫收走（见 sweepTmpResidue）
function commitWrite(file, data) {
  const tmp = file + '.tmp-' + process.pid;
  try {
    fs.writeFileSync(tmp, data);
    fs.renameSync(tmp, file);
  } catch (e) {
    try { fs.unlinkSync(tmp); } catch { /* 已不存在 */ }
    throw e;
  }
}

// 启动清扫：上次崩溃/中断遗留的 *.tmp / *.tmp-<pid>（含旧固定 .tmp 形态）
// 先清掉。极小概率撞上并发运行中另一份的活 tmp（其 rename 会 ENOENT 失败
// 自清退出）——该工具是手工一次性脚本，接受此权衡
function sweepTmpResidue(dir, log) {
  let names;
  try { names = fs.readdirSync(dir); } catch { return; } // 目录不存在 = 无残留
  for (const name of names) {
    if (/\.tmp(-\d+)?$/.test(name)) {
      try { fs.unlinkSync(path.join(dir, name)); log(`  swept stale ${name}`); } catch { /* 竞态已消失 */ }
    }
  }
}

// 有限重试 + 退避（P3：瞬时 5xx/429 或网络错误不再一次判死）。4xx 等确定性
// 失败不重试（原样返回交给调用方报状态）；重试前先 cancel 失败体——undici
// 在 body 未消费/取消前占着 socket，不取消会每个重试漏一条连接直到自身超时
async function fetchWithRetry(impl, url, init, retryDelayMs, log) {
  let lastErr = null;
  for (let attempt = 1; attempt <= RETRY_ATTEMPTS; attempt++) {
    if (attempt > 1) await new Promise(r => setTimeout(r, retryDelayMs * (attempt - 1)));
    let res;
    try {
      res = await impl(url, init);
    } catch (e) {
      lastErr = e;
      log(`  ${url} 第 ${attempt}/${RETRY_ATTEMPTS} 次尝试网络错误（${e.message}）`);
      continue;
    }
    const retryable = res.status >= 500 || res.status === 429;
    if (res.ok || !retryable || attempt >= RETRY_ATTEMPTS) return res;
    log(`  ${url} HTTP ${res.status}，退避后重试（${attempt}/${RETRY_ATTEMPTS - 1}）`);
    try { if (res.body && typeof res.body.cancel === 'function') await res.body.cancel(); } catch { /* already gone */ }
  }
  throw lastErr; // 全部尝试都是网络错误
}

async function main(opts = {}) {
  const fetchImpl = opts.fetchImpl || fetch;
  const publicDir = opts.publicDir || path.join(__dirname, '..', 'public');
  const cssApi = opts.cssApi || CSS_API;
  const retryDelayMs = opts.retryDelayMs != null ? opts.retryDelayMs : RETRY_DELAY_MS;
  const log = opts.log || (m => console.log(m)); // 测试注入静音 log，CLI 行为不变
  const fontsDir = path.join(publicDir, 'fonts');
  const outCss = path.join(publicDir, 'css', 'fonts.css');

  // 先清扫两处写入领地的崩溃残留，再做任何网络动作
  sweepTmpResidue(fontsDir, log);
  sweepTmpResidue(path.dirname(outCss), log);

  log('fetching css2 ...');
  const res = await fetchWithRetry(fetchImpl, cssApi, { headers: { 'user-agent': UA }, signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) }, retryDelayMs, log);
  if (!res.ok) throw new Error('css2 api http ' + res.status);
  const css = await res.text();
  const blocks = parseCss(css);
  if (!blocks.length) throw new Error('no @font-face blocks parsed — upstream format changed?');

  // —— 阶段 1：全部下载进内存（校验齐全之前不碰磁盘）——
  // 同一 URL（可变字体文件被多个 weight 块复用）只下载一次；文件名按 家族+子集
  const allocName = makeNameAllocator();
  const byUrl = new Map(); // url -> { name, v }（v = 内容哈希，见 hash8）
  const downloads = [];
  for (const b of blocks) {
    if (!b.url || byUrl.has(b.url)) continue;
    assertAllowedFontUrl(b.url);
    byUrl.set(b.url, { name: allocName(`${slug(b.family)}-${b.subset}`), v: '' });
    downloads.push({ url: b.url, entry: byUrl.get(b.url) });
  }
  const fetched = []; // { name, buf, v } —— 内存中的完整集合
  let total = 0;
  for (const d of downloads) {
    const r = await fetchWithRetry(fetchImpl, d.url, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) }, retryDelayMs, log);
    if (!r.ok) throw new Error(`font ${d.url} http ${r.status}`);
    const buf = Buffer.from(await r.arrayBuffer());
    if (buf.subarray(0, 4).toString('ascii') !== 'wOF2') throw new Error(`${d.url} is not woff2 (magic mismatch)`);
    d.entry.v = hash8(buf); // 内容寻址版本号：字体文件只在重新抓取时变化
    fetched.push({ name: d.entry.name, buf, v: d.entry.v });
    total += buf.length;
    log(`  ${d.entry.name}  ${(buf.length / 1024).toFixed(1)}KB  ?v=${d.entry.v}`);
  }

  // 生成本地 fonts.css 文本：保留子集注释与字段，src 指向 /fonts/ 并带 ?v= 内容哈希；
  // family/style/weight/range 等来自上游的字段先清洗再拼 CSS（纵深防御）
  const lines = [
    '/* Beadify · 自托管 Web 字体（由 tools/fetch-fonts.js 生成，勿手改）',
    ` * 来源 Google Fonts： Fraunces, Spline Sans（上游注释含各自许可）`,
    ` * 抓取于 ${(opts.now || new Date()).toISOString()}；共 ${downloads.length} 个 woff2 / ${(total / 1024).toFixed(0)}KB`,
    ' * woff2 引用内容寻址（?v=sha256-8）：lib/static.js 对版本化字体发 immutable 年缓存',
    ' * 重新生成： node tools/fetch-fonts.js */',
  ];
  for (const b of blocks) {
    lines.push(`/* ${b.subset} */`, '@font-face {');
    lines.push(`  font-family: '${sanitizeCssField(b.family)}';`);
    lines.push(`  font-style: ${sanitizeCssField(b.style)};`);
    lines.push(`  font-weight: ${sanitizeCssField(b.weight)};`);
    if (b.stretch) lines.push(`  font-stretch: ${sanitizeCssField(b.stretch)};`);
    lines.push(`  font-display: ${sanitizeCssField(b.display)};`);
    const e = byUrl.get(b.url);
    lines.push(`  src: url(/fonts/${e.name}?v=${e.v}) format('woff2');`);
    if (b.range) lines.push(`  unicode-range: ${sanitizeCssField(b.range)};`);
    lines.push('}');
  }
  const cssOut = lines.join('\n') + '\n';

  // —— 阶段 2：集合齐全，统一提交（fonts.css 先行，字体紧随）——
  // css FIRST narrows the mixed-state window to the gap between two adjacent
  // writes: fonts-first left the whole font loop (old css + new bytes at the
  // same paths) live, and any client fetching ?v=OLD in that window pinned
  // NEW bytes under the old hash — immutable for a year. The residual css-
  // first gap serves old bytes under ?v=NEW for milliseconds at most, and
  // only to a client that re-fetched css mid-deploy.
  fs.mkdirSync(fontsDir, { recursive: true });
  fs.mkdirSync(path.dirname(outCss), { recursive: true });
  commitWrite(outCss, cssOut);
  for (const f of fetched) commitWrite(path.join(fontsDir, f.name), f.buf);
  // 未引用清理：上游删除/改名的子集曾永远留在 public/fonts/（还按内容哈希
  // 参与版本计算，拖着一串死重）。删掉新 css 引用集合之外的全部 woff2
  const referenced = new Set(fetched.map(f => f.name));
  for (const name of fs.readdirSync(fontsDir)) {
    if (name.endsWith('.woff2') && !referenced.has(name)) {
      fs.unlinkSync(path.join(fontsDir, name));
      log(`  removed unreferenced ${name}`);
    }
  }
  log(`fonts.css: ${blocks.length} @font-face -> ${downloads.length} files, ${(total / 1024).toFixed(0)}KB total`);
}

function cli(argv) {
  const i = argv.indexOf('--public');
  const publicDir = i >= 0 && i + 1 < argv.length ? argv[i + 1] : undefined;
  return main({ publicDir });
}

if (require.main === module) {
  const p = cli(process.argv.slice(2));
  p.catch(e => { console.error('fetch-fonts:', e.message); process.exit(1); });
}
module.exports = { parseCss, CSS_API, main, _internal: { slug, assertAllowedFontUrl, makeNameAllocator, sanitizeCssField } };
