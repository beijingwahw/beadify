#!/usr/bin/env node
'use strict';
/* Beadify · content-hash version injection (root fix for manual ?vN accidents)
   ESM era:
   - index.html references ONE module entry (js/app.js) + css/style.css; each
     gets ?v=<sha256-8> of its own file content. Editing a file IS the version
     bump — nothing to remember.
   - app.js's Worker URL ('js/worker.js?v…', {type:'module'}) is rewritten the
     same way; sw.js's `const WORKER_ASSET = 'js/worker.js…'` literal gets the
     SAME hash (one worker version, two references — the SW precaches the
     versioned URL, app.js constructs it).
   - index.html's <!--modulepreload--> block is regenerated from the entry's
     static import graph (cold-start: kills the module-discovery waterfall).
     Imports resolve relative to their importer (nested dirs supported), and a
     dangling specifier fails with a named message instead of a raw ENOENT.
   - sw.js CACHE is hashed over every js/css file on disk, plus worker policy.
     A separate generated manifest includes full wire-byte digests (even for
     unversioned imports) and the shell dependency set. Together they let the
     installer refuse an incomplete or stale rollout without removing a
     previous working cache.
   Deterministic across machines (pure content hash, no timestamps) and
   idempotent: app.js is hashed with its worker query string normalized so
   rewriting that URL doesn't cascade a new app.js version.
   Writes go through tmp-file + rename per file (near-atomic commits): a crash
   mid-run can no longer leave index.html new but app.js/sw.js old.

   Usage:
     node tools/bump-version.js          rewrite in place, print report
     node tools/bump-version.js --check  CI gate: exit 1 when any version is
                                         stale or a referenced file is missing
     node tools/bump-version.js --public <dir>
                                         operate on another public/ tree
                                         (used by tests; never needed in CI) */
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const argVal = (name) => {
  const i = process.argv.indexOf(name);
  return i >= 0 && i + 1 < process.argv.length ? process.argv[i + 1] : null;
};
const PUB = path.resolve(argVal('--public') || path.join(__dirname, '..', 'public'));
const INDEX = path.join(PUB, 'index.html');
const APP = path.join(PUB, 'js', 'app.js');
const SW = path.join(PUB, 'sw.js');
const CHECK = process.argv.includes('--check');

const sha256 = b => crypto.createHash('sha256').update(b).digest('hex');
const hash8 = b => sha256(b).slice(0, 8);

// versioned local asset refs in the shell: js/x.js?v… / css/x.css?v…
// accepts the legacy ?v26 form and the new ?v=<hash> form; group 2 carries the
// full relative path (js/app.js, css/style.css) for hashing on disk
const REF = /((?:src|href)="((?:js|css)\/[^"?]+\.(?:js|css)))\?v=?[A-Za-z0-9]+/g;
// worker is constructed as new Worker('js/worker.js?v…', {type:'module'}):
// match the first argument only (the options object may change shape)
const WORKER_REF = /(new Worker\('js\/(worker\.js))(\?v=?[A-Za-z0-9]+)?'/;
// the SW's worker asset literal (single source of truth for the precached
// versioned worker URL) — same version string as app.js's Worker reference
const WORKER_ASSET_RE = /const WORKER_ASSET = 'js\/worker\.js(?:\?v=?[A-Za-z0-9]+)?';/;
const CACHE_RE = /const CACHE = 'beadify-[A-Za-z0-9-]+';/;
const ADVISOR_ARCHIVE_RE = /const ADVISOR_ARCHIVE_ENTRY = '(\.\/js\/[a-z0-9_./-]+\.js)';/;
const CONTOUR_ARCHIVE_RE = /const CONTOUR_ARCHIVE_ENTRY = '(\.\/js\/[a-z0-9_./-]+\.js)';/;
const RELEASE_RE = /\/\*offline-release-start\*\/[\s\S]*?\/\*offline-release-end\*\//;

// app.js is hashed with the worker query stripped — otherwise rewriting the
// worker URL inside app.js would change app.js's own hash (never converging)
function contentHash(rel) {
  let buf = fs.readFileSync(path.join(PUB, rel));
  if (rel === 'js/app.js') {
    buf = Buffer.from(buf.toString('utf8').replace(WORKER_REF, "new Worker('js/$2'"));
  }
  return hash8(buf);
}

function fail(msg) {
  console.error('bump-version: ' + msg);
  process.exit(1);
}

// ---- entry sanity: a missing shell/js/css/sw must fail(), not raw-ENOENT ----
if (!fs.existsSync(INDEX)) fail(`index.html not found at ${INDEX} (run from the repo root, or pass --public <dir>)`);
if (!fs.existsSync(APP)) fail(`js/app.js not found at ${APP}`);
if (!fs.existsSync(SW)) fail(`sw.js not found at ${SW}`);
for (const dir of ['js', 'css']) {
  if (!fs.existsSync(path.join(PUB, dir))) fail(`public/${dir}/ directory not found under ${PUB}`);
}

// ---- collect every referenced asset (shell refs + worker.js via app.js) ----
const indexHtml = fs.readFileSync(INDEX, 'utf8');
const appSrc = fs.readFileSync(APP, 'utf8');
const swSrc = fs.readFileSync(SW, 'utf8');

const refs = new Map(); // rel -> current version string (with ?v…)
for (const m of indexHtml.matchAll(REF)) refs.set(m[2], m[0].slice(m[1].length)); // '?v…'
const wref = appSrc.match(WORKER_REF);
if (wref) refs.set('js/' + wref[2], wref[3] || '');
if (!refs.has('js/worker.js')) fail("app.js must reference the Worker as new Worker('js/worker.js?v…', …)");
if (!WORKER_ASSET_RE.test(swSrc)) {
  fail("sw.js lost its WORKER_ASSET line — expected `const WORKER_ASSET = 'js/worker.js…';` (the SW precaches the versioned worker from it)");
}
if (!CACHE_RE.test(swSrc)) {
  fail("sw.js lost its CACHE line — expected `const CACHE = 'beadify-…';` (without it the rewrite is a silent no-op and --check stays red forever)");
}

if (!RELEASE_RE.test(swSrc)) fail('sw.js lost its generated offline-release block');
// Worker startup has both a generated digest manifest and a deliberate
// unversioned BASE_ASSETS list. Catch an omitted flat app module before
// publishing new fingerprints, not in a later full matrix or offline use.
const baseDecl=swSrc.match(/const BASE_ASSETS\s*=\s*\[([\s\S]*?)\];/);
if(!baseDecl)fail('sw.js lost its BASE_ASSETS list');
const baseIncludes=new Set([...baseDecl[1].matchAll(/'(\.\/[^']+)'/g)].map(m=>m[1]));
for(const f of fs.readdirSync(path.join(PUB,'js'))){
  if(f.endsWith('.js')&&f!=='worker.js'&&!baseIncludes.has('./js/'+f)){
    fail('sw.js BASE_ASSETS missing ./js/'+f+'; add its bare offline cache URL');
  }
}
for(const entry of baseIncludes){
  if(entry.startsWith('./js/')&&!fs.existsSync(path.join(PUB,entry)))fail('sw.js BASE_ASSETS has a stale entry '+entry);
}


// ---- compute target versions ----
const target = new Map();
for (const rel of refs.keys()) {
  const file = path.join(PUB, rel);
  if (!fs.existsSync(file)) fail(`index.html/app.js reference js asset "${rel}" that does not exist on disk`);
  target.set(rel, '?v=' + contentHash(rel));
}

// ---- sw CACHE: hash the ENTIRE frontend graph (every js under public/js +
// css under public/css, recursively), so any module content change rolls the
// whole cache. With ESM, most modules are reached via static imports, not
// shell refs — hashing only the refs would leave the cache name stale after
// a lib edit.
function listGraphFiles(absDir, exts) {
  const out = [];
  for (const e of fs.readdirSync(absDir, { withFileTypes: true })) {
    if (e.isDirectory()) for (const f of listGraphFiles(path.join(absDir, e.name), exts)) out.push(e.name + '/' + f);
    else if (exts.some(x => e.name.endsWith(x))) out.push(e.name);
  }
  return out;
}
const graphFiles = [];
for (const dir of ['js', 'css']) {
  for (const f of listGraphFiles(path.join(PUB, dir), ['.js', '.css']).sort()) graphFiles.push(`${dir}/${f}`);
}
// A policy-only change must also write into a new cache; ignore both
// generated literals to keep reruns idempotent.
const generatedPolicy=swSrc
  .replace(RELEASE_RE,'/* generated release manifests */')
  .replace(CACHE_RE,"const CACHE = 'normalized';")
  .replace(WORKER_ASSET_RE,"const WORKER_ASSET = 'js/worker.js';");
const cacheName = 'beadify-' + hash8(graphFiles.map(r => r + ':' + contentHash(r)).join('\n')+'\n'+generatedPolicy);

// ---- modulepreload block (cold start): the shell loads ONE module entry;
// every other module is only discoverable by fetching+parsing its importer,
// so a first visit pays a 3+-deep waterfall of sequential RTTs before the app
// can run. We emit one <link rel="modulepreload"> per module of the entry's
// static import graph so the browser warms fetch+compile of the whole graph
// in parallel with the entry itself. HREFS STAY BARE (no ?v=): they must
// match the URLs the import specifiers resolve to, or every module would be
// fetched twice. BFS order = the entry's direct imports preload first.
const IMPORT = /(?:\bfrom\s*|\bimport\s*)(['"])(\.[^'"]+\.js)\1/g;
// IMPORT 扫描前必须先剥注释：纯文本 matchAll 会把注释里的 import 也当真
// （`// import './x.js'`、块注释、JSDOC 行都命中——一个被注释掉的依赖就能让
// 整个 bump 假红）。迷你扫描器逐字符走：丢弃 // 与 /* */；字符串/模板/正则
// 字面量整段保留（import 说明符本身就在字符串里，而正则里的 \/、字符串里的
// // 都不得误判为注释）；正则 vs 除号用「前一有效字符 + return/typeof 等
// 关键字例外」判别。这不是完整 JS 解析器：模板串内插值里的注释、字符串
// 内容里的 import 形态仍是盲区（远比注释罕见，接受）。
function stripComments(src) {
  let out = '';
  let i = 0;
  const n = src.length;
  let prev = ''; // 最近一个写入 out 的非空白字符（判别 / 是正则起点还是除号）
  const REGEX_PREV = new Set(['', '(', ',', '=', ':', '[', '!', '&', '|', '?', '{', '}', ';', '<', '>', '+', '-', '*', '%', '~', '^', '\n']);
  const KW = /(?:\b(?:return|typeof|instanceof|in|of|case|delete|void|new|do|else|throw|yield|await))[ \t]*$/;
  while (i < n) {
    const c = src[i], d = src[i + 1];
    if (c === '/' && d === '/') {
      while (i < n && src[i] !== '\n') i++; // 行注释丢弃（换行保留给 else 写出）
    } else if (c === '/' && d === '*') {
      i += 2;
      while (i + 1 < n && !(src[i] === '*' && src[i + 1] === '/')) i++;
      i = Math.min(n, i + 2); // 未闭合到 EOF 的防御：越过 */ 或止于末尾
      out += ' '; prev = ' '; // 块注释塌缩成空白，避免前后 token 粘连
    } else if (c === '"' || c === "'" || c === '`') {
      const q = c;
      let lit = q;
      i++;
      while (i < n) {
        if (src[i] === '\\') { lit += src.slice(i, i + 2); i += 2; continue; }
        if (src[i] === q) { lit += q; i++; break; }
        if (src[i] === '\n' && q !== '`') break; // 未闭合防御：非模板串不跨行
        lit += src[i++];
      }
      out += lit;
      prev = q;
    } else if (c === '/' && (REGEX_PREV.has(prev) || KW.test(out.slice(-16)))) {
      // 正则字面量：整段保留到字符类外未转义的闭合 /（内含的 // 与 /* 不再误判）
      let lit = c;
      i++;
      let cls = false;
      while (i < n) {
        if (src[i] === '\\') { lit += src.slice(i, i + 2); i += 2; continue; }
        if (src[i] === '\n') break; // 未闭合防御：正则不跨行
        if (!cls && src[i] === '/') { lit += '/'; i++; break; }
        if (src[i] === '[') cls = true;
        else if (src[i] === ']') cls = false;
        lit += src[i++];
      }
      while (i < n && /[dgimsuvy]/.test(src[i])) lit += src[i++]; // flags
      out += lit;
      prev = '/';
    } else {
      out += c;
      if (c !== ' ' && c !== '\t' && c !== '\r') prev = c;
      i++;
    }
  }
  return out;
}
function importGraph(entry) {
  const seen = new Set([entry]);
  const order = [];
  const queue = [entry];
  while (queue.length) {
    const cur = queue.shift();
    for (const m of stripComments(fs.readFileSync(path.join(PUB, 'js', cur), 'utf8')).matchAll(IMPORT)) {
      // resolve relative to the IMPORTER (nested dirs), not flattened to a
      // basename — same-name modules in different dirs used to merge silently
      const rel = path.posix.normalize(path.posix.join(path.posix.dirname(cur), m[2]));
      if (rel.startsWith('..')) fail(`js/${cur} imports "${m[2]}" which escapes public/js — unsupported`);
      if (seen.has(rel)) continue;
      seen.add(rel);
      if (!fs.existsSync(path.join(PUB, 'js', rel))) {
        fail(`js/${cur} imports "${m[2]}" (resolves to public/js/${rel}) but that file does not exist — fix the specifier or add the module`);
      }
      order.push('js/' + rel);
      queue.push(rel);
    }
  }
  return order;
}
const PRELOAD_RE = /<!--modulepreload-start-->[\s\S]*?<!--modulepreload-end-->/;
function preloadBlock() {
  // the ENTRY is not hinted: its <script type="module"> tag sits in <head>,
  // which discovers the fetch at head-parse time already — a versioned hint
  // would be redundant and could double-fetch on version skew
  const lines = importGraph('app.js').map(rel => `  <link rel="modulepreload" href="${rel}">`);
  return ['<!--modulepreload-start-->', ...lines, '  <!--modulepreload-end-->'].join('\n');
}
if (!PRELOAD_RE.test(indexHtml)) fail('index.html is missing the <!--modulepreload-start-->…<!--modulepreload-end--> block');
const wantPreload = preloadBlock();
const curPreload = (indexHtml.match(PRELOAD_RE) || [''])[0];

// ---- build the rewritten outputs ----
const newIndex = indexHtml
  .replace(REF, (whole, prefix, rel) => prefix + target.get(rel))
  .replace(PRELOAD_RE, () => wantPreload);
const newApp = appSrc.replace(WORKER_REF, (whole, p1, p2) => `new Worker('js/${p2}${target.get('js/' + p2)}'`);
const workerAssetWant = `const WORKER_ASSET = 'js/worker.js${target.get('js/worker.js')}';`;
// The on-wire digest includes the actual rewritten Worker URL, unlike the
// app entry's existing normalized cache-busting URL. Nothing from this
// generated block is fed back into the policy hash.
const releaseDigests = Object.fromEntries(graphFiles.map(rel => [rel, sha256(rel==='js/app.js'?Buffer.from(newApp):fs.readFileSync(path.join(PUB,rel)))]));
const releaseRequired = [...new Set(['./index.html','./js/app.js',...importGraph('app.js').map(p=>'./'+p),
  ...[...newIndex.matchAll(REF)].map(m=>m[2]+target.get(m[2]))])].sort();
// This worker stays off the startup preload path but is an all-or-nothing
// release capability. Follow its real static imports rather than maintaining
// an independent hand-written list that can silently lose a dependency.
const bootFiles=new Set(releaseRequired);
function archiveClosure(decl,name){
  const entry=swSrc.match(decl)?.[1];
  if(!entry||!baseIncludes.has(entry))fail('sw.js needs a cached '+name+'_ARCHIVE_ENTRY');
  const files=[...new Set([entry,...importGraph(entry.slice('./js/'.length)).map(p=>'./'+p)])]
    .filter(u=>!bootFiles.has(u)).sort();
  if(files.some(u=>!baseIncludes.has(u)))fail(name.toLowerCase()+' archive closure has an uncached module');
  return files;
}
const releaseAdvisor=archiveClosure(ADVISOR_ARCHIVE_RE,'ADVISOR');
const releaseContour=archiveClosure(CONTOUR_ARCHIVE_RE,'CONTOUR');
const releaseBlock = ['/*offline-release-start*/', 'const RELEASE_ASSETS = '+JSON.stringify(releaseDigests,null,2)+';',
  'const RELEASE_SHELL = '+JSON.stringify(releaseRequired)+';',
  'const RELEASE_ADVISOR = '+JSON.stringify(releaseAdvisor)+';',
  'const RELEASE_CONTOUR = '+JSON.stringify(releaseContour)+';', '/*offline-release-end*/'].join('\n');
const newSw = swSrc.replace(CACHE_RE, `const CACHE = '${cacheName}';`).replace(WORKER_ASSET_RE, workerAssetWant)
  .replace(RELEASE_RE, () => releaseBlock);

// ---- diff report ----
const changes = [];
for (const [rel, cur] of refs) {
  const want = target.get(rel);
  if (cur !== want) changes.push(`  ${rel}  ${cur || '(none)'}  ->  ${want}`);
}
const swCur = swSrc.match(CACHE_RE)[0];
const swWant = `const CACHE = '${cacheName}';`;
if (swCur !== swWant) changes.push(`  sw.js CACHE  ->  ${cacheName}`);
const workerAssetCur = swSrc.match(WORKER_ASSET_RE)[0];
if (workerAssetCur !== workerAssetWant) changes.push(`  sw.js WORKER_ASSET  ->  ${workerAssetWant}`);
if (swSrc.match(RELEASE_RE)[0] !== releaseBlock) changes.push('  sw.js release digest/required-shell manifest');
if (curPreload !== wantPreload) changes.push(`  index.html modulepreload block  ->  ${(wantPreload.match(/<link rel="modulepreload"/g) || []).length} modules`);

if (CHECK) {
  if (changes.length) {
    console.error('stale versions (run `npm run version:bump`):\n' + changes.join('\n'));
    process.exit(1);
  }
  console.log(`versions current: ${refs.size} shell refs hashed, ${graphFiles.length} files in graph, cache ${cacheName}`);
  process.exit(0);
}

// ---- commit: tmp file + rename per output (a crash mid-run can no longer
// leave a half-new shell), INDEX -> APP -> SW in one pass. tmp name carries
// the pid: a FIXED '.tmp-bump' meant two concurrent runs (two checkouts on
// one machine, a stray editor hook) fought over one scratch file. A FAILED
// write/rename deletes its own tmp on the way out (rename can fail with the
// target held open or read-only — that used to strand .tmp-bump-<pid>
// garbage next to the asset). There is still no fsync before the rename —
// a power cut can lose the very last write — but that degrades to 'stale
// versions, re-run the tool', never a mixed shell. ----
function commit(file, data) {
  const tmp = file + '.tmp-bump-' + process.pid;
  try {
    fs.writeFileSync(tmp, data);
    fs.renameSync(tmp, file);
  } catch (e) {
    try { fs.unlinkSync(tmp); } catch { /* 已不存在 */ }
    throw e; // 顶层未捕获 → 非零退出，--check/流水线可见
  }
}
commit(INDEX, newIndex);
commit(APP, newApp);
commit(SW, newSw);
console.log(changes.length ? changes.join('\n') : `all ${refs.size} versions current, graph ${graphFiles.length} files (cache ${cacheName})`);
