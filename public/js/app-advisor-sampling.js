/* Cold large-photo sampling can be cancelled without touching the chart
   generation worker or changing the existing color/aspect math. */
import {eligibleAdvisorRaster} from './advisor-sampling-geometry.js';
import {SOURCE_CAP} from './photo-prep.js';

export const advisorSamplingMixin={
  retireAdvisorDocument(){
    // A new accepted photo/chart or committed crop invalidates both the
    // pending worker and any recommendation already visible for the old one.
    if(this.el?.scanOverlay&&!this.el.scanOverlay.hidden)this.closeScan();
    else this.stopAdvisorRaster();
  },
  canSampleAdvisorRaster(c,targets){
    const mode=this.state.resample;
    return !!(c&&this._sourceIsPhoto&&!this._cutout&&!this._sourcePrep&&
      (!mode||mode==='area')&&typeof Worker==='function'&&this._srcCache?.c!==c&&
      eligibleAdvisorRaster(c.width,c.height,targets));
  },
  stopAdvisorRaster(value=null){
    const active=this._advisorRaster;
    if(!active)return;
    this._advisorRaster=null;
    clearTimeout(active.timer);
    try{active.worker.terminate()}catch(_error){}
    active.resolve(value);
  },
  sampleAdvisorRaster(seq,c,targets){
    this.stopAdvisorRaster();
    if(!this.canSampleAdvisorRaster(c,targets))return Promise.resolve(null);
    const revision=this._photoRevision,palette=this._palTok;
    const scale=SOURCE_CAP/Math.max(c.width,c.height);
    const wCap=Math.max(1,Math.round(c.width*scale)),hCap=Math.max(1,Math.round(c.height*scale));
    let worker;
    try{worker=new Worker(new URL('./advisor-sample-worker.js',import.meta.url),{type:'module'})}
    catch(_error){return Promise.resolve(null)}
    return new Promise(resolve=>{
      const active=this._advisorRaster={worker,resolve,timer:0};
      const done=reply=>{
        if(this._advisorRaster!==active)return;
        if(seq!==this._scanSeq||this.state.src!==c||this._photoRevision!==revision||
          this._palTok!==palette||this._cutout){this.stopAdvisorRaster();return}
        const {cap,grids}=reply||{};
        if(!cap||cap.w!==wCap||cap.h!==hCap||
          !(cap.data instanceof Uint8ClampedArray)||cap.data.length!==cap.w*cap.h*4||
          !Array.isArray(grids)||grids.length!==targets.length||
          targets.some(([x,y],i)=>!(grids[i] instanceof Uint8ClampedArray)||grids[i].length!==4*x*y)){
          this.stopAdvisorRaster();return;
        }
        if(this._srcCache?.c!==c)this._srcCache={c,cutout:this._cutout,...cap};
        this.stopAdvisorRaster(grids);
      };
      worker.onmessage=event=>done(event.data);
      worker.onerror=event=>{event.preventDefault();done(null)};
      worker.onmessageerror=()=>done(null);
      try{
        // Same existing working canvas, exact same late readback options.
        const {data,width:w,height:h}=c.getContext('2d',{willReadFrequently:true}).getImageData(0,0,c.width,c.height);
        active.timer=setTimeout(()=>done(null),9000);
        worker.postMessage({data,w,h,targets},[data.buffer]);
      }catch(_error){done(null)}
    });
  }
};
