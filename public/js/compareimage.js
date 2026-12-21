/* Beadify · compare-table image painter (compareimage.js) */
'use strict';
/* Draws the 品牌色号对照表 as a standalone multi-column card (dark export
   theme shared with shoppingimage/renderer.exportCanvas). The layout engine
   (measure cache, 16M-px area cap, column-major flow, Y ladder, footnote)
   lives in cardpaint.js, shared with shoppingimage.js — the two painters
   used to carry two private copies of it. This file keeps only the compare
   columns: source label+hex (+ 用量 on the used tab) and one cell per target
   brand (swatch + code, ΔE unless the match is strict, exact/near green).
   The only DOM touch is document.createElement('canvas') so tests drive it
   with a recording mock context. */
import {BG,TEXT,MUTED,HOT,PAD,ROW_H,SWATCH,GAP,mw,swatch,paintCard,splitCols} from './cardpaint.js';

// OK = --ok green of .cmp-code.exact — exported so the geometry test pins
// the painter's real constant instead of a hand-copied literal
export const OK='#5eb887';
const DE_GAP=4,COL_GAP=24;
const ROWS_PER_COL=40,MAX_COLS=8;
const F={title:'bold 15px sans-serif',sum:'11px sans-serif',head:'11px sans-serif',
  code:'11px monospace',hex:'9px monospace',de:'9px monospace',num:'11px monospace',foot:'10px sans-serif'};
const NOTE='绿色 = 严格色号对照（官方对应/同源色样）· ΔE = CIELAB 最近色近似对照，ΔE<1.5 基本同色 · HEX 为屏幕参考值，采购请以实物色卡为准';

export function buildCompareImageCanvas(o){
  const rows=o.rows||[],others=o.others||[],usedTab=!!o.usedTab;
  const {cols,colRows}=splitCols(rows.length,ROWS_PER_COL,MAX_COLS);
  const cv=document.createElement('canvas');const e=cv.getContext('2d');
  // ---- measure phase: every column width comes from its real texts ----
  let codeW=mw(e,F.head,o.srcName||'对照源'),hexW=0;
  rows.forEach(r=>{
    codeW=Math.max(codeW,mw(e,F.code,r.label));
    hexW=Math.max(hexW,mw(e,F.hex,r.hex));
  });
  codeW+=GAP;
  const srcW=SWATCH+GAP+codeW+GAP+hexW;
  let cntW=0;
  if(usedTab){
    cntW=mw(e,F.head,'用量')+GAP;
    rows.forEach(r=>{cntW=Math.max(cntW,mw(e,F.num,String(r.cnt))+GAP)});
  }
  // per-target-brand cell: swatch + code (+ ΔE when the match is not strict)
  const cells=others.map((name,j)=>{
    let cw=mw(e,F.head,name),dw=0;
    rows.forEach(r=>{
      const c=r.convs?r.convs[j]:null;
      cw=Math.max(cw,mw(e,F.code,c?c.code:''));
      if(c&&!c.strict)dw=Math.max(dw,mw(e,F.de,(c.dE||0).toFixed(1)));
    });
    cw+=GAP;
    if(dw)dw+=DE_GAP;
    return{name,cw,dw,w:SWATCH+GAP+cw+dw};
  });
  const colW=srcW+cntW+cells.reduce((s,c)=>s+c.w+GAP,0);
  // per-column x offsets (shift with the column; rebuilt in the header hook)
  let offs=[],cntRight=0;
  paintCard(cv,e,{
    rows,cols,colRows,colW,colGap:COL_GAP,
    title:'品牌色号对照表 · '+(o.srcName||''),titleFont:F.title,
    summary:o.summary||'',sumFont:F.sum,
    footnote:NOTE,footFont:F.foot,
    twMin:Math.max(mw(e,F.title,'品牌色号对照表 · '+(o.srcName||''))+PAD*2,
      mw(e,F.sum,o.summary||'')+PAD*2,
      mw(e,F.foot,NOTE)+PAD*2),
    header(e2,colX,listY){
      const codeX=colX+SWATCH+GAP;
      let x=colX+srcW+cntW;
      cntRight=x-GAP;
      offs=cells.map(cell=>{const x0=x;x+=cell.w+GAP;return x0});
      // column header (source name hot, like .cmp-src)
      e2.fillStyle=HOT;e2.font=F.head;e2.fillText(o.srcName||'对照源',codeX,listY);
      if(usedTab){e2.fillStyle=MUTED;e2.fillText('用量',cntRight-mw(e2,F.head,'用量'),listY)}
      cells.forEach((cell,j)=>{e2.fillStyle=MUTED;e2.fillText(cell.name,offs[j]+SWATCH+GAP,listY)});
    },
    row(e2,colX,i,y,r){
      const cy=y+ROW_H/2;
      const codeX=colX+SWATCH+GAP,hexX=codeX+codeW;
      // source cell: swatch + label + screen-reference hex (like .cmp-srccell)
      swatch(e2,colX,cy,r.hex);
      e2.fillStyle=TEXT;e2.font=F.code;e2.fillText(r.label,codeX,y+5);
      e2.fillStyle=MUTED;e2.font=F.hex;e2.fillText(r.hex,hexX,y+6);
      if(usedTab){
        e2.font=F.num;e2.fillStyle=HOT;
        const s=String(r.cnt);
        e2.fillText(s,cntRight-mw(e2,F.num,s),y+5);
      }
      // one cell per other brand: strict/near codes go green (like .exact),
      // non-strict matches carry their ΔE distance in muted grey
      for(let j=0;j<cells.length;j++){
        const cc=(r.convs||[])[j],x0=offs[j],cx=x0+SWATCH+GAP;
        swatch(e2,x0,cy,cc?cc.hex:BG);
        e2.font=F.code;
        e2.fillStyle=cc&&(cc.strict||cc.dE<1.5)?OK:TEXT;
        e2.fillText(cc?cc.code:'',cx,y+5);
        if(cc&&!cc.strict){
          e2.fillStyle=MUTED;e2.font=F.de;
          e2.fillText((cc.dE||0).toFixed(1),cx+cells[j].cw,y+6);
        }
      }
    }
  });
  return cv;
}
