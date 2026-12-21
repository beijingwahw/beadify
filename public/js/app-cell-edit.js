/* Changes are in the printed board's coordinate system, regardless of zoom or rotation. */
import {checkCell,physicalCell,fit,locate,printEditIndex,printEditImpact} from './cell-edit.js';
import {labelInk,patternColorKeys} from './pattern-color-keys.js';
import {hexToRgb} from './colormath.js';
const messages={
  same:'请选择另一个豆色，或留空。',
  stock:'这个色号没有多余库存，不能增加用量。',
  color:'只可选择图纸已经使用的色号。',
  empty:'至少保留一颗珠。',
  bounds:'这格不在图纸范围内。'
};
const clamp=(v,n)=>Math.max(0,Math.min(n-1,v));
function boardRanges(boards){
  const ranges=[];
  for(let i=0;i<boards.length;i++){
    const start=boards[i];
    while(i+1<boards.length&&boards[i+1]===boards[i]+1)i++;
    ranges.push(start===boards[i]?String(start):start+'–'+boards[i]);
  }
  return ranges.join('、');
}
function paperChange({boards,total}){
  return '重印色卡和'+(boards.length===total&&total>1?'全部 '+total+' 板':'第 '+boardRanges(boards)+' 板');
}

export const cellEditMixin={
  bindCellEdit(){
    const e=this.el;
    this._compactCell=window.matchMedia?.('(max-width: 780px)');
    this._compactCell?.addEventListener('change',()=>{if(this.cellActive())this.drawEditPoint()});
    e.cellEditBtn.addEventListener('click',()=>this.openCellEdit());
    e.cellEditClose.addEventListener('click',()=>this.closeCellEdit());
    e.cellEditOverlay.addEventListener('click',ev=>{if(ev.target===e.cellEditOverlay)this.closeCellEdit()});
    e.cellEditOverview.addEventListener('click',ev=>{
      const s=this._cellEdit,cv=e.cellEditOverview,r=cv.getBoundingClientRect();
      if(!s?.fit||!r.width||!r.height)return;
      const p=locate((ev.clientX-r.left)*cv.width/r.width,(ev.clientY-r.top)*cv.height/r.height,s.fit,s.w,s.h);
      if(p)this.setEditPoint(p.x,p.y);
    });
    const coordinates=()=>{
      if(!this.setEditPoint(e.cellEditX.valueAsNumber-1,e.cellEditY.valueAsNumber-1)){
        this.drawEditPoint();e.cellEditNotice.textContent='请填写图纸范围内的行列。';
      }
    };
    e.cellEditX.addEventListener('change',coordinates);e.cellEditY.addEventListener('change',coordinates);
    e.cellEditColor.addEventListener('change',()=>this.drawEditChoice());
    e.cellEditApply.addEventListener('click',()=>this.applyCellEdit());
    e.cellEditReplacementBtn?.addEventListener('click',()=>this.exportPaperReplacement());
    e.cellEditWindow.addEventListener('keydown',ev=>{
      const delta={ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]};
      if(!Object.hasOwn(delta,ev.key)||!this.cellActive())return;
      const s=this._cellEdit,[dx,dy]=delta[ev.key];
      ev.preventDefault();ev.stopPropagation();this.setEditPoint(clamp(s.x+dx,s.w),clamp(s.y+dy,s.h));
    });
  },
  openCellEdit(){
    if(!this.state.result||this._genQueued||this._exportBlocked())return;
    const {gridW:w,gridH:h,result:data}=this.state;
    this._cellEdit={w,h,data,tok:this._palTok,x:(w-1)>>1,y:(h-1)>>1};
    this.el.toast?.classList.remove('show');
    this.el.cellEditNotice.textContent='';
    this.el.cellEditOverlay.hidden=false;
    this.refreshCellEdit();
  },
  closeCellEdit(){
    if(this.el.cellEditOverlay)this.el.cellEditOverlay.hidden=true;
    this._cellEdit=null;
  },
  cellActive(){
    const s=this._cellEdit;
    return !!(s&&this.state.result===s.data&&s.tok===this._palTok&&this.state.gridW===s.w&&this.state.gridH===s.h&&!this._resultStale());
  },
  cellLabel(i){
    if(i<0)return '留空';
    const bead=this.pal()[i],key=this._cellEdit.keys.get(i);
    return bead?(key?key+' · ':'')+(bead.brandName?bead.brandName+' ':'')+bead.code:'不可用色号';
  },
  refreshCellEdit(){
    const e=this.el,s=this._cellEdit;
    if(!e.cellEditOverlay||e.cellEditOverlay.hidden)return;
    if(!this.cellActive()){this.closeCellEdit();return}
    s.counts=new Map(this.getColorCounts());s.keys=patternColorKeys(s.data,this.pal().length);
    s.paperIndex=printEditIndex(s.data,s.w,s.h,this.renderer.BOARD_SIZE);
    const option=(i,label)=>{const o=document.createElement('option');o.value=String(i);o.textContent=label;return o};
    e.cellEditColor.replaceChildren(option(-1,'留空 · 移除珠'),...[...s.keys.keys()].map(i=>option(i,this.cellLabel(i))));
    e.cellEditX.max=String(s.w);e.cellEditY.max=String(s.h);
    const cv=e.cellEditOverview,ctx=cv.getContext('2d'),im=ctx.createImageData(cv.width,cv.height);
    s.fit=fit(s.w,s.h,cv.width,cv.height);
    const rgb=this.pal().map(p=>hexToRgb(p.hex));
    for(let y=0;y<cv.height;y++)for(let x=0;x<cv.width;x++){
      const p=locate(x+.5,y+.5,s.fit,s.w,s.h),c=p?rgb[s.data[p.y*s.w+p.x]]:null;
      const off=(y*cv.width+x)*4,bg=(((x>>2)+(y>>2))%2?38:51);
      im.data[off]=c?.[0]??bg;im.data[off+1]=c?.[1]??bg;im.data[off+2]=c?.[2]??bg;im.data[off+3]=255;
    }
    s.overview=im;
    this.drawEditPoint();this.syncCellPaperReplacement();
  },
  setEditPoint(x,y){
    const s=this._cellEdit;
    if(!this.cellActive()||!Number.isInteger(x)||!Number.isInteger(y)||x<0||y<0||x>=s.w||y>=s.h)return false;
    s.x=x;s.y=y;this.el.cellEditNotice.textContent='';this.drawEditPoint();return true;
  },
  drawEditPoint(){
    if(!this.cellActive())return;
    const s=this._cellEdit,e=this.el,pal=this.pal(),cv=e.cellEditOverview,ctx=cv.getContext('2d');
    const n=s.data[s.y*s.w+s.x],p=physicalCell(s.w,s.x,s.y,this.renderer.BOARD_SIZE);
    e.cellEditX.value=String(s.x+1);e.cellEditY.value=String(s.y+1);e.cellEditColor.value=String(n);
    e.cellEditActive.textContent='第 '+p.board+' 板 · 第 '+p.row+' 行 / '+p.col+' 列 · '+this.cellLabel(n);
    e.cellEditWindow.setAttribute('aria-label','附近的豆。总图第 '+(s.y+1)+' 行 / '+(s.x+1)+' 列。用方向键选择。');
    const span=this._compactCell?.matches?3:5,cols=Math.min(span,s.w),rows=Math.min(span,s.h);
    const left=Math.max(0,Math.min(s.w-cols,s.x-(span>>1))),top=Math.max(0,Math.min(s.h-rows,s.y-(span>>1)));
    const nodes=[];
    for(let y=top;y<top+rows;y++)for(let x=left;x<left+cols;x++){
      const i=s.data[y*s.w+x],b=document.createElement('button');
      b.type='button';b.tabIndex=-1;b.className='cell-edit-peg';b.textContent=String(s.keys.get(i)||'·');
      b.setAttribute('aria-pressed',String(x===s.x&&y===s.y));
      b.setAttribute('aria-label','第 '+(y+1)+' 行 / '+(x+1)+' 列，'+this.cellLabel(i));
      if(pal[i]){b.style.backgroundColor=pal[i].hex;b.style.color=labelInk(pal[i].hex)}
      b.addEventListener('click',()=>{this.setEditPoint(x,y);e.cellEditWindow.focus({preventScroll:true})});
      nodes.push(b);
    }
    e.cellEditWindow.style.setProperty('--cell-edit-cols',String(cols));e.cellEditWindow.replaceChildren(...nodes);
    ctx.putImageData(s.overview,0,0);
    const x=s.fit.left+(s.x+.5)*s.fit.dw/s.w,y=s.fit.top+(s.y+.5)*s.fit.dh/s.h;
    ctx.strokeStyle='#000';ctx.lineWidth=3;ctx.strokeRect(x-3,y-3,6,6);
    ctx.strokeStyle='#fff';ctx.lineWidth=1;ctx.strokeRect(x-3,y-3,6,6);
    this.drawEditChoice();
  },
  editChoice(){
    if(!this.cellActive())return {reason:'bounds'};
    const value=this.el.cellEditColor.value;
    return checkCell({...this._cellEdit,to:value===''?NaN:Number(value),stock:this.stockArrayForPalette()});
  },
  drawEditChoice(){
    const q=this.editChoice(),e=this.el;
    e.cellEditApply.disabled=!!q.reason;
    if(q.reason){
      e.cellEditReason.classList.remove('cell-edit-paper-warning');
      e.cellEditReason.textContent=messages[q.reason];
    }else this.showCellPaperChange(this.editPaperChange(q.at));
  },
  showCellPaperChange(paper,applied=false){
    const note=this.el.cellEditReason;
    note.classList.toggle('cell-edit-paper-warning',paper.shifted>0);
    const label=paper.shifted?paper.shifted+' 个图例编号'+(applied?'已变化。':'会变。'):'图例编号不变。';
    const hasReplacement=applied&&this.el.cellEditReplacement&&!this.el.cellEditReplacement.hidden;
    note.textContent=hasReplacement?'本次修正：'+label:label+'\n若已打印，'+paperChange(paper)+'。';
  },
  syncCellPaperReplacement(){
    const {cellEditReplacement:panel,cellEditReplacementHint:hint,cellEditReplacementBtn:button}=this.el;
    if(!panel||!this.cellActive())return;
    const replacement=this.paperReplacement?.();
    panel.hidden=!replacement;
    if(!replacement)return;
    const {format,mono,pitch}=replacement.base.edition;
    hint.textContent='仅适用于本次最近下载的完整 PDF。\n'+
      (format==='letter'?'Letter':'A4')+(pitch===null?'':' · '+pitch+' mm')+(mono?' · 省墨':'');
    if(!this._paperFileBusy){
      button.disabled=false;
      button.textContent='下载色卡和第 '+boardRanges(replacement.boards)+' 板';
    }
  },
  editPaperChange(at){
    const s=this._cellEdit;
    return printEditImpact(s.data,s.w,this.renderer.BOARD_SIZE,at,s.counts,s.keys,s.paperIndex);
  },
  applyCellEdit(){
    if(this._genQueued||this._exportBlocked())return;
    const q=this.editChoice(),s=this._cellEdit;
    if(q.reason){this.drawEditChoice();return}
    const from=this.cellLabel(s.data[q.at]),to=this.cellLabel(q.to),oldKey=this.asmKey?.();
    const paper=this.editPaperChange(q.at);
    this.pushSnapshot();s.data[q.at]=q.to;
    const progress=this.carryAssemblyAfterCellEdit?.(oldKey,q.at);
    this.invalidateCounts();this.pushPattern();this.updatePalette();this.updatePills();
    this.el.undoBtn.disabled=false;this._refreshResultOverlays();
    let details='可撤销。';
    if(progress?.separate)details='新版有自己的拼搭进度，未合并。请复核这行。';
    else if(progress?.failed)details='未能保存沿用的进度；旧版进度仍保留。';
    else if(progress?.review)details='保留其他 '+progress.kept+' 行已确认记录。'+(progress.occupied?'这行请重新确认。':'这行已留空，请核对是否取下原珠。');
    else if(progress?.kept)details='保留未修改的 '+progress.kept+' 行已确认记录。';
    this.el.cellEditNotice.textContent='已改一格：'+from+' → '+to+'。'+details;
    this.showCellPaperChange(paper,true);
    this.el.cellEditColor.focus({preventScroll:true});
  }
};
