import {MAX_GUARDED_CELLS,verifyGuardedProposal,countPhysicalSingles,stockForUnchangedMaterials,physicalRuns} from './guarded-beads-proof.js';
import {optimizeGuardedCooperative} from './guarded-beads.js';
import {compareGuardedContours} from './guarded-contours.js';
import {contourPhotoEligible,verifyContourStencilReview} from './contour-stencil-model.js';
import {sameRim} from './matte-rim.js';
import {assemblyBoards,validDone,nextBuildRow,countRows,rowBit} from './assembly-progress.js';

const same=(a,b)=>a.length===b.length&&a.every((v,i)=>v===b[i]);
const guidance='在同一拼板内交换豆位，不换色号，不改每板用量或已确认行。';
const pendingGuide='本机拼搭进度尚未保存。请先返回跟拼重试保存；原图纸未改动。';
export const guardedBeadsMixin={
  bindGuardedBeads(){
    this.el.guardCheck?.addEventListener('click',()=>this.startGuardedReview());
    this.el.guardContourCheck?.addEventListener('click',()=>this.startGuardedReview('contour'));
    this.el.guardCancel?.addEventListener('click',()=>{
      const kind=this._guardDraft?.kind;
      this.resetGuardedReview();this._guardedFocusCheck(kind);
    });
    this.el.guardApply?.addEventListener('click',()=>this.applyGuardedReview());
    this.el.guardMark?.addEventListener('change',()=>this.paintGuardedPreview());
    this.el.guardPanel?.addEventListener('toggle',()=>{if(!this.el.guardPanel.open)this.resetGuardedReview()});
  },
  _comparePhysicalSingles(){
    const {result,gridW:w,gridH:h}=this.state,old=this._physicalSingletons;
    if(!result)return 0;
    if(old?.result===result&&old.w===w&&old.h===h)return old.count;
    const count=countPhysicalSingles(result,w,h);
    this._physicalSingletons={result,w,h,count};
    return count;
  },
  _guardedAllowed(){
    const {gridW:w,gridH:h,result}=this.state;
    return !!(this._sourceIsPhoto&&result&&w*h<=MAX_GUARDED_CELLS&&this._srcGrid?.length===w*h*4&&
      !this.photoResultIsOld()&&!this._resultStale()&&!this._pendingJob&&!this._sourcePrep&&!this._genQueued);
  },
  _guardedContourAllowed(){
    const {result,gridW:w,gridH:h,brand,tier,nospec,phys,calib,mode}=this.state;
    return brand==='mard'&&tier===96&&nospec&&phys&&!calib&&mode==='perfect'&&this._guardedAllowed()&&
      contourPhotoEligible(result,this._srcGrid,w,h)&&this._contourSourceSeed&&same(result,this._contourSourceSeed);
  },
  _guardedFocusCheck(kind){
    const {guardContourCheck,guardCheck}=this.el;
    const target=kind==='contour'&&guardContourCheck&&!guardContourCheck.hidden?guardContourCheck:guardCheck;
    target.focus({preventScroll:true});
  },
  _guardedProgress(key,w,h,before){
    const boards=assemblyBoards(before,w,h);
    const record=this.asmLoadAll()[key];
    const rows=validDone(boards,record?.v===2?record.done:null);
    return {boards,rows,record};
  },
  _guardedIsCurrent(d){
    if(!d||this._guardDraft!==d||!this._guardedAllowed()||this.el.sourceCompareOverlay.hidden||
      this.state.src!==d.source||this.state.result!==d.result||this._srcGrid!==d.sample||this._advPal()!==d.pal||
      this._stockDataRev!==d.stock||this._palTok!==d.palette||this.state.gridW!==d.w||this.state.gridH!==d.h||
      this._asmPendingRows?.key===d.key||!same(this.state.result,d.before))return false;
    return same(this._guardedProgress(d.key,d.w,d.h,d.before).rows,d.rows);
  },
  _guardedWorkerStop(){
    const d=this._guardDraft;
    if(!d)return;
    if(d.worker){d.worker.terminate();d.worker=null}
    clearTimeout(d.timer);
  },
  resetGuardedReview(draw=true){
    const {guardPanel,guardCheck,guardContourCheck,guardActions,guardStatus,guardMark}=this.el;
    if(!guardPanel)return;
    this._guardedWorkerStop();
    const wasOpen=!!this._guardDraft;
    this._guardDraft=null;
    guardPanel.hidden=!this._guardedAllowed();
    delete guardPanel.dataset.contourPreview;
    guardCheck.hidden=false;guardCheck.disabled=false;guardCheck.textContent='整理孤珠';
    if(guardContourCheck){
      guardContourCheck.hidden=!this._guardedContourAllowed();
      guardContourCheck.disabled=false;guardContourCheck.textContent='检查明暗轮廓';
    }
    guardActions.hidden=true;guardStatus.textContent=guidance;
    guardMark.checked=false;
    if(draw&&wasOpen&&!this.el.sourceCompareOverlay.hidden&&this.state.result)this.paintGuardedPreview();
  },
  startGuardedReview(kind='singles'){
    const isContour=kind==='contour';
    if(!this._guardedAllowed()||isContour&&!this._guardedContourAllowed())return;
    this.resetSilhouetteReview(false);
    this.resetGuardedReview(false);
    const {src,result,gridW:w,gridH:h}=this.state,{guardCheck,guardContourCheck,guardActions,guardStatus}=this.el;
    const control=isContour?guardContourCheck:guardCheck;
    if(!control)return;
    const key=this.asmKey();
    // The maker may already have placed the row even if this tab could not
    // publish its confirmation. Do not silently substitute the older stored
    // marks or move that row into a different chart/key. Once assembly
    // successfully retries the save, the usual locks will cover it.
    if(this._asmPendingRows?.key===key){guardStatus.textContent=pendingGuide;return}
    const {boards,rows}=this._guardedProgress(key,w,h,result);
    const locked=new Uint8Array(result.length);
    boards.forEach((b,bi)=>{
      for(let i=0;i<b.rows;i++)if(rows[bi]&rowBit(i)){
        const pos=(b.rowStart+i)*w+b.colStart;locked.fill(1,pos,pos+b.cols);
      }
    });
    const d=this._guardDraft={kind,key,w,h,rows,locked,before:result.slice(),result,source:src,sample:this._srcGrid,
      pal:this._advPal(),palette:this._palTok,tok:this._paletteToken(),photoRev:this._resultPhotoRevision,
      stock:this._stockDataRev,worker:null,timer:0,answer:null};
    const stock=this.stockArrayForPalette();
    if(!stockForUnchangedMaterials(d.before,stock,d.pal.LIN.length)){
      this._guardDraft=null;
      guardStatus.textContent='当前图纸还有库存缺口。请先调整库存或尺寸，原图纸未改动。';
      return;
    }
    this.paintGuardedPreview();
    guardCheck.disabled=true;if(guardContourCheck)guardContourCheck.disabled=true;
    control.textContent='正在检查…';
    guardStatus.textContent=isContour?'在本机检查明暗边缘、用量和已完成的行。':'在本机核对用量和已完成的行。';
    const finish=answer=>{
      if(this._guardDraft!==d||d.finished)return;
      d.finished=true;
      if(!this._guardedIsCurrent(d)){
        this.resetGuardedReview();
        guardStatus.textContent=this._asmPendingRows?.key===d.key?pendingGuide:'图纸或拼搭记录有变化，请重新检查。';
        return;
      }
      this._guardedWorkerStop();
      const active=document.activeElement;
      const focusWasHere=active===control||active===document.body||
        isContour&&this.el.sourceCompareOverlay.querySelector('.source-compare-foot')?.contains(active);
      guardCheck.disabled=false;if(guardContourCheck)guardContourCheck.disabled=false;
      control.textContent=isContour?'重新检查轮廓':'重新检查';
      const verified=answer?.grid&&(isContour?
        answer.method==='contour-stencil'&&verifyContourStencilReview(d.before,answer.grid,d.sample,d.pal.LIN,w,h,locked):
        verifyGuardedProposal(d.before,answer.grid,w,h,locked,d.pal.LIN.length));
      if(!verified){
        guardStatus.textContent=isContour?
          (answer?.reason==='no-gain'||answer?.grid?'没有找到合适的轮廓整理，图纸未改动。':'暂时无法检查轮廓，图纸未改动。'):
          (answer?.reason==='no-gain'||answer?.grid?'没有找到足够有用的整理建议，图纸未改动。':'暂时无法整理，图纸未改动。');
        return;
      }
      if(isContour){
        d.answer={data:answer.grid,...verified};
        this.el.guardPanel.dataset.contourPreview='true';
        guardCheck.hidden=true;guardContourCheck.hidden=true;guardActions.hidden=false;
        const paper=this._lastFullPaper?.ref===d.result?' 已打印请重打第 '+verified.boards.join('、')+' 板，图例编号不变。':'';
        guardStatus.textContent='模型中多保住 '+verified.restored+' 处明暗边缘；每板用量和已确认行不变。尚未应用。'+paper;
        this.paintGuardedPreview();
        // Fit the whole focus target after the text has reached its real
        // height, not just the tiny checkbox inside it in the short sheet.
        if(focusWasHere){
          this.el.guardMark.focus({preventScroll:true});
          guardActions.scrollIntoView({block:'nearest'});
        }
        return;
      }
      // Fewer isolated beads alone don't justify an obvious silhouette
      // regression, even if the per-board stock proof passed.
      const contour=d.contour=compareGuardedContours(d.sample,d.before,answer.grid,d.pal.LIN,w,h);
      const matte=answer.method==='coarse-motifs-matte',motif=matte||answer.method==='coarse-motifs';
      if(matte&&!sameRim(d.sample,d.before,answer.grid,w,h)){
        guardStatus.textContent='未能保留透明边缘的色号，图纸未改动。';
        if(focusWasHere)guardCheck.focus({preventScroll:true});
        return;
      }
      if(contour?.block||(motif&&(!contour||contour.after-contour.before<-.025))){
        guardStatus.textContent='这次整理会削弱照片的主要明暗轮廓；图纸未改动。';
        if(focusWasHere)guardCheck.focus({preventScroll:true});
        return;
      }
      if(motif){
        const old=physicalRuns(d.before,w,h);
        if(physicalRuns(answer.grid,w,h).some((count,i)=>count>old[i])){
          guardStatus.textContent='新版会增加横向或纵向拼搭组段，原图纸未改动。';
          return;
        }
      }
      d.answer={data:answer.grid,motif,matte,...verified};
      guardCheck.hidden=true;if(guardContourCheck)guardContourCheck.hidden=true;guardActions.hidden=false;
      if(focusWasHere)this.el.guardMark.focus({preventScroll:true});
      guardStatus.textContent='孤珠 '+verified.before+' → '+verified.after+' 颗；每板各色用量不变。尚未应用。'+
        (motif?' 板内横纵同色段未增加。':contour?'':' 可核对的明暗轮廓较少，请看对比。')+
        (matte?' 透明轮廓边缘的色号保持原样。':'');
      this.paintGuardedPreview();
    };
    const useOfflineFallback=async()=>{
      if(this._guardDraft!==d||d.offlineFallback)return;
      if(isContour){finish({reason:'unavailable'});return;}
      if(navigator.onLine!==false||w*h>4096){finish({reason:'unavailable'});return}
      d.offlineFallback=true;this._guardedOfflineWorkerFailed=true;this._guardedWorkerStop();
      try{
        // Some WebKit builds cannot start a cached module Worker offline.
        // The small source module is already in the loaded page so this
        // deliberately does not require a new network fetch.
        if(!this._guardedIsCurrent(d)){finish({reason:'cancelled'});return}
        finish(await optimizeGuardedCooperative(d.before,d.sample,d.pal.LIN,w,h,locked,()=>this._guardedIsCurrent(d)));
      }catch(e){finish({reason:'unavailable'})}
    };
    if(!isContour&&navigator.onLine===false&&this._guardedOfflineWorkerFailed&&w*h<=4096){useOfflineFallback();return}
    try{
      const worker=d.worker=isContour?
        new Worker(new URL('./contour-stencil-worker.js',import.meta.url),{type:'module'}):
        new Worker(new URL('./guarded-beads-worker.js',import.meta.url),{type:'module'});
      worker.onmessage=e=>finish(e.data);
      worker.onerror=e=>{e.preventDefault();useOfflineFallback()};
      const grid=d.before.slice(),sample=d.sample.slice();
      worker.postMessage({grid,sample,lin:d.pal.LIN,w,h,locked,stock},[grid.buffer,sample.buffer]);
      d.timer=setTimeout(()=>useOfflineFallback(),4500);
    }catch(e){useOfflineFallback()}
  },
  paintGuardedPreview(){
    const d=this._guardDraft,{gridW:w,gridH:h,result}=this.state;
    const {sourceComparePattern:canvas,sourceComparePatternCaption:caption,guardMark}=this.el;
    if(!canvas||!caption||!result)return;
    const answer=this._guardedIsCurrent(d)?d.answer:null,c=canvas.getContext('2d');
    c.clearRect(0,0,w,h);
    c.drawImage(this._resultAsSource(answer?.data||result,w,h),0,0);
    if(answer&&guardMark.checked){
      c.fillStyle='rgba(245,166,35,.79)';
      for(let i=0;i<result.length;i++)if(answer.data[i]!==result[i])c.fillRect(i%w,Math.floor(i/w),1,1);
    }
    caption.textContent=answer?(guardMark.checked?'建议预览 · 金色为移动格':'建议预览 · 实际配色'):'当前拼豆配色';
    canvas.setAttribute('aria-label',caption.textContent);
  },
  applyGuardedReview(){
    const d=this._guardDraft,{guardStatus}=this.el;
    if(!d?.answer||!this._guardedIsCurrent(d)){
      this.resetGuardedReview();
      guardStatus.textContent=d&&this._asmPendingRows?.key===d.key?pendingGuide:'图纸或拼搭记录有变化，请重新检查。';
      // Applying just hid the obsolete button. Keep keyboard users in the
      // same comparison with the next valid action instead of hidden focus.
      this._guardedFocusCheck(d?.kind);return;
    }
    const answer=d.answer;
    this.resetGuardedReview(false);
    this.pushSnapshot();
    this._applySnapshot({data:answer.data,gridW:d.w,gridH:d.h,tok:d.tok,photoRev:d.photoRev});
    const done=d.rows.reduce((n,b)=>n+countRows(b),0),key=this.asmKey();
    let progress='';
    if(done&&key!==d.key){
      const all=this.asmLoadAll(),newBoards=assemblyBoards(answer.data,d.w,d.h);
      if(all[key]?.v===2&&validDone(newBoards,all[key].done).some(Boolean)){
        progress=' 新版已有自己的进度，未合并。';
      }else{
        const cursor=nextBuildRow(newBoards,d.rows,0,-1)||{board:0,row:0};
        if(all[d.key])all[d.key]={...all[d.key],ts:Date.now()};
        if(this._asmStoreRecord({...cursor,done:d.rows},all,key))progress=' 已保留 '+done+' 行拼搭记录。';
        else progress=' 未能沿用进度；旧版记录仍在。';
      }
    }
    if(d.kind==='contour'&&this.el.guardContourCheck)this.el.guardContourCheck.hidden=!this._guardedContourAllowed();
    guardStatus.textContent=d.kind==='contour'?
      '已应用：模型中多保住 '+answer.restored+' 处明暗边缘。若已打印，重打第 '+answer.boards.join('、')+' 板；可撤销。'+progress:
      '已应用：孤珠 '+answer.before+' → '+answer.after+' 颗。可从图纸撤销。'+(answer.matte?' 透明轮廓边缘的色号保持原样。':'')+progress;
    this._guardedFocusCheck(d.kind);
  }
};
