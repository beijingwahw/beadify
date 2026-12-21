/* Hold only the raw canvas read on the UI thread. The heavy first-photo
   reduction can be interrupted, and no external image service is involved. */
import {SOURCE_CAP} from './photo-prep.js';

export const photoPrepMixin={
  bindSourcePrep(){this.el.photoPrepCancel?.addEventListener('click',()=>this.cancelActiveGeneration())},
  stopSourcePrep(){
    const active=this._sourcePrep;
    this._sourcePrep=null;
    if(active){clearTimeout(active.timer);active.worker?.terminate()}
    if(this.el.photoPrepCancel)this.el.photoPrepCancel.hidden=true;
  },
  cancelSourcePrep(){
    if(!this._sourcePrep)return;
    this.stopSourcePrep();
    this._genSeq=(this._genSeq||0)+1;this._genQueued=false;this._genQuiet=false;
    this._savedClean=this.state.result?this._isCleanState():true;
    this.setResultEnabled(!!(this.state.src||this.state.result));this.hideLoader();
    const next=this.el.sourceReady&&!this.el.sourceReady.hidden?this.el.esGenerate:this.el.generateBtn;
    next?.focus?.({preventScroll:true});
    this.toast('已取消，照片和原图纸未改动');
  },
  maybePrepareSource(){
    const c=this.state.src,cutout=this._cutout;
    if(this._sourcePrep?.c===c&&this._sourcePrep.cutout===cutout)return true;
    if(this._sourcePrep)this.stopSourcePrep();
    if(!this._sourceIsPhoto||typeof Worker!=='function'||!c||Math.max(c.width,c.height)<=SOURCE_CAP)return false;
    if(this._srcCache?.c===c&&this._srcCache.cutout===cutout)return false;
    if(this._sourcePrepBypass===c){this._sourcePrepBypass=null;return false}
    let worker;
    try{worker=new Worker(new URL('./photo-prep-worker.js',import.meta.url),{type:'module'})}catch(e){return false}
    const state=this._sourcePrep={c,cutout,worker,timer:0};
    const done=reply=>{
      if(this._sourcePrep!==state)return;
      this.stopSourcePrep();
      if(this.state.src!==c||this._cutout!==cutout)return;
      const {data,w,h}=reply||{};
      if(!reply?.error&&data instanceof Uint8ClampedArray&&w>0&&h>0&&
        Number.isInteger(w)&&Number.isInteger(h)&&Math.max(w,h)<=SOURCE_CAP&&data.length===w*h*4){
        this._srcCache={c,cutout,data,w,h};
      }else this._sourcePrepBypass=c;
      // A size or color edit made during sampling can reuse the same capped
      // source. Do not race its newly queued generation; otherwise continue
      // into the existing generation path with the current settings.
      if(!this._genQueued)this._dispatchGenerate();
    };
    try{
      const {data,width:w,height:h}=c.getContext('2d',{willReadFrequently:true}).getImageData(0,0,c.width,c.height);
      worker.onmessage=e=>done(e.data);
      worker.onerror=e=>{e.preventDefault();done({error:'photo preparation unavailable'})};
      if(this.el.loaderText)this.el.loaderText.textContent='正在缩小原照片…';
      if(this.el.photoPrepCancel)this.el.photoPrepCancel.hidden=false;
      worker.postMessage({data,w,h,cutout},[data.buffer]);
      state.timer=setTimeout(()=>done({error:'photo preparation timed out'}),9000);
      return true;
    }catch(e){
      this.stopSourcePrep();
      return false; // normal unblocked synchronous compatibility path
    }
  }
};
