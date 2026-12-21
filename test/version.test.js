'use strict';
/* Version-freshness gate: every ?v= version in index.html/app.js and the sw.js
   CACHE name must equal the content hash of its asset. A manual version bump
   mistake (the class of bug that once shipped a crashing app) fails npm test
   until `npm run version:bump` is run.
   All numeric expectations (graph size, preload count) are DERIVED from the
   import graph on disk — never pinned — so adding a module (e.g.
   public/js/cardpaint.js) and re-running bump never breaks this file. */
const assert = require('node:assert');
const { spawnSync } = require('node:child_process');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const crypto = require('node:crypto');

const root = path.join(__dirname, '..');
const PUB = path.join(root, 'public');
const TOOL = path.join(root, 'tools', 'bump-version.js');
const sha256 = b => crypto.createHash('sha256').update(b).digest('hex');
const hash8 = b => sha256(b).slice(0, 8);

// timeout: spawnSync freezes this process's event loop, so run.js's suite
// watchdog (a setTimeout) can never rescue a hung child — this must self-time
const spawnTool = (args) => spawnSync(process.execPath, [TOOL, ...args], { encoding: 'utf8', timeout: 30000 });

// ---- gate: the real tree must be exactly bump-fresh ----
const check = spawnTool(['--check']);
if (check.status !== 0) {
  console.error(check.stdout || check.stderr);
  throw new Error('stale versions — run `npm run version:bump` and commit the result');
}

// ---- mirrors of bump-version.js's derivations (single source: the tool) ----
// P3 注记（文档化取舍）：bump-version.js 是顶层脚本、无法 require 导出这些
// 推导，测试里只能独立重算（双源镜像）——取舍在于任一侧推导漂移都会在此
// 红，作为逼同步的漂移警报。已知且接受的镜像差：本镜像的 importGraph 不含
// 工具的 stripComments 扫描器（工具先剥注释再扫 import，见其「IMPORT 扫描
// 前必须先剥注释」段）——真实树一旦出现注释形态的 import，镜像会算出工具
// 不认的幻影模块而变红；工具侧「注释不进图」的行为由下方临时目录用例直接
// 覆盖，红了先同步本镜像再查树。
const WORKER_REF = /(new Worker\('js\/(worker\.js))(\?v=?[A-Za-z0-9]+)?'/;
function contentHash(rel) {
  let buf = fs.readFileSync(path.join(PUB, rel));
  if (rel === 'js/app.js') {
    buf = Buffer.from(buf.toString('utf8').replace(WORKER_REF, "new Worker('js/$2'"));
  }
  return hash8(buf);
}
const IMPORT = /(?:\bfrom\s*|\bimport\s*)(['"])(\.[^'"]+\.js)\1/g;
// importer-relative resolution (nested dirs), exactly like the tool
function importGraph(entry) {
  const seen = new Set([entry]);
  const order = [];
  const queue = [entry];
  while (queue.length) {
    const cur = queue.shift();
    const src = fs.readFileSync(path.join(PUB, 'js', cur), 'utf8');
    for (const m of src.matchAll(IMPORT)) {
      const rel = path.posix.normalize(path.posix.join(path.posix.dirname(cur), m[2]));
      if (seen.has(rel)) continue;
      seen.add(rel);
      assert.ok(fs.existsSync(path.join(PUB, 'js', rel)), `graph module js/${rel} (imported by js/${cur}) exists on disk`);
      order.push('js/' + rel);
      queue.push(rel);
    }
  }
  return order;
}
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
  for (const f of listGraphFiles(path.join(PUB, dir), ['.js', '.css']).sort()) graphFiles.push(dir + '/' + f);
}

// ---- version format invariants: hash form only (no legacy ?v26 left behind) ----
const html = fs.readFileSync(path.join(PUB, 'index.html'), 'utf8');
const bad = [...html.matchAll(/(?:src|href)="(?:js|css)\/[^"?]+\.(?:js|css)(\?v[^"]*)"/g)]
  .map(m => m[1]).filter(v => !/^\?v=[a-f0-9]{8}$/.test(v));
assert.deepStrictEqual(bad, [], 'all shell asset versions must be ?v=<8-hex content hash>');

// ---- CACHE covers every frontend asset plus the worker policy; its two
// generated literals are excluded from the policy bytes to avoid recursion.
const sw = fs.readFileSync(path.join(PUB, 'sw.js'), 'utf8');
const cacheMatch = sw.match(/const CACHE = '(beadify-[a-f0-9]{8})';/);
assert.ok(cacheMatch, 'sw.js CACHE is content-hashed');
assert.ok(graphFiles.length >= 10, 'graph scan finds the real graph (got ' + graphFiles.length + ')');
const manifest = sw.match(/\/\*offline-release-start\*\/[\s\S]*?\/\*offline-release-end\*\//);
assert.ok(manifest,'offline release manifest block is present');
const policy = sw.replace(manifest[0],'/* generated release manifests */').replace(cacheMatch[0], "const CACHE = 'normalized';")
  .replace(/const WORKER_ASSET = 'js\/worker\.js\?v=[a-f0-9]{8}';/, "const WORKER_ASSET = 'js/worker.js';");
const wantCache = 'beadify-' + hash8([...graphFiles.map(r => r + ':' + contentHash(r)), policy].join('\n'));
assert.strictEqual(cacheMatch[1], wantCache, 'sw.js CACHE covers all ' + graphFiles.length + ' graph assets and the generated-literal-neutral policy');

// ---- cold-start contract: the modulepreload block IS the entry's import
// graph (same order, bare hrefs) — expected list derived, count never pinned ----
const preloads = [...html.matchAll(/<link rel="modulepreload" href="([^"]+)"/g)].map(m => m[1]);
assert.deepStrictEqual(preloads, importGraph('app.js'), 'modulepreload block equals the entry import graph in BFS order');
for (const href of preloads) {
  assert.ok(fs.existsSync(path.join(PUB, href.split('?')[0])), `modulepreload href ${href} resolves to a file`);
  // every hint must stay BARE (no ?v=): hints have to match the URLs the static
  // imports resolve to — a versioned one (including the entry's own) would
  // double-fetch that module on cold start. The entry needs no hint: its
  // <script type="module"> tag lives in <head>, discovered at head-parse time.
  assert.ok(!href.includes('?'), `modulepreload href ${href} must stay unversioned (import-graph URLs are bare)`);
}

// Full on-wire byte digests (app.js includes the emitted worker URL) and the
// allowed shell references are generated from the real files, not pinned data.
const shipped=JSON.parse(manifest[0].match(/const RELEASE_ASSETS = (\{[\s\S]*?\});/)[1]);
assert.deepStrictEqual(Object.keys(shipped),graphFiles);
for(const rel of graphFiles)assert.equal(shipped[rel],sha256(fs.readFileSync(path.join(PUB,rel))),rel+' digest covers actual deployed bytes');
const expectedShell=['./index.html','./js/app.js',...preloads.map(p=>'./'+p),
  ...[...html.matchAll(/(?:src|href)="((?:js|css)\/[^"?]+\.(?:js|css)\?v=[a-f0-9]+)"/g)].map(m=>m[1])].sort();
assert.deepStrictEqual(JSON.parse(manifest[0].match(/const RELEASE_SHELL = (\[[^\n]+\]);/)[1]),expectedShell);
const advisorFiles=JSON.parse(manifest[0].match(/const RELEASE_ADVISOR = (\[[^\n]+\]);/)[1]);
const advisorWorker='advisor-sample-worker.js';
const expectedAdvisor=['js/'+advisorWorker,...importGraph(advisorWorker)].map(n=>'./'+n).filter(n=>!expectedShell.includes(n)).sort();
assert.deepStrictEqual(advisorFiles,expectedAdvisor);
assert.ok(advisorFiles.includes('./js/'+advisorWorker)&&advisorFiles.includes('./js/opaque-multigrid-area.js'),
  'the real deferred graph is required only at offline install, not downloaded by the empty studio');
const contourFiles=JSON.parse(manifest[0].match(/const RELEASE_CONTOUR = (\[[^\n]+\]);/)[1]);
const contourWorker='contour-stencil-worker.js';
const expectedContour=['js/'+contourWorker,...importGraph(contourWorker)].map(n=>'./'+n).filter(n=>!expectedShell.includes(n)).sort();
assert.deepStrictEqual(contourFiles,expectedContour);
assert.deepStrictEqual(contourFiles,['./js/contour-stencil-search.js','./js/contour-stencil-worker.js']);
assert.match(sw,/const requiredFiles=[^\n]+\.\.\.RELEASE_CONTOUR/,'a missing solver prevents an incomplete offline deployment');
for(const path of [...advisorFiles,...contourFiles])assert.ok(Object.hasOwn(shipped,path.slice(2)),'always verify '+path+' exact on-wire bytes');


// ---- WORKER_ASSET consistency: sw.js's literal, app.js's Worker ref and the
// worker.js bytes on disk must all agree on ONE version ----
{
  const wa = sw.match(/const WORKER_ASSET = 'js\/worker\.js(\?v=[A-Za-z0-9]+)?';/);
  assert.ok(wa, "sw.js declares the WORKER_ASSET literal (const WORKER_ASSET = 'js/worker.js…';)");
  const disk = '?v=' + hash8(fs.readFileSync(path.join(PUB, 'js', 'worker.js')));
  assert.strictEqual(wa[1], disk, 'WORKER_ASSET version equals the worker.js content hash');
  const appSrc = fs.readFileSync(path.join(PUB, 'js', 'app.js'), 'utf8');
  const wref = appSrc.match(WORKER_REF);
  assert.ok(wref, "app.js references new Worker('js/worker.js?v…')");
  assert.strictEqual(wref[3], disk, 'app.js Worker ref carries the same version as WORKER_ASSET');
}

// ---- bump behaviour on a TEMP COPY (write mode never touches the real public/) ----
{
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'beadify-version-'));
  const tpub = path.join(tmp, 'public');
  try {
    fs.cpSync(PUB, tpub, { recursive: true });
    // the SW ships the WORKER_ASSET literal; mid-flight trees may not have it
    // yet — inject the canonical unversioned form so the copy models the
    // shipped shape bump-version is contracted to rewrite
    let tsw = fs.readFileSync(path.join(tpub, 'sw.js'), 'utf8');
    if (!/const WORKER_ASSET = /.test(tsw)) {
      tsw = tsw.replace(/(const CACHE = 'beadify-[a-z0-9]+';)/, "$1\nconst WORKER_ASSET = 'js/worker.js';");
      fs.writeFileSync(path.join(tpub, 'sw.js'), tsw);
    }

    // stale copy (cache/refs lag) -> write mode converges, then --check is green
    const w = spawnTool(['--public', tpub]);
    assert.strictEqual(w.status, 0, 'bump write on temp copy exits 0\n' + w.stderr);
    const c = spawnTool(['--public', tpub, '--check']);
    assert.strictEqual(c.status, 0, 'post-bump --check green on temp copy\n' + c.stderr + c.stdout);

    // WORKER_ASSET came out versioned and agrees with app.js's Worker ref
    const sw2 = fs.readFileSync(path.join(tpub, 'sw.js'), 'utf8');
    const wa2 = sw2.match(/const WORKER_ASSET = 'js\/worker\.js(\?v=[a-f0-9]{8})';/);
    const disk2 = '?v=' + hash8(fs.readFileSync(path.join(tpub, 'js', 'worker.js')));
    const app2 = fs.readFileSync(path.join(tpub, 'js', 'app.js'), 'utf8');
    const wr2 = app2.match(WORKER_REF);
    assert.ok(wa2, 'WORKER_ASSET rewritten with ?v=<8-hex>');
    assert.strictEqual(wa2[1], disk2, 'WORKER_ASSET ?v= equals worker.js content hash');
    assert.strictEqual(wr2 && wr2[3], wa2[1], 'app.js Worker ref and WORKER_ASSET share one hash');

    // A SW-only release must get a distinct cache and immediately converge.
    fs.appendFileSync(path.join(tpub, 'sw.js'), '\n/* offline policy change */\n');
    assert.strictEqual(spawnTool(['--public', tpub, '--check']).status, 1, 'policy-only drift rolls the offline cache');
    assert.strictEqual(spawnTool(['--public', tpub]).status, 0, 'policy-only release rewrites its cache label');
    const policyEdit = fs.readFileSync(path.join(tpub, 'sw.js'), 'utf8');
    assert.notStrictEqual(policyEdit.match(/const CACHE = '([^']+)'/)[1], sw2.match(/const CACHE = '([^']+)'/)[1], 'policy-only release allocates its own cache');
    assert.strictEqual(spawnTool(['--public', tpub, '--check']).status, 0, 'policy release is idempotent');

    // content drift -> --check goes red again (gate semantics intact)
    const goodSw = fs.readFileSync(path.join(tpub, 'sw.js'), 'utf8'); // pristine bumped shape
    fs.appendFileSync(path.join(tpub, 'css', 'style.css'), '\n/* drift */');
    const drift = spawnTool(['--public', tpub, '--check']);
    assert.strictEqual(drift.status, 1, 'post-edit --check exits 1');
    assert.match(drift.stderr, /stale/);

    // The separate compatibility list is checked BEFORE new hashes are
    // written. Actual installer fixtures still use both manifests.
    const missingEntry=goodSw.replace(/^[ \t]*'\.\/js\/exact-pixel-grid\.js',\n/m,'');
    assert.notStrictEqual(missingEntry,goodSw,'remove the actual module entry');
    fs.writeFileSync(path.join(tpub,'sw.js'),missingEntry);
    const savedHtml=fs.readFileSync(path.join(tpub,'index.html'));
    const missing=spawnTool(['--public',tpub]);
    assert.strictEqual(missing.status,1,'write mode refuses a half-declared local module');
    assert.match(missing.stderr,/BASE_ASSETS missing \.\/js\/exact-pixel-grid\.js/);
    assert.deepStrictEqual(fs.readFileSync(path.join(tpub,'index.html')),savedHtml,'a bad declaration never rewrites the shell');
    assert.strictEqual(fs.readFileSync(path.join(tpub,'sw.js'),'utf8'),missingEntry,'a bad declaration never rewrites the cache stamp');

    // shape loss: sw.js without the WORKER_ASSET line is a hard fail (contract)
    fs.writeFileSync(path.join(tpub, 'sw.js'), goodSw.replace(/const WORKER_ASSET = '[^']+';\n?/, ''));
    const noWa = spawnTool(['--public', tpub, '--check']);
    assert.strictEqual(noWa.status, 1, 'missing WORKER_ASSET line fails');
    assert.match(noWa.stderr, /WORKER_ASSET/);

    // shape loss: sw.js without the CACHE line is a hard fail (P2-10)
    fs.writeFileSync(path.join(tpub, 'sw.js'), goodSw.replace(/const CACHE = 'beadify-[a-z0-9]+';\n?/, ''));
    const noCache = spawnTool(['--public', tpub, '--check']);
    assert.strictEqual(noCache.status, 1, 'missing CACHE line fails');
    assert.match(noCache.stderr, /CACHE/);

    // nested-import resolution (P2-9): a module in js/sub/ importing its own
    // neighbour resolves NESTED (old basename flattening looked in js/ only)
    const nested = path.join(tmp, 'nested');
    fs.cpSync(PUB, nested, { recursive: true });
    let nsw = fs.readFileSync(path.join(nested, 'sw.js'), 'utf8');
    if (!/const WORKER_ASSET = /.test(nsw)) {
      nsw = nsw.replace(/(const CACHE = 'beadify-[a-z0-9]+';)/, "$1\nconst WORKER_ASSET = 'js/worker.js';");
      fs.writeFileSync(path.join(nested, 'sw.js'), nsw);
    }
    fs.mkdirSync(path.join(nested, 'js', 'sub'), { recursive: true });
    fs.writeFileSync(path.join(nested, 'js', 'sub', 'local-const.js'), 'export const X = 1;\n');
    // 注释形态的 import 不得进入图（P3：IMPORT 曾是纯文本扫描，注释里的
    // import 被当真——一个被注释掉的依赖就能让整个 bump 假红/挂上幻影预载）
    fs.writeFileSync(path.join(nested, 'js', 'sub', 'helper.js'),
      "/* import './ghost-block.js' */\n"
      + "// import './ghost-line.js';\n"
      + "import { X } from './local-const.js';\n"
      + "export const Y = X + 1;\n");
    fs.appendFileSync(path.join(nested, 'js', 'app.js'), "import './sub/helper.js';\n");
    const nb = spawnTool(['--public', nested]);
    assert.strictEqual(nb.status, 0, 'nested import graph bumps cleanly (commented imports ignored)\n' + nb.stderr);
    const nhtml = fs.readFileSync(path.join(nested, 'index.html'), 'utf8');
    assert.ok(nhtml.includes('href="js/sub/helper.js"') && nhtml.includes('href="js/sub/local-const.js"'),
      'preload block lists the nested modules by their real paths');
    assert.ok(!/ghost/.test((nhtml.match(/<!--modulepreload-start-->[\s\S]*?<!--modulepreload-end-->/) || [''])[0]),
      'commented-out imports stay out of the modulepreload graph');

    // nested MISresolution is caught with a named error, not a raw ENOENT and
    // not a silent basename fallback to js/colormath.js
    const bad = path.join(nested, 'js', 'sub', 'helper.js');
    fs.writeFileSync(bad, "import { C } from './colormath.js';\nexport const Y = 1;\n");
    const bb = spawnTool(['--public', nested]);
    assert.strictEqual(bb.status, 1, 'dangling nested specifier fails the bump');
    assert.match(bb.stderr, /resolves to public\/js\/sub\/colormath\.js/);
    assert.match(bb.stderr, /does not exist/);
    fs.rmSync(nested, { recursive: true, force: true });

    // commit 失败路径的自清（P3：write/rename 失败曾把 .tmp-bump-<pid> 垃圾
    // 遗留在资产旁边）。打桩 renameSync 使首个 tmp 提交即失败——工具必须
    // 非零退出、且不留任何 tmp 残留（打桩通过临时 wrapper 脚本注入，绝不
    // 碰真实 public/）
    const failPub = path.join(tmp, 'fail-rename');
    fs.cpSync(PUB, failPub, { recursive: true });
    const wrap = path.join(tmp, 'fail-rename-wrapper.js');
    fs.writeFileSync(wrap, [
      "const fs = require('node:fs');",
      "const orig = fs.renameSync;",
      "fs.renameSync = function (from, to) {",
      "  if (/\\.tmp-bump-/.test(from)) throw new Error('mock rename failure');",
      "  return orig(from, to);",
      "};",
      `require(${JSON.stringify(TOOL)});`,
    ].join('\n'));
    const fr = spawnSync(process.execPath, [wrap, '--public', failPub], { encoding: 'utf8', timeout: 30000 });
    assert.notStrictEqual(fr.status, 0, 'a rename failure must exit non-zero');
    assert.match(fr.stderr, /mock rename failure/, 'the underlying error surfaces');
    const residue = [];
    (function walk(d) {
      for (const e of fs.readdirSync(d, { withFileTypes: true })) {
        if (e.isDirectory()) walk(path.join(d, e.name));
        else if (/\.tmp-bump-/.test(e.name)) residue.push(e.name);
      }
    })(failPub);
    assert.deepStrictEqual(residue, [], 'the failed commit cleans its own tmp file');
    fs.rmSync(failPub, { recursive: true, force: true });
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

console.log('   versions content-hashed (graph ' + graphFiles.length + ' files, preloads ' + preloads.length
  + ') + cache/WORKER_ASSET self-consistency + temp-copy bump paths');

// ---- 同族工具的落盘卫生与有限重试（P3：fetch-fonts / gen-icons）----
// fetch-fonts 可 require 导出 main({fetchImpl,...})，直接注入假 fetch；gen-icons
// 是顶层脚本，用子进程驱动 --out 临时目录。全部动作都落在 os.tmpdir 的副本
// 里，绝不触碰仓库 public/
(async () => {
  const { main: fontsMain } = require('../tools/fetch-fonts.js');
  const GEN_ICONS = path.join(root, 'tools', 'gen-icons.js');
  const CSS_TEXT = [
    '/* latin */',
    "@font-face { font-family: 'Fraunces'; font-style: normal; font-weight: 300;",
    "  font-display: swap; src: url(https://fonts.gstatic.com/s/fraunces/one.woff2) format('woff2');",
    '  unicode-range: U+0000-00FF; }',
    '/* latin */',
    "@font-face { font-family: 'Spline Sans'; font-weight: 400; font-display: swap;",
    "  src: url(https://fonts.gstatic.com/s/spline/two.woff2) format('woff2'); }",
  ].join('\n');
  const woff = (tag) => Buffer.concat([Buffer.from('wOF2'), Buffer.from(tag.repeat(64))]);
  const woffBytes = { one: woff('a'), two: woff('b') };
  const noTmp = (dir) => {
    const bad = [];
    (function walk(d) {
      for (const e of fs.readdirSync(d, { withFileTypes: true })) {
        if (e.isDirectory()) walk(path.join(d, e.name));
        else if (/\.tmp(-\d+)?$/.test(e.name)) bad.push(e.name);
      }
    })(dir);
    return bad;
  };

  // A) 有限重试 + 启动清扫 + 成功落盘：css2 一次 503 后恢复、字体一 500×2
  //    后恢复、字体二一次成功；开跑前种下的崩溃残留 tmp 必须被清扫收走
  {
    const tmpA = fs.mkdtempSync(path.join(os.tmpdir(), 'beadify-fonts-a-'));
    try {
      fs.mkdirSync(path.join(tmpA, 'public', 'fonts'), { recursive: true });
      fs.mkdirSync(path.join(tmpA, 'public', 'css'), { recursive: true });
      fs.writeFileSync(path.join(tmpA, 'public', 'fonts', 'stale-a.woff2.tmp'), 'x');
      fs.writeFileSync(path.join(tmpA, 'public', 'fonts', 'stale-b.woff2.tmp-999'), 'x');
      fs.writeFileSync(path.join(tmpA, 'public', 'css', 'fonts.css.tmp-1'), 'x');
      const attempts = { css2: 0, one: 0, two: 0 };
      const flaky = async (url) => {
        const key = url.includes('css2') ? 'css2' : url.endsWith('one.woff2') ? 'one' : 'two';
        attempts[key]++;
        const status = key === 'css2' ? (attempts.css2 === 1 ? 503 : 200)
          : key === 'one' ? (attempts.one <= 2 ? 500 : 200) : 200;
        if (status !== 200) return { ok: false, status, body: { cancel: async () => {} } };
        if (key === 'css2') return { ok: true, status, text: async () => CSS_TEXT };
        return { ok: true, status, arrayBuffer: async () => woffBytes[key] };
      };
      const logs = [];
      await fontsMain({ fetchImpl: flaky, publicDir: path.join(tmpA, 'public'), retryDelayMs: 1, log: m => logs.push(m) });
      assert.deepStrictEqual(attempts, { css2: 2, one: 3, two: 1 },
        'bounded retry: css2 503×1 then ok, font1 500×2 then ok, font2 first try');
      assert.deepStrictEqual(fs.readdirSync(path.join(tmpA, 'public', 'fonts')).sort(),
        ['fraunces-latin.woff2', 'spline-sans-latin.woff2'], 'crash-residue tmps swept; both subsets committed');
      assert.deepStrictEqual(fs.readdirSync(path.join(tmpA, 'public', 'css')), ['fonts.css'], 'stale css tmp swept');
      assert.match(fs.readFileSync(path.join(tmpA, 'public', 'css', 'fonts.css'), 'utf8'),
        /url\(\/fonts\/fraunces-latin\.woff2\?v=[0-9a-f]{8}\)/, 'fonts.css carries content-addressed ?v=');
      assert.ok(logs.some(m => /swept stale/.test(m)), 'sweep is visible in the log');
    } finally {
      fs.rmSync(tmpA, { recursive: true, force: true });
    }
  }

  // B) 确定性 4xx 不重试：一次尝试即失败，且下载阶段失败不碰磁盘
  {
    const tmpB = fs.mkdtempSync(path.join(os.tmpdir(), 'beadify-fonts-b-'));
    try {
      let css2Calls = 0;
      const notFound = async () => { css2Calls++; return { ok: false, status: 404, body: { cancel: async () => {} } }; };
      await assert.rejects(
        () => fontsMain({ fetchImpl: notFound, publicDir: path.join(tmpB, 'public'), retryDelayMs: 1, log: () => {} }),
        /css2 api http 404/,
        'a 404 from css2 fails with the status'
      );
      assert.strictEqual(css2Calls, 1, '4xx is deterministic: exactly one attempt');
      assert.ok(!fs.existsSync(path.join(tmpB, 'public', 'css', 'fonts.css')), 'nothing committed on failure');
      assert.deepStrictEqual(noTmp(tmpB), [], 'no tmp residue on failure');
    } finally {
      fs.rmSync(tmpB, { recursive: true, force: true });
    }
  }

  // C) commitWrite 失败自清：rename 失败必须删掉自己的 tmp 再抛出
  {
    const tmpC = fs.mkdtempSync(path.join(os.tmpdir(), 'beadify-fonts-c-'));
    const okImpl = async (url) => url.includes('css2')
      ? { ok: true, status: 200, text: async () => CSS_TEXT }
      : { ok: true, status: 200, arrayBuffer: async () => woffBytes[url.endsWith('one.woff2') ? 'one' : 'two'] };
    const origRename = fs.renameSync;
    fs.renameSync = function (from, to) {
      if (/\.tmp-\d+$/.test(from)) throw new Error('mock rename failure (fonts)');
      return origRename(from, to);
    };
    try {
      await assert.rejects(
        () => fontsMain({ fetchImpl: okImpl, publicDir: path.join(tmpC, 'public'), retryDelayMs: 1, log: () => {} }),
        /mock rename failure \(fonts\)/,
        'a rename failure rejects main'
      );
      assert.deepStrictEqual(noTmp(tmpC), [], 'the failed commit cleaned its own tmp');
    } finally {
      fs.renameSync = origRename;
      fs.rmSync(tmpC, { recursive: true, force: true });
    }
  }

  // D) gen-icons 启动清扫：崩溃残留的 *.tmp-<pid> 收走，三件产物齐全
  const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  {
    const out = fs.mkdtempSync(path.join(os.tmpdir(), 'beadify-icons-'));
    try {
      fs.writeFileSync(path.join(out, 'icon-192.png.tmp-123'), 'stale');
      const g = spawnSync(process.execPath, [GEN_ICONS, '--out', out], { encoding: 'utf8', timeout: 60000 });
      assert.strictEqual(g.status, 0, 'gen-icons runs clean\n' + g.stderr);
      assert.deepStrictEqual(fs.readdirSync(out).sort(),
        ['icon-192.png', 'icon-512.png', 'og-default.png'], 'tmp residue swept; exactly the three products remain');
      for (const n of ['icon-192.png', 'icon-512.png', 'og-default.png']) {
        assert.ok(fs.readFileSync(path.join(out, n)).subarray(0, 8).equals(PNG_MAGIC), n + ' is a real PNG');
      }
    } finally {
      fs.rmSync(out, { recursive: true, force: true });
    }
  }

  // E) gen-icons 写失败自清：rename 失败 → 非零退出、无产物、无 tmp 残留
  {
    const out2 = fs.mkdtempSync(path.join(os.tmpdir(), 'beadify-icons-fail-'));
    const wrap = path.join(out2, 'wrap.js');
    fs.writeFileSync(wrap, [
      "const fs = require('node:fs');",
      "const orig = fs.renameSync;",
      "fs.renameSync = function (from, to) {",
      "  if (/\\.tmp-\\d+$/.test(from)) throw new Error('mock rename failure (icons)');",
      "  return orig(from, to);",
      "};",
      `require(${JSON.stringify(GEN_ICONS)});`,
    ].join('\n'));
    try {
      const gf = spawnSync(process.execPath, [wrap, '--out', out2], { encoding: 'utf8', timeout: 60000 });
      assert.notStrictEqual(gf.status, 0, 'a rename failure must exit non-zero');
      assert.deepStrictEqual(fs.readdirSync(out2), ['wrap.js'], 'neither product nor tmp residue is left');
    } finally {
      fs.rmSync(out2, { recursive: true, force: true });
    }
  }

  console.log('   fetch-fonts: retry(503/500×2→ok; 404×1 no-retry) + startup sweep + tmp self-clean; gen-icons: sweep + tmp self-clean');
})().catch(e => { console.error(e); process.exit(1); });
