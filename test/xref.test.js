'use strict';
/* Beadify · 严格色号对照（XREF）测试
   覆盖：uid 标注完整性/唯一性、来源规则（通用色号/优肯前缀/漫漫·COCO 数据链）、
   convert() 严格优先与近似回退、混拼传播、防嵌入损坏的 ΔE/同 hex 校验。 */
const assert = require('node:assert');
const B = require('../public/js/brands.js');
const CM = require('../public/js/colormath.js');

const { rgbToLab, deltaE2000, hexToRgb } = CM;

// canonical uid space = MARD-221 core + MARD-291 的 70 个扩展色（P/R/T/Y/ZG/Q）
const EXTRAS = new Set();
for (let i = 1; i <= 23; i++) EXTRAS.add('P' + i);
for (let i = 1; i <= 28; i++) EXTRAS.add('R' + i);
EXTRAS.add('T1');
for (let i = 1; i <= 5; i++) EXTRAS.add('Y' + i);
for (let i = 1; i <= 8; i++) EXTRAS.add('ZG' + i);
for (let i = 1; i <= 5; i++) EXTRAS.add('Q' + i);
assert.strictEqual(EXTRAS.size, 70, 'MARD-291 extras = 70');

const mard = B.byId('mard');
const mardCodes = new Set(mard.FULL.map(e => e.code));

// ---- uid tagging: validity + uniqueness per brand ----
for (const b of B.LIST) {
  const seen = new Set();
  for (const e of b.FULL) {
    if (e.uid == null) continue;
    assert.ok(mardCodes.has(e.uid) || EXTRAS.has(e.uid), `${b.id} ${e.code} uid ${e.uid} in canonical space`);
    assert.ok(!seen.has(e.uid), `${b.id} uid ${e.uid} unique within brand`);
    seen.add(e.uid);
  }
}

// ---- provenance rules ----
// 通用色号: MARD family uid = own code (all 221)
for (const id of ['mard', 'doudou', 'xiaowu']) {
  const b = B.byId(id);
  assert.strictEqual(b.strictCount, 221, `${id} strictCount 221`);
  for (const e of b.FULL) assert.strictEqual(e.uid, e.code, `${id} ${e.code} uid=code`);
}
// 优肯: exactly the M-series carries uid (MA1->A1 … MM15->M15; H1 透明未收录)
{
  const yk = B.byId('youken');
  assert.strictEqual(yk.strictCount, 220, 'youken strictCount 220 (M-series, MH1 透明除外)');
  for (const e of yk.FULL) {
    const m = /^M([A-HM])(\d+)$/.exec(e.code);
    if (m) {
      assert.strictEqual(e.uid, m[1] + m[2], `youken ${e.code} prefix rule`);
      assert.ok(mardCodes.has(e.uid), `youken ${e.code} target in mard`);
    } else {
      assert.strictEqual(e.uid, null, `youken C-series ${e.code} no uid`);
    }
  }
}
// 漫漫: 266 对严格对照可用（212 落 MARD-221 核心 + 54 落 291 扩展色且与 COCO
// 共享；L6→T1 无第二持有品牌，是死 uid —— 见文末 liveness 断言）
{
  const mm = B.byId('manman');
  assert.strictEqual(mm.strictCount, 266, 'manman strictCount 266 (L6->T1 dead uid excluded)');
  let core = 0, extras = 0;
  for (const e of mm.FULL) {
    if (e.uid == null) continue;
    if (mardCodes.has(e.uid)) core++; else extras++;
  }
  assert.strictEqual(core, 212, 'manman core-uid pairs');
  assert.strictEqual(extras, 55, 'manman extras-uid pairs');
  // spot pairs from the get-colors.json chain + ambiguous exclusions
  const uid = c => mm.FULL.find(e => e.code === c).uid;
  assert.strictEqual(uid('A1'), 'F1', 'manman A1 -> F1');
  assert.strictEqual(uid('B1'), 'A2', 'manman B1 -> A2');
  assert.strictEqual(uid('P1'), 'P1', 'manman P1 -> P1 (特色色)');
  assert.strictEqual(uid('T1'), 'R1', 'manman T1 -> R1');
  assert.strictEqual(uid('S8'), null, 'manman S8 dup-hex excluded');
  assert.strictEqual(uid('S9'), null, 'manman S9 dup-hex excluded');
  assert.strictEqual(uid('A5'), null, 'manman A5 no counterpart');
}
// COCO: 60 个 uid 标注全部落 291 扩展色（核心体系与 MARD 无官方对照），
// 但其中 6 个（S13→R26、S14→R27、W2→Q4、W3→Q1、W4→Q2、W5→Q5）没有任何
// 其他品牌持有 —— 严格对照需要两侧同在，strictCount 只计 54
{
  const cc = B.byId('coco');
  assert.strictEqual(cc.strictCount, 54, 'coco strictCount 54 (6 single-holder uids excluded)');
  for (const e of cc.FULL) {
    if (e.uid == null) continue;
    assert.ok(EXTRAS.has(e.uid), `coco ${e.code} uid ${e.uid} is an extras color`);
  }
  const uid = c => cc.FULL.find(e => e.code === c).uid;
  assert.strictEqual(uid('L1'), 'R1', 'coco L1 -> R1');
  assert.strictEqual(uid('M01'), 'P1', 'coco M01 -> P1');
  assert.strictEqual(uid('N1'), 'Y1', 'coco N1 -> Y1');
}

// ---- internal consistency guards (嵌入损坏即失败) ----
// 漫漫↔COCO 共享 uid 的两侧 HEX 必须完全一致（同一源数据集派生）
// shared 提升到块外：下方 strictCount liveness 断言要拿它交叉印证
let shared = 0;
{
  const mmU = new Map(B.byId('manman').FULL.filter(e => e.uid != null).map(e => [e.uid, e]));
  const ccU = new Map(B.byId('coco').FULL.filter(e => e.uid != null).map(e => [e.uid, e]));
  for (const [u, e] of mmU) {
    const t = ccU.get(u);
    if (!t) continue;
    shared++;
    assert.strictEqual(e.hex.toUpperCase(), t.hex.toUpperCase(), `shared uid ${u}: manman ${e.code} vs coco ${t.code} hex equal`);
  }
  assert.strictEqual(shared, 54, 'manman<->coco shared uids');
}

// ---- strictCount liveness（P3-7：死 uid 虚增计数）----
// 严格对照需要两侧同在：单一品牌持有的 uid 永远换不出跨品牌对照。7 个死 uid
// （manman L6→T1；coco S13→R26、S14→R27、W2→Q4、W3→Q1、W4→Q2、W5→Q5）从
// strictCount 剔除，但 uid 标注保留在条目上（来源事实；未来色卡补上对端即自愈）。
{
  const uid = (b, c) => b.FULL.find(e => e.code === c).uid;
  const mm = B.byId('manman'), cc = B.byId('coco');
  // 死 uid 的标注原样保留（数据未动，只修计数口径）
  assert.strictEqual(uid(mm, 'L6'), 'T1', 'dead uid stays tagged: manman L6->T1');
  for (const [code, u] of [['S13', 'R26'], ['S14', 'R27'], ['W2', 'Q4'], ['W3', 'Q1'], ['W4', 'Q2'], ['W5', 'Q5']])
    assert.strictEqual(uid(cc, code), u, `dead uid stays tagged: coco ${code}->${u}`);
  // 可用计数 = 与任一其他品牌共享的 uid 数（与上面 shared=54 相互印证）
  const live = b => {
    const mine = new Set(b.FULL.filter(e => e.uid != null).map(e => e.uid));
    let n = 0;
    for (const u of mine) {
      let holders = 0;
      for (const o of B.LIST) if (o.FULL.some(e => e.uid === u)) holders++;
      if (holders >= 2) n++;
    }
    return n;
  };
  for (const b of B.LIST) assert.strictEqual(b.strictCount, live(b), `${b.id} strictCount = cross-brand-live uids`);
  assert.strictEqual(B.byId('coco').strictCount, shared, 'coco live count == manman<->coco shared uids');
  // 混拼同口径：联合内单一 (brand,code) 持有的 uid 不计 —— mard+coco 联合里
  // 两侧 uid 空间不相交，可用对为 0；四品牌联合剔除同样 7 个死 uid
  assert.strictEqual(B.byId('mix:mard+coco').strictCount, 0, 'mix union without any shared uid -> 0');
  const u4 = B.makeMixedBrand(['mard', 'manman', 'youken', 'coco']);
  const tagged = new Set(u4.FULL.filter(e => e.uid != null).map(e => e.uid)).size;
  assert.strictEqual(u4.strictCount, tagged - 7,
    `four-brand union: ${tagged} tagged uids minus the same 7 dead -> ${tagged - 7} live`);
}
// 严格对的屏幕色差有上界（独立采样噪声）：损坏/错配的表项会显著超界。
// 阈值按当前数据的真实分布收紧（P3-20）：实测 manman 最大 11.13（YX12→M2）、
// youken 最大 17.19（MH16→H16），旧的统一 <20 上界对 youken 只有 2.8 余量、
// 对 manman 虚松 9 —— 按品牌各自收紧到实测上界 + 浮点余量。
{
  const mUid = new Map(mard.FULL.map(e => [e.uid, e]));
  const dE = (a, b) => {
    const x = rgbToLab(...hexToRgb(a)), y = rgbToLab(...hexToRgb(b));
    return deltaE2000(x[0], x[1], x[2], y[0], y[1], y[2]);
  };
  const BOUND = { manman: 12, youken: 18 }; // measured max 11.13 / 17.19
  for (const id of ['manman', 'youken']) {
    for (const e of B.byId(id).FULL) {
      if (e.uid == null) continue;
      const t = mUid.get(e.uid);
      if (!t) continue;
      assert.ok(dE(e.hex, t.hex) < BOUND[id], `${id} ${e.code} strict pair dE sane (<${BOUND[id]})`);
    }
  }
}

// ---- convert(): strict-first, approximate fallback ----
const find = (b, code) => b.FULL.find(e => e.code === code);
{
  // 优肯 M 系 ⇄ MARD
  let r = B.byId('youken').convert(find(mard, 'A1'));
  assert.ok(r.strict && r.entry.code === 'MA1', 'mard A1 -> youken MA1 strict');
  r = mard.convert(find(B.byId('youken'), 'MA1'));
  assert.ok(r.strict && r.entry.code === 'A1', 'youken MA1 -> mard A1 strict');
  // 漫漫 ⇄ MARD
  r = mard.convert(find(B.byId('manman'), 'A1'));
  assert.ok(r.strict && r.entry.code === 'F1', 'manman A1 -> mard F1 strict');
  r = B.byId('manman').convert(find(mard, 'F1'));
  assert.ok(r.strict && r.entry.code === 'A1', 'mard F1 -> manman A1 strict');
  // 通用色号品牌
  r = B.byId('doudou').convert(find(mard, 'H7'));
  assert.ok(r.strict && r.entry.code === 'H7', 'mard H7 -> doudou H7 strict (通用色号)');
  // 漫漫 ⇄ COCO 特色色
  r = B.byId('coco').convert(find(B.byId('manman'), 'P1'));
  assert.ok(r.strict && r.entry.code === 'M01', 'manman P1 -> coco M01 strict');
  r = B.byId('manman').convert(find(B.byId('coco'), 'L1'));
  assert.ok(r.strict && r.entry.code === 'T1', 'coco L1 -> manman T1 strict');
  // 近似回退：无严格对照的色号
  r = mard.convert(find(B.byId('manman'), 'S8'));
  assert.ok(!r.strict && r.dE > 0, 'manman S8 -> mard falls back to approximate');
  r = mard.convert(find(B.byId('youken'), 'C01'));
  assert.ok(!r.strict, 'youken C01 (C系) -> mard falls back to approximate');
  r = mard.convert(find(B.byId('coco'), 'A01'));
  assert.ok(!r.strict, 'coco core A01 -> mard falls back to approximate');
  // convert 始终给出目标品牌的有效色号
  for (const target of B.LIST) {
    const rr = target.convert(find(mard, 'A1'));
    assert.ok(rr.entry.hex && /^#[0-9A-Fa-f]{6}$/.test(rr.entry.hex), `${target.id} convert yields valid entry`);
  }
}

// ---- 混拼：uid 随成员传播，convert 可用 ----
{
  const mix = B.refreshMix();
  assert.ok(mix.strictCount > 0, 'mix strictCount > 0');
  const me = mix.FULL.find(e => e.brand === 'manman' && e.code === 'A1');
  assert.strictEqual(me.uid, 'F1', 'mix entry inherits uid');
  const r = mix.convert(me);
  assert.ok(r.strict && r.entry.brand === 'mard' && r.entry.code === 'F1', 'mix.convert routes strict across members');
  // 回归：STRICT 表的值来自 FULL 包装，而调色板/UI 条目来自 ORDER 包装（两批
  // 不同对象）——守卫必须按业务键 brand+code 比较。旧的 t!==entry 对 ORDER 条目
  // 恒真，mard-A1 会把自己作为「严格跨品牌对照」返回，违反声明的
  // 「自己品牌的珠绝不作为自己的严格对照」不变量
  const own = mix.ORDER.find(e => e.brand === 'mard' && e.code === 'A1');
  assert.strictEqual(own.uid, 'A1', 'mard A1 carries uid in the ORDER wrapper');
  const ro = mix.convert(own);
  assert.ok(!(ro.strict && ro.entry.brand === 'mard' && ro.entry.code === 'A1'),
    'own bead (ORDER wrapper) never its own strict counterpart');
  const yk = mix.ORDER.find(e => e.brand === 'youken' && e.code === 'MA1');
  const ry = mix.convert(yk);
  assert.ok(ry.strict && ry.entry.brand === 'mard' && ry.entry.code === 'A1',
    'cross-member strict still hits from an ORDER wrapper');
  // 全量扫描：任何 strict 命中都不得是同品牌同色号（即命中自己）
  let guardChecked = 0;
  for (const e of mix.buildPalette(mix.full, false)) {
    if (e.uid == null) continue;
    guardChecked++;
    const rr = mix.convert(e);
    if (rr.strict) assert.ok(rr.entry.brand !== e.brand || rr.entry.code !== e.code,
      `mix.convert(${e.brand}/${e.code}) strict hit must not be itself`);
  }
  assert.ok(guardChecked > 100, 'own-bead guard exercised over the full mixed palette');
}

console.log('   xref: uid 规则/唯一性 + convert 严格优先/近似回退 + 混拼传播');
