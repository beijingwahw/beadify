'use strict';
/* 自托管变量 Web 字体契约（public/css/fonts.css + public/fonts + 接线）：
   - 变量化：每个 @font-face 的 font-weight 必须是区间形式（"300 900" /
     "300 700"）——静态单字重块回归意味着重新按字重重复下载同一子集
   - 自包含：fonts.css 无外部 URL，引用的每个 woff2 落盘且魔数正确
   - 内容寻址：每个 woff2 引用带 ?v=<sha256-8> 且哈希等于字体文件字节
     （lib/static.js 对版本化 woff2 发 immutable 年缓存）
   - preload 锁步：index.html 对两个 latin 变量子集的 rel=preload 必须与
     fonts.css 的 src 完全同 URL（含 ?v=），否则字体会被下载两次
   - 相对路径：fonts.css 用 ../fonts/（CSS url 相对样式表解析），壳内
     preload/noscript 用 fonts/、css/fonts/（相对文档）——与全站相对引用
     一致，子路径部署不再依赖根绝对路径
   - unicode-range 重叠为上游继承形态：fonts.css 头部必须保留该文档注记
     （不改任何字形/码位数据）
   - 接线：SW 预缓存表包含 fonts.css；CSP 不放行 Google 字体域 */
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const root = path.join(__dirname, '..');
const hash8 = b => crypto.createHash('sha256').update(b).digest('hex').slice(0, 8);

const fontsCss = fs.readFileSync(path.join(root, 'public', 'css', 'fonts.css'), 'utf8');
const html = fs.readFileSync(path.join(root, 'public', 'index.html'), 'utf8');

// ---- 1. 解析 fonts.css：每族每子集恰好一条变量 @font-face ----
const faces = [...fontsCss.matchAll(/@font-face\s*\{([^}]+)\}/g)].map(m => {
  const body = m[1];
  const field = name => {
    const r = new RegExp(name + ':\\s*([^;]+);').exec(body);
    return r ? r[1].trim() : '';
  };
  return {
    family: field('font-family').replace(/^['"]|['"]$/g, ''),
    weight: field('font-weight'),
    display: field('font-display'),
    url: (body.match(/url\(([^)]+)\)/) || [])[1] || '',
    range: field('unicode-range'),
  };
});
assert.ok(faces.length >= 5, 'five family/subset faces parsed (got ' + faces.length + ')');

// 每族每子集只允许一条（同族同子集重复 = 变量化退化回静态堆叠）
const seen = new Set();
for (const f of faces) {
  const key = f.family + '/' + (/fraunces|spline/.test(f.url) ? path.basename(f.url.split('?')[0]).replace(/^[a-z-]+-/, '') : '?');
  assert.ok(!seen.has(key), `duplicate face for ${key} — variable collapse regressed`);
  seen.add(key);
}

// font-weight 必须是 "min max" 区间（变量字体），不得残留静态单字重
for (const f of faces) {
  assert.match(f.weight, /^\d{3}\s+\d{3}$/, `${f.family}: variable weight range (got "${f.weight}")`);
}
const byFamily = new Map(faces.map(f => [f.family, f.weight]));
assert.strictEqual(byFamily.get('Fraunces'), '300 900', 'Fraunces covers the 300..900 wght axis');
assert.strictEqual(byFamily.get('Spline Sans'), '300 700', 'Spline Sans covers the 300..700 wght axis');
assert.ok(!/font-weight:\s*\d{3};/.test(fontsCss), 'no static single-weight @font-face residue');

// ---- 2. 自包含 + 内容寻址 ----
assert.ok(!/url\(\s*https?:/.test(fontsCss), 'fonts.css references no external URL');
assert.ok(!/url\(\s*\/fonts\//.test(fontsCss), 'fonts.css uses no root-absolute /fonts/ URL (relative ../fonts/ only)');
assert.match(fontsCss, /font-display:\s*swap/, 'font-display preserved');
assert.match(fontsCss, /unicode-range:/, 'unicode-range subsetting preserved (lazy per-subset load)');
const files = [...fontsCss.matchAll(/url\((\.\.\/fonts\/[^)?]+)(?:\?v=([a-f0-9]{8}))?\)/g)].map(m => [m[1], m[2]]);
assert.strictEqual(files.length, faces.length, 'every face owns exactly one local woff2');
for (const [f, v] of files) {
  const p = path.join(root, 'public', f.replace(/^(\.\.\/|\/)/, ''));
  assert.ok(fs.existsSync(p), f + ' exists on disk');
  const buf = fs.readFileSync(p);
  assert.strictEqual(buf.subarray(0, 4).toString('ascii'), 'wOF2', f + ' has the woff2 magic');
  assert.ok(v, f + ' carries ?v= (content-addressed — else the server caps woff2 at 1h)');
  assert.strictEqual(v, hash8(buf), f + ' ?v= equals sha256-8 of its own bytes');
}
// 磁盘无孤儿 woff2（fonts.css 之外的文件 = 死重）
const onDisk = fs.readdirSync(path.join(root, 'public', 'fonts')).filter(n => n.endsWith('.woff2'));
const referenced = files.map(([f]) => path.basename(f));
assert.deepStrictEqual([...onDisk].sort(), [...referenced].sort(), 'no orphan woff2 on disk');

// The original text and the copyright embedded in distributed font faces
// must travel with the plain offline/self-hosted package.
const fontDir=path.join(root,'public','fonts');
for(const [name,digest] of [
  ['fraunces','bdf4c22802eaf804f998195871c6b8938aac2ac14b2d78a8bd66a6f1eced833b'],
  ['spline-sans','45b2aa0796f435bd620d864b6b44ff08855dc575524f23ffb43161e69cb5dbfc'],
]){
  const original=fs.readFileSync(path.join(fontDir,name+'-OFL.txt'));
  assert.strictEqual(crypto.createHash('sha256').update(original).digest('hex'),digest,'upstream '+name+' OFL preserved verbatim');
}
const notices=fs.readFileSync(path.join(fontDir,'NOTICES.txt'),'utf8');
assert.match(notices,/Copyright 2020 The Fraunces Project Authors/);
assert.match(notices,/Copyright 2021 The Spline Sans Project Authors/);

// ---- 3. preload 锁步：index.html 预热的 latin URL 必须与 fonts.css 逐字一致 ----
// 路径口径不同但解析结果相同：preload 相对文档（fonts/…），fonts.css 相对
// 样式表（../fonts/…）——归一化前缀后必须逐字节相等（含 ?v=）
const norm = u => u.replace(/^\//, '').replace(/^\.\.\//, '');
const preloads = [...html.matchAll(/<link rel="preload" as="font" type="font\/woff2" crossorigin href="([^"]+)"/g)].map(m => m[1]);
assert.strictEqual(preloads.length, 2, 'exactly the two latin subsets are preloaded');
for (const href of preloads) {
  assert.ok(/^fonts\/[a-z-]+-latin\.woff2\?v=[a-f0-9]{8}$/.test(href), 'preload targets a latin subset by RELATIVE path: ' + href);
  const face = faces.find(f => norm(f.url) === norm(href));
  assert.ok(face, 'preload URL matches a fonts.css src verbatim: ' + href);
}
const latinHrefs = faces.filter(f => /-latin\.woff2\?v=/.test(f.url)).map(f => f.url);
assert.deepStrictEqual(preloads.slice().sort().map(norm), latinHrefs.slice().sort().map(norm), 'preloaded set == latin faces set');

// ---- 4. 接线 ----
const sw = fs.readFileSync(path.join(root, 'public', 'sw.js'), 'utf8');
assert.ok(sw.includes("'./css/fonts.css'"), 'sw.js precaches the font sheet (offline fonts)');
const swReg = fs.readFileSync(path.join(root, 'public', 'js', 'sw-register.js'), 'utf8');
assert.ok(swReg.includes("'css/fonts.css'"), 'loadWebFonts injects the LOCAL sheet by RELATIVE path');
assert.ok(!swReg.replace(/\/\/.*$/gm, '').includes('googleapis'),
  'sw-register code no longer points at Google Fonts');

// ---- 5. unicode-range 重叠：上游继承形态的文档注记必须在场（取舍：不改
//      字形/码位数据，只声明已知形态——上游把 latin 垫在最后声明，重叠
//      码位按「后声明者取胜」落进 latin，行为与直连 Google Fonts 一致） ----
assert.match(fontsCss, /unicode-range 码位重叠为上游原样输出的已知形态/,
  'fonts.css documents that subset unicode-range overlap is upstream-inherited (glyph data untouched)');

// ---- 6. CSP 收紧：字体的两个 Google 域不允许回归 ----
const server = fs.readFileSync(path.join(root, 'server.js'), 'utf8');
assert.ok(server.includes("font-src 'self'") && !server.includes('fonts.gstatic.com'),
  'CSP font-src is self-only (self-hosted fonts)');
assert.ok(!server.includes('fonts.googleapis.com'), 'CSP style-src drops fonts.googleapis.com');

console.log('   fonts: variable-weight faces + content-addressed woff2 set + preload lockstep + SW/CSP wiring');
