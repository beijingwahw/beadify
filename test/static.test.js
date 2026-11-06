'use strict';
/* lib/static.js exercised with minimal req/res stubs against a throwaway
   public/ tree (index.html > MIN_COMPRESS, a >1400B text file, a binary):
   200/304(ETag)/206/416/malformed-Range, compression negotiation, q=NaN
   tolerance, SPA-fallback identity-on-compression-failure (P2-1, via the
   _internal.serveShell compress seam), single-fd open/fstat/read (P2-2) and
   the publicDir normalization fix (P2-5). Retraversal round: the db-suffix
   gate on the DECODED name incl. -journal sidecars (P2-1) and If-Range
   validator gating on 206 responses (P2-2). P3 round: Windows 设备名/尾点
   尾空格段拒绝、identity;q=0 → 406、If-None-Match:*、bytes=-0 → 416、
   binary 304 断言收紧(拆掉可退化恒真的 OR 逃生门)。 */
const assert = require('node:assert');
const fsP = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const {
  serveStatic, resolvePublic, readShell, pickEnc, parseAcceptEncoding, MIN_COMPRESS, _internal,
} = require('../lib/static');

// minimal res stub: same writeHead/end contract the default `send` in
// serveStatic uses (serveStatic supplies its own send, so no http needed)
function stubRes() {
  return {
    code: null, headers: null, body: null, ended: false,
    writeHead(code, headers) { this.code = code; this.headers = headers; },
    end(body) { this.ended = true; this.body = body == null ? null : Buffer.from(body); },
  };
}
const serve = (res, code, type, cache, body, extra) => {
  res.writeHead(code, Object.assign({ 'content-type': type, 'cache-control': cache }, extra));
  res.end(body);
};
const call = (urlPath, publicDir, headers) => {
  const res = stubRes();
  // serveStatic is fire-and-forget (returns undefined) — its response lands
  // once the file read resolves. Wait on a wall-clock budget rather than a
  // tick count: AV/indexers on Windows can stall temp-dir file opens for
  // hundreds of milliseconds, which a fixed setImmediate drain can't cover.
  return (async () => {
    serveStatic({ headers: headers || {} }, res, urlPath, publicDir);
    const deadline = Date.now() + 2000;
    while (!res.ended && Date.now() < deadline) await new Promise(r => setTimeout(r, 1));
    return res;
  })();
};

async function main() {
  const pub = await fsP.mkdtemp(path.join(os.tmpdir(), 'beadify-static-'));
  try {
    // fixtures: shell > MIN_COMPRESS (so fallback compression engages), a big
    // compressible text file, and an incompressible binary
    const indexHtml = Buffer.from('<!doctype html><title>shell</title>\n' + 'x'.repeat(MIN_COMPRESS + 200));
    const bigTxt = Buffer.from('beadify line of text\n'.repeat(100)); // ~2100B text/plain
    const bin = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(600, 7)]);
    await fsP.writeFile(path.join(pub, 'index.html'), indexHtml);
    await fsP.writeFile(path.join(pub, 'big.txt'), bigTxt);
    await fsP.writeFile(path.join(pub, 'blob.bin'), bin);
    await fsP.mkdir(path.join(pub, 'gallery'));

    // ---- 200 identity: bytes, ETag, accept-ranges advertised ----
    let res = await call('/blob.bin', pub);
    assert.strictEqual(res.code, 200, 'binary served');
    assert.strictEqual(res.headers['content-type'], 'application/octet-stream');
    assert.ok(res.body.equals(bin), 'bytes intact through open/fstat/readFile (P2-2)');
    assert.ok(res.headers.etag, 'etag present');
    assert.strictEqual(res.headers['accept-ranges'], 'bytes', 'identity 200 advertises range support');

    // ---- 304 via the etag of the first hit ----
    res = await call('/blob.bin', pub, { 'if-none-match': res.headers.etag });
    assert.strictEqual(res.code, 304, 'conditional GET short-circuits');
    assert.strictEqual(res.body, null, '304 carries no body');

    // ---- compressible 304 must carry Vary: Accept-Encoding (P2-B) ----
    // the ETag is shared across encodings; without Vary a shared cache can
    // refresh its freshness onto the wrong encoded variant (RFC 9110 §15.4.5)
    {
      const first = await call('/big.txt', pub, { 'accept-encoding': 'gzip' });
      assert.strictEqual(first.code, 200, 'compressible 200');
      const notMod = await call('/big.txt', pub, { 'accept-encoding': 'gzip', 'if-none-match': first.headers.etag });
      assert.strictEqual(notMod.code, 304, 'compressible conditional GET');
      assert.ok((notMod.headers.vary || '').toLowerCase().includes('accept-encoding'),
        'compressible 304 declares Vary: Accept-Encoding (shared caches key by encoding)');
      // incompressible 304 stays Vary-free (one representation only) —
      // P3:先钉死它真的是 304,再断言无 Vary。旧写法是
      // `!vary || code !== 304` 的 OR 逃生门:条件 GET 一旦悄悄退化成
      // 200(或根本没命中),第二个析取支永真,断言随之恒真
      const binFirst = await call('/blob.bin', pub);
      assert.strictEqual(binFirst.code, 200, 'binary 200 for the conditional pair');
      const bin304 = await call('/blob.bin', pub, { 'if-none-match': binFirst.headers.etag });
      assert.strictEqual(bin304.code, 304, 'binary conditional GET is a real 304 (no OR escape hatch)');
      assert.strictEqual(bin304.headers.vary, undefined, 'binary 304 stays Vary-free (single representation)');
      // If-None-Match: * (RFC 9110 §13.1.3) matches ANY existing representation
      // — p3-backend pins it end-to-end on the real server; here at unit level
      const star304 = await call('/blob.bin', pub, { 'if-none-match': '*' });
      assert.strictEqual(star304.code, 304, 'if-none-match: * matches any representation');
      const starShell = await call('/gallery/abc', pub, { 'if-none-match': '*' });
      assert.strictEqual(starShell.code, 304, 'if-none-match: * works on the SPA fallback too');
    }
    // *.sqlite/*.db suffixes are refused before any filesystem work (P2-C):
    // even if a database lands under public/ by operator error it must not
    // be downloadable — the file below genuinely exists to prove the refusal
    // is path-based, not an ENOENT 404 in disguise
    {
      await fsP.writeFile(path.join(pub, 'leak.db'), Buffer.from('SQLite format 3\0' + 'x'.repeat(64)));
      const refused = await call('/leak.db', pub);
      assert.strictEqual(refused.code, 403, 'database file under public/ refused at the suffix gate');
      const refused2 = await call('/leak.db-wal', pub);
      assert.strictEqual(refused2.code, 403, 'WAL sidecar refused too');
      // the gate must test the DECODED name (retraversal P2-1): %2E/%2D spell
      // the same dot/dash once resolvePublic decodes, and the old raw-path
      // test sat before the decode — every suffix family and sidecar slipped
      // through. Files genuinely exist to keep proving path-based refusal.
      await fsP.writeFile(path.join(pub, 'db.sqlite'), Buffer.from('SQLite format 3\0' + 'x'.repeat(64)));
      await fsP.writeFile(path.join(pub, 'leak.db-journal'), Buffer.from('dym-magic\0' + 'x'.repeat(64)));
      const enc1 = await call('/db%2Esqlite', pub);
      assert.strictEqual(enc1.code, 403, '%2E-encoded dot refused: .sqlite family tested after decode');
      const enc2 = await call('/leak%2Edb', pub);
      assert.strictEqual(enc2.code, 403, '%2E-encoded dot refused: .db family tested after decode');
      const journal = await call('/leak.db-journal', pub);
      assert.strictEqual(journal.code, 403, 'rollback-journal sidecar refused');
      const encJournal = await call('/leak.db%2Djournal', pub);
      assert.strictEqual(encJournal.code, 403, '%2D-encoded dash cannot slip the journal sidecar');
    }

    // ---- missing file with extension stays a plain 404 ----
    res = await call('/nope.png', pub);
    assert.strictEqual(res.code, 404, 'extension miss is 404, not SPA fallback');

    // ---- path UNDER an existing file (P1-2): ENOTDIR joins ENOENT ----
    // POSIX stat/open of /big.txt/x fails ENOTDIR (a segment under a regular
    // file), Windows reports ENOENT — both must take the same split, never
    // the 500 branch. Final segment 'x' has no extension -> SPA shell
    res = await call('/big.txt/x', pub);
    assert.strictEqual(res.code, 200, 'file-under-file falls back to the shell (not 500)');
    assert.ok(res.body.equals(indexHtml), 'shell bytes served');
    // ...while an extension-bearing variant stays a plain 404
    res = await call('/big.txt/x.png', pub);
    assert.strictEqual(res.code, 404, 'file-under-file with extension is 404');

    // ---- Range on identity responses (P2-4) ----
    res = await call('/big.txt', pub, { range: 'bytes=0-9' });
    assert.strictEqual(res.code, 206, 'closed range → 206');
    assert.strictEqual(res.headers['content-range'], `bytes 0-9/${bigTxt.length}`);
    assert.strictEqual(res.headers['content-length'], '10');
    assert.strictEqual(res.headers['accept-ranges'], 'bytes');
    assert.ok(res.body.equals(bigTxt.subarray(0, 10)), '206 body is the exact slice');
    res = await call('/big.txt', pub, { range: `bytes=${bigTxt.length - 5}-` });
    assert.strictEqual(res.code, 206, 'open-ended range → 206');
    assert.ok(res.body.equals(bigTxt.subarray(bigTxt.length - 5)), 'open-ended range runs to EOF');
    res = await call('/big.txt', pub, { range: 'bytes=-4' });
    assert.strictEqual(res.code, 206, 'suffix range → 206');
    assert.ok(res.body.equals(bigTxt.subarray(bigTxt.length - 4)), 'suffix range = last N bytes');
    res = await call('/big.txt', pub, { range: `bytes=100-${bigTxt.length + 999}` });
    assert.strictEqual(res.code, 206, 'end past EOF clamps');
    assert.ok(res.body.equals(bigTxt.subarray(100)), 'clamped body is the tail of the file');

    // out of bounds → 416 + Content-Range: bytes */size
    res = await call('/big.txt', pub, { range: `bytes=${bigTxt.length + 5}-${bigTxt.length + 9}` });
    assert.strictEqual(res.code, 416, 'start past EOF → 416');
    assert.strictEqual(res.headers['content-range'], `bytes */${bigTxt.length}`);
    // suffix "-0" is syntactically valid but never satisfiable (§14.1.2): must
    // answer 416 with the same content-range shape, never an empty-body 206
    // (P3 gap: previously untested)
    res = await call('/big.txt', pub, { range: 'bytes=-0' });
    assert.strictEqual(res.code, 416, 'bytes=-0 → 416 (zero-length suffix is unsatisfiable)');
    assert.strictEqual(res.headers['content-range'], `bytes */${bigTxt.length}`);

    // malformed / multi-range / other units / inverted → ignored, full 200
    for (const bad of ['bytes=abc', 'bytes=9-1', 'bytes=', 'bytes=0-4,10-14', 'items=0-4', 'bytes=1-2-3']) {
      res = await call('/big.txt', pub, { range: bad });
      assert.strictEqual(res.code, 200, 'malformed range ignored: ' + bad);
      assert.ok(res.body.equals(bigTxt), 'full body for ' + bad);
    }

    // ---- If-Range (retraversal P2-2): a resumed download must never splice
    // 206 slices of a NEW file at OLD offsets — a validator that does not
    // match the current representation drops Range whole (full 200) ----
    {
      const full = await call('/blob.bin', pub); // identity 200: the validator clients echo back
      const cur = full.headers.etag;
      res = await call('/blob.bin', pub, { range: 'bytes=0-9', 'if-range': cur });
      assert.strictEqual(res.code, 206, 'exact-echo If-Range validator honors Range');
      assert.strictEqual(res.headers['content-range'], `bytes 0-9/${bin.length}`);
      assert.ok(res.body.equals(bin.subarray(0, 10)), '206 slice is the exact first 10 bytes');
      res = await call('/blob.bin', pub, { range: 'bytes=0-9', 'if-range': '"0-cafe"' });
      assert.strictEqual(res.code, 200, 'mismatched If-Range ignores Range');
      assert.ok(res.body.equals(bin), 'validator mismatch restarts the whole file');
      res = await call('/blob.bin', pub, { range: 'bytes=0-9', 'if-range': 'W/"0-cafe"' });
      assert.strictEqual(res.code, 200, 'weak (W/) If-Range validator never authorizes a 206');
      assert.ok(res.body.equals(bin), 'weak validator restarts the whole file');
      // HTTP-date form is unimplemented by design → non-match → safe restart
      res = await call('/blob.bin', pub, { range: 'bytes=0-9', 'if-range': 'Wed, 21 Oct 2026 07:28:00 GMT' });
      assert.strictEqual(res.code, 200, 'date-form If-Range treated as a non-match');
      // the mismatch drops even the 416 path: Range is ignored WHOLE, so an
      // unsatisfiable range behind a stale validator is a plain 200, not 416
      res = await call('/blob.bin', pub, { range: `bytes=${bin.length + 5}-`, 'if-range': '"0-cafe"' });
      assert.strictEqual(res.code, 200, 'mismatched If-Range disables the 416 path too');
      assert.ok(res.body.equals(bin), 'stale validator + unsatisfiable range = full body');
      // the SPA fallback shares the gate (serveShell passes its own validator)
      const shellFull = await call('/gallery/abc', pub);
      res = await call('/gallery/abc', pub, { range: 'bytes=0-9', 'if-range': shellFull.headers.etag });
      assert.strictEqual(res.code, 206, 'fallback honors Range behind the shell validator');
      assert.ok(res.body.equals(indexHtml.subarray(0, 10)), 'fallback 206 slice is shell bytes');
      res = await call('/gallery/abc', pub, { range: 'bytes=0-9', 'if-range': cur });
      assert.strictEqual(res.code, 200, 'fallback drops Range on validator mismatch');
      assert.ok(res.body.equals(indexHtml), 'fallback restarts the whole shell');
    }

    // ---- compression negotiation unchanged, and it wins over Range ----
    res = await call('/big.txt', pub, { 'accept-encoding': 'gzip', range: 'bytes=0-9' });
    assert.strictEqual(res.code, 200, 'negotiated encoding ignores Range (P2-4)');
    assert.strictEqual(res.headers['content-encoding'], 'gzip');
    assert.strictEqual(res.headers.vary, 'Accept-Encoding');
    assert.ok(zlib.gunzipSync(res.body).equals(bigTxt), 'gzip round-trips');

    // ---- q parsing: NaN tolerated (default q=1), q=0 still vetoes (P2-3) ----
    assert.strictEqual(parseAcceptEncoding('gzip;q=1.2.3').allow('gzip'), true, 'NaN q treated as default 1');
    assert.strictEqual(parseAcceptEncoding('gzip;q=2..5').allow('gzip'), true, 'NaN q tolerated');
    assert.strictEqual(parseAcceptEncoding('zstd;q=0, gzip').allow('zstd'), false, 'q=0 still vetoes');
    if (typeof zlib.zstdCompress === 'function') {
      assert.strictEqual(pickEnc('zstd;q=0, gzip'), 'gzip', 'vetoed zstd falls through to gzip');
    }
    res = await call('/big.txt', pub, { 'accept-encoding': 'gzip;q=1.2.3' });
    assert.strictEqual(res.code, 200, 'end-to-end: NaN q does not disable gzip');
    assert.strictEqual(res.headers['content-encoding'], 'gzip');
    res = await call('/big.txt', pub, { 'accept-encoding': 'gzip;q=0' });
    assert.strictEqual(res.code, 200, 'explicit q=0 veto serves identity');
    assert.strictEqual(res.headers['content-encoding'], undefined);

    // ---- identity;q=0 且无可接受编码 → 406(P3,RFC 9110 §12.5.3) ----
    // 客户端明确排除了唯一剩余的表示形式:静默回 identity 违背其声明。
    // gzip 仍在可接受列表时不 406(有别的表示形式可选,走压缩)。
    res = await call('/big.txt', pub, { 'accept-encoding': 'identity;q=0' });
    assert.strictEqual(res.code, 406, 'identity vetoed, no alternative -> 406 (was silent identity)');
    res = await call('/blob.bin', pub, { 'accept-encoding': 'identity;q=0' });
    assert.strictEqual(res.code, 406, 'binary too: no acceptable representation exists');
    res = await call('/big.txt', pub, { 'accept-encoding': 'identity;q=0, gzip' });
    assert.strictEqual(res.code, 200, 'gzip still acceptable -> served (not 406)');
    assert.strictEqual(res.headers['content-encoding'], 'gzip', 'the acceptable encoding is used');
    res = await call('/gallery/abc', pub, { 'accept-encoding': 'identity;q=0' });
    assert.strictEqual(res.code, 406, 'SPA fallback shares the 406 gate');
    // identityOk 的求值表:未提名默认可接受;通配符否决;显式点名优先
    assert.strictEqual(parseAcceptEncoding('').identityOk, true, 'no header: identity acceptable');
    assert.strictEqual(parseAcceptEncoding('gzip').identityOk, true, 'unmentioned identity defaults acceptable');
    assert.strictEqual(parseAcceptEncoding('identity;q=0').identityOk, false, 'explicit veto');
    assert.strictEqual(parseAcceptEncoding('*;q=0').identityOk, false, 'wildcard veto excludes identity');
    assert.strictEqual(parseAcceptEncoding('identity, *;q=0').identityOk, true, 'explicit identity beats the wildcard veto');

    // ---- SPA fallback: full treatment + compress failure → identity (P2-1) ----
    res = await call('/gallery/abc', pub); // extensionless missing route
    assert.strictEqual(res.code, 200, 'fallback serves the shell');
    assert.strictEqual(res.headers['content-type'], 'text/html; charset=utf-8');
    assert.ok(res.body.equals(indexHtml), 'shell bytes');
    res = await call('/gallery/abc', pub, { 'if-none-match': res.headers.etag });
    assert.strictEqual(res.code, 304, 'fallback answers conditional GETs');
    res = await call('/gallery/', pub); // bare directory also falls back (EISDIR path)
    assert.strictEqual(res.code, 200, 'directory URL falls back to the shell');
    res = await call('/gallery/abc', pub, { 'accept-encoding': 'gzip' });
    assert.strictEqual(res.code, 200, 'fallback compresses');
    assert.strictEqual(res.headers['content-encoding'], 'gzip');
    assert.ok(zlib.gunzipSync(res.body).equals(indexHtml), 'fallback gzip round-trips');
    // compression failure inside the fallback degrades to identity, never 404
    const res2 = stubRes();
    await _internal.serveShell({ headers: { 'accept-encoding': 'gzip' } }, res2, pub, serve,
      () => 'no-cache', () => Promise.reject(new Error('zlib exploded')));
    assert.strictEqual(res2.code, 200, 'compress failure → identity 200 (not 404)');
    assert.strictEqual(res2.headers['content-encoding'], undefined, 'no encoding claimed');
    assert.ok(res2.body.equals(indexHtml), 'identity shell bytes served');

    // ---- readShell: cached by mtime/size, read off one fd (P2-2) ----
    const s1 = await readShell(pub);
    const s2 = await readShell(pub);
    assert.strictEqual(s1, s2, 'cached shell object reused');
    assert.ok(s1.buf.equals(indexHtml), 'shell cache holds the on-disk bytes');

    // ---- publicDir normalization (P2-5): trailing sep / forward slashes ----
    let rr = resolvePublic(pub + path.sep, '/index.html');
    assert.ok(!rr.code && rr.file, 'trailing-separator publicDir resolves (no site-wide 403)');
    rr = resolvePublic(pub.split(path.sep).join('/') + '/', '/index.html');
    assert.ok(!rr.code && rr.file, 'forward-slash publicDir resolves');
    assert.strictEqual(path.resolve(rr.file), path.resolve(path.join(pub, 'index.html')), 'same file either way');
    res = await call('/blob.bin', pub + path.sep);
    assert.strictEqual(res.code, 200, 'serveStatic works with a trailing-separator publicDir');

    // containment still enforced after normalization
    assert.strictEqual(resolvePublic(pub, '/%2e%2e/secret').code, 403, 'traversal still rejected');
    assert.strictEqual(resolvePublic(pub, '/missing.png').code, undefined, 'normal path resolves (no code)');
    // ---- Windows 设备名与尾点/尾空格段拒绝(P3) ----
    // 判定发生在 decode 之后:%43ON/%2E/%20 编码进来同样被拒;'.'/'..'
    // 段仍交给 normalize+containment(保持 403 语义,见上一行)
    for (const bad of ['/CON', '/con.txt', '/NUL', '/nul.tx.tmp', '/aux.js', '/com1', '/lpt9.zip',
      '/sub/PRN', '/%43ON', '/foo.', '/foo%2E', '/foo%20', '/x/y ', '/gallery%20/']) {
      assert.strictEqual(resolvePublic(pub, bad).code, 400, 'device/trailing-dot-space path refused: ' + bad);
    }
    // e2e:经 serveStatic 也必须是 400(而非落到设备/别名或 SPA 兜底)
    res = await call('/con.txt', pub);
    assert.strictEqual(res.code, 400, 'serveStatic refuses a device-named path');
    res = await call('/foo%20', pub);
    assert.strictEqual(res.code, 400, 'serveStatic refuses a trailing-space path');
    // 相邻合法形态不受影响:普通多段、带扩展名、尾斜杠目录
    for (const okPath of ['/gallery/abc', '/big.txt', '/gallery/', '/sub/index.html']) {
      const rr2 = resolvePublic(pub, okPath);
      assert.strictEqual(rr2.code, undefined, 'legit path unaffected: ' + okPath);
    }
  } finally {
    await fsP.rm(pub, { recursive: true, force: true });
  }
}

module.exports = main().then(() => console.log('   static serving: 200/304/206/416/range/if-range/db-gate/compress/fallback/publicDir + device-name gate + identity406 + INM*/-0'));
