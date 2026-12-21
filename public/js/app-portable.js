/* A normal file picker and download, with a transactional preview. Neither
   direction uploads a file or depends on the remote gallery. */
import {makePortableChart,PORTABLE_MAX_BYTES,readPortableChart} from './portable-chart.js';
import {BeadifyUtil as U} from './shared.js';
import {hexToRgb} from './colormath.js';

export const portableMixin={
  bindPortable(){
    const e=this.el;
    e.portableOpen.addEventListener('click',()=>this.openPortable());
    e.portableClose.addEventListener('click',()=>this.closePortable());
    e.portableOverlay.addEventListener('click',ev=>{if(ev.target===e.portableOverlay)this.closePortable()});
    e.portableDownload.addEventListener('click',()=>this.downloadPortable());
    e.portableChoose.addEventListener('click',()=>e.portableInput.click());
    e.portableInput.addEventListener('change',()=>this.readPortable(e.portableInput.files?.[0]));
    e.portableApply.addEventListener('click',()=>this.applyPortable());
  },
  openPortable(){
    this._portableSeq=(this._portableSeq||0)+1;
    this._portableRecord=null;
    const e=this.el;
    e.portableInput.value='';e.portableStatus.textContent='';e.portablePreview.hidden=true;
    e.portableOverlay.hidden=false;
    this.syncPortable();
  },
  closePortable(){
    this._portableSeq=(this._portableSeq||0)+1;
    this._portableRecord=null;
    this.el.portableInput.value='';
    this.el.portableOverlay.hidden=true;
  },
  syncPortable(){
    const e=this.el;
    if(!e.portableOverlay||e.portableOverlay.hidden)return;
    e.portableCurrent.textContent=this.state.result?
      this.state.gridW+' × '+this.state.gridH+' 格 · '+this.getColorCounts().length+' 色':'还没有可保存的图纸';
    e.portableDownload.disabled=!this.state.result||this._resultStale()||!!(this._pendingJob||this._sourcePrep);
  },
  downloadPortable(){
    const e=this.el;
    if(this._exportBlocked())return;
    try{
      const {gridW:w,gridH:h,result:indices,mode}=this.state;
      const {record:progress,source}=this.asmPortableProgress();
      const data=makePortableChart({indices,w,h,mode,token:this._paletteToken(),palette:this.pal(),progress});
      // Never use the uploaded photo name as the output filename or metadata.
      U.downloadBlob('Beadify-'+w+'x'+h+'.beadify',new Blob([data],{type:'application/octet-stream'}));
      e.portableStatus.textContent=source==='pending'?'图纸文件已下载，包含本标签页尚未写入本机的拼搭进度。':
        source==='newer'?'图纸文件已下载，只包含本机较新的进度，未带上本标签页未保存的更改。':
          '图纸文件已下载。可在另一台设备离线打开。';
      this.markClean();this._recordCleanPoint?.();
    }catch(err){e.portableStatus.textContent=err?.message||'此图纸未能保存'}
  },
  async readPortable(file){
    if(!file)return;
    const {portableInput,portablePreview,portableStatus,portableMeta,portableApply,portableWarning}=this.el;
    portableInput.value='';portablePreview.hidden=true;this._portableRecord=null;
    const seq=this._portableSeq=(this._portableSeq||0)+1;
    portableStatus.textContent='正在核对图纸文件…';
    try{
      if(file.size>PORTABLE_MAX_BYTES)throw new Error('图纸文件不能超过 1 MB');
      const raw=await file.text();
      if(seq!==this._portableSeq)return;
      this._portableRecord=readPortableChart(raw);
      const p=this._portableRecord;
      portableMeta.textContent=p.w+' × '+p.h+' 格 · '+p.beads.toLocaleString('zh-CN')+' 颗 · '+p.colors+' 色 · 已确认 '+p.rowsDone+' 行';
      portableWarning.textContent=this.state.result||this.state.src?
        '打开后会替换当前工作台，不会删除本地画廊。':'确认后进入工作台，可编辑、导出或继续拼搭。';
      this.renderPortableThumbnail(p);
      portableStatus.textContent='图纸已核对。尚未打开。';portablePreview.hidden=false;
      portableApply.focus({preventScroll:true});
    }catch(err){
      if(seq!==this._portableSeq)return;
      this._portableRecord=null;
      portableStatus.textContent=err?.message||'读取失败，没有更改当前图纸。';
    }
  },
  renderPortableThumbnail({w,h,indices,palette}){
    const target=this.el.portableCanvas,ctx=target.getContext('2d');
    const c=document.createElement('canvas');c.width=w;c.height=h;
    const tmp=c.getContext('2d'),image=tmp.createImageData(w,h);
    const colors=palette.map(p=>hexToRgb(p.hex));
    for(let i=0;i<indices.length;i++){
      const idx=indices[i];
      if(idx<0)continue;
      const [r,g,b]=colors[idx],j=i*4;
      image.data[j]=r;image.data[j+1]=g;image.data[j+2]=b;image.data[j+3]=255;
    }
    tmp.putImageData(image,0,0);
    const scale=Math.min(target.width/w,target.height/h);
    const tw=Math.max(1,Math.floor(w*scale)),th=Math.max(1,Math.floor(h*scale));
    ctx.clearRect(0,0,target.width,target.height);ctx.imageSmoothingEnabled=false;
    ctx.drawImage(c,Math.floor((target.width-tw)/2),Math.floor((target.height-th)/2),tw,th);
  },
  applyPortable(){
    const p=this._portableRecord;
    if(!p||this.el.portableOverlay.hidden)return;
    this.beginSourceIntent?.(); // invalidate outstanding photo and share loads
    this.rememberSessionDraft?.();
    this._resetResultState();
    this._boardBudget=null;
    this._alignPalette(p.token);
    this.restoreState(p.indices,{gridW:p.w,gridH:p.h,mode:p.mode,name:'本地图纸',undo:[],redo:[]});
    this.syncSourceReady();
    let notice='已打开图纸文件';
    if(p.progress){
      const all=this.asmLoadAll(),k=this.asmKey();
      if(!Object.hasOwn(all,k)){
        notice=this._asmStoreRecord(p.progress,all,k)?'已打开图纸和文件中的拼搭进度':'已打开图纸，但无法把拼搭进度写入本机';
      }else notice='已打开图纸，保留本机已有的拼搭进度';
    }
    this.markClean();this._recordCleanPoint?.();
    this.closePortable();this.hideLoader();this.toast(notice);
  },
};
