/* Beadify · shopping-list image painter (shoppingimage.js) */
'use strict';
/* Draws the 采购清单 as a standalone multi-column card (dark export theme
   shared with renderer.exportCanvas). The layout engine (measure cache,
   16M-px area cap, column-major flow, Y ladder, footnote) lives in
   cardpaint.js, shared with compareimage.js — the two painters used to
   carry two private copies of it. This file keeps only the shopping
   columns: swatch + 品牌/色号 (+ ellipsized 图纸原色号 on cross-brand lists)
   and the 需求/库存/需购 number columns. The only DOM touch is
   document.createElement('canvas') so tests drive it with a recording mock
   context. */
import {TEXT,MUTED,HOT,PAD,ROW_H,SWATCH,GAP,mw,fit,swatch,paintCard,splitCols} from './cardpaint.js';

const COL_GAP=20;
const ROWS_PER_COL=34,MAX_COLS=8;
// 图纸原色号 column's width ceiling (px) — exported so the geometry test
// pins the painter's real bound instead of a hand-copied literal
export const SRC_MAX=120;
const F={title:'bold 15px sans-serif',sum:'11px sans-serif',head:'11px sans-serif',code:'11px sans-serif',num:'11px monospace',foot:'10px sans-serif'};

export function buildShoppingImageCanvas(o){
  const rows=o.rows||[];
  const {cols,colRows}=splitCols(rows.length,ROWS_PER_COL,MAX_COLS);
  const cv=document.createElement('canvas');const e=cv.getContext('2d');
  const brandCol=!!o.brandCol,cross=!!o.cross;
  const codeHead=brandCol?'色号':o.brandName+' 色号';
  // ---- measure phase: every column width comes from its real texts ----
  let codeW=mw(e,F.head,codeHead),brandW=0,srcW=0;
  rows.forEach(r=>{
    codeW=Math.max(codeW,mw(e,F.code,r.entry.code));
    if(brandCol)brandW=Math.max(brandW,mw(e,F.code,r.entry.brandName||o.brandName));
    if(cross)srcW=Math.max(srcW,mw(e,F.code,r.sources.join(' + ')));
  });
  codeW+=GAP;
  if(brandCol)brandW=Math.max(brandW,mw(e,F.head,'品牌'))+GAP;
  if(cross)srcW=Math.min(SRC_MAX,Math.max(srcW,mw(e,F.head,'图纸原色号')))+GAP;
  // numeric columns: header vs widest value (stock may carry a trailing '*')
  const nums=[['需求',r=>String(r.need)],['库存',r=>String(r.owned)+(r.unentered?' *':'')],['需购',r=>String(r.short)]];
  const numW=nums.map(([h])=>mw(e,F.head,h)+GAP);
  rows.forEach(r=>nums.forEach(([_,f],i)=>{numW[i]=Math.max(numW[i],mw(e,F.num,f(r)))}));
  const colW=SWATCH+GAP+brandW+codeW+srcW+numW.reduce((s,w)=>s+w,0);
  const title='采购清单 · '+o.brandName;
  // summary default: the export API is test-driven, a missing summary used
  // to paint the literal string "undefined" (compareimage already guarded)
  const sumText=o.summary||'';
  // footnote participates in the width floor too (compareimage's twMin does
  // this): a narrow list used to size the card off the title alone, and the
  // longer 未录入库存 footnote painted past the right edge
  const footNote=o.unentered?'* 未录入库存按 0 计':null;
  paintCard(cv,e,{
    rows,cols,colRows,colW,colGap:COL_GAP,
    title,titleFont:F.title,
    summary:sumText,sumFont:F.sum,
    footnote:footNote,footFont:F.foot,
    // header row may be wider than a single data column
    twMin:Math.max(mw(e,F.title,title)+PAD*2,mw(e,F.sum,sumText)+PAD*2,
      footNote?mw(e,F.foot,footNote)+PAD*2:0),
    header(e2,colX,listY){
      const textX=colX+SWATCH+GAP,brandX=textX,codeX=textX+brandW,srcX=codeX+codeW;
      const shortR=colX+colW,stockR=shortR-numW[2],needR=stockR-numW[1];
      // column header
      e2.fillStyle=MUTED;e2.font=F.head;
      if(brandCol)e2.fillText('品牌',brandX,listY);
      e2.fillText(codeHead,codeX,listY);
      if(cross)e2.fillText('图纸原色号',srcX,listY);
      e2.fillText('需求',needR-mw(e2,F.head,'需求'),listY);
      e2.fillText('库存',stockR-mw(e2,F.head,'库存'),listY);
      e2.fillText('需购',shortR-mw(e2,F.head,'需购'),listY);
    },
    row(e2,colX,i,y,r){
      const cy=y+ROW_H/2;
      const textX=colX+SWATCH+GAP,brandX=textX,codeX=textX+brandW,srcX=codeX+codeW;
      const shortR=colX+colW,stockR=shortR-numW[2],needR=stockR-numW[1];
      swatch(e2,colX,cy,r.entry.hex);
      e2.fillStyle=TEXT;e2.font=F.code;
      if(brandCol)e2.fillText(r.entry.brandName||o.brandName,brandX,y+5);
      e2.fillText(r.entry.code,codeX,y+5);
      if(cross)e2.fillText(fit(e2,F.code,r.sources.join(' + '),srcW-GAP),srcX,y+5);
      e2.font=F.num;e2.fillStyle=MUTED;
      const need=String(r.need),stock=String(r.owned)+(r.unentered?' *':''),short=String(r.short);
      e2.fillText(need,needR-mw(e2,F.num,need),y+5);
      e2.fillText(stock,stockR-mw(e2,F.num,stock),y+5);
      e2.fillStyle=r.short>0?HOT:MUTED;
      e2.fillText(short,shortR-mw(e2,F.num,short),y+5);
    }
  });
  return cv;
}
