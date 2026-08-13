/* Beadify · bead-pattern renderer (production)
   Architecture: backing-store + viewport-canvas blit.
   - Beads render ONCE into an offscreen backing canvas (per data/cellSize change).
   - The visible canvas is viewport-sized (constant memory); pan/zoom just blit
     the visible region of the backing (single drawImage) + draw visible grid overlay.
   - Pan via pointer drag; zoom via wheel. All O(visible) — independent of grid size. */
'use strict';
class BeadRenderer{
  constructor(canvas,wrap){
    this.canvas=canvas;this.ctx=canvas.getContext('2d',{alpha:false});
    this.wrap=wrap;
    this.data=null;this.gridW=0;this.gridH=0;
    this.cellSize=14;this.zoom=1;
    this.panX=0;this.panY=0;
    this.showGrid=true;this.showRuler=false;this.showBoard=true;
    this.BOARD_SIZE=29;
    this.highlightColor=-1; // palette index to highlight (-1 = none)
    this.onHover=null;
    this._dpr=window.devicePixelRatio||1;
    this._back=document.createElement('canvas');
    this._bctx=this._back.getContext('2d',{alpha:false});
    this._backDirty=true;
    this._raf=0;
    this._vw=0;this._vh=0;
  }
  attachScroll(el){this._scrollEl=el;const ro=new ResizeObserver(()=>this._resizeView());ro.observe(el);this._resizeView()}
  _resizeView(){
    const el=this._scrollEl;if(!el)return;
    this._vw=el.clientWidth;this._vh=el.clientHeight;
    this.scheduleRender();
  }
  setData(data,gridW,gridH){this.data=data;this.gridW=gridW;this.gridH=gridH;this._backDirty=true;this.scheduleRender()}
  setCellSize(s){this.cellSize=s;this._backDirty=true;this.scheduleRender()}
  setZoom(z){this.zoom=Math.max(.15,Math.min(8,z));this.scheduleRender()}
  setGrid(b){this.showGrid=b;this.scheduleRender()}
  setRuler(b){this.showRuler=b;this.scheduleRender()}
  setBoard(b){this.showBoard=b;this.scheduleRender()}
  setHighlight(idx){this.highlightColor=idx==null?-1:idx;this.scheduleRender()}
  get zoomLabel(){return Math.round(this.zoom*100)+'%'}
  cellPx(){return this.cellSize*this.zoom}

  scheduleRender(){if(this._raf)return;this._raf=requestAnimationFrame(()=>{this._raf=0;this.render()})}

  // pan by delta pixels (screen)
  panBy(dx,dy){this.panX-=dx;this.panY-=dy;this._clampPan();this.scheduleRender()}
  _clampPan(){
    const gw=this.gridW*this.cellPx(),gh=this.gridH*this.cellPx();
    const maxX=Math.max(0,gw-this._vw),maxY=Math.max(0,gh-this._vh);
    this.panX=Math.max(0,Math.min(maxX,this.panX));
    this.panY=Math.max(0,Math.min(maxY,this.panY));
    // if smaller than viewport, center
    if(gw<this._vw)this.panX=(gw-this._vw)/2;
    if(gh<this._vh)this.panY=(gh-this._vh)/2;
  }

  fitZoom(){
    if(!this.data)return;
    const aw=this._vw-24,ah=this._vh-24;const cs=this.cellSize;
    const z=Math.min(aw/(this.gridW*cs),ah/(this.gridH*cs),1.5);
    this.zoom=z>.15?z:.15;
    this.panX=0;this.panY=0;this._clampPan();this.scheduleRender();
  }

  // ---- backing: render all beads once ----
  // Guard: cap the backing bitmap by AREA (16M px ≈ 64MB RGBA) — a per-side
  // cap allowed 8192² ≈ 268MB. Exports share the same bound.
  static MAX_BACK_PX=16*1024*1024;
  _renderBacking(){
    if(!this.data)return;
    const cs=this.cellSize,dpr=this._dpr;
    let w=this.gridW*cs,h=this.gridH*cs;
    let bw=Math.round(w*dpr),bh=Math.round(h*dpr);
    const MAX=BeadRenderer.MAX_BACK_PX;
    if(bw*bh>MAX){const s=Math.sqrt(MAX/(bw*bh));bw=Math.round(bw*s);bh=Math.round(bh*s)}
    this._back.width=Math.max(1,bw);this._back.height=Math.max(1,bh);
    const sx=bw/(w*dpr),sy=bh/(h*dpr);
    const b=this._bctx;b.setTransform(sx*dpr,0,0,sy*dpr,0,0);
    b.fillStyle='#0a0908';b.fillRect(0,0,w,h);
    const PAL=window.BEAD_PALETTE;const shade=cs>9;
    for(let y=0;y<this.gridH;y++)for(let x=0;x<this.gridW;x++){
      const idx=this.data[y*this.gridW+x];
      if(idx<0){
        if(cs>10){b.strokeStyle='rgba(90,80,70,.3)';b.lineWidth=1;b.beginPath();
          b.moveTo(x*cs+2,y*cs+2);b.lineTo((x+1)*cs-2,(y+1)*cs-2);
          b.moveTo((x+1)*cs-2,y*cs+2);b.lineTo(x*cs+2,(y+1)*cs-2);b.stroke()}
        continue;
      }
      const bead=PAL[idx];
      if(!bead)continue; // stale index while a palette-switch regen is in flight
      const cx=x*cs+cs/2,cy=y*cs+cs/2,r=cs*.42;
      b.fillStyle=bead.hex;b.beginPath();b.arc(cx,cy,r,0,Math.PI*2);b.fill();
      if(shade){
        b.strokeStyle='rgba(0,0,0,.18)';b.lineWidth=Math.max(.5,cs*.04);b.beginPath();b.arc(cx,cy,r,0,Math.PI*2);b.stroke();
        b.fillStyle='rgba(255,255,255,.16)';b.beginPath();b.arc(cx-r*.3,cy-r*.3,r*.35,0,Math.PI*2);b.fill();
      }
    }
    this._backDirty=false;
  }

  // ---- render: blit visible region of backing + overlay ----
  render(){
    if(!this.data||!this._vw)return;
    if(this._backDirty)this._renderBacking();
    const dpr=this._dpr,cellz=this.cellPx();
    const ruler=this.showRuler?22:0;
    const W=this._vw,H=this._vh;
    // only touch the bitmap/style sizes when they actually changed —
    // assigning canvas.width always resets the bitmap & context state
    const pw=Math.round(W*dpr),ph=Math.round(H*dpr);
    if(this.canvas.width!==pw)this.canvas.width=pw;
    if(this.canvas.height!==ph)this.canvas.height=ph;
    if(this.canvas.style.width!==W+'px')this.canvas.style.width=W+'px';
    if(this.canvas.style.height!==H+'px')this.canvas.style.height=H+'px';
    const ctx=this.ctx;ctx.setTransform(dpr,0,0,dpr,0,0);
    ctx.fillStyle='#0a0908';ctx.fillRect(0,0,W,H);
    // Blit entire backing to its scaled position; viewport canvas clips to visible.
    ctx.imageSmoothingEnabled=true;ctx.imageSmoothingQuality='low';
    const destX=ruler-this.panX,destY=ruler-this.panY;
    const destW=this.gridW*cellz,destH=this.gridH*cellz;
    try{ctx.drawImage(this._back,0,0,this._back.width,this._back.height,destX,destY,destW,destH)}catch(e){}
    // Highlight: dim everything, then re-draw matching beads at full opacity on top.
    if(this.highlightColor>=0)this._drawHighlight(ctx,destX,destY,cellz);
    this._drawOverlay(ctx,ruler,ruler,cellz,W-ruler,H-ruler);
  }

  _drawHighlight(ctx,destX,destY,cellz){
    const hc=this.highlightColor,PAL=window.BEAD_PALETTE;
    if(!PAL[hc])return; // stale index while a palette-switch regen is in flight
    // dim the whole grid region
    ctx.fillStyle='rgba(8,7,6,.62)';
    ctx.fillRect(destX,destY,this.gridW*cellz,this.gridH*cellz);
    // visible cell range (only redraw matching beads in view)
    const vx=Math.max(0,Math.floor(this.panX/cellz)),vy=Math.max(0,Math.floor(this.panY/cellz));
    const vcx=Math.min(this.gridW,Math.ceil((this.panX+this._vw)/cellz));
    const vcy=Math.min(this.gridH,Math.ceil((this.panY+this._vh)/cellz));
    const r=cellz*.42;
    for(let y=vy;y<vcy;y++)for(let x=vx;x<vcx;x++){
      if(this.data[y*this.gridW+x]!==hc)continue;
      const cx=destX+x*cellz+cellz/2,cy=destY+y*cellz+cellz/2;
      ctx.fillStyle=PAL[hc].hex;ctx.beginPath();ctx.arc(cx,cy,r,0,Math.PI*2);ctx.fill();
      ctx.strokeStyle='rgba(245,166,35,.9)';ctx.lineWidth=Math.max(1,cellz*.08);
      ctx.beginPath();ctx.arc(cx,cy,r+Math.max(1,cellz*.06),0,Math.PI*2);ctx.stroke();
    }
  }

  _drawOverlay(ctx,ox,oy,cellz,vw,vh){
    // visible cell range
    const vx=Math.floor(this.panX/cellz),vy=Math.floor(this.panY/cellz);
    const vcx=Math.ceil((this.panX+vw)/cellz),vcy=Math.ceil((this.panY+vh)/cellz);
    const ax=Math.max(0,vx),ay=Math.max(0,vy);
    const bx=Math.min(this.gridW,vcx),by=Math.min(this.gridH,vcy);
    // offset of bead (0,0) on screen
    const offX=ox-this.panX,offY=oy-this.panY;
    if(this.showGrid&&cellz>=7){
      for(let x=ax;x<=bx;x++){
        const bold=x%5===0;ctx.strokeStyle=bold?'rgba(255,255,255,.16)':'rgba(255,255,255,.05)';ctx.lineWidth=bold?1.2:.6;
        const px=Math.round(offX+x*cellz)+.5;ctx.beginPath();ctx.moveTo(px,Math.max(oy,offY+ay*cellz));ctx.lineTo(px,Math.min(oy+vh,offY+by*cellz));ctx.stroke();
      }
      for(let y=ay;y<=by;y++){
        const bold=y%5===0;ctx.strokeStyle=bold?'rgba(255,255,255,.16)':'rgba(255,255,255,.05)';ctx.lineWidth=bold?1.2:.6;
        const py=Math.round(offY+y*cellz)+.5;ctx.beginPath();ctx.moveTo(Math.max(ox,offX+ax*cellz),py);ctx.lineTo(Math.min(ox+vw,offX+bx*cellz),py);ctx.stroke();
      }
    }
    if(this.showBoard){
      ctx.strokeStyle='rgba(245,166,35,.45)';ctx.lineWidth=2;const bs=this.BOARD_SIZE;
      for(let bxg=Math.floor(ax/bs)*bs;bxg<=bx;bxg+=bs){
        if(bxg<0||bxg>this.gridW)continue;const px=offX+bxg*cellz;
        ctx.beginPath();ctx.moveTo(px,Math.max(oy,offY));ctx.lineTo(px,Math.min(oy+vh,offY+this.gridH*cellz));ctx.stroke();
      }
      for(let byg=Math.floor(ay/bs)*bs;byg<=by;byg+=bs){
        if(byg<0||byg>this.gridH)continue;const py=offY+byg*cellz;
        ctx.beginPath();ctx.moveTo(Math.max(ox,offX),py);ctx.lineTo(Math.min(ox+vw,offX+this.gridW*cellz),py);ctx.stroke();
      }
    }
    if(this.showRuler){
      ctx.fillStyle='#f0e9e0';ctx.font='9px sans-serif';ctx.textAlign='center';ctx.textBaseline='middle';
      const step=Math.max(1,Math.ceil(40/cellz));
      for(let x=ax;x<=bx;x+=step)ctx.fillText(x,offX+x*cellz,11);
      for(let y=ay;y<=by;y+=step)ctx.fillText(y,11,offY+y*cellz);
    }
  }

  boardCount(){if(!this.gridW)return 0;return Math.ceil(this.gridW/this.BOARD_SIZE)*Math.ceil(this.gridH/this.BOARD_SIZE)}

  // ---- hover ----
  bindHover(){
    let rafPending=false;
    const move=(e)=>{
      if(!this.data)return;
      const rect=this.canvas.getBoundingClientRect();
      const ruler=this.showRuler?22:0;const cellz=this.cellPx();
      const offX=ruler-this.panX,offY=ruler-this.panY;
      const px=e.clientX-rect.left-offX,py=e.clientY-rect.top-offY;
      const x=Math.floor(px/cellz),y=Math.floor(py/cellz);
      if(x<0||y<0||x>=this.gridW||y>=this.gridH){this.onHover&&this.onHover(null);return}
      if(rafPending)return;rafPending=true;requestAnimationFrame(()=>{rafPending=false;
        const idx=this.data[y*this.gridW+x];this.onHover&&this.onHover(idx>=0?{idx,x,y}:{idx:-1,x,y})});
    };
    const leave=()=>this.onHover&&this.onHover(null);
    this.canvas.addEventListener('mousemove',move);
    this.canvas.addEventListener('mouseleave',leave);
  }

  // ---- export high-res PNG with legend ----
  exportPng(extra){
    const counts=extra.counts;const PAL=window.BEAD_PALETTE;
    // export deliberately renders at >=10px/cell with the shaded style, so it
    // looks the same as the on-screen rendering at large cell sizes (the
    // screen omits shading below 10px/cell for clarity)
    const cs=Math.max(10,this.cellSize);const shade=cs>9;let sc=2;
    const bw=this.gridW*cs,bh=this.gridH*cs;
    const legendCols=Math.min(8,counts.length);
    const legendRows=Math.ceil(counts.length/legendCols);
    const lgW=cs*3.2,lgH=cs*1.6;
    const legendH=counts.length>0?legendRows*lgH+44:0;
    const tw=Math.max(bw,this.gridW*cs),th=bh+legendH+20;
    // cap device pixels by area (same bound as the backing store)
    const MAX_EXP=BeadRenderer.MAX_BACK_PX;
    let ew=Math.round(tw*sc),eh=Math.round(th*sc);
    if(ew*eh>MAX_EXP){const s=Math.sqrt(MAX_EXP/(ew*eh));ew=Math.round(ew*s);eh=Math.round(eh*s)}
    const exp=document.createElement('canvas');exp.width=Math.max(1,ew);exp.height=Math.max(1,eh);
    const e=exp.getContext('2d');e.scale(sc,sc);
    e.fillStyle='#0a0908';e.fillRect(0,0,tw,th);
    for(let y=0;y<this.gridH;y++)for(let x=0;x<this.gridW;x++){
      const idx=this.data[y*this.gridW+x];if(idx<0)continue;
      const bead=PAL[idx];if(!bead)continue;
      const cx=x*cs+cs/2,cy=y*cs+cs/2,r=cs*.42;
      e.fillStyle=bead.hex;e.beginPath();e.arc(cx,cy,r,0,Math.PI*2);e.fill();
      if(shade){
        e.strokeStyle='rgba(0,0,0,.18)';e.lineWidth=Math.max(.5,cs*.04);e.beginPath();e.arc(cx,cy,r,0,Math.PI*2);e.stroke();
        e.fillStyle='rgba(255,255,255,.16)';e.beginPath();e.arc(cx-r*.3,cy-r*.3,r*.35,0,Math.PI*2);e.fill();
      }
    }
    if(this.showGrid&&cs>=7){
      for(let x=0;x<=this.gridW;x++){const b=x%5===0;e.strokeStyle=b?'rgba(255,255,255,.16)':'rgba(255,255,255,.05)';e.lineWidth=b?1.2:.6;e.beginPath();e.moveTo(x*cs,0);e.lineTo(x*cs,bh);e.stroke()}
      for(let y=0;y<=this.gridH;y++){const b=y%5===0;e.strokeStyle=b?'rgba(255,255,255,.16)':'rgba(255,255,255,.05)';e.lineWidth=b?1.2:.6;e.beginPath();e.moveTo(0,y*cs);e.lineTo(bw,y*cs);e.stroke()}
    }
    if(this.showBoard){e.strokeStyle='rgba(245,166,35,.45)';e.lineWidth=2;
      for(let bx=0;bx<=this.gridW;bx+=this.BOARD_SIZE){e.beginPath();e.moveTo(bx*cs,0);e.lineTo(bx*cs,bh);e.stroke()}
      for(let by=0;by<=this.gridH;by+=this.BOARD_SIZE){e.beginPath();e.moveTo(0,by*cs);e.lineTo(bw,by*cs);e.stroke()}}
    if(counts.length>0){
      e.fillStyle='#1a1614';e.fillRect(0,bh+20,tw,legendH);
      e.fillStyle='#f0e9e0';e.font='bold 14px sans-serif';e.textBaseline='top';
      e.fillText('色卡清单 · 共 '+counts.length+' 色',0,bh+20);
      e.font='11px sans-serif';
      counts.forEach(([pi,cnt],i)=>{
        const col=i%legendCols,row=Math.floor(i/legendCols);
        const lx=col*lgW,ly=bh+44+row*lgH;
        e.fillStyle=PAL[pi].hex;e.beginPath();e.arc(lx+lgH/2,ly+lgH/2,lgH*.4,0,Math.PI*2);e.fill();
        e.strokeStyle='rgba(0,0,0,.2)';e.lineWidth=1;e.stroke();
        e.fillStyle='#f0e9e0';e.font='11px sans-serif';e.textAlign='left';
        e.fillText(PAL[pi].name,lx+lgH+4,ly+2);
        e.fillStyle='#a99c8f';e.font='10px monospace';
        e.fillText(PAL[pi].code+' ×'+cnt,lx+lgH+4,ly+15);
      });
    }
    return exp.toDataURL('image/png');
  }
}
window.BeadRenderer=BeadRenderer;