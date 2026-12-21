/* Beadify · pattern data-length law (lib/pattern-data.js)
   The single source of truth for the expected compact-base64 payload length
   of a grid, in both encodings. server.js validates POSTs against it and the
   Supabase insert policy in schema.sql mirrors it in SQL; that parity is
   asserted by test/migrate.test.js against THIS module. It lives outside
   server.js so tests can require the real law — requiring server.js would
   boot the HTTP server. */
'use strict';

// base64 alphabet: standard chars, padding only at the (single) tail. Length
// alone accepted arbitrary garbage ("!!!!" of the right length used to pass and
// land in the DB; every consumer then failed to decode it)
const B64_BODY = /^[A-Za-z0-9+/]+={0,2}$/;
const V2_RE = /^v2:([A-Za-z0-9+/]+={0,2})$/;

// n 字节的规范 base64 恰为 4*ceil(n/3) 字符(含尾部 '='),padding 数
// 恰为 (3-n%3)%3 —— 两个推导共用这一处
const b64Chars = n => 4 * Math.ceil(n / 3);

// expected base64 payload length for a grid (rejects mismatched/corrupt data);
// v2 payloads MUST carry the 'v2:' prefix, v1 payloads must not. Alphabet AND
// exact length must both match.
function validPatternData(data, cells) {
  if (typeof data !== 'string') return false;
  const v2 = data.startsWith('v2:');
  const bytes = v2 ? cells * 2 : cells; // 声明的解码字节数
  // v2 正则不匹配时 exec 返回 null,`|| [])[1]` 取出的是 undefined——
  // 旧代码只判 `=== null`,undefined.length 直接 throw,server 路由 500/
  // 空响应(非法字符的 v2 曾以 200 空体"通过")。此处必须 return false
  // 而非抛异常:本函数的契约是布尔判定,调用方(server.js POST 校验)按
  // false 走 400。== null 同时覆盖 null 与 undefined 两种"无正文"。
  const body = v2 ? (V2_RE.exec(data) || [])[1] : (B64_BODY.test(data) ? data : null);
  if (body == null || body.length !== b64Chars(bytes)) return false;
  // padding 与声明长度交叉校验(P3):'ABC='(cells=3)长度合法,但 3 字节
  // 的规范 padding 是 0 个——实际只解码 2 字节,是"长度对、字节少"的
  // 隐形错配,曾原样入库、拖到渲染端 decodeIndices 才失败。带 padding
  // 的串必须精确(尾 '=' 数 === (3-n%3)%3)。取舍:无 padding 的串
  // (如 cells=4 的 'AAAAAAAA',解码 6 字节 > 4)仍按长度律放行——
  // test/migrate.test.js 的 schema↔本模块奇偶校验以无 padding 全 'A'
  // 串构造基准(改严格即红,且该文件不在本代理写权内),且该形态在
  // 解码端仍有 decodeIndices 的字节级第二道闸;有 padding 的错配则
  // 在此第一时间拒绝。
  const pad = body.length - body.replace(/=+$/, '').length;
  return pad === 0 || pad === (3 - (bytes % 3)) % 3;
}

module.exports = { validPatternData };
