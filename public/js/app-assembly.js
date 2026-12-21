/* Beadify · assembly (app-assembly.js) */
'use strict';
/* Beadify · assembly mixin (app-assembly.js) — merged into App by app.js. */
import {BeadRenderer} from './renderer.js';
import {labelInk,patternColorKeys,rowPegs,needsDarkPegBoundary} from './pattern-color-keys.js';
import {assemblyBoards,rowBit,validDone,countRows,firstBuildRow,nextBuildRow,previousBuildRow,carryEditedProgress} from './assembly-progress.js';

const PROGRESS_STORE='beadify:assembly:v1';
const sameRows=(a,b)=>a.length===b.length&&a.every((bits,i)=>bits===b[i]);

export const assemblyMixin={
    openAssembly(){
      // boards render FROM state.result — opening while a generate is in
      // flight would build them for the PREVIOUS grid and then stride the
      // new result with the old gridW (sheared pattern, progress saved under
      // the new size's key)
      if(this._pendingJob||this._sourcePrep){this.toast('正在生成图纸，请稍候…');return}
      if(!this.state.result){this.toast('请先生成图纸');return}
      // palette-token guard (same contract as openShopping/the exports):
      // boards/chips label result indices through the LIVE palette — after a
      // brand/tier switch those indices name different beads, and the guided
      // build would place the wrong colors. Also covers the double-rAF
      // dispatch window where _pendingJob is still null.
      if(this._resultStale()){this.toast('调色板已切换，请重新生成后再开始装配');return}
      this.asmBoards=this.asmBuildBoards();
      this.asm={board:0,row:0,done:[]};
      if(this.el.asmMapPanel)this.el.asmMapPanel.open=false;
      this.asmHighlightColor=null;
      this.asmRestore();
      this.el.asmShowGrid.checked=this.state.asmGrid;
      this.asmUpdateSortBtn();
      this.asmApplyFocus();
      this.el.assemblyOverlay.hidden=false;
      // The completed document is already visible. Keep a prior ordinary
      // success receipt off the physical board; leave errors and actions.
      const toast=this.el.toast,line=toast?.textContent||'';
      if((line.startsWith('图纸已生成')||line==='分板 PDF 已导出'||line==='替换页 PDF 已导出')&&
        !toast.querySelector('.toast-action'))toast.classList.remove('show');
      document.body.classList.add('asm-open'); // lock background scroll while assembling
      requestAnimationFrame(()=>this.asmRenderAll());
    },
    // a new result landed while the overlay is open (applyResult): rebuild
    // the board geometry for the possibly-different grid, clamp the resumed
    // row/board into the new bounds, and repaint
    _refreshAssembly(){
      if(!this.state.result){this.closeAssembly();return}
      this.asmBoards=this.asmBuildBoards();
      this.asmRestore(); // clamps into the new geometry
      this.asmSyncHighlight();
      this.asmRenderAll();
    },
    closeAssembly(){
      this.closeAsmSupply?.();
      this.closeAsmReset?.(false);
      this.el.assemblyOverlay.hidden=true;
      document.body.classList.remove('asm-open');
    },
    asmToggleSort(){
      this.state.asmSort=this.state.asmSort==='count'?'order':'count';
      this.saveSettings();
      this.asmUpdateSortBtn();
      this.renderAsmColors();
      this.renderAssembly();
      this.asmQueueCanvasFit();
    },
    asmUpdateSortBtn(){
      this.el.asmSortBtn.textContent=this.state.asmSort==='count'?'数量降序':'出现顺序';
      this.el.asmSortBtn.setAttribute('aria-label',this.state.asmSort==='count'?'色卡：按数量排序':'色卡：按出现顺序排列');
      this.el.asmSortBtn.classList.toggle('on',this.state.asmSort==='count');
      // state must not ride on the class alone — same pattern as the palette
      // chips below (screen readers announce the toggle)
      this.el.asmSortBtn.setAttribute('aria-pressed',this.state.asmSort==='count'?'true':'false');
    },
    asmToggleFocus(){
      this.state.asmFocus=!this.state.asmFocus;
      this.saveSettings();
      this.asmApplyFocus();
      this.asmRenderAll(); // canvas area changes -> re-fit
    },
    asmApplyFocus(){
      this.el.assemblyPanel.classList.toggle('asm-focus',this.state.asmFocus);
      this.el.asmFocusBtn.classList.toggle('on',this.state.asmFocus);
      this.el.asmFocusBtn.setAttribute('aria-pressed',this.state.asmFocus?'true':'false');
    },
    asmBuildBoards(){
      const {gridW:w,gridH:h,result}=this.state;
      this._asmDims={w,h};
      this._asmHasHoles=result.some(idx=>idx<0);
      this._asmDarkByHex=new Map();
      this._asmKeys=patternColorKeys(result,this.pal?.()?.length);
      return assemblyBoards(result,w,h,BeadRenderer.BOARD_SIZE);
    },
    asmTotalRows(){return this.asmBoards.reduce((s,b)=>s+countRows(b.occupied),0)},
    asmDoneRows(){return this.asmBoards.reduce((s,b,i)=>s+countRows((this.asm.done?.[i]||0)&b.occupied),0)},
    asmConfirmed(board,row){return !!((this.asm.done?.[board]||0)&rowBit(row))},
    asmMoveTo(target,live){
      if(!target)return;
      const latest=live||this.asmLiveRows();
      this.asm.board=target.board;this.asm.row=target.row;
      this.asmSyncHighlight();this.asmSave(latest);this.asmRenderAll();
    },
    asmNext(){
      const {board,row}=this.asm,b=this.asmBoards[board],bit=rowBit(row);
      // Honor the button shown before checking storage: a stale “next
      // unfinished” control must NOT confirm a row that another tab unmarked.
      const mark=!!((b.occupied&bit)&&!this.asmConfirmed(board,row));
      const live=this.asmLiveRows();
      const changed=mark&&!this.asmConfirmed(board,row);
      if(changed)this.asm.done[board]|=bit;
      const next=nextBuildRow(this.asmBoards,this.asm.done,board,row);
      if(next){this.asmMoveTo(next,live);return}
      if(changed){this.asmSave(live);this.toast('已确认所有有豆的行')}
      this.asmRenderAll();
    },
    asmUnmark(){
      const {board,row}=this.asm;
      if(!this.asmConfirmed(board,row))return;
      const live=this.asmLiveRows();
      if(this.asmConfirmed(board,row)){
        this.asm.done[board]&=~rowBit(row);
        this.asmSave(live);
      }
      this.asmRenderAll();this.el.asmNext?.focus();
    },
    asmBrowseNext(){
      const {board,row}=this.asm;
      for(let i=board;i<this.asmBoards.length;i++){
        const b=this.asmBoards[i];
        for(let r=i===board?row+1:0;r<b.rows;r++)if(b.occupied&rowBit(r)){
          this.asmMoveTo({board:i,row:r});return;
        }
      }
    },
    asmPrev(){this.asmMoveTo(previousBuildRow(this.asmBoards,this.asm.board,this.asm.row))},
    asmJumpBoard(board){
      if(board<0||board>=this.asmBoards.length)return;
      const live=this.asmLiveRows();
      this.asmMoveTo({board,row:firstBuildRow(this.asmBoards[board],this.asm.done?.[board]||0)},live);
    },
    asmNextBoard(){this.asmJumpBoard(this.asm.board+1)},
    asmPrevBoard(){this.asmJumpBoard(this.asm.board-1)},
    // per-color highlight within the current row
    asmCurrentRowHas(idx){
      const b=this.asmBoards[this.asm.board];
      const gr=b.rowStart+this.asm.row;
      const data=this.state.result,gridW=this.state.gridW;
      for(let lc=0;lc<b.cols;lc++){if(data[gr*gridW+(b.colStart+lc)]===idx)return true}
      return false;
    },
    // keep a followed color across rows while it still appears; drop it otherwise
    asmSyncHighlight(){
      if(this.asmHighlightColor!=null&&!this.asmCurrentRowHas(this.asmHighlightColor))this.asmHighlightColor=null;
    },
    asmToggleHighlight(idx){
      this.asmHighlightColor=(this.asmHighlightColor===idx)?null:idx;
      this.renderAsmColors();
      this.renderAsmGuide();
      this.renderAssembly();
    },
    // progress persistence keyed by grid size AND pattern content (clamped
    // on restore). Entries are timestamped and the map is LRU-capped: every
    // distinct size ever used added a key forever (one per beadSize preset ×
    // image aspect), and under quota pressure the silent catch in asmSaveAll
    // just dropped every later save — progress stopped persisting with zero
    // feedback
    // Share progress only for the same physical chart. Same-index charts
    // can place different bead colors after switching brands or reordering.
    // This lightweight non-security fingerprint just keys browser storage.
    asmFp(physical=true){
      const d=this.state.result,used=new Set();
      let h=0x811c9dc5;
      const add=n=>{h^=n;h=Math.imul(h,0x01000193)>>>0};
      for(let i=0;i<d.length;i++){add(d[i]);if(physical&&d[i]>=0)used.add(d[i])}
      if(physical&&used.size){
        const pal=this.pal?.()||[];
        for(const i of used){
          const bead=pal[i];if(!bead)continue;
          const identity=[bead.brand||this.state.brand,bead.code,bead.hex];
          for(const value of identity){add(257);const key=String(value||'');for(let k=0;k<key.length;k++)add(key.charCodeAt(k))}
        }
      }
      return h.toString(16);
    },
    asmKey(physical=true){return this.state.gridW+'x'+this.state.gridH+'-'+this.asmFp(physical)},
    ASM_PROGRESS_MAX:32,
    carryAssemblyAfterCellEdit(oldKey,at){
      if(!oldKey)return null;
      const {gridW:w,gridH:h,result}=this.state,newKey=this.asmKey(),size=BeadRenderer.BOARD_SIZE;
      if(oldKey===newKey||!Number.isInteger(at)||at<0||at>=w*h)return null;
      const all=this.asmLoadAll(),previous=all[oldKey],existing=all[newKey];
      // An identical chart may have been assembled independently before.
      // Preserve its own progress; never silently merge or erase it.
      const boards=assemblyBoards(result,w,h,size);
      if(existing?.v===2&&validDone(boards,existing.done).some(Boolean))return {separate:true};
      const y=Math.floor(at/w),x=at%w;
      const board=Math.floor(y/size)*Math.ceil(w/size)+Math.floor(x/size),row=y%size;
      const progress=carryEditedProgress(boards,previous,board,row);
      if(!progress)return null;
      // Keep the previous revision's confirmations intact and warm in the
      // LRU so immediately undoing the edit restores its exact progress.
      all[oldKey]={...previous,ts:Date.now()};
      if(!this._asmStoreRecord(progress,all,newKey))return {failed:true};
      return progress;
    },
    asmLoadAll(){try{const a=JSON.parse(localStorage.getItem(PROGRESS_STORE)||'{}');return a&&typeof a==='object'&&!Array.isArray(a)?a:{}}catch(e){return{}}},
    asmSaveAll(o,quiet=false){
      try{localStorage.setItem(PROGRESS_STORE,JSON.stringify(o));return true}
      catch(e){
        // surface once per session instead of swallowing: a full quota means
        // every later progress save is also silently lost
        if(!quiet&&!this._asmQuotaWarned){this._asmQuotaWarned=true;this.toast('本地存储已满，拼搭进度可能无法保存')}
        return false;
      }
    },
    asmLiveRows(all=this.asmLoadAll(),key=this.asmKey()){
      const record=all[key],base=validDone(this.asmBoards,record?.v===2?record.done:null);
      const pending=this._asmPendingRows;
      // Save failure never discards a click in the active tab. It may retry
      // while the confirmed snapshot is unchanged, but cannot undo a newer
      // real edit or reset originating in another tab.
      if(pending?.key===key&&sameRows(base,pending.base))this.asm.done=pending.done.slice();
      else{
        this._asmPendingRows=null;this.asm.done=base.slice();
        if(pending?.key===key)this.toast('另一标签页的进度已更新，未保存的更改未覆盖它');
      }
      return {all,key,base};
    },
    asmSave({all,key,base}){
      const done=validDone(this.asmBoards,this.asm.done);
      const saved=this._asmStoreRecord({board:this.asm.board,row:this.asm.row,done},all,key);
      this._asmPendingRows=!saved&&!sameRows(done,base)?
        {key,base,done,board:this.asm.board,row:this.asm.row}:null;
    },
    asmPortableProgress(){
      const key=this.asmKey(),saved=this.asmLoadAll()[key],record=saved?.v===2?saved:null;
      const pending=this._asmPendingRows;
      if(pending?.key!==key)return {record,source:'saved'};
      // Download is a backup, not a storage retry. Carry this tab's exact
      // row clicks only while the saved physical snapshot still agrees.
      const {result,gridW:w,gridH:h}=this.state;
      const boards=assemblyBoards(result,w,h,BeadRenderer.BOARD_SIZE);
      if(!sameRows(validDone(boards,record?.done),pending.base))
        return {record,source:'newer'};
      return {record:{board:pending.board,row:pending.row,done:pending.done},source:'pending'};
    },
    asmRefreshStoredRows(){
      if(this.el.assemblyOverlay.hidden||!this.asmBoards||!this.state.result||this._resultStale())return;
      const prior=this.asm.done;
      this.asmLiveRows();
      if(sameRows(prior,this.asm.done))return;
      // Don't rebuild the color chips or row-strip, and don't move the
      // cursor: a person may be placing a color or reading a specific row.
      this.updateAsmLabels();this.renderAsmSupply?.();this.renderAssembly();this.asmQueueCanvasFit();
    },
    _asmStoreRecord(progress,all=this.asmLoadAll(),key=this.asmKey()){
      all[key]={v:2,board:progress.board,row:progress.row,done:progress.done,ts:Date.now()};
      const keys=Object.keys(all);
      if(keys.length>this.ASM_PROGRESS_MAX){
        keys.sort((a,b)=>(all[a].ts||0)-(all[b].ts||0));
        for(const k of keys.slice(0,keys.length-this.ASM_PROGRESS_MAX))delete all[k];
      }
      return this.asmSaveAll(all);
    },
    asmRestore(){
      const all=this.asmLoadAll(),key=this.asmKey(),current=all[key];
      const old=all[this.asmKey(false)];
      // Older versions could mistake jumping ahead for real progress. Keep
      // their cursor but never invent confirmed rows on upgrade.
      const p=current||(old?.v!==2?old:null);
      this.asmLiveRows(all,key);
      if(p&&this.asmBoards.length){
        const bi=Math.max(0,Math.min(p.board|0,this.asmBoards.length-1));
        this.asm.board=bi;
        this.asm.row=Math.max(0,Math.min(p.row|0,this.asmBoards[bi].rows-1));
      }else{
        const start=nextBuildRow(this.asmBoards,this.asm.done,0,-1);
        this.asm.board=start?.board||0;this.asm.row=start?.row||0;
      }
    },
    openAsmReset(){
      if(!this.el.asmResetOverlay?.hidden)return;
      const {key,base}=this.asmLiveRows(),n=this.asmDoneRows();
      if(!n){this.asmRenderAll();return}
      this._asmResetDraft={key,base};
      this.el.asmResetScope.textContent='将清空这张图纸已确认的 '+n+' 行。此操作不能撤销。';
      this.el.asmResetError.textContent='';
      this.el.asmResetConfirm.disabled=false;
      // Old export/assembly toasts may overlap this disclosure in a narrow
      // viewport. The dialog has its own live feedback for save failures.
      this.el.toast?.classList.remove('show');
      this.el.asmResetOverlay.hidden=false;
      // The first focusable control is the non-destructive choice.
    },
    closeAsmReset(restore=true){
      if(!this.el.asmResetOverlay||this.el.asmResetOverlay.hidden)return;
      this._asmResetDraft=null;this.el.asmResetOverlay.hidden=true;
      if(restore&&!this.el.assemblyOverlay.hidden){
        const target=this.el.asmReset?.hidden?this.el.asmMapToggle:this.el.asmReset;
        target?.focus({preventScroll:true});
      }
    },
    asmResetProgress(){
      const draft=this._asmResetDraft;
      if(!draft||this.el.asmResetOverlay?.hidden||!this.state.result)return;
      const {all,key,base}=this.asmLiveRows(),legacy=this.asmKey(false);
      // Only confirmed rows are being destroyed. A second tab simply
      // browsing to another row has not changed the scope of this review.
      if(draft.key!==key||!sameRows(draft.base,base)){
        this.el.asmResetError.textContent='记录刚更新，未清空。请先返回核对最新进度。';
        this.el.asmResetConfirm.disabled=true;
        this.el.asmResetCancel.focus();
        this.asmRenderAll();
        return;
      }
      delete all[key];if(all[legacy]?.v!==2)delete all[legacy];
      if(!this.asmSaveAll(all,true)){
        this.el.asmResetError.textContent='未能写入本机存储，进度未清空。';
        return;
      }
      this._asmPendingRows=null;this.asmRestore();this.asmSyncHighlight();
      if(this.el.asmMapPanel)this.el.asmMapPanel.open=false;
      this.asmRenderAll();
      this.closeAsmReset();
    },
    asmToggleGuide(){
      const show=!this.state.asmGuide||this.state.asmFocus;
      this.state.asmGuide=show;
      if(show&&this.state.asmFocus){this.state.asmFocus=false;this.asmApplyFocus()}
      this.saveSettings();
      this.asmRenderAll();
    },
    asmPegs(){
      const b=this.asmBoards[this.asm.board];
      return rowPegs(this.state.result,this.state.gridW,b,this.asm.row,this._asmKeys);
    },
    asmRowColors(){
      const order=new Map();
      for(const {idx,key,column} of this.asmPegs()){
        if(idx<0)continue;
        if(!order.has(idx))order.set(idx,{idx,key,cnt:0,columns:[]});
        const slot=order.get(idx);slot.cnt++;slot.columns.push(column);
      }
      return [...order.values()];
    },
    renderAsmGuide(){
      const {asmGuidePanel:panel,asmGuideStrip:strip,asmGuideBtn:button}=this.el;
      if(!panel||!strip||!button)return;
      const show=Boolean(this.state.asmGuide&&!this.state.asmFocus);
      button.setAttribute('aria-pressed',show?'true':'false');
      button.classList.toggle('on',show);
      panel.hidden=!show;
      this.el.assemblyPanel?.classList.toggle('asm-guide-on',show);
      if(!show)return;
      const pal=this.pal(),position=this.asm.board+':'+this.asm.row;
      const left=position===this._asmGuidePos?strip.scrollLeft:0;
      this._asmGuidePos=position;
      strip.replaceChildren(...this.asmPegs().map(({column,idx,key})=>{
        const tile=document.createElement('li');
        tile.className='asm-peg';
        tile.dataset.column=String(column);
        const label=document.createElement('span');
        label.className='asm-peg-column';label.textContent=String(column);
        const peg=document.createElement('strong');
        peg.className='asm-peg-token';
        const info=pal[idx];
        if(info&&key){
          tile.dataset.key=String(key);
          peg.textContent=String(key);
          peg.style.backgroundColor=info.hex;
          peg.style.color=labelInk(info.hex);
          tile.setAttribute('aria-label',`第 ${column} 列，图例编号 ${key}，${info.brandName?info.brandName+' ':''}${info.code}`);
        }else{
          tile.classList.add('asm-peg-empty');peg.textContent='–';
          tile.setAttribute('aria-label',`第 ${column} 列，留空`);
        }
        tile.classList.toggle('asm-peg-target',idx>=0&&idx===this.asmHighlightColor);
        tile.classList.toggle('asm-peg-mute',this.asmHighlightColor!=null&&idx!==this.asmHighlightColor);
        tile.append(label,peg);
        return tile;
      }));
      strip.scrollLeft=left;
    },
    renderAsmColors(){
      const list=this.el.asmColors,focused=document.activeElement?.getAttribute?.('data-asm-color');list.innerHTML='';
      const PAL=this.pal();
      let cols=this.asmRowColors();
      if(this.state.asmSort==='count')cols=cols.slice().sort((a,b)=>b.cnt-a.cnt);
      if(!cols.length){list.innerHTML='<span class="asm-color-empty">这一行没有豆子（透明）</span>';return}
      cols.forEach(({idx,cnt,key,columns=[]})=>{
        const p=PAL[idx];if(!p)return;
        // brand-prefix mixed-palette codes (labelOf 口径): a mixed row can
        // hold mard-A1 AND coco-A1 — two different beads both showing a bare
        // "A1" chip made the highlight toggle a coin flip
        const label=p.brandName?p.brandName+' '+p.code:p.code;
        // a real <button> (was a click-only <span>): keyboard users could
        // never reach the highlight feature, and the overlay-wide keydown
        // used to hijack Enter/Space into asmNext anyway (exempted now)
        const chip=document.createElement('button');
        chip.type='button';
        chip.className='asm-chip'+(this.asmHighlightColor===idx?' active':'');
        const numbered=this.state.asmGuide&&key?String(key):'';
        const where=columns.length?`，第 ${columns.join('、')} 列`:'';
        chip.title=label+where;
        chip.setAttribute('data-asm-color',String(idx));
        chip.setAttribute('aria-pressed',this.asmHighlightColor===idx?'true':'false');
        chip.setAttribute('aria-label',`${numbered?'图例编号 '+numbered+'，':''}${label} ×${cnt}${where}`);
        chip.innerHTML=`<span class="asm-chip-sw" style="background:${p.hex};color:${labelInk(p.hex)}">${numbered}</span><span class="asm-chip-code">${label}</span><span class="asm-chip-cnt">×${cnt}</span>`;
        chip.addEventListener('click',()=>this.asmToggleHighlight(idx));
        list.appendChild(chip);
        if(focused===String(idx))chip.focus?.({preventScroll:true});
      });
    },
    _asmMapIsPopover(){
      return window.matchMedia?.('(max-width:459px), (min-width:460px) and (max-width:900px) and (max-height:440px)').matches||false;
    },
    renderAsmMap(){
      const map=this.el.asmBoardMap;
      if(!map)return;
      if(this._asmMapBoards!==this.asmBoards){
        this._asmMapBoards=this.asmBoards;
        const across=this.asmBoards.reduce((n,b)=>Math.max(n,b.bc+1),1);
        map.style.setProperty('--asm-map-cols',String(across));
        map.replaceChildren(...this.asmBoards.map(b=>{
          const tile=document.createElement('button');
          tile.type='button';tile.className='asm-map-tile';tile.dataset.board=String(b.index+1);
          const number=document.createElement('strong');number.textContent=String(b.index+1);
          const status=document.createElement('span');status.className='asm-map-status';
          tile.append(number,status);
          tile.addEventListener('click',()=>{
            this.asmJumpBoard(b.index);
            this.el.asmMapPanel.open=false;this.el.asmMapToggle.focus();
          });
          return tile;
        }));
      }
      this.asmBoards.forEach((b,i)=>{
        const tile=map.children[i],current=this.asm.board===i;
        const work=countRows(b.occupied),done=countRows((this.asm.done?.[i]||0)&b.occupied);
        if(current)tile.setAttribute('aria-current','location');else tile.removeAttribute('aria-current');
        const complete=work>0&&work===done;
        tile.classList.toggle('asm-map-complete',complete);
        tile.classList.toggle('asm-map-empty',work===0);
        tile.lastChild.textContent=work?(complete?'✓':done+'/'+work):'空';
        tile.setAttribute('aria-label',`第 ${i+1} 板，布局第 ${b.br+1} 行第 ${b.bc+1} 列，${work?'已确认 '+done+' / '+work+' 行':'不需要放豆'}`);
        tile.title=`第 ${i+1} 板 · 全图第 ${b.colStart+1}–${b.colStart+b.cols} 列、第 ${b.rowStart+1}–${b.rowStart+b.rows} 行`;
      });
    },
    updateAsmLabels(){
      const {board,row}=this.asm,b=this.asmBoards[board];
      this.el.asmBoardLabel.textContent='板 '+(board+1)+'/'+this.asmBoards.length;
      this.el.asmRowLabel.textContent='行 '+(row+1)+'/'+b.rows;
      const done=this.asmDoneRows(),total=this.asmTotalRows(),confirmed=this.asmConfirmed(board,row);
      const hasBeads=!!(b.occupied&rowBit(row)),remaining=done<total;
      const percent=total?Math.round(100*done/total):0;
      this.el.asmProgressFill.style.width=percent+'%';
      this.el.asmProgress?.setAttribute('aria-valuenow',String(percent));
      this.el.asmProgress?.setAttribute('aria-valuetext',`已确认 ${done} / ${total} 行`);
      this.el.asmHint.textContent=total?'已确认 '+done+' / '+total+' 个有豆的行'+
        (confirmed?' · 本行已拼':!hasBeads?' · 本行留空':' · 放完这行再确认'):'整张图纸都留空，不需要拼豆。';
      if(this.el.asmNext){
        this.el.asmNext.textContent=!total?'无需拼豆':remaining?(hasBeads&&!confirmed?'确认本行 ✓':'去未完成行 ›'):'全部已拼 ✓';
        this.el.asmNext.disabled=!remaining;
      }
      if(this.el.asmUnmark)this.el.asmUnmark.disabled=!confirmed;
      if(this.el.asmReset)this.el.asmReset.hidden=done===0;
      if(this.el.asmPrevBoard)this.el.asmPrevBoard.disabled=board===0;
      if(this.el.asmNextBoard)this.el.asmNextBoard.disabled=board===this.asmBoards.length-1;
      if(this.el.asmPrev)this.el.asmPrev.disabled=!previousBuildRow(this.asmBoards,board,row);
      this.renderAsmMap();
    },
    // Finish the controls that can change the available layout before
    // sampling the board. This holds even when a native ResizeObserver is
    // delivered later (short portrait WebKit sometimes shows the old size
    // while guided row and progress labels were already on the next state).
    asmRenderAll(){
      if(!this.asmSyncBoardGeometry())return;
      this.renderAsmGuide();
      this.renderAsmColors();
      this.updateAsmLabels();
      this.renderAsmSupply?.();
      this.renderAssembly();
      this.asmQueueCanvasFit();
    },
    asmQueueCanvasFit(){
      if(this._asmFitFrame)return;
      this._asmFitFrame=requestAnimationFrame(()=>{
        this._asmFitFrame=0;
        if(this.el.assemblyOverlay.hidden)return;
        const stage=this.el.asmStage,cv=this.el.asmCanvas,dpr=window.devicePixelRatio||1;
        const w=stage.clientWidth,h=stage.clientHeight;
        if(w&&h&&(cv.width!==Math.round(w*dpr)||cv.height!==Math.round(h*dpr)))this.renderAssembly();
      });
    },
    asmSyncBoardGeometry(){
      if(!this.asmBoards)return false;
      // stale-geometry defense: boards built for another grid size (a regen
      // landing between open and paint, or a restore) would stride the result
      // wrongly — rebuild + clamp instead of drawing a sheared pattern
      if(this._asmDims&&(this._asmDims.w!==this.state.gridW||this._asmDims.h!==this.state.gridH)){
        this.asmBoards=this.asmBuildBoards();
        this.asmRestore();
        // third leg of the _refreshAssembly trio: a followed color may no
        // longer sit on the restored row — without this the highlight went
        // silently dead (hlActive false) until the next navigation
        this.asmSyncHighlight();
      }
      return true;
    },
    renderAssembly(){
      if(!this.asmSyncBoardGeometry())return;
      const cv=this.el.asmCanvas,stage=this.el.asmStage;
      const W=stage.clientWidth,H=stage.clientHeight;
      if(!W||!H)return;
      const dpr=window.devicePixelRatio||1;
      cv.width=Math.round(W*dpr);cv.height=Math.round(H*dpr);
      cv.style.width=W+'px';cv.style.height=H+'px';
      const ctx=cv.getContext('2d');
      ctx.setTransform(dpr,0,0,dpr,0,0);
      ctx.fillStyle='#0a0908';ctx.fillRect(0,0,W,H);
      const b=this.asmBoards[this.asm.board];
      const PAL=this.pal(),data=this.state.result,gridW=this.state.gridW;
      const pl=30,pr=12,pt=23,pb=10; // reserve local peg-coordinate labels
      const cell=Math.max(1,Math.min((W-pl-pr)/b.cols,(H-pt-pb)/b.rows));
      const ox=pl+(W-pl-pr-cell*b.cols)/2;
      const oy=pt+(H-pt-pb-cell*b.rows)/2;
      // current-row highlight band
      ctx.fillStyle='rgba(245,166,35,.13)';
      ctx.fillRect(ox-3,oy+this.asm.row*cell-1,cell*b.cols+6,cell+2);
      const hl=this.asmHighlightColor;
      const hlActive=hl!=null&&this.asmCurrentRowHas(hl);
      const edge=Math.min(1.3,Math.max(.44,cell*.08));
      // Protect a true dark core and a full backing-pixel gap to any
      // adjacent row. At very small low-DPI sizes keep the original art.
      const edgeOuter=Math.min(cell*.42,cell/2-1/dpr);
      const matteEdges=this._asmHasHoles&&!hlActive&&(edgeOuter-edge)*dpr>=1.35;
      const darkOcclusion=hex=>{
        const cached=this._asmDarkByHex.get(hex);
        if(cached!==undefined)return cached;
        const value=needsDarkPegBoundary(hex);this._asmDarkByHex.set(hex,value);return value;
      };
      for(let lr=0;lr<b.rows;lr++){
        const gr=b.rowStart+lr;
        const isCur=lr===this.asm.row,done=this.asmConfirmed(this.asm.board,lr);
        for(let lc=0;lc<b.cols;lc++){
          const at=gr*gridW+b.colStart+lc,idx=data[at];
          if(idx<0)continue;
          const p=PAL[idx];if(!p)continue;
          const cx=ox+lc*cell+cell/2,cy=oy+lr*cell+cell/2,r=cell*0.42;
          if(hlActive){
            if(isCur&&idx===hl){
              // target bead: full color + bright ring so it pops
              ctx.globalAlpha=1;
              ctx.fillStyle=p.hex;
              ctx.beginPath();ctx.arc(cx,cy,r,0,Math.PI*2);ctx.fill();
              ctx.strokeStyle='#ffffff';
              ctx.lineWidth=Math.max(1.5,cell*0.10);
              ctx.beginPath();ctx.arc(cx,cy,r+Math.max(1,cell*0.09),0,Math.PI*2);ctx.stroke();
              ctx.strokeStyle='rgba(245,166,35,.95)';
              ctx.lineWidth=Math.max(1,cell*0.06);
              ctx.beginPath();ctx.arc(cx,cy,r,0,Math.PI*2);ctx.stroke();
            }else{
              // everything else recedes
              ctx.globalAlpha=0.15;
              ctx.fillStyle=p.hex;
              ctx.beginPath();ctx.arc(cx,cy,r,0,Math.PI*2);ctx.fill();
            }
            ctx.globalAlpha=1;
          }else{
            ctx.globalAlpha=done?0.25:1;
            ctx.fillStyle=p.hex;
            ctx.beginPath();ctx.arc(cx,cy,r,0,Math.PI*2);ctx.fill();
            if(cell>8&&!done){ctx.fillStyle='rgba(255,255,255,.15)';ctx.beginPath();ctx.arc(cx-r*0.3,cy-r*0.3,r*0.32,0,Math.PI*2);ctx.fill()}
            ctx.globalAlpha=1;
            if(isCur){ctx.strokeStyle='rgba(245,166,35,.6)';ctx.lineWidth=Math.max(1,cell*0.06);ctx.beginPath();ctx.arc(cx,cy,r,0,Math.PI*2);ctx.stroke()}
            else if(matteEdges&&!done&&((lc>0&&data[at-1]<0)||(lc+1<b.cols&&data[at+1]<0)||
              (lr>0&&data[at-gridW]<0)||(lr+1<b.rows&&data[at+gridW]<0))&&darkOcclusion(p.hex)){
              // Distinguish a filled near-black bead from its empty
              // neighbor inside this same board, without changing its RGB
              // center, paper, or the appearance of followed/confirmed rows.
              ctx.strokeStyle='#887e71';ctx.lineWidth=edge;
              ctx.beginPath();ctx.arc(cx,cy,edgeOuter-edge/2,0,Math.PI*2);ctx.stroke();
            }
          }
        }
      }
      if(this.state.asmGrid&&cell>=6){
        ctx.lineWidth=1;
        for(let lc=0;lc<=b.cols;lc++){
          ctx.strokeStyle=lc%5===0?'rgba(255,255,255,.30)':'rgba(255,255,255,.10)';
          ctx.beginPath();ctx.moveTo(ox+lc*cell,oy);ctx.lineTo(ox+lc*cell,oy+b.rows*cell);ctx.stroke();
        }
        for(let lr=0;lr<=b.rows;lr++){
          ctx.strokeStyle=lr%5===0?'rgba(255,255,255,.30)':'rgba(255,255,255,.10)';
          ctx.beginPath();ctx.moveTo(ox,oy+lr*cell);ctx.lineTo(ox+b.cols*cell,oy+lr*cell);ctx.stroke();
        }
      }
      // The active physical coordinate has priority over landmarks. On a
      // short landscape phone adjacent rows can be just 3 CSS pixels apart.
      // Measure actual ink, not a fixed grid size, and leave a small gap.
      const ordinary=Math.max(9,Math.min(13,Math.round(cell*.76)));
      const active=Math.max(11,Math.min(15,Math.round(cell*.84)));
      const inkGap=1.5;
      const visible=(occupied,lo,hi,limit)=>{
        if(lo<1||hi>limit-1||occupied.some(([a,b])=>lo<b+inkGap&&hi>a-inkGap))return false;
        occupied.push([lo,hi]);return true;
      };
      const marks=n=>[...new Set([0,n-1,...Array.from({length:Math.floor(n/5)},(_,i)=>4+i*5)])];
      if(cell>=2){
        ctx.textAlign='right';ctx.textBaseline='middle';
        const occupied=[],row=(index,current=false)=>{
          const y=oy+(index+.5)*cell,label=String(index+1);
          ctx.font=(current?'600 ':'')+(current?active:ordinary)+'px sans-serif';
          const m=ctx.measureText(label);
          if(visible(occupied,y-m.actualBoundingBoxAscent,y+m.actualBoundingBoxDescent,H)){
            ctx.fillStyle=current?'#f5a623':'rgba(240,233,224,.67)';
            ctx.fillText(label,ox-8,y);
          }
        };
        row(this.asm.row,true);
        const landmarks=new Set(marks(b.rows));landmarks.delete(this.asm.row);
        for(const index of landmarks)row(index);
        if(cell>=11)for(let index=0;index<b.rows;index++)
          if(index!==this.asm.row&&!landmarks.has(index))row(index);
      }
      if(cell>=4){
        ctx.fillStyle='rgba(240,233,224,.67)';ctx.font=ordinary+'px sans-serif';ctx.textAlign='center';ctx.textBaseline='bottom';
        const occupied=[];
        for(const index of marks(b.cols)){
          const x=ox+(index+.5)*cell,label=String(index+1),m=ctx.measureText(label);
          if(visible(occupied,x-m.actualBoundingBoxLeft,x+m.actualBoundingBoxRight,W))ctx.fillText(label,x,oy-7);
        }
      }
    },

    // ---- image loading with size guard ----

    bindAssembly(){
      window.addEventListener?.('storage',event=>{
        if(event.storageArea===localStorage&&(event.key===PROGRESS_STORE||event.key===null))this.asmRefreshStoredRows();
      });
      // guided assembly
      // the 板/行 position chip is a plain span next to a static canvas: make
      // it a polite live region so arrow-key row/board changes are announced
      // to screen readers (set JS-side; index.html stays untouched)
      const pos=document.querySelector?document.querySelector('.asm-pos'):null;
      if(pos)pos.setAttribute('aria-live','polite');
      this.el.assemblyBtn.addEventListener('click',()=>this.openAssembly());
      this.el.asmClose.addEventListener('click',()=>this.closeAssembly());
      this.el.assemblyOverlay.addEventListener('click',e=>{if(e.target===this.el.assemblyOverlay)this.closeAssembly()});
      this.el.asmPrev.addEventListener('click',()=>this.asmPrev());
      this.el.asmNext.addEventListener('click',()=>this.asmNext());
      this.el.asmGuideBtn?.addEventListener('click',()=>this.asmToggleGuide());
      this.el.asmUnmark?.addEventListener('click',()=>this.asmUnmark());
      this.el.asmMapPanel?.addEventListener('toggle',()=>{this.renderAssembly();this.asmQueueCanvasFit()});
      this.el.asmMapPanel?.addEventListener('focusout',event=>{
        const map=this.el.asmMapPanel,next=event.relatedTarget;
        // A temporary popover must not cover the next keyboard control.
        // The ordinary desktop disclosure remains an in-flow reference.
        if(map.open&&next&&!map.contains(next)&&this.el.assemblyOverlay.contains(next)&&
          this._asmMapIsPopover())map.open=false;
      });
      this.el.asmPrevBoard.addEventListener('click',()=>this.asmPrevBoard());
      this.el.asmNextBoard.addEventListener('click',()=>this.asmNextBoard());
      this.el.asmReset.addEventListener('click',()=>this.openAsmReset());
      this.el.asmResetCancel?.addEventListener('click',()=>this.closeAsmReset());
      this.el.asmResetConfirm?.addEventListener('click',()=>this.asmResetProgress());
      this.el.asmResetOverlay?.addEventListener('click',e=>{if(e.target===this.el.asmResetOverlay)this.closeAsmReset()});
      this.el.asmSortBtn.addEventListener('click',()=>this.asmToggleSort());
      this.el.asmFocusBtn.addEventListener('click',()=>this.asmToggleFocus());
      this.el.asmShowGrid.addEventListener('change',()=>{this.state.asmGrid=this.el.asmShowGrid.checked;this.saveSettings();this.renderAssembly()});
    }
  };
