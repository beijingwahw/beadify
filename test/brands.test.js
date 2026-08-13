'use strict';
const assert = require('node:assert');
global.window = global; // browser shim
require('../public/js/colormath.js');
require('../public/js/brands.js');
const B = global.BRANDS;
assert.ok(B, 'BRANDS exported');
assert.ok(global.BEAD_PALETTE && global.BEAD_PALETTE.length === 96, 'default palette = MARD 96');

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

// cross-brand nearest match returns one entry per other brand
const mardProbe = B.byId('mard').FULL[0];
const other = B.LIST.find(b => b.id !== 'mard');
assert.ok(other.nearestHex(mardProbe.hex).entry, 'cross-brand nearestHex works');

// unknown brand id falls back to mard
assert.strictEqual(B.byId('nope').id, 'mard', 'fallback brand');
console.log('   6 brands x counts/self-match/tiers/specials + compat + conversion');
