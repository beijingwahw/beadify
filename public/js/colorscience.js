/* Beadify · palette runtime (formerly the ColorScience facade)
   Owns the ACTIVE palette: the entry list every renderer/legend/export reads
   plus its matcher-ready context ({LAB,RGB,LIN,C}, built by the ONE shared
   constructor in colormath.js — the same one the worker uses). The old
   mutable window.BEAD_PALETTE global is gone: modules import the accessors
   and get live state by call time. */
import * as CM from './colormath.js';
import {byId,DEFAULT_BRAND_ID,DEFAULT_TIER} from './brands.js';

// seeded with the app default (MARD 96) so any pre-init read stays sane
let PAL=byId(DEFAULT_BRAND_ID).buildPalette(DEFAULT_TIER);
let CTX=CM.buildPaletteCtx(PAL);

// install a new active palette (brand/tier/nospec change) and rebuild the ctx.
// Build-then-commit: a throw (malformed hex / non-array) must leave the
// PREVIOUS PAL/CTX pair coherent — committing PAL first used to leave
// getPalette() answering the new entries while ctx() still served the old
// matcher, silently mixing palette indices with foreign Lab coordinates
// (same atomicity the worker's rejected-init path guarantees)
export function setPalette(entries){
  const next=CM.buildPaletteCtx(entries);
  CTX=next;
  PAL=entries;
}
// the active palette entries (hex/code/name/brand...)
export function getPalette(){return PAL}
// the active matcher context — hand this to pipeline/advisor calls as `pal`
export function ctx(){return CTX}
