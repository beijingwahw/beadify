'use strict';
/* Asset-reference integrity (ESM era): index.html loads ONE module entry;
   only the tiny standalone pre-boot intake runs before it. All other JS must
   be REACHABLE through the import graph or a declared worker. Catches the "new
   module written but never imported" class of bug (shared.js once crashed
   the app at init while npm test stayed green). Also pins the deploy-window
   safety contract: the entry and the worker URL carry ?v=, the worker is a
   module worker, and no inline SW registration sneaks back (CSP). */
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const pub = path.join(__dirname, '..', 'public');
const html = fs.readFileSync(path.join(pub, 'index.html'), 'utf8');
const jsDir = path.join(pub, 'js');
const onDisk = new Set(fs.readdirSync(jsDir).filter(f => f.endsWith('.js')));

// ---- 1. one cache-busted module entry and one deliberate pre-boot script ----
const entryRefs = [...html.matchAll(/<script[^>]*src="js\/([^"?]+\.js)(\?v=?[A-Za-z0-9]+)?"/g)];
const [early,entry]=entryRefs;
assert.deepStrictEqual(entryRefs.map(ref=>ref[1]),['intake-shell.js','app.js'],'the only HTML scripts are compact intake and the ESM workbench');
assert.ok(/\bdefer\b/.test(early[0])&&!/\b(?:type|async)=/.test(early[0]), 'pre-boot intake is classic deferred so the slow ESM graph cannot block it');
assert.ok(early[2]&&onDisk.has(early[1]),'pre-boot intake exists and is versioned');
assert.ok(/type="module"/.test(entry[0]), 'the workbench entry is type="module"');
// cold start: the entry tag must sit in <head> — module scripts are deferred
// either way, but head placement makes the preload scanner discover the fetch
// at head-parse time instead of end-of-body (no versioned hint needed)
assert.ok(html.indexOf(entry[0]) < html.indexOf('</head>'), 'the module entry <script> lives in <head> (earliest fetch discovery)');
// cache-busting is MANDATORY: bump-version and version.test only recognize
// refs that already carry ?v=, so an unversioned one would silently ship a
// stale-cache trap with every gate green
assert.ok(entry[2], 'the entry js reference carries a ?v= cache-busting query');
assert.ok(onDisk.has(entry[1]), `index.html references js/${entry[1]} but the file does not exist`);

// ---- 2. import-graph reachability: walk static imports from the entry ----
// matches `import … from './x.js'`, side-effect `import './x.js'` AND dynamic
// `import('./x.js')` — the paren form used to be missed, so a dynamically
// loaded module would read as "exists but NOT reachable" (false failure) or
// have its dependencies silently skipped (false confidence)
const IMPORT_RE=/(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s*)(['"])(\.[^'"]+\.js)\1/g;
function importsOf(file) {
  const src = fs.readFileSync(path.join(jsDir, file), 'utf8');
  const out = new Set();
  for (const m of src.matchAll(IMPORT_RE)) out.add(m[2]);
  return out;
}
// the dynamic branch really matches (guard against the alternation quietly
// regressing to static-only)
{
  const dyn = [..."const m=()=>import('./lazy.js');".matchAll(IMPORT_RE)].map(m => m[2]);
  assert.deepStrictEqual(dyn, ['./lazy.js'], 'the import graph regex recognizes dynamic import()');
}
function walk(root){
  const seen=new Set([root]),queue=[root];
  while(queue.length){
    for(const spec of importsOf(queue.shift())){
      const f=path.posix.basename(spec);
      assert.ok(onDisk.has(f), `js import "${spec}" resolves to js/${f} which does not exist (dangling imports must fail loudly)`);
      if(!seen.has(f)){seen.add(f);queue.push(f)}
    }
  }
  return seen;
}
assert.deepStrictEqual([...walk(early[1])],[early[1]],'the pre-boot script has no import graph');
assert.ok(fs.statSync(path.join(jsDir,early[1])).size<2048,'the extra pre-boot request stays smaller than 2 KiB');
const seen=walk(entry[1]),reviewWorker='silhouette-worker.js',prepWorker='photo-prep-worker.js',guardWorker='guarded-beads-worker.js',advisorWorker='advisor-sample-worker.js',paperWorker='paper-export-worker.js',contourWorker='contour-stencil-worker.js';
assert.ok(onDisk.has(reviewWorker)&&onDisk.has(prepWorker)&&onDisk.has(guardWorker)&&onDisk.has(advisorWorker)&&onDisk.has(paperWorker)&&onDisk.has(contourWorker),'optional worker entry points exist');
const reviewSeen=walk(reviewWorker),prepSeen=walk(prepWorker),guardSeen=walk(guardWorker),advisorSeen=walk(advisorWorker),paperSeen=walk(paperWorker),contourSeen=walk(contourWorker);
assert.ok(reviewSeen.has('silhouette-analysis.js'),'optional worker directly or transitively imports the geometry analysis');
assert.ok(prepSeen.has('photo-prep.js'),'photo prep worker uses the shared cap');
assert.ok(guardSeen.has('guarded-beads.js'),'the optional worker uses the shared guarded solver');
assert.ok(advisorSeen.has('photo-prep.js')&&advisorSeen.has('opaque-multigrid-area.js'),
  'advisor-only sampling uses the normal cap and guarded exact multigrid kernel');
assert.ok(paperSeen.has('pdfwriter.js')&&paperSeen.has('paper-guide-sc.js'),'large paper uses the exact shared localized renderer');
assert.ok(contourSeen.has('contour-stencil-search.js')&&!contourSeen.has(guardWorker)&&!guardSeen.has(contourWorker),
  'the contour Worker owns an isolated search graph');
assert.ok(seen.has('guarded-beads.js'),'small guarded solver code is already available for a sliced offline fallback');
assert.ok(seen.has('guarded-contours.js'),'every optional preview, including the offline fallback, shares the bounded contour check');
for(const name of [reviewWorker,prepWorker,guardWorker,advisorWorker,paperWorker,contourWorker,'contour-stencil-search.js','advisor-sample.js','opaque-multigrid-area.js','silhouette-analysis.js','fixed-palette-matte.js']){
  assert.ok(!seen.has(name),`${name} stays off the initial page module graph`);
  assert.ok(!html.includes(`rel="modulepreload" href="js/${name}"`),`${name} not advertised as a startup preload`);
}
// A8-13c: the basename folding above assumes js/ is FLAT and case-unique —
// two files differing only by case would fold into one another on
// Windows/macOS filesystems and collide in `seen` everywhere
{
  const lower = new Map();
  for (const f of onDisk) {
    const k = f.toLowerCase();
    assert.ok(!lower.has(k), `js/${f} case-collides with js/${lower.get(k)} (basename folding assumes case-unique flat names)`);
    lower.set(k, f);
  }
  assert.ok(!fs.readdirSync(jsDir, { withFileTypes: true }).some(d => d.isDirectory()),
    'js/ stays flat (basename resolution assumes no subdirectories)');
}
// The generated main worker is constructed from a versioned URL, and the
// optional review worker owns a separate lazy graph.
assert.ok(seen.has('sw-register.js'), 'sw-register.js is imported by the app graph (no inline SW registration)');
// the shared card-painter engine must be wired in through its two consumers
// (compareimage/shoppingimage) — an unwired engine file would fail the loop
// below anyway, but this names the contract explicitly
assert.ok(seen.has('cardpaint.js'), 'cardpaint.js reaches the graph via compareimage/shoppingimage static imports');
assert.ok(importsOf('compareimage.js').has('./cardpaint.js') && importsOf('shoppingimage.js').has('./cardpaint.js'),
  'both card painters import the shared engine');
for (const f of onDisk) {
  if (f === 'worker.js' || f === early[1]) continue;
  assert.ok(seen.has(f)||reviewSeen.has(f)||prepSeen.has(f)||guardSeen.has(f)||advisorSeen.has(f)||paperSeen.has(f)||contourSeen.has(f), `js/${f} exists but is NOT reachable from the page or declared optional worker`);
}

// ---- 3. the module worker: real file, versioned URL, {type:'module'} ----
const appSrc = fs.readFileSync(path.join(jsDir, 'app.js'), 'utf8');
const wm = appSrc.match(/new Worker\((['"])js\/([^'?]+\.js)(\?v=?[A-Za-z0-9]+)?\1(\s*,\s*\{[^}]*type\s*:\s*'module'[^}]*\})?\s*\)/);
assert.ok(wm, 'app.js constructs its Worker from a js/ URL');
assert.ok(onDisk.has(wm[2]), `app.js Worker URL js/${wm[2]} does not exist`);
assert.ok(wm[3], 'the Worker URL carries the ?v= cache-busting query');
assert.ok(wm[4], 'the Worker is constructed with {type:\'module\'} (module worker)');
const reviewSrc=fs.readFileSync(path.join(jsDir,'app-silhouette.js'),'utf8');
assert.match(reviewSrc,/new Worker\(new URL\('\.\/silhouette-worker\.js',import\.meta\.url\),\{type:'module'\}\)/,
  'the optional worker has a declared local module URL');
const prepSrc=fs.readFileSync(path.join(jsDir,'app-photo-prep.js'),'utf8');
assert.match(prepSrc,/new Worker\(new URL\('\.\/photo-prep-worker\.js',import\.meta\.url\),\{type:'module'\}\)/,
  'the optional photo preparation worker has a declared local module URL');
const advisorSrc=fs.readFileSync(path.join(jsDir,'app-advisor-sampling.js'),'utf8');
assert.match(advisorSrc,/new Worker\(new URL\('\.\/advisor-sample-worker\.js',import\.meta\.url\),\{type:'module'\}\)/,
  'the advisor sampling worker has a declared local module URL');

const exportSrc=fs.readFileSync(path.join(jsDir,'app-export.js'),'utf8');
assert.match(exportSrc,/new Worker\(new URL\('\.\/paper-export-worker\.js',import\.meta\.url\),\{type:'module'\}\)/,
  'large paper uses a declared local module worker URL');

const guardSrc=fs.readFileSync(path.join(jsDir,'app-guarded-beads.js'),'utf8');
assert.match(guardSrc,/new Worker\(new URL\('\.\/guarded-beads-worker\.js',import\.meta\.url\),\{type:'module'\}\)/,
  'the optional guarded worker has a declared local module URL');
assert.match(guardSrc,/new Worker\(new URL\('\.\/contour-stencil-worker\.js',import\.meta\.url\),\{type:'module'\}\)/,
  'the contour solver uses its own lazy cached worker module URL');

// ---- 4. no inline scripts AT ALL (CSP script-src 'self' blocks them — any
//      inline script is dead-on-arrival and a regression here silently kills
//      the page's JS). The old pin matched one exact historical string
//      ('<script>if('serviceWorker'…'), so any OTHER inline script could
//      resurrect freely while the pin stayed green — the real failure face is
//      simply "an inline <script> exists" ----
{
  const bare = html.replace(/<!--[\s\S]*?-->/g, ''); // comments may cite history
  assert.ok(!/<script(?![^>]*\ssrc=)[^>]*>/.test(bare),
    'zero inline <script> tags in the shell (any inline script is CSP-dead, not just the historical SW one)');
}

// ---- 5. css referenced, present and versioned ----
// ?v= is MANDATORY in the regex: the unversioned <noscript> fonts.css link
// sits EARLIER in <head> and used to shadow this match once it went relative
// (a silent first-match trap — match() never scanned on to style.css?v=…)
const cssRef = html.match(/href="css\/([^"?]+\.css)(\?v=?[A-Za-z0-9]+)"/);
assert.ok(cssRef && fs.existsSync(path.join(pub, 'css', cssRef[1])) && cssRef[2],
  'the versioned stylesheet reference (css/style.css?v=…) resolves and carries ?v=');

// ---- 6. cold-start shell contract: web fonts must NOT block first render.
//      A render-blocking stylesheet held the first visit's paint hostage to a
//      third party (for CN users: seconds of white screen). Fonts are now
//      SELF-HOSTED (css/fonts.css + fonts/*.woff2) — no fonts.googleapis.com /
//      fonts.gstatic.com may appear anywhere in the shell; the sheet loads at
//      app boot (loadWebFonts), with a <noscript> twin for JS-less visitors.
assert.ok(!html.replace(/<!--[\s\S]*?-->/g, '').includes('fonts.googleapis.com')
  && !html.includes('fonts.gstatic.com'),
  'no third-party font origins referenced in the shell (comments may cite history)');
assert.match(html, /<noscript>\s*<link href="css\/fonts\.css" rel="stylesheet">/,
  'JS-less visitors still get the font stylesheet via <noscript> (relative like every other shell asset)');
assert.ok(/loadWebFonts\(\)/.test(appSrc), 'app.js triggers deferred web-font loading at boot');
const swReg = fs.readFileSync(path.join(jsDir, 'sw-register.js'), 'utf8');
assert.match(swReg, /controllerchange/, 'sw-register applies mid-session SW takeovers (upgrade path)');
assert.match(swReg, /navigator\.serviceWorker\.controller/, 'the takeover reload is armed only when a controller existed at load (first install must not reload)');
// A8-2: takeover is ask-then-effective — sw.js waits for a SKIP_WAITING
// message; sw-register sends it only for clean sessions (deferred ones go at
// pagehide), so a controllerchange hard reload can no longer drop an unsaved
// pattern mid-session. The pins must cover the WIRING, not just identifier
// presence: dropping the hasUnsavedWork() CALL from the offer path (keeping
// the dead helper) once passed these pins green
assert.match(swReg, /SKIP_WAITING/, 'sw-register releases waiting workers via the SKIP_WAITING message channel');
assert.match(swReg, /if\s*\(\s*hasUnsavedWork\s*\(\s*\)\s*\)\s*\{\s*pendingWorker\s*=\s*w;/,
  'the offer path really gates on hasUnsavedWork(): dirty sessions park the worker in pendingWorker instead of releasing it');
assert.match(swReg, /pagehide[\s\S]{0,400}pendingWorker\s*\.\s*postMessage\s*\(\s*\{\s*type:\s*'SKIP_WAITING'\s*\}\s*\)/,
  'deferred takeovers release at pagehide (the user is leaving anyway)');

console.log(`   ${onDisk.size} js files: 1 entry + small intake + import graph (${seen.size} reachable) + worker.js via new Worker`);

// ---- 7. P3 a11y + SW precache static contracts ----
// C7: every manifest icon is precached — a first-visit-then-offline install
// must keep the Add-to-Home-Screen icon, not fall back to a screenshot tile
const swSrc = fs.readFileSync(path.join(pub, 'sw.js'), 'utf8');
assert.ok(seen.has('paper-guide-sc.js')&&!html.includes('href="js/paper-guide-sc.js"'),'the embedded print glyphs are requested only on PDF export');
assert.match(swSrc,/\.\.\.shell\.required,WORKER_ASSET,PAPER_GUIDE,PAPER_WORKER/,'the offline install requires localized print and large paper assets');
const manifest = JSON.parse(fs.readFileSync(path.join(pub, 'manifest.webmanifest'), 'utf8'));
for (const ic of manifest.icons) {
  assert.ok(swSrc.includes(`'./${ic.src}'`), `sw.js BASE_ASSETS precaches ${ic.src}`);
}
// C11: every canvas carries an accessible name (pure-pixel widgets read as
// "image" with no name otherwise; beadCanvas already led by example)
const canvases = [...html.matchAll(/<canvas\b[^>]*>/g)].map(m => m[0]);
assert.ok(canvases.length >= 4, 'canvases found in the shell');
for (const c of canvases) {
  const id = /id="([^"]+)"/.exec(c);
  assert.ok(/aria-label=/.test(c), `canvas #${id && id[1]} carries aria-label`);
}
// C8: label[for] pairs — a visible caption must name its input programmatically
const fieldLabels = [...html.matchAll(/<label class="field-label"(?: for="([^"]*)")?>([^<]*)<\/label>\s*<input[^>]*id="([^"]+)"/g)];
assert.ok(fieldLabels.length >= 1, 'field-label pattern present');
for (const m of fieldLabels) {
  assert.strictEqual(m[1], m[3], `label "${m[2].trim()}" references its input via for="${m[3]}"`);
}
// C9: free-text inputs are named (placeholder is NOT an accessible name once
// the user types; a paired <label for> counts)
const unnamed = [...html.matchAll(/<input type="(text|search)"[^>]*>/g)]
  .filter(m => {
    if (!m[0].includes('id=') || /aria-label=/.test(m[0])) return false;
    const id = /id="([^"]+)"/.exec(m[0]);
    return !new RegExp('for="' + id[1] + '"').test(html); // paired label names it
  });
assert.strictEqual(unnamed.length, 0, `every text/search input is named via aria-label or a paired label (${unnamed.map(m => m[0]).join(' ') || 'ok'})`);
// C10: ARIA tabs — both tabs control an EXISTING panel, the panel is labelled
// by a tab, and the tablist is present
for (const m of html.matchAll(/<button[^>]*role="tab"[^>]*aria-controls="([^"]+)"/g)) {
  assert.ok(new RegExp(`id="${m[1]}"`).test(html), `tab controls existing panel #${m[1]}`);
}
assert.ok(/role="tabpanel"[^>]*aria-labelledby="galTab/.test(html), 'gallery tabpanel labelled by its selected tab');
assert.ok(html.includes('galTabs'), 'tablist container present (arrow-key nav wired in app-cloud.js)');
// C12: the sync data-URL export stayed dead (every export goes through toBlob;
// the App's own async exportPng() method is unaffected)
const rendererSrc = fs.readFileSync(path.join(jsDir, 'renderer.js'), 'utf8');
assert.ok(!/exportPng\(extra,grid\)\{/.test(rendererSrc), 'sync toDataURL exportPng not resurrected');
for (const f of fs.readdirSync(jsDir)) {
  if (f === 'renderer.js') continue;
  const src = fs.readFileSync(path.join(jsDir, f), 'utf8');
  assert.ok(!/renderer\.exportPng\(/.test(src), `${f} does not call the removed sync renderer.exportPng`);
}

// ---- 8. round-8 (A8) static contracts: shell meta/markup, relative font
//      links, manifest screenshots/maskable, SW takeover channel ----
// twitter:card must match the 1200x630 og card ("summary" crops it to a
// square tile); the share-page injection (server.js) already emits
// summary_large_image — the static site-default cluster must agree
assert.ok(/<meta name="twitter:card" content="summary_large_image">/.test(html),
  'static twitter:card is summary_large_image (matches the 1200x630 og image)');
// h1: the logo's accented suffix is branding, not emphasis — <em> claimed
// stress semantics the content never had; a neutral named span carries it
assert.ok(!/<h1[^>]*>[\s\S]*?<em>/.test(html), 'no <em> inside the h1 logo (accent styling is not emphasis)');
assert.match(html, /<h1 class="logo-text">Bead<span class="logo-accent">ify<\/span><\/h1>/,
  'the logo accent rides a neutral <span class="logo-accent">');
// file input: accept="image/*" mirrors app.js loadFile (any image/* type) —
// the visible copy must mark its format list as non-exhaustive (等)
{
  const accept = /<input type="file"[^>]*accept="([^"]+)"/.exec(html);
  assert.ok(accept, 'the file input carries accept');
  assert.strictEqual(accept[1], 'image/*', 'file input accepts all image types (matches app.js loadFile)');
  const sub = /<div class="dropzone-sub">([^<]*)<\/div>/.exec(html);
  assert.ok(sub, 'dropzone copy found');
  assert.match(sub[1], /等/, 'dropzone copy marks the format list as non-exhaustive (等) — aligned with accept="image/*"');
}
// font links are RELATIVE like every other shell asset: root-absolute
// /fonts/… / /css/fonts.css chained the app to domain-root deploys while
// js/css/manifest refs all resolve relatively
assert.ok(!/["'(=]\/(?:fonts|css\/fonts)\//.test(html), 'no root-absolute font URLs left in the shell');
assert.match(swReg, /'css\/fonts\.css'/, 'loadWebFonts injects the RELATIVE font sheet');
assert.match(swSrc, /self\.addEventListener\('message'/, 'sw.js carries the SKIP_WAITING takeover channel (message listener)');
{
  // EVERY url() in the sheet must ride ../fonts/ — the failure face is a
  // root-absolute /fonts/ (or remote) URL sneaking back in and re-chaining
  // sub-path deploys to the domain root. The half-written pin below matched
  // ONE unindented `src:` line, which both missed indented faces and proved
  // only a single sample; enumerate all url() payloads and require each to
  // resolve sheet-relative (CSS urls resolve against the sheet at /css/)
  const fontsCss = fs.readFileSync(path.join(pub, 'css', 'fonts.css'), 'utf8');
  const urls = [...fontsCss.matchAll(/url\(\s*([^)\s]+)/g)].map(m => m[1]);
  assert.ok(urls.length >= 5, 'fonts.css declares its woff2 urls (got ' + urls.length + ')');
  for (const u of urls) {
    assert.ok(u.startsWith('../fonts/'),
      `fonts.css url ${u} must be sheet-relative ../fonts/ (CSS urls resolve against the sheet at /css/)`);
  }
}
// manifest screenshots: the only real wide raster asset is assets/og-default.png
// (1200x630, tools/gen-icons.js makeOgPng) — declared as the wide screenshot
// for the richer install UI. DOCUMENTED TRADEOFF, not a fabricated binary: a
// true UI-capture screenshot asset can later replace it at the same path.
// maskable: no dedicated safe-margin PNG exists — the shared 512 icon is
// maskable-SAFE BY CONSTRUCTION (gen-icons confines all content to a center
// circle of 30% radius on a full-bleed bg; the maskable safe zone is the
// central 40% radius circle), so it keeps dual purpose "any maskable".
assert.ok(manifest.icons.some(i => i.purpose === 'any maskable' && i.sizes === '512x512'),
  '512 icon keeps dual purpose (maskable-safe by construction — see the note above)');
const shots = manifest.screenshots || [];
assert.ok(shots.length >= 1, 'manifest declares screenshots');
for (const s of shots) {
  assert.ok(fs.existsSync(path.join(pub, s.src)), `screenshot ${s.src} exists on disk`);
  assert.ok(swSrc.includes(`'./${s.src}'`), `sw.js precaches screenshot ${s.src} (offline A2HS install dialog)`);
  const buf = fs.readFileSync(path.join(pub, s.src));
  const [w, h] = s.sizes.split('x').map(Number);
  assert.strictEqual(buf.readUInt32BE(16), w, `screenshot ${s.src} real width matches its declared sizes`);
  assert.strictEqual(buf.readUInt32BE(20), h, `screenshot ${s.src} real height matches its declared sizes`);
}
// style.css round-8 pins: focus rings carry no border-radius side effect,
// reduced-motion converges iteration counts, the tab-bar recipe is shared,
// and the body.asm-open rule stays wired to its JS toggler
{
  const css = fs.readFileSync(path.join(pub, 'css', 'style.css'), 'utf8');
  for (const m of css.matchAll(/^([^\n@{}]*:focus-visible)\s*\{([^}]*)\}/gm)) {
    assert.ok(!/border-radius/.test(m[2]), `focus rule \`${m[1].trim()}\` sets no border-radius (focus must not reshape corners)`);
  }
  const rm = /@media\(prefers-reduced-motion:reduce\)\{([^}]*)\}/.exec(css);
  assert.ok(rm && /animation-iteration-count:\s*1/.test(rm[1]), 'reduced-motion converges animation-iteration-count');
  assert.ok(/\.gal-tabs,\.compare-tabs\{/.test(css) && /\.gal-tab,\.ctab\{/.test(css),
    'tab-bar recipe is shared across gallery + compare (one recipe, two aliases)');
  assert.ok(!/\n\.compare-tabs\{/.test(css) && !/\n\.ctab\{/.test(css),
    'no second hand-copied tab recipe lingers');
  const appAsm = fs.readFileSync(path.join(jsDir, 'app-assembly.js'), 'utf8');
  assert.ok(/body\.asm-open\{/.test(css) && /classList\.(add|remove)\('asm-open'\)/.test(appAsm),
    'body.asm-open stays wired (CSS rule <-> app-assembly.js class toggle)');
}
