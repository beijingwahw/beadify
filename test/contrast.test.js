'use strict';
/* Contrast / a11y-exposure regression pins for public/css/style.css (P2-16, P2-17).
 *
 * P2-16 math (WCAG 2.x relative luminance, reproduced from the round-5 audit
 * .audit/20-FULL-RETRAVERSAL.md §2.E #16 — recomputed here from the live CSS
 * vars so future palette edits stay guarded):
 *   channel: c/255 <= 0.03928 ? (c/255)/12.92 : ((c/255 + 0.055)/1.055)^2.4
 *   L = 0.2126*R + 0.7152*G + 0.0722*B
 *   composite "selected" bg = alpha blend of --accent-soft rgba(245,166,35,.14)
 *   over a base bg var, blended per-channel in gamma (sRGB) space:
 *   out = fg*a + base*(1-a)
 * Over --bg-card #2a2420 (lightest base -> lightest composite -> WORST case;
 * the audit's own method): composite = rgb(70,54,32), L = 0.040813 (audit said
 * 0.0405 — rounding). Then the OLD secondary tints on that composite:
 *   --text-dim  #a99c8f L=0.341939 -> (0.391939)/(0.090813) = 4.32:1 (audit 4.33)
 *   --text-mute #9c897b L=0.263843 -> (0.313843)/(0.090813) = 3.46:1 (audit 3.47)
 * both below AA 4.5:1 for normal-size text (these tints are used at 10-12.5px,
 * i.e. NOT the 3:1 "large text" bracket). The selected-state replacements:
 *   --text-dim-strong  #b5a89b -> 4.98:1 vs card-composite (worst base)
 *   --text-mute-strong #b4a396 -> 4.75:1 vs card-composite (worst base)
 *
 * Thresholds chosen:
 *  - strong vars vs the accent-soft composite over EVERY base bg var: >= 4.5
 *    (the finding's deliverable; all three composites checked, not just the
 *    worst, because the selected cards sit over different parents).
 *  - legacy --text-dim/--text-mute on PLAIN base bgs: >= 4.5. The audit's
 *    static-background contract already claimed AA there and the current
 *    values hold (dim 6.71/6.23/5.72; mute 5.37/4.99/4.58 vs
 *    bg/bg-elev/bg-card — mute-on-bg-card at 4.58 is the tightest), so we pin
 *    AA for both tokens rather than exempting mute: nothing in the app uses
 *    them exclusively at large sizes.
 *
 * P2-17: .loader-overlay (role="status" aria-live="polite") and .toast (same
 * role) used to rest at opacity:0 only, which keeps them in the accessibility
 * tree — a screen reader saw 正在生成拼豆图纸… the whole time. The fix keeps
 * them display-visible but a11y-hidden at rest via visibility:hidden, with
 * visibility listed in the transition (discretely animatable: it stays
 * visible through the fade-out, then flips to hidden) so the fade still
 * renders. JS only toggles a .show class (app.js — not touched).
 */
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const css = fs.readFileSync(path.join(__dirname, '..', 'public', 'css', 'style.css'), 'utf8');

// ---------- helpers ----------
function hexRgb(h) {
  const m = /^#([0-9a-fA-F]{6})$/.exec(h);
  assert.ok(m, `malformed hex color ${h}`);
  return [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16)); // m[1] excludes '#'
}

function relLum(rgb) {
  const ch = (v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * ch(rgb[0]) + 0.7152 * ch(rgb[1]) + 0.0722 * ch(rgb[2]);
}

function contrast(l1, l2) {
  const hi = Math.max(l1, l2);
  const lo = Math.min(l1, l2);
  return (hi + 0.05) / (lo + 0.05);
}

// full text of the :root custom-property block
const rootBlock = /:root\s*\{([^}]*)\}/.exec(css);
assert.ok(rootBlock, ':root block found in style.css');

function rootVar(name) {
  const m = new RegExp(`--${name}:\\s*([^;]+);`).exec(rootBlock[1]);
  assert.ok(m, `--${name} defined in :root`);
  return m[1].trim();
}

function rootHex(name) {
  return hexRgb(rootVar(name));
}

// one CSS rule's declaration block by exact selector (dots escaped); the
// line-start anchor (^ with m flag — every rule in this stylesheet starts a
// line) keeps a bare `.bc-sub` from matching inside `.brand-card.active .bc-sub`,
// and the required "{" keeps `.toast` off `.toast-action` / `.toast.show`
function ruleBlock(selector) {
  const re = new RegExp('^[ \\t]*' + selector.replace(/\./g, '\\.') + '\\s*\\{([^}]*)\\}', 'm');
  const m = re.exec(css);
  assert.ok(m, `rule \`${selector}\` present in style.css`);
  return m[1];
}

const AA = 4.5;

// ---------- 1. P2-16: strong secondary tints vs accent-soft composite ----------
const accentSoft = /^rgba\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*,\s*([\d.]+)\s*\)$/.exec(rootVar('accent-soft'));
assert.ok(accentSoft, '--accent-soft is a literal rgba() (composite math needs the alpha)');
const softRgb = [+accentSoft[1], +accentSoft[2], +accentSoft[3]];
const softAlpha = +accentSoft[4];

// composite = accent-soft painted over a base bg var
const compositeOver = (base) => softRgb.map((c, i) => c * softAlpha + base[i] * (1 - softAlpha));

const bases = { '--bg': rootHex('bg'), '--bg-elev': rootHex('bg-elev'), '--bg-card': rootHex('bg-card') };
const strong = { '--text-dim-strong': rootHex('text-dim-strong'), '--text-mute-strong': rootHex('text-mute-strong') };

for (const [baseName, baseRgb] of Object.entries(bases)) {
  const compL = relLum(compositeOver(baseRgb));
  for (const [varName, rgb] of Object.entries(strong)) {
    const ratio = contrast(relLum(rgb), compL);
    assert.ok(ratio >= AA,
      `${varName} ${rgb} vs ${baseName}+accent-soft composite: ${ratio.toFixed(2)}:1 >= ${AA}:1`);
  }
}

// ---------- 2. P2-16: legacy tints still hold AA on PLAIN backgrounds ----------
const legacy = { '--text-dim': rootHex('text-dim'), '--text-mute': rootHex('text-mute') };
for (const [baseName, baseRgb] of Object.entries(bases)) {
  const baseL = relLum(baseRgb);
  for (const [varName, rgb] of Object.entries(legacy)) {
    const ratio = contrast(relLum(rgb), baseL);
    assert.ok(ratio >= AA,
      `${varName} ${rgb} vs plain ${baseName}: ${ratio.toFixed(2)}:1 >= ${AA}:1 (static-bg contract must not regress)`);
  }
}

// ---------- 3. P2-16: strong vars are wired into the selected-state rules ----------
// (and the plain-state rules below must keep the legacy tints — the fix repaints
// only selected states, not the whole app)
const sel = (selector, decl, varName) => {
  const block = ruleBlock(selector);
  assert.ok(new RegExp(`${decl}:\\s*var\\(${varName}\\)`).test(block),
    `\`${selector}\` sets ${decl}:var(${varName}) — fix cannot silently detach`);
};
sel('.mode-card.active .mode-desc', 'color', '--text-dim-strong');
sel('.brand-card.active .bc-sub', 'color', '--text-mute-strong');
sel('.conv-opt.active .co-sub', 'color', '--text-mute-strong');
// pinned palette rows are the same persistent accent-soft selected state
sel('.palette-item.pinned .pi-code', 'color', '--text-mute-strong');

sel('.mode-desc', 'color', '--text-dim');
sel('.bc-sub', 'color', '--text-mute');
sel('.co-sub', 'color', '--text-mute');
sel('.pi-code', 'color', '--text-mute');

// ---------- 4. P2-17: loader + toast are a11y-hidden at rest, visible when shown ----------
for (const [base, shown] of [['.loader-overlay', '.loader-overlay.show'], ['.toast', '.toast.show']]) {
  const baseBlock = ruleBlock(base);
  const shownBlock = ruleBlock(shown);
  assert.ok(/visibility:\s*hidden/.test(baseBlock), `${base} base state has visibility:hidden (opacity alone leaves it in the a11y tree)`);
  assert.ok(/visibility:\s*visible/.test(shownBlock), `${shown} sets visibility:visible`);
  // visibility must ride the transition, else the fade-out snaps instead of rendering
  assert.ok(/transition:[^}]*\bvisibility\b[^}]*(?:;|$)/.test(baseBlock), `${base} transition includes visibility (discrete anim keeps the fade-out)`);
}

console.log('   contrast: selected-state secondary text clears AA 4.5:1 on the accent-soft composite, plain-state tints pinned, loader/toast a11y-hidden at rest');
