/* Review state lives only while the source-photo comparison is open. A
   stale worker response cannot touch a different chart, palette or stock. */
import {canReviewSilhouette} from './silhouette-gate.js';
import {assemblyBoards,countRows,nextBuildRow,reviewTouchesConfirmedRows,validDone} from './assembly-progress.js';

const pendingRows='本机拼搭进度尚未保存。请先回到跟拼重试，图纸未改动。';
const staleRows='拼搭记录有变化，请重新检查。图纸未改动。';
const lockedRows='建议会改动已确认的拼板行，原图纸未改动。';
const same=(a,b)=>a.length===b.length&&a.every((v,i)=>v===b[i]);

function verifiedDelta(before,after,limit){
  if(!(after instanceof Int32Array)||after.length!==before.length)return null;
  let added=0,removed=0;
  for(let i=0;i<after.length;i++){
    const a=before[i],b=after[i];
    if(a===b)continue;
    if(a<0&&b>=0&&b<limit)added++;
    else if(a>=0&&b===-1)removed++;
    else return null; // never silently recolor a surviving peg
  }
  return added||removed?{added,removed}:null;
}

const REASONS={
  matches:'当前图纸没有发现需要改动的透明轮廓。',
  'outside-budget':'当前尺寸没有合适的微调；可试更大的拼板。',
  'work-limit':'建议涉及的格子太多，保留现有图纸。',
  'edited-occupancy':'你已改动部分格子的留空状态，不覆盖现有编辑。',
  'no-suitable-color-in-stock':'在现有色号和库存范围内没有合适配色，图纸未改动。',
  'no-complete-stock-assignment':'库存无法覆盖整份建议，图纸未改动。',
  'not-available':'当前图纸不适合分析透明细节。',
  'analysis-error':'暂时无法分析透明细节，图纸未改动。'
};

export const silhouetteMixin={
  bindSilhouette(){
    this.el.silhouetteCheck?.addEventListener('click',()=>this.startSilhouetteReview());
    this.el.silhouetteApply?.addEventListener('click',()=>this.applySilhouetteReview());
    this.el.silhouetteCancel?.addEventListener('click',()=>{this.resetSilhouetteReview();this.el.silhouetteCheck.focus({preventScroll:true})});
    this.el.silhouetteMark?.addEventListener('change',()=>this.paintSilhouettePreview());
  },
  _silhouetteAllowed(){
    return !!(this._sourceIsPhoto&&this.state.result&&!this.photoResultIsOld()&&this.state.resample==='area'&&
      canReviewSilhouette(this._srcGrid,this.state.gridW,this.state.gridH));
  },
  stopSilhouetteWorker(){
    if(this._silhouetteWorker)this._silhouetteWorker.terminate();
    this._silhouetteWorker=null;
    if(this._silhouetteTimer)clearTimeout(this._silhouetteTimer);
    this._silhouetteTimer=0;
  },
  resetSilhouetteReview(draw=true){
    this.stopSilhouetteWorker();
    this._silhouetteDraft=null;
    const {silhouettePanel,silhouetteCheck,silhouetteActions,silhouetteStatus,silhouetteMark}=this.el;
    if(!silhouettePanel)return;
    silhouettePanel.hidden=!this._silhouetteAllowed();
    silhouetteCheck.hidden=false;silhouetteCheck.disabled=false;
    silhouetteCheck.textContent='检查透明细节';
    silhouetteActions.hidden=true;silhouetteStatus.textContent='建议只增删轮廓格，不换其余豆子的色号。';
    silhouetteMark.checked=true;
    if(draw&&!this.el.sourceCompareOverlay.hidden&&this.state.result)this.paintSilhouettePreview();
  },
  _silhouetteIsCurrent(check){
    return !!(check&&this._silhouetteDraft===check&&!this.el.sourceCompareOverlay.hidden&&
      this.state.src===check.source&&this.state.result===check.result&&
      this._srcGrid===check.sample&&this._palTokOf()===check.paletteId&&
      this.state.useStock===check.stockOn&&this.state.stockStrict===check.stockStrict&&
      this.state.gridW===check.w&&this.state.gridH===check.h&&this._resultPhotoRevision===check.photoRev&&
      same(this.state.result,check.before)&&this._stockDataRev===check.stockRev&&
      !this._pendingJob&&!this._sourcePrep&&!this._genQueued&&!this._resultStale());
  },
  silhouetteProgress(key,result,w,h){
    const boards=assemblyBoards(result,w,h),record=this.asmLoadAll()[key];
    return {boards,rows:validDone(boards,record?.v===2?record.done:null)};
  },
  silhouetteProgressChange(check){
    if(this._asmPendingRows?.key===check.key)return pendingRows;
    if(!same(this.silhouetteProgress(check.key,check.before,check.w,check.h).rows,check.rows))return staleRows;
    return '';
  },
  rejectSilhouette(message,focus=false){
    this.resetSilhouetteReview();
    this.el.silhouetteStatus.textContent=message;
    if(focus)this.el.silhouetteCheck.focus({preventScroll:true});
  },
  carrySilhouetteProgress(check,grid){
    const count=check.rows.reduce((n,x)=>n+countRows(x),0),key=this.asmKey();
    if(!count||key===check.key)return '';
    const all=this.asmLoadAll(),previous=all[check.key],updated=assemblyBoards(grid,check.w,check.h);
    if(!same(validDone(check.boards,previous?.v===2?previous.done:null),check.rows))
      return ' 拼搭记录有新变化，保留在旧图纸中。';
    if(all[key]?.v===2&&validDone(updated,all[key].done).some(Boolean))return ' 新图纸已有自己的拼搭记录，未合并。';
    const cursor=nextBuildRow(updated,check.rows,0,-1)||{board:0,row:0};
    if(previous)all[check.key]={...previous,ts:Date.now()};
    return this._asmStoreRecord({...cursor,done:check.rows},all,key)?
      ' 已保留 '+count+' 行拼搭记录。':' 未能沿用进度；旧图纸的记录仍在。';
  },
  startSilhouetteReview(){
    if(!this._silhouetteAllowed()||this._exportBlocked())return;
    this.resetGuardedReview?.(false);this.resetSilhouetteReview();
    const key=this.asmKey();
    if(this._asmPendingRows?.key===key){this.el.silhouetteStatus.textContent=pendingRows;return}
    const source=this._srcPixels();
    if(!source){this.el.silhouetteStatus.textContent=REASONS['analysis-error'];return}
    const {gridW:w,gridH:h,result,src,useStock,stockStrict}=this.state;
    const sample=this._srcGrid,stock=this.stockArrayForPalette(),{boards,rows}=this.silhouetteProgress(key,result,w,h);
    const check=this._silhouetteDraft={source:src,result,before:result.slice(),sample,w,h,key,boards,rows,token:this._paletteToken(),
      photoRev:this._resultPhotoRevision,paletteId:this._palTokOf(),stockOn:useStock,stockStrict,stockRev:this._stockDataRev,answer:null};
    const {silhouetteCheck,silhouetteStatus}=this.el;
    silhouetteCheck.disabled=true;silhouetteCheck.textContent='正在检查…';
    silhouetteStatus.textContent='在本机对照透明边缘和空洞。';
    const finish=answer=>{
      if(!this._silhouetteIsCurrent(check)){
        if(this._silhouetteDraft===check)this.resetSilhouetteReview();
        return;
      }
      this.stopSilhouetteWorker();
      const hadFocus=document.activeElement===silhouetteCheck||document.activeElement===document.body;
      silhouetteCheck.disabled=false;silhouetteCheck.textContent='重新检查';
      const stale=this.silhouetteProgressChange(check);
      if(stale){this.rejectSilhouette(stale,hadFocus);return}
      if(!answer?.grid){
        silhouetteStatus.textContent=REASONS[answer?.reason]||REASONS['analysis-error'];
        if(hadFocus)silhouetteCheck.focus({preventScroll:true});
        return;
      }
      const delta=verifiedDelta(check.before,answer.grid,this.pal().length);
      if(!delta){this.rejectSilhouette(REASONS['analysis-error'],hadFocus);return}
      if(reviewTouchesConfirmedRows(check.boards,check.rows,check.before,answer.grid,check.w)){
        this.rejectSilhouette(lockedRows,hadFocus);return;
      }
      check.answer={grid:answer.grid,...delta};
      silhouetteCheck.hidden=true;
      this.el.silhouetteActions.hidden=false;
      if(hadFocus)this.el.silhouetteMark.focus({preventScroll:true});
      const changes=[delta.added&&'补 '+delta.added+' 颗',delta.removed&&'留空 '+delta.removed+' 格'].filter(Boolean);
      silhouetteStatus.textContent='建议'+changes.join('、')+'；其余豆子的色号不变。尚未应用。';
      this.paintSilhouettePreview();
    };
    try{
      const worker=this._silhouetteWorker=new Worker(new URL('./silhouette-worker.js',import.meta.url),{type:'module'});
      worker.onmessage=e=>finish(e.data);
      worker.onerror=e=>{e.preventDefault();finish({reason:'analysis-error'})};
      const photo=new Uint8ClampedArray(source.data);
      worker.postMessage({source:photo,sw:source.w,sh:source.h,src:sample,result,w,h,lab:this._advPal().LAB,stock},[photo.buffer]);
      this._silhouetteTimer=setTimeout(()=>finish({reason:'analysis-error'}),4500);
    }catch(e){finish({reason:'analysis-error'})}
  },
  paintSilhouettePreview(){
    const {sourceComparePattern:canvas,sourceComparePatternCaption:caption,silhouetteMark}=this.el;
    if(!caption||!canvas||!this.state.result)return;
    const check=this._silhouetteDraft;
    const answer=this._silhouetteIsCurrent(check)?check.answer:null;
    const {gridW:w,gridH:h,result}=this.state;
    const c=canvas.getContext('2d');
    c.clearRect(0,0,w,h);
    c.drawImage(this._resultAsSource(answer?.grid||result,w,h),0,0);
    if(answer&&silhouetteMark.checked){
      c.fillStyle='rgba(245,166,35,.79)';
      for(let i=0;i<result.length;i++)if(answer.grid[i]!==result[i])c.fillRect(i%w,Math.floor(i/w),1,1);
    }
    caption.textContent=answer?(silhouetteMark.checked?'建议预览 · 金色为改动格':'建议预览 · 实际配色'):'当前拼豆配色';
    canvas.setAttribute('aria-label',caption.textContent);
  },
  applySilhouetteReview(){
    const check=this._silhouetteDraft;
    if(!this._silhouetteIsCurrent(check)||!check.answer){
      this.rejectSilhouette('照片、图纸或库存有变化，请重新检查。',true);return;
    }
    const stale=this.silhouetteProgressChange(check);
    if(stale){this.rejectSilhouette(stale,true);return}
    const {grid,added,removed}=check.answer;
    if(reviewTouchesConfirmedRows(check.boards,check.rows,check.before,grid,check.w)){
      this.rejectSilhouette(lockedRows,true);return;
    }
    this.resetSilhouetteReview(false);
    this.pushSnapshot();
    this._applySnapshot({data:grid,gridW:check.w,gridH:check.h,tok:check.token,photoRev:check.photoRev});
    this.el.silhouetteStatus.textContent='已应用'+[added&&'补 '+added+' 颗',removed&&'留空 '+removed+' 格'].filter(Boolean).join('、')+
      '。可用图纸的「撤销」还原。'+this.carrySilhouetteProgress(check,grid);
    this.el.silhouetteCheck.focus({preventScroll:true});
  }
};
