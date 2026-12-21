'use strict';
const assert = require('node:assert');
// require(esm): public/js modules are real ESM (node >= 20.19)
const B = require('../public/js/brands.js');
const CM = require('../public/js/colormath.js');
assert.ok(B, 'BRANDS exported');
assert.strictEqual(B.byId('mard').buildPalette(96).length, 96, 'default palette = MARD 96');

const COUNTS = { mard: 221, doudou: 221, xiaowu: 221, manman: 278, youken: 408, coco: 291 };
assert.strictEqual(B.LIST.length, 6, 'six brands');
for (const b of B.LIST) {
  assert.strictEqual(b.FULL.length, COUNTS[b.id], `${b.id} full count`);
  assert.strictEqual(b.full, COUNTS[b.id], `${b.id}.full`);
  assert.ok(b.FULL.every(e => /^#[0-9A-Fa-f]{6}$/.test(e.hex)), `${b.id} hex format`);
  // self-match: a color's nearest in its own palette is itself (dE = 0)
  const probe = b.FULL[Math.floor(b.FULL.length / 2)];
  const r = b.nearestHex(probe.hex);
  assert.strictEqual(r.entry.code, probe.code, `${b.id} self-match code`);
  assert.ok(r.dE < 1e-6, `${b.id} self-match dE≈0`);
  // tiers ascending, palette sizes follow
  const tiers = b.tiers(false);
  for (let i = 1; i < tiers.length; i++) assert.ok(tiers[i] > tiers[i - 1], `${b.id} tiers ascending`);
  assert.strictEqual(b.buildPalette(tiers[0], false).length, tiers[0], `${b.id} first tier size`);
  assert.strictEqual(b.buildPalette(9999, false).length, b.full, `${b.id} clamps to full`);
  // cumulative tiers: smaller tier is a prefix of the larger one
  const p1 = b.buildPalette(tiers[0], false), p2 = b.buildPalette(tiers[1], false);
  for (let i = 0; i < p1.length; i++) assert.strictEqual(p1[i].code, p2[i].code, `${b.id} tier prefix property`);
}

// special-material exclusion only where specials exist
assert.strictEqual(B.byId('youken').hasSpecial, true, 'youken has specials');
for (const id of ['mard', 'manman', 'coco']) assert.strictEqual(B.byId(id).hasSpecial, false, id + ' no specials');
const yk = B.byId('youken');
assert.ok(yk.fullClean < yk.full, 'clean palette smaller for youken');
assert.strictEqual(yk.buildPalette(9999, true).length, yk.fullClean, 'exclude=true clamps to clean');
assert.ok(yk.buildPalette(9999, true).every(e => !e.special), 'no specials when excluded');
assert.strictEqual(yk.tiers(true)[yk.tiers(true).length - 1], yk.fullClean, 'last tier follows exclusion');

// MARD-compatible brands share identical codes
const mard = B.byId('mard'), dd = B.byId('doudou'), xw = B.byId('xiaowu');
assert.ok(dd.compat && xw.compat, 'compat flags');
for (let i = 0; i < mard.FULL.length; i++) {
  assert.strictEqual(dd.FULL[i].code, mard.FULL[i].code, 'doudou shares MARD codes');
  assert.strictEqual(xw.FULL[i].hex, mard.FULL[i].hex, 'xiaowu shares MARD hexes');
}

// cross-brand nearestHex, tightened (旧断言只验「有结果」——恒真)：返回项必须
// 确属目标品牌，且就是全表 ΔE2000 暴力扫描的最小项（两级匹配器的「可证正确」
// 契约由对拍钉死，粗筛漏掉真最优或返回错表项都会立刻暴露）
{
  const mardProbe = B.byId('mard').FULL[0];
  const probeLab = CM.rgbToLab(...CM.hexToRgb(mardProbe.hex));
  for (const other of B.LIST.filter(b => b.id !== 'mard')) {
    const r = other.nearestHex(mardProbe.hex);
    assert.ok(other.FULL.includes(r.entry), `${other.id} nearest entry belongs to the target brand`);
    assert.ok(Number.isFinite(r.dE) && r.dE >= 0, `${other.id} dE finite and non-negative`);
    let bestD = Infinity, bestE = null;
    other.FULL.forEach(e => {
      const l = CM.rgbToLab(...CM.hexToRgb(e.hex));
      const d = CM.deltaE2000(probeLab[0], probeLab[1], probeLab[2], l[0], l[1], l[2]);
      if (d < bestD) { bestD = d; bestE = e; }
    });
    assert.strictEqual(r.entry.code, bestE.code, `${other.id} nearestHex == brute-force ΔE2000 minimum`);
    assert.ok(Math.abs(r.dE - bestD) < 1e-9, `${other.id} dE matches the brute-force scan`);
  }
}

// unknown brand id falls back to mard
assert.strictEqual(B.byId('nope').id, 'mard', 'fallback brand');

// every brand exposes strict-first cross-brand conversion (XREF engine)
for (const b of B.LIST) assert.strictEqual(typeof b.convert, 'function', `${b.id} convert()`);

// ---- CONVERT_CACHE: 全表工作集驻留 + 任意输入有界（LRU）----
{
  // (a) 全表驻留：四品牌联合（~1.2k 条）是最大的合法工作集——对照表 repeat
  // render 重问的正是这些键。旧的固定 512 上限小于全表，重开一次全表对照
  // 必然全部重算（「repeat renders instant」的注释失实）；第二遍必须全命中
  const u4 = B.makeMixedBrand(['mard', 'manman', 'youken', 'coco']);
  assert.ok(u4.FULL.length > 512, 'precondition: the four-brand union exceeds the old 512 cap');
  const pass1 = u4.FULL.map(e => u4.convert(e));
  u4.FULL.forEach((e, i) =>
    assert.strictEqual(u4.convert(e), pass1[i], `full-table working set stays cached (entry ${e.brand}/${e.code})`));

  // (b) 有界 + 命中续期（不依赖具体容量的行为式验证）：kA 每轮都在用，
  // kB 只在最前用过一次——洪水过后 kB 被逐出、kA 常驻、重算值恒等
  const mk = i => ({ uid: null, hex: '#' + (0x1000000 + i * 7919).toString(16).slice(1) });
  const d = B.byId('xiaowu');
  const a = d.convert(mk(7000)), b = d.convert(mk(7001));
  for (let i = 0; i < 1500; i++) { d.convert(mk(7000)); d.convert(mk(7100 + i)); }
  assert.strictEqual(d.convert(mk(7000)), a, 'a repeatedly-hit key stays resident (LRU refreshes on use)');
  const b2 = d.convert(mk(7001));
  assert.notStrictEqual(b2, b, 'a once-used key gets evicted (the cache is bounded against arbitrary hex input)');
  assert.deepStrictEqual(b2, b, 'an evicted entry recomputes to the identical value');
}

// ---- live mix selection + MIX_CACHE ('mix:a+b' 注册表缓存) LRU ----
{
  // setMixIds: 剔除 compat 成员/未知 id 后落位为会话选择，mixId 反映去重结果
  const sel = B.setMixIds(['mard', 'doudou', 'coco']);
  assert.deepStrictEqual(sel.members, ['mard', 'coco'], 'setMixIds drops compat members');
  assert.strictEqual(B.mixId(), 'mix:mard+coco', 'mixId reflects the live selection (deduped)');
  assert.strictEqual(B.byId('mix'), sel, "byId('mix') resolves to the live selection");
  // 显式形式缓存：同 id 稳定对象身份（存档恢复/OG 渲染复用同一对象）
  const cached = B.byId('mix:mard+coco');
  assert.strictEqual(B.byId('mix:mard+coco'), cached, 'explicit mix form cached (stable object identity)');
  assert.notStrictEqual(cached, sel, 'the registry cache is per-id (live selection is a separate build)');
  // MIX_CACHE 有界（LRU，容量 8）：c0 + 7 个互异形式填满；续期 c0 后插入第
  // 9 键 -> 被逐出的必须是最久未用的 f1，而非刚续期的 c0；逐出后重建恒等
  const fill = ['mix:mard+manman', 'mix:mard+youken', 'mix:manman+youken', 'mix:manman+coco',
    'mix:youken+coco', 'mix:mard+manman+youken', 'mix:mard+manman+coco'];
  const f1 = B.byId(fill[0]);
  fill.slice(1).forEach(k => B.byId(k)); // 缓存满 8 席（c0 最旧）
  assert.strictEqual(B.byId('mix:mard+coco'), cached, 'refreshing c0 returns the memoized object');
  B.byId('mix:manman+youken+coco'); // 第 9 键 -> 逐出 LRU 最旧（fill[0]，c0 已续期）
  assert.strictEqual(B.byId('mix:mard+coco'), cached, 'the refreshed entry survived the eviction');
  const f1b = B.byId(fill[0]);
  assert.notStrictEqual(f1b, f1, 'the least-recently-used form was the one evicted');
  // brand 对象携带每次构建的闭包（convert/buildPalette），deepStrictEqual 对
  // 函数按引用比较 —— 恒等性钉在业务键序列上（mix.test.js 的确定性口径）
  assert.deepStrictEqual(f1b.ORDER.map(e => e.brand + e.code), f1.ORDER.map(e => e.brand + e.code),
    'an evicted mix form rebuilds identically (same union, same order)');
  assert.strictEqual(f1b.full, f1.full, 'rebuilt form keeps the same palette size');
  // 恢复会话默认选择，避免影响本文件后续 byId('mix') 的语义
  B.setMixIds(['mard', 'manman', 'youken', 'coco']);
}
console.log('   6 brands x counts/self-match/tiers/specials + compat + conversion + convert/mix cache LRU');
