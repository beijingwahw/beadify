/* Beadify · Service Worker — offline-first static caching
   ESM era: index.html references ONE module entry; the rest of the code
   arrives as that entry's static import graph, except the pre-boot photo intake
   shell. We therefore precache the
   WHOLE graph by URL here (unversioned — the server sends no-cache for
   unversioned js/css, so install fetches are always fresh) under a CACHE
   name derived from all JS/CSS and the worker policy. The installer verifies
   their exact shipped bytes and the shell dependency set before accepting a
   release. A rolling deploy or edge cache can return HTTP 200 with the old
   module, which is not a usable update. The visible entry references and the
   primary worker are also verified and cached at their versioned URLs. */
'use strict';
const CACHE = 'beadify-c7b6621d';
const WORKER_ASSET = 'js/worker.js?v=e6d6541a'; // tools/bump-version.js rewrites this literal with the ?v= hash
// The bare 'js/worker.js' value carried between bumps is itself a requestable
// URL, so an unbumped dev install precaches the very same file — no fallback
// branch needed. Install precaches WORKER_ASSET directly (see installPrecache):
// the old flow regex-mined `new Worker('js/…')` out of app.js's SOURCE TEXT,
// which silently stopped caching the worker the moment app.js refactored the
// call shape (template strings, constants, arg reorder) — offline features
// then degraded with no error anywhere.
const PAPER_GUIDE = './js/paper-guide-sc.js'; // only fetched by export on a normal page visit
const PAPER_WORKER = './js/paper-export-worker.js'; // no main-thread preloading
// Its dependency closure is generated separately from the boot shell: offline
// installs must retain it, but ordinary photo intake must not preload it.
const ADVISOR_ARCHIVE_ENTRY = './js/advisor-sample-worker.js';
const CONTOUR_ARCHIVE_ENTRY = './js/contour-stencil-worker.js';
// One shared cache handle for the SW's whole lifetime: the fetch handler used
// to caches.open() again on every cached response; the Cache object is stable
// per name, so the open is paid once here.
let cacheP;
const currentCache=()=>cacheP??=caches.open(CACHE);
/*offline-release-start*/
const RELEASE_ASSETS = {
  "js/adaptive.js": "0a295df9169ba73bf8a319fe1387a69b3c28043d73ad0aef5d9d56a5cfe59ac7",
  "js/advisor-sample-worker.js": "09ecf7a325d72872c5aab1bf8342f927420cb39d3af1c61ef5d729dcd2c7df63",
  "js/advisor-sample.js": "ef526dec48ca69b09a4de8b589bdc86f8bbdd35815f8681486bfb4a49a57777c",
  "js/advisor-sampling-geometry.js": "1ecd9b0a0be7e4bef4a61871819ed6ec41a47612e118c23aa010f857feba6fde",
  "js/advisor.js": "3319ba0bcb390cd04c822be4206101dab68cba8b9bf74be61c7eeaef45447c47",
  "js/apex.js": "d8f2df1c47ac7fb5cb1706de68b6fdac3bf8f19f9e36fc83ad527896c6813745",
  "js/app-advisor-sampling.js": "af3455c59387d73ae445b3ba83a98ae8ed91e09cf98f11e0eb5aed6287506906",
  "js/app-assembly-supply.js": "6d65cc092fb7618c6977d731a524490630461279b4369fc05a4f8c02dcbb8ab1",
  "js/app-assembly.js": "51d83bf83fe755407db0720850590b3a7261d8a37318ab5b76345b50ee69cebd",
  "js/app-cell-edit.js": "7796414f66fe2611e8220baf6398264817858df31bf28e443fa75e460724cd86",
  "js/app-cloud.js": "4b34fb339f20d53588de5ca8421898392578ddcd0417ecd932981213479f724c",
  "js/app-cutout.js": "c449f59ad2223e16e312903f9db8ae65c1fbf8cb13bacdcb5138d18f76ba2fad",
  "js/app-editor.js": "c902608220618c577d24f235a1655eb1a976e837be785bf1c8ddd8c05545b36c",
  "js/app-export.js": "e73ec03c142b386c77f1494376abd883d0d981038602c8ac29a482f663ef1566",
  "js/app-guarded-beads.js": "2e1e1896dac22968a91accb8a8521424ec91030f64e6ccc8e42d63f5bd8c88b5",
  "js/app-photo-prep.js": "0f0af62de896b4a2ffc4ed84ae4523fdba26511ecb03f7ce0cacd48a0658c026",
  "js/app-portable.js": "c78bb7d98882696630036c0c0b917d30ff03281183f94cbe993ff4a2b943f0e3",
  "js/app-shopping.js": "5f49afd66a7b122c0186c40f29ed0359af090d2a3d28016c942c09d956764bf0",
  "js/app-silhouette.js": "d16c2cfb926d3be61117d7563a8011c20add25a4841641f808175b8f0801b7a4",
  "js/app-stock.js": "89925db4ef99eb573d1ad1583951d44ddc1d7bcd35f8bba8c6942261bcf5af20",
  "js/app.js": "e469c669da451ddc34ec1fe475ae9fda9803f715b1a4a7dadd5af7019e939244",
  "js/appearance.js": "c347dbe94dc27cff0511a4bf585dada4096bd1d57e85005a882e0ffa106fe587",
  "js/assembly-progress.js": "fbe38fc10471d40013cf40d2414f753365626d9074b954a0cc75e287a7928f8a",
  "js/assembly-supply.js": "8ae0ab5cf29ca16f883a096838fd0dc91f78a3ad279438187b35ad2461a3572a",
  "js/board-motif-reconstruction.js": "30f57afbb35aee576f0333e0f888e89590034d9cd6a7f14bc32a6d010af55ddc",
  "js/board-plan.js": "f91ebaacdb148b1a3909bdef8765d853d9e1f28a250538fdaea364dadef96766",
  "js/brands.js": "2f394d7b3f252308bf0767354e4d25cbfeee39441100ec53d8f2718a37f8b3ae",
  "js/calibrate.js": "d44d3daa06eb818ebb447de3618a15725d4bf1937a7cdc05fdc4294346c322e7",
  "js/cardpaint.js": "22ea8f63b8768f494aef560ff10ff3e9462655e85e47c9cdc32a6ab062f1c32a",
  "js/cell-edit.js": "90770070032b8b3363024432d43cf532ba77e97a4286c8803fe0876f2235f8ec",
  "js/cloud.js": "b08d30401eb0ad0c8bc6f250cf000170c3bde2831ef087f649cdcdddd73b5faa",
  "js/coarse-signed-structure.js": "96872179ec6bc3eafb2a9828a9c8c599a7e9635d2f99497414e9956261d03587",
  "js/colormath.js": "58c64b6bc3ffe6978c1f62d04d77e08013769bc9d3e300523f2423d379bea0f5",
  "js/colorscience.js": "79b2f86f8a4e7273e74bb65eea1d80ee8f9d779bac1cc64b0c8f743f621c9ce9",
  "js/compareimage.js": "36e6595dcdd2559836f483fa0f465d9f173d0424c4dc30f527ae5f28a7c02574",
  "js/contour-stencil-model.js": "be9041bf15a9c963aaeaeaea679d42b6df361fb01a2c8e198f9725d1d6ed0816",
  "js/contour-stencil-search.js": "e7f95582ae8414b9e3b33d71af36cb6599a2af8dbfb10deff9843e6d2613cdeb",
  "js/contour-stencil-worker.js": "df67163c521c67756e0b535b7b262a3a1e126f332411ebf53e07e8a9205eaa55",
  "js/craft-clean.js": "7a9d9a201dde05ba181cc8ff5cdb86537f30496e556fc1f7ce1a7900f8447d2c",
  "js/crop-geometry.js": "e39f0b3e9a9f2544e7bb87f0cd313bb35cc55d7d84f47f7906d4c457f015d0c8",
  "js/cutout.js": "4aa1c9ee34e493274369659e22c502397e7cde642707ea03cd60d8afc1c310b9",
  "js/exact-pixel-grid.js": "2656248423d35cc34bf04dfd78cc221b7aec32580bce9407eca38aa9ec7c5296",
  "js/fixed-palette-matte.js": "a8fe6e2c9a563b5c7b6aa479a7ebc15ea9fa2486647f06ff2cb8b8d983da8831",
  "js/frontier.js": "d671cb1cef28958817dd22875158af6ef19ea086593c8d0ea57f4a0d9c42f417",
  "js/guarded-appearance.js": "4ccb758c913f23d4d29883b8816d2a4b4b12cdfb6621b6c86ab3099599cef46c",
  "js/guarded-beads-proof.js": "60da138cb743c54c0d621c3dcc0a9b7721898b05ccb729fc7d1e7a8c17cfcc03",
  "js/guarded-beads-worker.js": "42d7ba07c816f78e3afb3da6324899b8f34c8f45faf4cc8933f578372a089b6e",
  "js/guarded-beads.js": "d994d5be7808534f55fc5a46a83f6c3507c3f41182581c9cc4d428245209d0f2",
  "js/guarded-contours.js": "bc33436e9742d75bcd02b0080c477e9e94faea5db085d354970a01bf382459aa",
  "js/guarded-motif-presentation.js": "acbe0fef8823d9e4db793cb92ad0df6da4571f1e5d9d3824f78218331df58cb8",
  "js/hull.js": "a6051030905cb11f3281dab4399846d1243297456c80ced256289883312917c0",
  "js/intake-shell.js": "3da229364e86872f740629a2b788fa01467eea4d8dbb7b854560a5b7008a9ce5",
  "js/jpeg-hdr-profile.js": "638759223a8f4c8408b8a51af7be661bc4d493c6a5743495617f61a36e86ae34",
  "js/localdb.js": "82f393007c028474c596fa6fef2854dcf79de3e16bc0d23764203c5e2d676744",
  "js/matte-rim.js": "0bdb0d214f1c24738302ceae0a2cf01920ea1a8154a97946772eb7b5f547f3bb",
  "js/observer.js": "051e31354afa92afae1dce9444a1131af0936c8793811f012d91be676a541830",
  "js/opaque-multigrid-area.js": "9539f0f1d33e09dc25ecff4b58d5c190cb9faf26f3151475806232cc37a2e69e",
  "js/paper-export-worker.js": "200d7678180a9d54680eff86ff3ac59abda665ca2a6c7adf73f93d04d6b98f9f",
  "js/paper-guide-sc.js": "8ff3de7a304c81e53c8a298187552e0a9704171234e2287794ef64717db07d6f",
  "js/pattern-color-keys.js": "bf35e8ba6508292fcb50c3ea3e4ee9e61c1491648791efa2ec79bf2a6fffb1e1",
  "js/pdfwriter.js": "505017cfe20f4bc3f45ac5417d4e3dece63035151c6c661d05c1106fbc15c4a9",
  "js/perceptual.js": "4b371e4f1b9a5f33cb90bd3f7ac147c1b5f569c82101d8e36bb071bd49161bf7",
  "js/photo-format.js": "8efef591986f117f32980d894410969fd43efea0b1287fa24988410a2730e6bc",
  "js/photo-prep-worker.js": "c28ee097338ee9bb432f8354ed0089fb00c1ff7468b64b4acfadbc28716a63c2",
  "js/photo-prep.js": "b4a4b0da8a7637da97d5c0f1477727d36aa786e58790589416a31b0fa9432b6d",
  "js/physical.js": "16cfd6de31213a4ae1a5e9bf727b4c52a4d900603fc8bd6e6e94bfa1a0d2260d",
  "js/pipeline.js": "d902b2345541fb6ac42efbf58f2b5455f39fcba9f73b2fae4261c18259fc9564",
  "js/png-default-poster.js": "72011ab4b10bccfcccad9431787d5a49fbe0318bb2be42440f42bb0349e17c32",
  "js/portable-chart.js": "662e6ae5303ba5da1b133baf1cebafd6116fcd39b5775167ec03fd4513516728",
  "js/recent-chart.js": "e77fb112b8b2e2ddf1b3e23332c17341ee7037db5306ed32c709a1567ed102ce",
  "js/renderer.js": "83fecc81330eb5bbd7cbe22e291c96765aa28ff538e0f8e9a40bc56524842cc0",
  "js/resample.js": "8c98c38e109009542e7711d4f0cdcc5b04728eff59359c21e2c573735788c878",
  "js/shared.js": "0b8721455cd55a298fa0e73941a8609f985e9636bffef7260cdc5cbb6bbffc21",
  "js/shoppingimage.js": "574abdb48c595d6277c24a9951c94f14f42070a9026bf55125796af127662cb6",
  "js/silhouette-analysis.js": "b17d29dc11ec08f7c95e3d0871e841430e5222a35d0712e33a9ffef49e16c8d2",
  "js/silhouette-gate.js": "345b1e7ce60b6eaa749db8dbc4646692eba0c06fd220fcef1f5d51b5ccd9f214",
  "js/silhouette-review.js": "49948eb791dd9c06113062bc72a0e854e0f81fac03c6868d8a8357ebbc6900aa",
  "js/silhouette-worker.js": "d99e5dc7b4c7c4e6b6808e1ba4d9875433b2eb36f07ffe9815eeb8a644c7a784",
  "js/solver.js": "c8345f2afd38ed497ebe94b3e623c6f14f371f9f1fa84139e5f25390bda90e07",
  "js/stock-capacity-bound.js": "a1d5fca27c7e9de64081fbf312e5006cc6b116ad6dcb07eb9c7f70ae049fa293",
  "js/sw-register.js": "24c9061429803c8fc772c5bf32a37b2a84fa9cb19169d6ce8ee19a4910e99520",
  "js/vds.js": "3d670962e5931714fccc6c6932112ad00eaf785f4afa54e7898950b8cf0f98f4",
  "js/worker.js": "e6d6541a6389944fa60a8db4bcf7f2db5a051f849cb57c5311ca3af66bb090e4",
  "css/fonts.css": "dda8be281ec2d700b67af6b0e59a1c45a4ad4c3dfeee8ad85e0525fc0a5dbfe7",
  "css/style.css": "276eb84be2f0e067dd3d6faf22b28ac1a57c6f5b8bdf89d368b54365fbd224f0"
};
const RELEASE_SHELL = ["./index.html","./js/adaptive.js","./js/advisor-sampling-geometry.js","./js/advisor.js","./js/apex.js","./js/app-advisor-sampling.js","./js/app-assembly-supply.js","./js/app-assembly.js","./js/app-cell-edit.js","./js/app-cloud.js","./js/app-cutout.js","./js/app-editor.js","./js/app-export.js","./js/app-guarded-beads.js","./js/app-photo-prep.js","./js/app-portable.js","./js/app-shopping.js","./js/app-silhouette.js","./js/app-stock.js","./js/app.js","./js/appearance.js","./js/assembly-progress.js","./js/assembly-supply.js","./js/board-plan.js","./js/brands.js","./js/calibrate.js","./js/cardpaint.js","./js/cell-edit.js","./js/cloud.js","./js/colormath.js","./js/colorscience.js","./js/compareimage.js","./js/contour-stencil-model.js","./js/craft-clean.js","./js/crop-geometry.js","./js/cutout.js","./js/exact-pixel-grid.js","./js/frontier.js","./js/guarded-appearance.js","./js/guarded-beads-proof.js","./js/guarded-beads.js","./js/guarded-contours.js","./js/hull.js","./js/jpeg-hdr-profile.js","./js/localdb.js","./js/matte-rim.js","./js/observer.js","./js/pattern-color-keys.js","./js/pdfwriter.js","./js/perceptual.js","./js/photo-format.js","./js/photo-prep.js","./js/physical.js","./js/pipeline.js","./js/png-default-poster.js","./js/portable-chart.js","./js/recent-chart.js","./js/renderer.js","./js/resample.js","./js/shared.js","./js/shoppingimage.js","./js/silhouette-gate.js","./js/solver.js","./js/stock-capacity-bound.js","./js/sw-register.js","./js/vds.js","css/style.css?v=276eb84b","js/app.js?v=3a66a360","js/intake-shell.js?v=3da22936"];
const RELEASE_ADVISOR = ["./js/advisor-sample-worker.js","./js/advisor-sample.js","./js/opaque-multigrid-area.js"];
const RELEASE_CONTOUR = ["./js/contour-stencil-search.js","./js/contour-stencil-worker.js"];
/*offline-release-end*/
const shellGeneration=RELEASE_SHELL.join('\n');
const requiredFiles=shell=>[...shell.required,WORKER_ASSET,PAPER_GUIDE,PAPER_WORKER,...RELEASE_ADVISOR,...RELEASE_CONTOUR];
const assetKey=url=>url.replace(/^\.\//,'').split('?')[0];
function releaseDigest(url){
  const key=assetKey(url);
  return Object.hasOwn(RELEASE_ASSETS,key)?RELEASE_ASSETS[key]:null;
}
async function releaseBytes(response,expected){
  if(!expected)return true;
  if(!response||response.status!==200)return false;
  try{
    const data=await response.clone().arrayBuffer();
    const digest=new Uint8Array(await crypto.subtle.digest('SHA-256',data));
    return Array.from(digest, b=>b.toString(16).padStart(2,'0')).join('')===expected;
  }catch(e){return false}
}

// These are the exact local dependencies generated into the static shell.
function shellAssets(html){
  const versioned=[...html.matchAll(/(?:src|href)="((?:js|css)\/[^"]+\.(?:js|css)\?v=?[A-Za-z0-9]+)"/g)].map(m=>m[1]);
  const imports=[...html.matchAll(/<link rel="modulepreload" href="(js\/[A-Za-z0-9_./-]+\.js)">/g)].map(m=>'./'+m[1]);
  const appAsset=versioned.find(u=>u.startsWith('js/app.js?'))||null;
  const required=[...new Set(['./index.html','./js/app.js',...versioned,...imports])];
  return {appAsset,versioned,imports,required,generation:[...required].sort().join('\n')};
}
const BASE_ASSETS = [
  './',
  './index.html',
  './js/colormath.js',
  './js/resample.js',
  './js/board-plan.js',
  './js/craft-clean.js',
  './js/cutout.js',
  './js/exact-pixel-grid.js',
  './js/app-cutout.js',
  './js/pipeline.js',
  './js/solver.js',
  './js/hull.js',
  './js/frontier.js',
  './js/apex.js',
  './js/perceptual.js',
  './js/adaptive.js',
  './js/physical.js',
  './js/calibrate.js',
  './js/observer.js',
  './js/vds.js',
  './js/advisor.js',
  './js/pdfwriter.js',
  './js/paper-guide-sc.js',
  './js/compareimage.js',
  './js/shoppingimage.js',
  './js/cardpaint.js', // shared card-painter engine of the two image exporters
  './js/appearance.js',
  './js/brands.js',
  './js/colorscience.js',
  './js/renderer.js',
  './js/cloud.js',
  './js/localdb.js',
  './js/shared.js',
  './js/app.js',
  './js/intake-shell.js',
  './js/app-cloud.js',
  './js/app-stock.js',
  './js/stock-capacity-bound.js',
  './js/app-shopping.js',
  './js/app-assembly.js',
  './js/assembly-progress.js',
  './js/assembly-supply.js',
  './js/app-assembly-supply.js',
  './js/portable-chart.js',
  './js/app-portable.js',
  './js/pattern-color-keys.js',
  './js/app-editor.js',
  './js/crop-geometry.js',
  './js/app-cell-edit.js',
  './js/recent-chart.js',
  './js/cell-edit.js',
  './js/app-silhouette.js',
  './js/app-guarded-beads.js',
  './js/guarded-beads.js',
  './js/guarded-beads-proof.js',
  './js/guarded-contours.js',
  './js/guarded-appearance.js',
  './js/contour-stencil-model.js', './js/contour-stencil-search.js', './js/contour-stencil-worker.js',
  './js/guarded-beads-worker.js',
  './js/board-motif-reconstruction.js',
  './js/coarse-signed-structure.js',
  './js/guarded-motif-presentation.js', './js/matte-rim.js',
  './js/silhouette-worker.js',
  './js/app-photo-prep.js',
  './js/photo-prep.js',
  './js/photo-format.js', './js/png-default-poster.js', './js/jpeg-hdr-profile.js',
  './js/photo-prep-worker.js',
  './js/advisor-sample-worker.js', // ADVISOR_ARCHIVE_ENTRY; kept as a bare URL
  './js/advisor-sample.js',
  './js/advisor-sampling-geometry.js',
  './js/opaque-multigrid-area.js',
  './js/app-advisor-sampling.js',
  './js/silhouette-review.js',
  './js/silhouette-gate.js',
  './js/silhouette-analysis.js',
  './js/fixed-palette-matte.js',
  './js/app-export.js',
  './js/paper-export-worker.js',
  './js/sw-register.js',
  // (worker.js deliberately NOT here: it is precached via WORKER_ASSET above,
  //  which carries the ?v= hash after a bump — the app only ever requests the
  //  hashed URL, so an unversioned base entry would be dead weight)
  './assets/favicon.svg',
  './manifest.webmanifest',
  // manifest icon PNGs (and the wide screenshot below): Add-to-Home-Screen
  // fetches them exactly when the user is offline-first — a
  // first-visit-then-offline install used to get the generic screenshot tile
  // instead of the app icon
  './assets/icon-192.png',
  './assets/icon-512.png',
  './assets/og-default.png', // manifest screenshots[0] — same offline-A2HS rationale
  './assets/sample-earth.jpg',
  './assets/sample-earth-pattern.webp',
  './css/fonts.css', // self-hosted web fonts (sheet only; woff2 subsets load lazily via unicode-range)
];

// asset fetches are independent: a single failure (e.g. a 404'd asset or a
// flaky network) is skipped — the fetch handler's runtime fallbacks cover
// what is missing — EXCEPT the critical shell (its entry, static import graph and styles):
// without those the new cache cannot actually start the offline workbench, so
// install deliberately FAILS (see the install handler) and the previous SW
// keeps serving the still-working old cache. Core solver code also belongs
// to the release. Known JavaScript and CSS are verified beyond HTTP status.
// Fetches run in PARALLEL: a
// serial loop here made cold-start/upgrade install time grow with N×RTT
// over ~28 assets.
//
// SINGLE-FLIGHT per URL: the shell read (versioned-ref discovery) and the
// precache loop both want ./index.html — the old flow fetched it TWICE,
// doubling ~100KB of the critical install path on slow links. Each URL gets
// one fetch, one cache.put (clone taken before any body read), one text()
// read at most.
async function installPrecache() {
  const state=new Map();
  // Verify the complete required network generation before an installing
  // worker opens its named cache. Some engines retain an unusable cache
  // after a failed install even when the same script later succeeds.
  const reload=new Set(['./index.html']);
  const getResp=url=>{
    if(!state.has(url))state.set(url,(async()=>{
      try{
        const r=await fetch(url,reload.has(url)?{cache:'reload'}:undefined);
        return r&&r.ok&&await releaseBytes(r,releaseDigest(url))?r:null;
      }catch(e){return null}
    })());
    return state.get(url);
  };
  const index=await getResp('./index.html');
  let shell=null;
  if(index){try{shell=shellAssets(await index.clone().text())}catch(e){}}
  if(!shell)throw new Error('precache incomplete, missing shell: ./index.html');
  if(shell.generation!==shellGeneration)throw new Error('precache incomplete, incorrect release shell');
  if(shell.appAsset)reload.add(shell.appAsset);
  const required=requiredFiles(shell);
  // Do not hold optional media streams while waiting for verification:
  // this phase reads only the indexed shell and required JS/CSS digests.
  const checked=await Promise.all(required.map(async k=>[k,await getResp(k)]));
  let missing=checked.filter(pair=>!pair[1]).map(pair=>pair[0]);
  if(missing.length)throw new Error('precache incomplete, missing shell: '+missing.join(', '));
  const cache=await currentCache(),cached=new Set();
  const assets=new Set([...required,...BASE_ASSETS,ADVISOR_ARCHIVE_ENTRY,CONTOUR_ARCHIVE_ENTRY]);
  await Promise.all(Array.from(assets,async url=>{
    const r=await getResp(url);
    if(!r)return;
    if(url==='./'){
      // '/' is fetched for its alias, but it must not seed an older
      // document than the versioned index that the shell has just proved.
      try{if(shellAssets(await r.clone().text()).generation!==shellGeneration)return}catch(e){return}
    }
    try{await cache.put(url,r.clone());cached.add(url)}catch(e){}
  }));
  missing=required.filter(url=>!cached.has(url));
  if(missing.length)throw new Error('precache incomplete, missing shell: '+missing.join(', '));
}

// CRITICAL SHELL gate: failing to cache the shell means the new CACHE cannot
// serve the app at all — throwing here fails this install (the browser keeps
// the previous SW alive and its old cache intact) instead of letting activate
// below delete the last working offline shell. Non-critical asset failures
// still just skip, as before.
self.addEventListener('install', e => {
  e.waitUntil((async () => {
    await installPrecache();
    // 这里不再无条件 skipWaiting：立即夺权会让页面的 controllerchange 硬
    // reload 打断未持久化的图纸。升级换代必须「询问后再生效」——见下方
    // message 监听。首个安装本就没有旧控制器，浏览器会在安装完成后自行
    // 激活，不依赖消息触发。
  })());
});

// 「询问后再生效」的接管通道：install 完成的新 worker 停在 waiting，由页面
// （sw-register.js）在确认会话干净（无未保存改动）后 postMessage
// {type:'SKIP_WAITING'} 放行；有未保存改动时页面会推迟到 pagehide 才发，
// 让接管与页面消亡同时发生——当前会话零 reload、零丢图。
self.addEventListener('message', e => {
  if (e.data && e.data.type === 'SKIP_WAITING') self.skipWaiting();
});

self.addEventListener('activate', e => {
  e.waitUntil((async () => {
    // Recheck the same module/stylesheet closure after waiting. If quota
    // pressure has evicted a required asset, keep the previous caches.
    const cache = await currentCache();
    const shell=await cache.match('./index.html');
    if(!shell)return;
    let match;
    try{match=shellAssets(await shell.text())}catch(e){return}
    if(match.generation!==shellGeneration)return;
    if(!(await Promise.all(requiredFiles(match).map(u=>cache.match(u)))).every(Boolean))return;
    const keys=await caches.keys();
    await Promise.all(keys.filter(k=>k!==CACHE&&k.startsWith('beadify-')).map(k=>caches.delete(k)));
    await self.clients.claim();
  })());
});

// Strategy: API requests are always live (stale-while-revalidate would show a
// stale gallery and turn offline failures into opaque TypeErrors — the API
// gets an explicit offline JSON 503 instead). Navigations are app-shell-first
// with an offline fallback; everything else is stale-while-revalidate.
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  // Only handle same-origin (skip cross-origin fonts etc. — they cache via HTTP)
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/')) {
    e.respondWith(fetch(req).catch(() => new Response(
      JSON.stringify({ error: 'offline', code: 'offline' }),
      { status: 503, headers: { 'content-type': 'application/json; charset=utf-8' } }
    )));
    return;
  }
  e.respondWith((async () => {
    const cachePut = (resp, key) => {
      if (resp && resp.status === 200) {
        const copy = resp.clone();
        // a failed background write (quota/eviction pressure — iOS Safari
        // private mode, 7-day ITP eviction) must not surface as an
        // unhandledrejection inside the SW; the response is served regardless
        currentCache().then(c => c.put(key, copy)).catch(() => {});
      }
      return resp;
    };
    if (req.mode === 'navigate') {
      // navigations cache under a NORMALIZED key — path only, query stripped:
      // every '/?p=…' share/OG variant used to store its own full copy of the
      // shell HTML under the full URL, so the cache grew monotonically until
      // the next version bump (nothing evicts individual entries). '/?p=x' and
      // '/index.html?p=y' both land on the precached './' / './index.html'
      const shellKey = './' + url.pathname.replace(/^\/+/, '');
      // cached shell serves instantly; network refresh happens in the background
      const cachedShell = await caches.match(shellKey) || await caches.match('./index.html');
      // revalidate 写回收敛（P3）：SWR 后台抓回的壳若引用的是新一代 ?v= 入口
      // （部署边界已跨越），无条件 put 会把它覆写进「当前生效缓存」——壳先
      // 新、入口 js 还是旧代且新代 URL 未缓存，离线导航在这一窗口拿到新壳
      // 后直接 503。只有抓回的壳与缓存壳指向同一代入口、样式和依赖（只改
      // 文案）才允许原地回写；跨代的新壳交给新一代 SW 的新 CACHE 原子接管
      // （见文件头）。无缓存壳（首访）直接写，不存在混代。读取失败按异代
      // 处理——宁可少一次回写，不可混代。
      const entryOf = async r => {
        try {
          return shellAssets(await r.clone().text()).generation;
        } catch (e) { return undefined; }
      };
      // cache AND network both failing must still resolve a Response: letting
      // this promise resolve undefined turns navigation into a hard browser
      // network error with no explanation — synthesize a minimal offline page
      const net = fetch(req).then(async r => {
        if (r && r.status === 200) {
          let sameGen = !cachedShell;
          if (cachedShell) {
            const [fresh, old] = await Promise.all([entryOf(r), entryOf(cachedShell)]);
            sameGen = fresh !== undefined && fresh === old;
          }
          if (sameGen) {
            const copy = r.clone();
            // same failed-write tolerance as cachePut (quota/eviction pressure
            // must not surface inside the SW; the response is served regardless)
            currentCache().then(c => c.put(shellKey, copy)).catch(() => {});
          }
        }
        return r;
      }).catch(() => cachedShell || new Response(
        '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
        '<title>Beadify</title><p>当前离线，且离线界面尚未缓存完成。请恢复网络后重试。</p>',
        { status: 503, headers: { 'content-type': 'text/html; charset=utf-8' } }
      ));
      return cachedShell || net;
    }
    const cache=await currentCache();
    const cached=await cache.match(req)||await caches.match(req);
    // Bare module URLs are shared between generations. Don't write a future
    // deploy into an active code/style cache via background revalidation.
    // The installer refreshes this generation after checking the whole shell.
    if(cached&&/\.(?:js|css)$/.test(url.pathname))return cached;
    const scope=new URL(self.registration?.scope||self.location.origin+'/').pathname;
    const rel=url.pathname.startsWith(scope)?url.pathname.slice(scope.length):'';
    const digest=releaseDigest(rel);
    const fetchPromise = fetch(req).then(async r => {
      // Lazy assets missing at install can be repaired, but an HTTP 200 from
      // a mismatched deployment is not a valid replacement for this release.
      if(digest&&!await releaseBytes(r,digest))return r.ok?cached:r;
      return cachePut(r,req);
    }).catch(() => cached);
    // same never-resolve-undefined discipline as the navigation branch: a
    // subresource that is neither cached nor fetchable used to make
    // respondWith settle with undefined — a bare network error with none of
    // the app's offline feedback. A typed 503 keeps devtools/console legible.
    return cached || fetchPromise.then(r => r || new Response('offline', {
      status: 503, headers: { 'content-type': 'text/plain; charset=utf-8' },
    }));
  })());
});
