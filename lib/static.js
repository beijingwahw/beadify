/* Beadify · shared static-file serving for server.js and dev-server.js.
   MIME table, URL decoding, containment checks and the SPA fallback live
   here once, so dev and prod behave identically (dev only differs in
   cache-control via the `cache` option).

   Performance/scale: conditional GETs (ETag → 304), zstd/brotli/gzip content
   negotiation (same order as the API layer), single-range requests (206/416)
   on identity responses, and long-lived immutable caching for versioned (?vN)
   assets. */
'use strict';
const fsP = require('node:fs/promises');
const path = require('node:path');
const zlib = require('node:zlib');
const { promisify } = require('node:util');
const brotliP = promisify(zlib.brotliCompress);
const gzipP = promisify(zlib.gzip);
// zstd mirrors server.js's API-layer negotiation (feature-detected: Node < 23.8
// keeps serving br/gzip unchanged). Level 13 = the API "frozen" setting — static
// files compress once into ENC_CACHE, so the deep one-shot cost buys the ratio.
const zstdP = typeof zlib.zstdCompress === 'function' ? promisify(zlib.zstdCompress) : null;

const MIME = {
  '.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8',
  '.js':'text/javascript; charset=utf-8','.mjs':'text/javascript; charset=utf-8',
  '.svg':'image/svg+xml','.png':'image/png','.jpg':'image/jpeg','.jpeg':'image/jpeg',
  '.webp':'image/webp','.avif':'image/avif','.gif':'image/gif','.ico':'image/x-icon',
  '.json':'application/json','.map':'application/json','.webmanifest':'application/manifest+json',
  '.txt':'text/plain; charset=utf-8','.xml':'application/xml','.ttf':'font/ttf',
  '.woff':'font/woff','.woff2':'font/woff2','.wasm':'application/wasm',
};

// text-like types worth compressing (woff2/avif are already compressed)
const COMPRESSIBLE = /^(text\/|application\/(json|javascript|manifest\+json|xml|wasm)|image\/svg\+xml)/;
const MIN_COMPRESS = 1400; // bytes below this: gzip overhead isn't worth it

// app shell + update-critical files must never be served stale
const NO_CACHE_FILES = new Set(['sw.js', 'manifest.webmanifest']);
// HTML entry: edge-cacheable for 60s + 5min stale-while-revalidate. Safe by
// the version-single-source invariant — every js/css ref in the shell is
// content-addressed (?v= → immutable year-long at the edge), so a stale HTML
// window serves the COMPLETE previous version's asset refs, which the edge
// still holds; a deploy can never mix old/new halves of the module graph.
// Browsers keep revalidating (no max-age) — only shared caches get the 60s.
const HTML_CC = 'public, s-maxage=60, stale-while-revalidate=300';
// Versioned (?vN) URLs are content-addressed by convention: safe to cache
// long-term. Beyond js/css this covers the self-hosted woff2 subsets, whose
// fonts.css refs carry ?v=<sha256-8> of the font bytes (tools/fetch-fonts.js)
// — the 1h default below used to revalidate every subset hourly for nothing.
// Unversioned js/css must ALWAYS revalidate: since the ESM migration the
// module graph is fetched by bare relative URLs — a cached (max-age) lib next
// to a freshly bumped entry could mix module versions during a deploy
// window. 304 revalidations keep this cheap.
const DEFAULT_CACHE = (ext, base, versioned) =>
  (versioned && (ext === '.js' || ext === '.css' || ext === '.woff2'))
    ? 'public, max-age=31536000, immutable'
  : ext === '.html' ? HTML_CC
  : (NO_CACHE_FILES.has(base) || ext === '.js' || ext === '.css') ? 'no-cache'
  : 'public, max-age=3600';

// Decode + normalize + containment-check a request path against publicDir.
// Returns { file } on success, or { code: 400 | 403 } for malformed/escaped input.
// Windows 保留设备名:段名去掉尾随 '.'/' ' 后,再取第一个 '.' 之前的
// 基名命中集合即为设备("CON"/"con.txt"/"NUL. " 都是设备访问,不落盘)。
// 尾点/尾空格段("foo."/"foo ",含 %2E/%20 编码进来再解码出的)在
// Windows 上被文件系统静默剥离,是 "foo."→"foo" 的别名通道。POSIX 上
// 这类名字虽可合法存在,但 public/ 构建产物从不包含它们——统一在解码
// 之后按段拒绝,与 NUL 检查同一纪律(400)。'.'/'..' 段跳过,交给下方
// normalize + containment 处理(保持原 403 语义与逃生路径)。
const WIN_DEVICE_BASE = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;
function resolvePublic(publicDir, urlPath) {
  let p;
  try { p = decodeURIComponent(urlPath); } catch { return { code: 400 }; }
  if (p.includes('\u0000')) return { code: 400 };
  for (const seg of p.split('/')) {
    if (!seg || seg === '.' || seg === '..') continue;
    const core = seg.replace(/[. ]+$/, ''); // "NUL. " -> "NUL"
    if (core !== seg) return { code: 400 }; // 尾点/尾空格段:别名通道,拒
    if (WIN_DEVICE_BASE.test(core.split('.')[0])) return { code: 400 };
  }
  if (p === '/' || p === '') p = '/index.html';
  // normalize BEFORE comparing (P2-5): a caller passing a trailing separator
  // or a forward-slash spelling (D:/x/public/) used to fail the prefix check
  // below and 403 the whole site. path.resolve() canonicalizes separators and
  // strips the trailing slash, so every equivalent form of the same directory
  // passes.
  publicDir = path.resolve(publicDir);
  const resolved = path.normalize(path.join(publicDir, p));
  // strict containment check (startsWith alone would match sibling dirs like public-evil)
  if (resolved !== publicDir && !resolved.startsWith(publicDir + path.sep)) return { code: 403 };
  return { file: resolved };
}

// weak ETag from mtime+size: cheap, collision-safe for this use, and stable
// across restarts (304s keep working even without a shared cache store)
function makeEtag(st, len) {
  return `W/"${Math.floor(st.mtimeMs).toString(16)}-${len.toString(16)}"`;
}

// compression cache: assets are static between deploys, yet every non-304 hit
// used to re-run brotli/gzip (~ms each — and brotli hogs the 4-thread libuv
// pool under crawler traffic). Keyed by file+mtime+size+encoding; the PROMISE
// stays cached (never overwritten with the resolved Buffer — a second caller
// used to get a Buffer back and crash on .then). In-flight promises are
// cached too, which dedupes burst compression of the same asset.
const ENC_CACHE = new Map();
const ENC_CACHE_MAX = 48;
function cachedCompress(buf, st, file, enc) {
  const key = `${file}|${Math.floor(st.mtimeMs)}|${st.size}|${enc}`;
  const hit = ENC_CACHE.get(key);
  if (hit) return hit;
  // share-page og variants (keyed '|og:<hash>' by server.js) are per-pattern and
  // only edge-cached for 60s — deep one-shot settings buy nothing there, and a
  // crawler walking hundreds of share ids regenerates them constantly. Compress
  // those at the API "live" settings; keep the deep settings for real assets.
  const og = file.includes('|og:');
  const p = (enc === 'br' ? brotliP(buf, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: og ? 5 : 11 } })
    : enc === 'zstd' ? zstdP(buf, { level: og ? 3 : 13 })
    : gzipP(buf)).catch(e => { ENC_CACHE.delete(key); throw e; });
  if (ENC_CACHE.size >= ENC_CACHE_MAX) {
    // evict og variants first: without this a >48-link crawler pass fills the
    // whole cache with per-pattern shell variants and pushes out the warmed
    // compressions of app.js/style.css/the plain shell — the next human visitor
    // re-runs brotli-11 on each of those before being served
    let victim = null;
    for (const k of ENC_CACHE.keys()) { if (k.includes('|og:')) { victim = k; break; } }
    ENC_CACHE.delete(victim || ENC_CACHE.keys().next().value);
  }
  ENC_CACHE.set(key, p);
  return p;
}
// occupancy diagnostics for /api/health — `og` counts the per-pattern share
// variants, so eviction-policy behavior is observable from outside
function encStats() {
  let og = 0;
  for (const k of ENC_CACHE.keys()) if (k.includes('|og:')) og++;
  return { entries: ENC_CACHE.size, og };
}

// SPA fallback shell cache (mtime-validated) — index.html was re-read from
// disk on every fallback hit; it only changes on deploy. The whole entry
// (file path + stat + buffer) is returned so the fallback can answer
// conditional GETs and negotiate compression off the same evidence the
// regular file path uses.
let SHELL = null; // { dir, file, mtimeMs, size, buf }
// open once, then fstat + read the SAME file handle (P2-2): a separate
// stat → readFile pair could straddle a deploy swap and pair the OLD
// mtime/size with NEW bytes — the ETag and the compression-cache key must
// describe the bytes actually served.
async function openRead(file) {
  const fh = await fsP.open(file, 'r');
  try {
    const st = await fh.stat(); // fstat(2) on the open handle
    if (st.isDirectory()) { const e = new Error('is directory'); e.code = 'EISDIR'; throw e; }
    const buf = await fh.readFile(); // same handle: bytes match the stat above
    return { buf, st };
  } finally {
    fh.close().catch(() => {}); // Windows: release the handle promptly
  }
}
async function readShell(publicDir) {
  const p = path.join(publicDir, 'index.html');
  const fh = await fsP.open(p, 'r');
  try {
    const st = await fh.stat(); // fstat: cache check + served bytes share ONE fd (P2-2)
    if (SHELL && SHELL.dir === publicDir && SHELL.mtimeMs === Math.floor(st.mtimeMs) && SHELL.size === st.size) return SHELL;
    const buf = await fh.readFile(); // only re-read when stale, still on the same fd
    SHELL = { dir: publicDir, file: p, mtimeMs: Math.floor(st.mtimeMs), size: st.size, buf };
    return SHELL;
  } finally {
    fh.close().catch(() => {});
  }
}

// Accept-Encoding negotiation with q-values (RFC 9110 §12.5.3): a token with
// weight 0 — `zstd;q=0, gzip` is how corporate proxies/caches disable an
// encoding — means "not acceptable", and the old substring match happily
// served exactly that encoding. Parse tokens, honor weights (and the `*`
// wildcard with per-encoding vetoes), then pick newest-first as before.
function parseAcceptEncoding(accept) {
  const ok = new Set(), no = new Set();
  for (const part of String(accept || '').split(',')) {
    const seg = part.trim();
    if (!seg) continue;
    const [nameRaw, ...params] = seg.split(';');
    const name = nameRaw.trim().toLowerCase();
    if (!name) continue;
    let q = 1;
    for (const p of params) {
      const m = /^\s*q\s*=\s*([0-9.]+)\s*$/i.exec(p);
      // `q=1.2.3` matches the charset above but Number() gives NaN, and
      // NaN <= 0 compares false — the token used to slip into the ok set with
      // an undefined weight: neither a clean accept nor a clean veto. Treat an
      // unparseable weight as the RFC default q=1 (the token NAME was legible;
      // only its weight got mangled), rather than reading NaN as a veto and
      // silently disabling an encoding the client clearly named (P2-3).
      if (m) { const n = Number(m[1]); if (Number.isFinite(n)) q = n; }
    }
    if (q <= 0) { ok.delete(name); no.add(name); }
    else { ok.add(name); no.delete(name); }
  }
  const star = ok.has('*');
  // identity 的可接受性单独求值(RFC 9110 §12.5.3):未提名的编码默认
  // 可接受,除非通配符被 q=0 否决;显式 identity;q=0 一票否决。allow()
  // 只服务"挑最优压缩编码"(对未提名编码一律 false),不能直接判 identity。
  const identityOk = ok.has('identity') || (!no.has('identity') && !no.has('*'));
  return { allow: n => ok.has(n) || (star && !no.has(n)), identityOk };
}
// newest-first encoding pick shared by the file path, the SPA fallback AND
// server.js's API layer (zstd > br > gzip; null = identity)
function pickEnc(accept) {
  const { allow } = parseAcceptEncoding(accept);
  if (zstdP && allow('zstd')) return 'zstd';
  if (allow('br')) return 'br';
  if (allow('gzip') || allow('x-gzip')) return 'gzip';
  return null;
}

// If-None-Match matching: '*' (RFC 9110 §13.1.3 via §8.8.1) is true for any
// existing representation — cache validators and curl -H 'If-None-Match: *'
// used to always take the full 200 body
function ifNoneMatch(ifNone, etag) {
  const s = String(ifNone || '');
  return !!s && (s.trim() === '*' || s.split(',').some(v => v.trim() === etag));
}

// Single-range parser for `Range: bytes=a-b` (RFC 9110 §14). Returns
// { start, end } (inclusive) for a satisfiable range, the number 416 when the
// header is syntactically valid but unsatisfiable, or null when absent /
// another unit / malformed / multi-range — all of which mean "ignore Range,
// serve the full 200" (P2-4).
function parseRange(header, size) {
  const h = String(header || '');
  if (!h.startsWith('bytes=')) return null;
  const spec = h.slice(6).trim();
  if (!spec || spec.includes(',')) return null; // multi-range: serve the full body
  const m = /^(\d*)-(\d*)$/.exec(spec);
  if (!m || (m[1] === '' && m[2] === '')) return null; // malformed: ignore
  if (m[1] === '') {
    // suffix "-N" = last N bytes; N=0 (and a zero-length body) is never
    // satisfiable (§14.1.2) → 416. N > size clamps to the whole body.
    const n = Number(m[2]);
    if (n === 0 || size === 0) return 416;
    return { start: Math.max(0, size - n), end: size - 1 };
  }
  const start = Number(m[1]);
  if (m[2] === '') return start >= size ? 416 : { start, end: size - 1 };
  const end = Number(m[2]);
  if (start > end) return null; // invalid range-spec (§14.2): ignore the header
  if (start >= size) return 416;
  return { start, end: Math.min(end, size - 1) }; // end past EOF clamps
}

// Identity single-range response helper shared by the file path and the SPA
// fallback: answers 206/416 and returns true when the response is complete;
// false means "no usable Range — caller serves the full 200" (in which case
// `extra` still gains accept-ranges so identity 200s advertise range support).
// If-Range (RFC 9110 §14.4, retraversal P2-2): a resumed download must never
// splice 206 slices of a NEW file at OLD offsets, so a Range guarded by a
// validator that does not match the current one is dropped whole — including
// its unsatisfiable (416) outcome. Only the ETag form is implemented; the
// HTTP-date form is optional per spec and is treated as a non-match, which
// yields the same safe full-body restart. Comparison is exact-string against
// the validator this server sends (the If-None-Match ETag): an exact echo —
// W/ prefix included, since that is the form every client resend — proves the
// client ranged THIS representation, and the mtime+size material rotates on
// every deploy, so a cross-deploy resume can never echo-match; any other
// value (stale tag, fabricated W/ validator, date, garbage) refuses Range
// and restarts the transfer whole.
function tryRange(req, res, send, buf, extra, type, cache, etag) {
  const ifRange = String(req.headers['if-range'] || '').trim();
  // validator present and not an exact match → Range is ignored entirely
  const rng = (ifRange && ifRange !== etag)
    ? null
    : parseRange(req.headers['range'], buf.length);
  if (rng === 416) {
    send(res, 416, 'application/json; charset=utf-8', 'no-cache',
      JSON.stringify({ error: 'range not satisfiable' }),
      { 'content-range': `bytes */${buf.length}` });
    return true;
  }
  if (rng) {
    extra['accept-ranges'] = 'bytes';
    extra['content-range'] = `bytes ${rng.start}-${rng.end}/${buf.length}`;
    extra['content-length'] = String(rng.end - rng.start + 1);
    send(res, 206, type, cache, buf.subarray(rng.start, rng.end + 1), extra);
    return true;
  }
  extra['accept-ranges'] = 'bytes';
  return false;
}

// SPA fallback shell service for extensionless paths AND bare directories
// (/gallery/). The shell used to ride the error path bare — identity bytes, no
// ETag — even though it is the same index.html the entry path serves with the
// full conditional + compression treatment; edge revalidations of fallback
// URLs and browser revisits both re-pulled the whole file. Same treatment
// here: weak ETag off the same stat, If-None-Match → 304, zstd/br/gzip
// through the shared ENC_CACHE keyed on the SAME file path, so `/`,
// `/index.html` and every fallback route warm one entry per encoding.
// Split out of serveStatic's catch so it is directly unit-testable; the
// `compress` parameter is a test seam defaulting to the real cachedCompress.
function serveShell(req, res, publicDir, send, cacheFor, compress) {
  const doCompress = compress || cachedCompress;
  return readShell(publicDir).then(shell => {
    const type = MIME['.html'];
    const cache = cacheFor('.html', 'index.html', false);
    const etag = makeEtag(shell, shell.buf.length);
    if (ifNoneMatch(req.headers['if-none-match'], etag)) {
      return send(res, 304, type, cache, null, { etag, vary: 'Accept-Encoding' });
    }
    const extra = { etag, vary: 'Accept-Encoding' }; // html is compressible: always Vary
    const accept = String(req.headers['accept-encoding'] || '');
    const enc = pickEnc(accept);
    // identity;q=0 且无其它可接受编码 → 406(主动协商):客户端明确排除了
    // 唯一剩余的表示形式,静默回 identity 违背其声明(RFC 9110 §12.5.3);
    // 304 快路在前,无主体的条件响应不受影响
    if (!enc && !parseAcceptEncoding(accept).identityOk) {
      return send(res, 406, 'application/json; charset=utf-8', 'no-cache',
        JSON.stringify({ error: 'not acceptable' }));
    }
    if (enc && shell.buf.length >= MIN_COMPRESS) {
      // a compression failure degrades to the identity shell, never a 404
      // (P2-1): the shell WAS found — a zlib hiccup is not "not found". The
      // old blanket .catch(error(404)) around this chain misreported exactly
      // this case while the shell sat on disk.
      return doCompress(shell.buf, shell, shell.file, enc)
        .catch(() => shell.buf)
        .then(b => {
          if (b !== shell.buf) extra['content-encoding'] = enc;
          send(res, 200, type, cache, b, extra);
        });
    }
    if (tryRange(req, res, send, shell.buf, extra, type, cache, etag)) return;
    return send(res, 200, type, cache, shell.buf, extra);
  });
}

// opts: { cache(ext, baseName, versioned) -> cache-control, send(res, code, type,
// cache, body, extraHeaders), versioned: has ?vN query }
function serveStatic(req, res, urlPath, publicDir, opts) {
  opts = opts || {};
  const cacheFor = opts.cache || DEFAULT_CACHE;
  const send = opts.send || ((res2, code, type, cache, body, extra) => {
    res2.writeHead(code, Object.assign({ 'content-type': type, 'cache-control': cache }, extra));
    res2.end(body);
  });
  const error = (code, msg) => send(res, code, 'application/json; charset=utf-8', 'no-cache', JSON.stringify({ error: msg }));
  const r = resolvePublic(publicDir, urlPath);
  if (r.code) return error(r.code, r.code === 403 ? 'forbidden' : 'bad request');
  // Serving-side companion to lib/sqlite.js's containment guard: even if a
  // database file lands under public/ by operator error (and slips past the
  // path check — different casing, a stray copy), never hand it out. The gate
  // tests the DECODED resolved name (retraversal P2-1): it used to sit above
  // resolvePublic on the raw request path, where /db%2Esqlite spelled its dot
  // past the regex. resolvePublic is pure string/path work, so this still
  // refuses before any filesystem access. The suffix covers the file plus its
  // -wal/-shm/-journal sidecars. public/ legitimately contains no
  // .sqlite/.db files, so this can only refuse what was never meant to be an
  // asset.
  if (/\.(sqlite|db)(-(wal|shm|journal))?$/i.test(path.basename(r.file))) return error(403, 'forbidden');

  openRead(r.file).then(({ buf, st }) => {
    const ext = path.extname(r.file).toLowerCase();
    const base = path.basename(r.file);
    const type = MIME[ext] || 'application/octet-stream';
    const cache = cacheFor(ext, base, !!opts.versioned);
    const etag = makeEtag(st, buf.length);
    // conditional GET — must be answered before any compression/body work.
    // Compressible 304s carry Vary too (RFC 9110 §15.4.5, same rule as the
    // 200 path below): the ETag is shared across encodings, so a shared cache
    // refreshing off this 304 must keep keying by Accept-Encoding or it can
    // update its freshness onto the wrong encoded variant.
    if (ifNoneMatch(req.headers['if-none-match'], etag)) {
      const h304 = { etag };
      if (COMPRESSIBLE.test(type)) h304.vary = 'Accept-Encoding';
      return send(res, 304, type, cache, null, h304);
    }
    const extra = { etag };
    // compressible URLs can be served in multiple encodings — caches must key
    // off Accept-Encoding (this is what the comment always claimed; now real)
    if (COMPRESSIBLE.test(type)) extra.vary = 'Accept-Encoding';
    const accept = String(req.headers['accept-encoding'] || '');
    // newest first (zstd > br > gzip — same order as server.js's API paths):
    // every variant decodes bit-identically, and with Vary: Accept-Encoding a
    // shared cache keys variants by encoding, so warming both (tools/
    // preheat-urls.js --warm) puts a compressed hit behind every client
    const enc = (COMPRESSIBLE.test(type) && buf.length >= MIN_COMPRESS) ? pickEnc(accept) : null;
    // identity;q=0 且无可接受编码 → 406(同 serveShell;压缩门槛未过的小
    // 文件不在此列——客户端若同时点名了 gzip 等可接受编码则不 406,
    // 维持 identity 兜底,与"明确排除"的语义一致)
    if (!enc && !parseAcceptEncoding(accept).identityOk) {
      return error(406, 'not acceptable');
    }
    if (enc) {
      // Range over a compressed body means a range of the ENCODED byte
      // stream, not of the file — a negotiated encoding ignores Range (P2-4).
      // A compression failure degrades to the identity file (serveShell's
      // discipline): the resource WAS found — a zlib hiccup is not a 500,
      // and the old path let the rejection fall to the outer catch.
      return cachedCompress(buf, st, r.file, enc)
        .catch(() => buf)
        .then(b => {
          if (b !== buf) extra['content-encoding'] = enc;
          send(res, 200, type, cache, b, extra);
        });
    }
    if (tryRange(req, res, send, buf, extra, type, cache, etag)) return;
    send(res, 200, type, cache, buf, extra);
  }).catch(err => {
    // SPA fallback for extensionless paths AND bare directories (/gallery/)
    // — serveShell owns the full conditional/compression treatment.
    // ENOTDIR joins ENOENT: on POSIX a path segment UNDER a regular file
    // (/app.js/x) fails with ENOTDIR, and it used to fall through to the 500
    // branch below — a public URL that only spams the error log. Both codes
    // now take the same extension-based split (404 for file-like paths,
    // shell for extensionless ones), so the two platforms agree.
    if (err.code === 'ENOENT' || err.code === 'EISDIR' || err.code === 'ENOTDIR') {
      if (err.code !== 'EISDIR' && path.extname(r.file)) return error(404, 'not found');
      // serveShell absorbs its own compression failures (identity fallback,
      // P2-1), so this catch only fires for a genuinely missing/unreadable shell
      return serveShell(req, res, publicDir, send, cacheFor).catch(() => error(404, 'not found'));
    }
    console.error('static error:', err.message);
    error(500, 'server error');
  });
}

// Rightmost meaningful token of x-forwarded-proto. TRUST_PROXY chains append,
// so the rightmost value is the hop our trusted proxy actually set; empty
// tokens (sloppy proxies) are skipped. Shared by server.js's hstsAllowed()
// and shareOrigin() so the two can never drift apart again.
function parseXfpProto(value) {
  const parts = String(value || '').split(',');
  for (let i = parts.length - 1; i >= 0; i--) {
    const v = parts[i].trim().toLowerCase();
    if (v) return v;
  }
  return '';
}

// _internal: test-only seams (serveShell's compress override; see P2-1)
// ENC_CACHE_MAX exported so tests assert the CAP ITSELF instead of
// re-hardcoding 48 (a cap change used to silently invalidate the assertion's
// meaning while its text still claimed to pin the policy)
module.exports = { MIME, resolvePublic, serveStatic, DEFAULT_CACHE, HTML_CC, makeEtag, cachedCompress, pickEnc, parseAcceptEncoding, ifNoneMatch, encStats, readShell, MIN_COMPRESS, ENC_CACHE_MAX, parseXfpProto, _internal: { serveShell } };
