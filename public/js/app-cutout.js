/* Photo background controls. The source stays intact; the connected alpha
   mask is projected onto preview and generation locally and can be removed. */
import {analyzeCutout,applyCutoutAlpha,isMaskApplicable,DEFAULT_TOLERANCE} from './cutout.js';
import {BeadifyUtil as U} from './shared.js';

export const cutoutMixin={
  bindCutout(){
    const {esCutout,esRestoreBackground,cutoutClose,cutoutOverlay,cutoutCancel,cutoutAuto,cutoutCanvas,cutoutTolerance,cutoutApply}=this.el;
    esCutout.addEventListener('click',()=>this.openCutout());
    esRestoreBackground.addEventListener('click',()=>{
      if(!this._cutout)return;
      this._cutout=null;this._srcCache=null;this.notePhotoContentEdit?.();this.refreshPhotoThumb();this.syncSourceReady();
      this.toast('已恢复原照片背景');
    });
    cutoutClose.addEventListener('click',()=>this.closeCutout());
    cutoutCancel.addEventListener('click',()=>this.closeCutout());
    cutoutOverlay.addEventListener('click',e=>{if(e.target===cutoutOverlay)this.closeCutout()});
    cutoutAuto.addEventListener('click',()=>this.evalCutout('auto'));
    cutoutCanvas.addEventListener('click',e=>{
      const draft=this._cutoutDraft;if(!draft)return;
      const rect=cutoutCanvas.getBoundingClientRect();
      if(!rect.width||!rect.height)return;
      draft.x=Math.max(0,Math.min(draft.tool.w-1,Math.floor((e.clientX-rect.left)*draft.tool.w/rect.width)));
      draft.y=Math.max(0,Math.min(draft.tool.h-1,Math.floor((e.clientY-rect.top)*draft.tool.h/rect.height)));
      this.evalCutout('point');
    });
    cutoutCanvas.addEventListener('keydown',e=>{
      const draft=this._cutoutDraft;if(!draft)return;
      const step=e.shiftKey?12:3,w=draft.tool.w,h=draft.tool.h;
      if(e.key==='Enter'||e.key===' '){e.preventDefault();this.evalCutout('point');return}
      if(e.key==='ArrowLeft')draft.x=Math.max(0,draft.x-step);
      else if(e.key==='ArrowRight')draft.x=Math.min(w-1,draft.x+step);
      else if(e.key==='ArrowUp')draft.y=Math.max(0,draft.y-step);
      else if(e.key==='ArrowDown')draft.y=Math.min(h-1,draft.y+step);
      else return;
      e.preventDefault();this.renderCutout();
    });
    cutoutTolerance.addEventListener('input',()=>{
      this.el.cutoutToleranceLabel.textContent=cutoutTolerance.value;
      if(this._cutoutFrame)cancelAnimationFrame(this._cutoutFrame);
      this._cutoutFrame=requestAnimationFrame(()=>{
        this._cutoutFrame=0;const mode=this._cutoutDraft?.mode;if(mode)this.evalCutout(mode);
      });
    });
    cutoutApply.addEventListener('click',()=>this.commitCutout());
  },
  openCutout(){
    const src=this.state.src;if(!src||!this._sourceIsPhoto||this.state.result)return;
    const {cutoutCanvas:canvas,cutoutTolerance,cutoutToleranceLabel,cutoutInfo,cutoutApply,cutoutOverlay}=this.el;
    const scale=Math.min(1,384/Math.max(src.width,src.height));
    const w=canvas.width=Math.max(1,Math.round(src.width*scale));
    const h=canvas.height=Math.max(1,Math.round(src.height*scale));
    const ctx=canvas.getContext('2d',{willReadFrequently:true});
    ctx.drawImage(src,0,0,w,h);
    const raw=ctx.getImageData(0,0,w,h);
    this._cutoutDraft={raw,tool:analyzeCutout(raw.data,w,h),x:w>>1,y:h>>1,selection:null,mode:null};
    cutoutTolerance.value=String(DEFAULT_TOLERANCE);
    cutoutToleranceLabel.textContent=String(DEFAULT_TOLERANCE);
    cutoutInfo.textContent='点一下照片边缘的背景，或从四角试选。先看预览，再应用。';
    cutoutApply.disabled=true;
    this.renderCutout();
    cutoutOverlay.hidden=false;
  },
  closeCutout(){
    if(this._cutoutFrame)cancelAnimationFrame(this._cutoutFrame);
    this._cutoutFrame=0;
    this._cutoutDraft=null;
    this.el.cutoutOverlay.hidden=true;
    // Release the transient preview bitmap. The source photo was untouched.
    this.el.cutoutCanvas.width=1;
    this.el.cutoutCanvas.height=1;
  },
  evalCutout(mode){
    const draft=this._cutoutDraft;if(!draft)return;
    const t=+this.el.cutoutTolerance.value;
    draft.mode=mode;
    const auto=mode==='auto'?draft.tool.corner(t):null;
    if(auto){draft.x=auto.x;draft.y=auto.y}
    const selection=draft.selection=mode==='auto'?auto?.selection||null:draft.tool.select(draft.x,draft.y,t);
    const allowed=isMaskApplicable(selection);
    this.el.cutoutApply.disabled=!allowed;
    this.el.cutoutInfo.textContent=allowed?'预览会留空约 '+Math.round(100*selection.fraction)+'% 的可见面积。':
      !selection?.removed?'这一区域没有可用的边缘背景，可以手动点选。':
      !selection.border?'这块颜色没连到照片边缘。为保留内部细节，不会移除。':
      '匹配区太大，可能包含主体。请降低相似范围，或换到别处点选。';
    this.renderCutout();
  },
  renderCutout(){
    const draft=this._cutoutDraft;if(!draft)return;
    const {tool,raw,x,y,selection}=draft;
    const ctx=this.el.cutoutCanvas.getContext('2d',{willReadFrequently:true});
    const data=new Uint8ClampedArray(raw.data);
    applyCutoutAlpha(data,tool.w,tool.h,selection||this._cutout||null);
    ctx.putImageData(new ImageData(data,tool.w,tool.h),0,0);
    // Cursor stays visible on either a light photo or transparent background.
    if(draft.mode||this.el.cutoutCanvas===document.activeElement){
      ctx.beginPath();ctx.arc(x+.5,y+.5,6,0,Math.PI*2);
      ctx.lineWidth=3;ctx.strokeStyle='#0a0908';ctx.stroke();
      ctx.lineWidth=1;ctx.strokeStyle='#ffd48b';ctx.stroke();
    }
  },
  commitCutout(){
    if(this._cutoutFrame){
      cancelAnimationFrame(this._cutoutFrame);this._cutoutFrame=0;
      const mode=this._cutoutDraft?.mode;if(mode)this.evalCutout(mode);
    }
    const selection=this._cutoutDraft?.selection;
    if(!isMaskApplicable(selection))return;
    this._cutout=selection;this._srcCache=null;this.notePhotoContentEdit?.();
    this.refreshPhotoThumb();
    this.closeCutout();this.syncSourceReady();
    this.toast('背景已留空。原照片未改动，生成前可以恢复背景。');
  },
  drawCutoutOn(canvas,selection=this._cutout){
    if(!selection||!canvas.width||!canvas.height)return;
    const ctx=canvas.getContext('2d',{willReadFrequently:true});
    const pixels=ctx.getImageData(0,0,canvas.width,canvas.height);
    applyCutoutAlpha(pixels.data,pixels.width,pixels.height,selection);
    ctx.putImageData(pixels,0,0);
  },
  refreshPhotoThumb(){
    const src=this.state.src;if(!src)return;
    if(!this._cutout){this.el.imgThumb.src=U.thumbDataUrl(src,320);return}
    const canvas=document.createElement('canvas');
    const scale=Math.min(1,320/Math.max(src.width,src.height));
    canvas.width=Math.max(1,Math.round(src.width*scale));canvas.height=Math.max(1,Math.round(src.height*scale));
    canvas.getContext('2d',{willReadFrequently:true}).drawImage(src,0,0,canvas.width,canvas.height);
    this.drawCutoutOn(canvas);
    this.el.imgThumb.src=canvas.toDataURL('image/png');
  },
};
