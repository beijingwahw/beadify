/* Beadify · card painter engine (cardpaint.js) */
'use strict';
/* Shared dark-theme card layout engine behind compareimage.js and
   shoppingimage.js — both painters used to carry a full private copy of the
   measure → area-cap → column-flow machinery, so a fix to one silently
   missed the other. This module owns everything geometric: the
   (font,text)→width measure cache, the 16M-px area cap with floor'd device
   dims, the title/summary/columns/footnote Y ladder and the column-major
   drawing loop (per-column header hook + separator + row callback). Column
   definitions, fonts and row anatomy stay in the per-file painters.
   Pure painter module: no DOM touch at all — callers hand in the canvas they
   created, so tests drive everything with a recording mock context. */
export const BG='#0a0908',TEXT='#f0e9e0',MUTED='#a99c8f',HOT='#f5a623';
export const SC=2;                  // device-pixel scale, same as pattern PNG export
export const MAX_PX=16*1024*1024;   // area cap, same bound as the renderer backing store
export const PAD=16,ROW_H=22,SWATCH=13,GAP=6;

// measured-text cache: a full-card export measures rows×(2+brands×2) texts
// in ALTERNATING fonts — every font switch used to flush the canvas's
// internal width cache (thousands of measureText calls, each preceded by a
// font re-parse). Metrics depend only on (font,text), so each pair is
// measured once and reused across rows, columns and exports. BOUNDED (LRU,
// the CONVERT_CACHE pattern): callers hand in ARBITRARY user strings (codes,
// summaries, filter words), so the key space is not finite — a hit refreshes
// its position, an insert past the cap drops the least-recently-used pair
// (which is simply re-measured next time). 4096 covers a full-union card's
// working set (~1.2k row labels + every brand's finite code set) with room
// to spare while keeping the cache a fixed-size allocation.
const WIDTHS=new Map();
export const WIDTHS_MAX=4096;
// WIDTHS 本体一并导出：容量上界/LRU 语义只能从 Map 的驻留观察（mw 的返回值
// 是确定性数字，命中与重算不可区分）—— 测试据此钉死有界契约
export const WIDTHS_CACHE=WIDTHS;
export function mw(e,font,s){
  const k=font+'\n'+String(s);
  let w=WIDTHS.get(k);
  if(w!==undefined){WIDTHS.delete(k);WIDTHS.set(k,w);return w} // LRU refresh
  e.font=font;w=e.measureText(String(s)).width;
  if(WIDTHS.size>=WIDTHS_MAX)WIDTHS.delete(WIDTHS.keys().next().value);
  WIDTHS.set(k,w);
  return w;
}

// clip s to maxW with a trailing ellipsis (source codes can stack up long
// "A + B + …"): binary-search the longest prefix whose ellipsized form fits —
// the ellipsized width grows monotonically with the prefix, and the old
// per-character loop cost one measureText per character of overlong strings.
export function fit(e,font,s,maxW){
  s=String(s);
  if(mw(e,font,s)<=maxW)return s;
  let lo=1,hi=s.length-1,best=1; // best=1 mirrors the old floor: s[0]+'…'
  while(lo<=hi){
    const mid=(lo+hi)>>1;
    if(mw(e,font,s.slice(0,mid)+'…')<=maxW){best=mid;lo=mid+1}
    else hi=mid-1;
  }
  return s.slice(0,best)+'…';
}

// swatch dot: colored circle + thin dark rim (shared row anatomy)
export function swatch(e,x,cy,fill){
  e.fillStyle=fill;e.beginPath();e.arc(x+SWATCH/2,cy,SWATCH/2,0,Math.PI*2);e.fill();
  e.strokeStyle='rgba(0,0,0,.2)';e.lineWidth=1;e.stroke();
}

// rows flow column-major into extra columns; per-file painters own the row
// density (ROWS_PER_COL) and the column ceiling (MAX_COLS)
export function splitCols(n,perCol,maxCols){
  const cols=Math.max(1,Math.min(maxCols,Math.ceil(n/perCol)));
  return {cols,colRows:Math.max(1,Math.ceil(n/cols))};
}

// shared frame: measured logical size → area-capped device size → title +
// summary + column loop + optional footnote. o = {rows,cols,colRows,colW,
// colGap,twMin,title,titleFont,summary,sumFont,footnote,footFont,
// header(e,colX,listY),row(e,colX,i,y,r)}
export function paintCard(cv,e,o){
  const rows=o.rows,cols=o.cols,colRows=o.colRows;
  const sumY=PAD+22,listY=sumY+22,rowY0=listY+24;
  const footY=rowY0+colRows*ROW_H+8;
  // ---- logical size: title/summary/footnote may each be wider than a column ----
  const tw=Math.max(PAD*2+cols*o.colW+(cols-1)*o.colGap,o.twMin);
  const th=o.footnote?footY+10+12:rowY0+colRows*ROW_H+PAD;
  // cap device pixels by area: shrink the uniform scale, never clip content
  let esc=SC;
  if(tw*esc*th*esc>MAX_PX)esc=Math.sqrt(MAX_PX/(tw*th));
  // floor (not round): the cap IS the Safari 16.7M-px total-canvas ceiling,
  // and rounding each factor up half a pixel can push the product past it,
  // where toBlob() starts returning null
  cv.width=Math.max(1,Math.floor(tw*esc));cv.height=Math.max(1,Math.floor(th*esc));
  e.scale(esc,esc);
  // ---- paint ----
  e.textBaseline='top';
  e.fillStyle=BG;e.fillRect(0,0,tw,th);
  e.fillStyle=TEXT;e.font=o.titleFont;e.fillText(o.title,PAD,PAD);
  e.fillStyle=MUTED;e.font=o.sumFont;e.fillText(o.summary||'',PAD,sumY);
  for(let c=0;c<cols;c++){
    const colX=PAD+c*(o.colW+o.colGap);
    o.header(e,colX,listY); // per-file column headers
    e.fillStyle='rgba(255,255,255,.08)';e.fillRect(colX,listY+17,o.colW,1);
    const end=Math.min(rows.length,(c+1)*colRows);
    for(let i=c*colRows;i<end;i++)o.row(e,colX,i,rowY0+(i-c*colRows)*ROW_H,rows[i]);
  }
  if(o.footnote){e.fillStyle=MUTED;e.font=o.footFont;e.fillText(o.footnote,PAD,footY+10)}
}
