/* Beadify · bead-pattern renderer (production)
   Architecture: backing-store + viewport-canvas blit.
   - Beads render ONCE into an offscreen backing canvas (per data/cellSize change).
   - The visible canvas is viewport-sized (constant memory); pan/zoom just blit
     the visible region of the backing (single drawImage) + draw visible grid overlay.
   - Pan via pointer drag; zoom via wheel. All O(visible) — independent of grid size. */
import {getPalette} from './colorscience.js';
import {srgbToLinear,linearToSrgb255} from './colormath.js';

export class BeadRenderer{
  // single source of truth for the peg-board size (renderer overlay, guided
  // assembly and the board-sheet PDF export all read this)
  static BOARD_SIZE=29;
  constructor(canvas,wrap){
    this.canvas=canvas;this.ctx=canvas.getContext('2d',{alpha:false});
    this.wrap=wrap;
    this.data=null;this.gridW=0;this.gridH=0;
    this.cellSize=14;this.zoom=1;
    this.panX=0;this.panY=0;
    this.showGrid=true;this.showRuler=false;this.showBoard=true;
    this.realism=false; // physical preview: bead holes + pegboard backdrop
    this.heat=null; // per-cell ΔE overlay (Float32Array parallel to data, null = off)
    this.BOARD_SIZE=BeadRenderer.BOARD_SIZE;
    this.highlightColor=-1; // palette index to highlight (-1 = none)
    this.onHover=null;
    this._dpr=window.devicePixelRatio||1;
    this._back=document.createElement('canvas');
    this._bctx=this._back.getContext('2d',{alpha:false});
    this._backDirty=true;
    this._raf=0;
    this._vw=0;this._vh=0;
  }
  attachScroll(el){
    this._scrollEl=el;
    // the observer is STORED: a dropped reference kept observing (and kept
    // this renderer alive) forever — clearImage dismembers state but could
    // never tear the observer down
    this._ro=new ResizeObserver(()=>this._resizeView());
    this._ro.observe(el);
    this._syncDprQuery();
    this._resizeView();
  }
  // The ResizeObserver only fires on CSS-size changes: two monitors with
  // IDENTICAL CSS size but different scale factors (1080p@100% vs 4K@200%,
  // both maximized to 1920 CSS px) never trigger it, so _dpr stayed stale
  // and rendering stayed blurry until some unrelated resize. A value-specific
  // '(resolution: <dpr>dpx)' query flips exactly when devicePixelRatio
  // changes; on each change re-subscribe (the query string is value-specific)
  // and route through _resizeView so the dpr refresh + backing rebuild +
  // repaint mirror the RO path. Feature-detect: environments without
  // matchMedia (test stubs, jsdom-like shims) skip cleanly.
  _syncDprQuery(){
    if(typeof window.matchMedia!=='function')return;
    this._dropDprQuery();
    const mq=window.matchMedia('(resolution: '+(window.devicePixelRatio||1)+'dpx)');
    const onChange=()=>{this._syncDprQuery();this._resizeView()};
    this._dprMq=mq;this._dprMqFn=onChange;
    if(mq.addEventListener)mq.addEventListener('change',onChange);
    else if(mq.addListener)mq.addListener(onChange); // Safari < 14
  }
  _dropDprQuery(){
    const mq=this._dprMq;if(!mq)return;
    if(mq.removeEventListener)mq.removeEventListener('change',this._dprMqFn);
    else if(mq.removeListener)mq.removeListener(this._dprMqFn);
    this._dprMq=null;this._dprMqFn=null;
  }
  // full teardown counterpart of attachScroll (also cancels a queued frame)
  destroy(){
    if(this._ro){try{this._ro.disconnect()}catch(e){}this._ro=null}
    this._dropDprQuery();
    this._unbindHover();
    if(this._raf){cancelAnimationFrame(this._raf);this._raf=0}
    this.data=null;
  }
  _resizeView(){
    const el=this._scrollEl;if(!el)return;
    // moving the window across monitors (or changing system zoom) swaps
    // devicePixelRatio — the backing bitmap must re-rasterize at the new
    // density or everything stays subtly blurry forever
    const dpr=window.devicePixelRatio||1;
    if(dpr!==this._dpr){this._dpr=dpr;this._backDirty=true}
    this._vw=el.clientWidth;this._vh=el.clientHeight;
    this.scheduleRender();
  }
  // every geometry change re-clamps pan: zoom buttons / +/- keys / the cell
  // slider change content size without a pan gesture, and an un-re-clamped
  // pan left the shrunken grid completely off-screen (empty canvas until the
  // next drag). The wheel/pinch paths already did this by hand.
  setData(data,gridW,gridH){this.data=data;this.gridW=gridW;this.gridH=gridH;this._backDirty=true;this._clampPan();this.scheduleRender()}
  setCellSize(s){this.cellSize=s;this._backDirty=true;this._clampPan();this.scheduleRender()}
  // dynamic zoom floor: never above (a shade below) the fit-to-viewport zoom,
  // so ANY pattern can be pinched/zoomed out until its whole extent is on
  // screen. A fixed .15 floor left max-size patterns (128px cells × 96+ cols
  // ≈ 12k px content) 4-5× wider than a phone viewport on every zoom path —
  // pinch, wheel, buttons, and even the fit button itself. Small patterns
  // keep the old .15 floor (zooming far below fit is useless but harmless).
  minZoom(){
    if(!this.data||!this._vw)return .15;
    const ruler=this.showRuler?22:0;
    const fit=Math.min((this._vw-ruler-24)/(this.gridW*this.cellSize),
                       (this._vh-ruler-24)/(this.gridH*this.cellSize));
    return Math.max(1e-4,Math.min(.15,fit*.9));
  }
  setZoom(z){
    const nz=Math.max(this.minZoom(),Math.min(8,z));
    if(nz!==this.zoom&&this.data&&this._vw){
      // anchor the viewport-center bead through the zoom (same contract the
      // wheel path implements around the cursor), then clamp
      const ruler=this.showRuler?22:0;
      const cellz=this.cellPx();
      const fx=(this._vw/2-ruler+this.panX)/cellz,fy=(this._vh/2-ruler+this.panY)/cellz;
      this.zoom=nz;
      const nc=this.cellPx();
      this.panX=ruler+fx*nc-this._vw/2;this.panY=ruler+fy*nc-this._vh/2;
    }else this.zoom=nz;
    this._clampPan();this.scheduleRender();
  }
  setGrid(b){this.showGrid=b;this.scheduleRender()}
  setRuler(b){this.showRuler=b;this.scheduleRender()}
  setBoard(b){this.showBoard=b;this.scheduleRender()}
  // physical-forward realism (display-only): draws the shadowed bead hole and
  // a pegboard-toned backdrop so the preview approximates the FINISHED piece's
  // far-view look — the same geometry the phys sampling compensates for
  setRealism(b){this.realism=!!b;this._backDirty=true;this.scheduleRender()}
  setHighlight(idx){this.highlightColor=idx==null?-1:idx;this.scheduleRender()}
  setHeatmap(arr){this.heat=arr||null;this.scheduleRender()}
  get zoomLabel(){return Math.round(this.zoom*100)+'%'}
  cellPx(){return this.cellSize*this.zoom}

  scheduleRender(){if(this._raf)return;this._raf=requestAnimationFrame(()=>{this._raf=0;this.render()})}

  // pan by delta pixels (screen)
  panBy(dx,dy){this.panX-=dx;this.panY-=dy;this._clampPan();this.scheduleRender()}
  _clampPan(){
    const gw=this.gridW*this.cellPx(),gh=this.gridH*this.cellPx();
    // content ≥ viewport: edges stay pinned (classic pan bounds).
    // content < viewport (fitted view): the grid is still draggable — a
    // single finger must move SOMETHING — but its center may not leave the
    // viewport, so a small pattern can be nudged around yet never dragged
    // fully out of sight.
    const clampAxis=(pan,content,vp)=>{
      if(content>=vp)return Math.max(0,Math.min(content-vp,pan));
      const rest=(content-vp)/2; // centered resting position
      return Math.max(rest-content/2,Math.min(rest+content/2,pan));
    };
    this.panX=clampAxis(this.panX,gw,this._vw);
    this.panY=clampAxis(this.panY,gh,this._vh);
  }

  fitZoom(){
    if(!this.data)return;
    // Adopting a pattern adds toolbars synchronously. The ResizeObserver
    // reports their new geometry a frame later; fit must use it now.
    this._resizeView();
    // fit into the band RIGHT of/below the 22px ruler strip: render() clips
    // overlay drawing at the ruler edge, so fitting the full viewport left
    // the pattern centered on space partly hidden under the ruler
    const ruler=this.showRuler?22:0;
    const aw=this._vw-ruler-24,ah=this._vh-ruler-24;const cs=this.cellSize;
    const z=Math.min(aw/(this.gridW*cs),ah/(this.gridH*cs),1.5);
    this.zoom=Math.max(this.minZoom(),z);
    // fitting axes center inside [ruler, vp] (clampPan permits the drift);
    // overflowing axes start at the ruler origin as before
    const bx=this._vw-ruler,by=this._vh-ruler;
    const gw=this.gridW*this.cellPx(),gh=this.gridH*this.cellPx();
    this.panX=gw<bx?(gw-bx)/2:0;
    this.panY=gh<by?(gh-by)/2:0;
    this._clampPan();this.scheduleRender();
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
    // FLOOR the post-cap dimensions (export path below uses floor for the
    // same reason): round() can land both factors up and straddle the cap
    // (4097² = 16,785,409 > 4096² = 16,777,216 = MAX on Safari's ceiling)
    if(bw*bh>MAX){const s=Math.sqrt(MAX/(bw*bh));bw=Math.floor(bw*s);bh=Math.floor(bh*s)}
    this._back.width=Math.max(1,bw);this._back.height=Math.max(1,bh);
    const sx=bw/(w*dpr),sy=bh/(h*dpr);
    const b=this._bctx;b.setTransform(sx*dpr,0,0,sy*dpr,0,0);
    // realism backdrop: the pegboard tone the bead gaps actually expose (the
    // same physics the phys forward model folds into effective colors)
    b.fillStyle=this.realism?'#8d857b':'#0a0908';b.fillRect(0,0,w,h);
    const PAL=getPalette();const shade=cs>9;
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
      // the bead hole: shadowed same-plastic interior (holeK of the surface
      // color in linear light), radius at the ironed-preset hole/bead ratio.
      // Display-only approximation of physical.js' analytic far-field model.
      if(this.realism&&shade){
        b.fillStyle=holeColor(bead.hex);
        b.beginPath();b.arc(cx,cy,r*.46,0,Math.PI*2);b.fill();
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
    // Deviation heatmap sits between the beads and the grid overlay
    if(this.heat)this._drawHeat(ctx,destX,destY,cellz);
    // Highlight: dim everything, then re-draw matching beads at full opacity on top.
    if(this.highlightColor>=0)this._drawHighlight(ctx,destX,destY,cellz);
    this._drawOverlay(ctx,ruler,ruler,cellz,W-ruler,H-ruler);
  }

  _drawHighlight(ctx,destX,destY,cellz){
    const hc=this.highlightColor,PAL=getPalette();
    if(!PAL[hc])return; // stale index while a palette-switch regen is in flight
    // dim the whole grid region
    ctx.fillStyle='rgba(8,7,6,.62)';
    ctx.fillRect(destX,destY,this.gridW*cellz,this.gridH*cellz);
    // visible cell range — ruler-corrected lower bound (same as _drawHeat):
    // cell x sits on screen from ruler-panX+x*cellz >= 0, i.e. x >=
    // (panX-ruler)/cellz. The old panX/cellz bound skipped the ~ruler-width
    // strip of hit beads still visible LEFT OF/ABOVE the ruler (no opaque
    // fill under the ruler strip) — they stayed dimmed. Upper bounds stay
    // over-inclusive (painting a bit extra is harmless)
    const ruler=this.showRuler?22:0;
    const vx=Math.max(0,Math.floor((this.panX-ruler)/cellz)),vy=Math.max(0,Math.floor((this.panY-ruler)/cellz));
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

  // per-cell ΔE overlay: red intensity grows with perceptual error. Alpha is
  // bucketed to 1 decimal so adjacent equal-bucket cells share one fillStyle
  // (string churn is the expensive part of this loop at small cell sizes).
  _drawHeat(ctx,destX,destY,cellz){
    // ruler-corrected lower bound, same fix as _drawHighlight: heat cells
    // still visible LEFT OF/ABOVE the ruler strip (no opaque fill under it)
    // were skipped by the old panX/cellz bound — a ~22px missing band
    const ruler=this.showRuler?22:0;
    const vx=Math.floor((this.panX-ruler)/cellz),vy=Math.floor((this.panY-ruler)/cellz);
    const vcx=Math.ceil((this.panX+this._vw)/cellz),vcy=Math.ceil((this.panY+this._vh)/cellz);
    const ax=Math.max(0,vx),ay=Math.max(0,vy);
    const bx=Math.min(this.gridW,vcx),by=Math.min(this.gridH,vcy);
    const pad=cellz>=10?cellz*0.10:1;
    // cellz<2 时 pad*2>cellz：负宽/高的 fillRect 按画布规范会镜像填充
    // （热色斑涂抹到左/上邻格）——钳到 0 并跳过绘制
    const sz=Math.max(0,cellz-pad*2);
    for(let y=ay;y<by;y++){
      for(let x=ax;x<bx;x++){
        const d=this.heat[y*this.gridW+x];
        // advisor writes NaN for invalid cells (the perCell skip contract):
        // a NaN alpha builds an illegal fillStyle Canvas silently IGNORES,
        // leaving the previous cell's color on this cell — skip anything
        // that isn't a positive finite number
        if(!(d>0)||!isFinite(d))continue;
        if(sz<=0)continue;
        const a=Math.min(0.72,(Math.max(0,d-1)/14)*0.72).toFixed(2);
        ctx.fillStyle=`rgba(255,58,44,${a})`;
        ctx.fillRect(destX+x*cellz+pad,destY+y*cellz+pad,sz,sz);
      }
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

  // ---- view rotation (横屏查看) ----
  // Pure quarter-turn rotation of a row-major grid OR any parallel per-cell
  // array (the ΔE heatmap). The App keeps the true orientation in
  // state.result and feeds the renderer a rotated VIEW; export/assembly/PDF
  // read the real data, so this stays a display-only transform. rot is
  // clockwise degrees; multiples of 360 (or null data) return the input as-is.
  static rotateGrid(data,w,h,rot){
    const n=(((rot||0)%360)+360)%360;
    // fail loudly on non-quarter-turn angles: the old else-branch silently
    // rendered 45°/90.5° as a 270° view — confident wrong data, the worst
    // failure mode for a display transform callers feed with UI state
    if(n%90!==0)throw new RangeError('rotateGrid: rot must be a multiple of 90, got '+rot);
    if(!data||n===0)return{data,w,h};
    // 维度响亮校验（与 process/resampleLinear 同一哲学）：NaN/分数/负维度
    // 让下面的循环零迭代，静默返回一个全零网格——「自信的错数据」；零尺寸
    // 保持合法退化（轴交换照常、数据零长度）
    if(!Number.isInteger(w)||!Number.isInteger(h)||w<0||h<0)
      throw new RangeError('rotateGrid: w/h must be non-negative integers, got '+w+'x'+h);
    const out=new data.constructor(data.length);
    if(n===180){
      for(let y=0;y<h;y++)for(let x=0;x<w;x++)out[(h-1-y)*w+(w-1-x)]=data[y*w+x];
      return{data:out,w,h}
    }
    const W=h,H=w; // 90/270 swap the axes
    if(n===90){for(let y=0;y<h;y++)for(let x=0;x<w;x++)out[x*W+(h-1-y)]=data[y*w+x]}
    else{for(let y=0;y<h;y++)for(let x=0;x<w;x++)out[(w-1-x)*W+y]=data[y*w+x]}
    return{data:out,w:W,h:H}
  }

  boardCount(){if(!this.gridW)return 0;return Math.ceil(this.gridW/this.BOARD_SIZE)*Math.ceil(this.gridH/this.BOARD_SIZE)}

  // ---- hover ----
  bindHover(){
    // re-bind discipline: a second call unbinds the previous pair first —
    // stored handlers are also what destroy() tears down
    this._unbindHover();
    // latest-event slot + leave-cancel. The old rAF captured the FIRST
    // intra-frame event's coords (fast moves named a stale cell) and, after a
    // mousemove→mouseleave sequence, the still-queued frame fired AFTER the
    // leave's onHover(null) and resurrected the tip at the exit point
    let raf=0,pend=null;
    const cellOf=e=>{
      const rect=this.canvas.getBoundingClientRect();
      const ruler=this.showRuler?22:0;const cellz=this.cellPx();
      const offX=ruler-this.panX,offY=ruler-this.panY;
      const px=e.clientX-rect.left-offX,py=e.clientY-rect.top-offY;
      const x=Math.floor(px/cellz),y=Math.floor(py/cellz);
      return (x<0||y<0||x>=this.gridW||y>=this.gridH)?null:{x,y};
    };
    const move=e=>{
      if(!this.data)return;
      pend=cellOf(e);
      if(!raf)raf=requestAnimationFrame(()=>{
        raf=0;
        const p=pend;
        if(!p){this.onHover&&this.onHover(null);return}
        const idx=this.data[p.y*this.gridW+p.x];
        this.onHover&&this.onHover(idx>=0?{idx,x:p.x,y:p.y}:{idx:-1,x:p.x,y:p.y});
      });
    };
    const leave=()=>{
      pend=null;
      if(raf){cancelAnimationFrame(raf);raf=0}
      this.onHover&&this.onHover(null);
    };
    this._hoverMove=move;this._hoverLeave=leave;
    this.canvas.addEventListener('mousemove',move);
    this.canvas.addEventListener('mouseleave',leave);
  }
  // destroy 的另一半：bindHover 挂上的监听此前从不解绑——destroy 后画布
  // 闭包仍持着渲染器与 backing canvas（16M px 位图的常驻引用），靠 GC 永远
  // 收不回（监听→canvas→renderer→backing 的引用链只有监听一环可断）
  _unbindHover(){
    if(this._hoverMove){try{this.canvas.removeEventListener('mousemove',this._hoverMove)}catch(e){}this._hoverMove=null}
    if(this._hoverLeave){try{this.canvas.removeEventListener('mouseleave',this._hoverLeave)}catch(e){}this._hoverLeave=null}
  }

  // ---- export high-res PNG with legend ----
  // canvas painter shared by both export paths below. `grid` overrides the
  // painted data — exports must paint the TRUE pattern, not the rotated view
  // the renderer may currently be displaying (view rotation is display-only)
  exportCanvas(extra,grid){
    const PAL=getPalette();
    // 图例口径统一来源：陈旧索引（换色板重生成窗口内）不进清单——旧实现
    // 的「共 N 色」标题、列/行布局按原始长度计，而测量与绘制循环各自跳过
    // 陈旧条目，计数与实际绘制行数不一致（陈旧条目还留下空洞列位）
    const counts=extra.counts.filter(([pi])=>PAL[pi]);
    const G=grid||{data:this.data,w:this.gridW,h:this.gridH};
    // export deliberately renders at >=10px/cell with the shaded style, so it
    // looks the same as the on-screen rendering at large cell sizes (the
    // screen omits shading below 10px/cell for clarity)
    const cs=Math.max(10,this.cellSize);const shade=cs>9;let sc=2;
    const bw=G.w*cs,bh=G.h*cs;
    const exp=document.createElement('canvas');const e=exp.getContext('2d');
    // legend cell geometry is MEASURED, not guessed: with the old fixed cells
    // (cs*3.2 wide) each column's code text ran under the NEXT column's swatch
    // circle — drawn later, the swatch color covered the code font — and the
    // cs*1.6-tall rows were too shallow for the two stacked text lines. Size
    // the cells from the real label widths so text always fits its own cell.
    let lgW=cs*3.2,lgH=cs*1.6,textW=0;
    if(counts.length>0){
      // two stacked lines — name 11px at +2, code 10px at +15 — need ~27px
      lgH=Math.max(lgH,30);
      for(const[pi,cnt]of counts){
        const bead=PAL[pi];if(!bead)continue; // stale index while a palette-switch regen is in flight
        e.font='11px sans-serif';
        textW=Math.max(textW,e.measureText(bead.name).width);
        e.font='10px monospace';
        textW=Math.max(textW,e.measureText(bead.code+' ×'+cnt).width);
      }
      // cell = swatch (~lgH from cell start) + 4px gap + text + 12px pad
      lgW=Math.max(lgW,lgH+16+textW);
    }
    const legendCols=Math.min(8,counts.length);
    const legendRows=Math.ceil(counts.length/legendCols);
    const legendH=counts.length>0?legendRows*lgH+44:0;
    // narrow grids (min 12 cols) must still widen the canvas to fit the legend
    const tw=Math.max(bw,legendCols*lgW),th=bh+legendH+20;
    // cap device pixels by area (same bound as the backing store). FLOOR the
    // post-cap dimensions: round() can land a few thousand px OVER the cap
    // (each factor rounds up half a pixel), and the cap is exactly the Safari
    // 16.7M-px total-canvas ceiling where toBlob() starts returning null
    const MAX_EXP=BeadRenderer.MAX_BACK_PX;
    let ew=Math.round(tw*sc),eh=Math.round(th*sc),ks=1;
    if(ew*eh>MAX_EXP){ks=Math.sqrt(MAX_EXP/(ew*eh));ew=Math.floor(ew*ks);eh=Math.floor(eh*ks)}
    exp.width=Math.max(1,ew);exp.height=Math.max(1,eh);
    // stash the effective device px per bead cell: exportPngBlob turns it into
    // the PNG's physical-resolution (pHYs) chunk below
    exp._pxPerCell=cs*sc*ks;
    // fold the area-cap factor into the USER-SPACE scale too — shrinking only
    // the bitmap kept drawing at the full sc× coordinate extent, so oversized
    // exports were silently clipped at the old bitmap edge (pattern and legend
    // cut off mid-way) instead of scaled down as a whole
    // paint the base in DEVICE pixels before the user-space transform: the
    // bitmap can be a fraction of a pixel LARGER than tw*sc*ks (round() up),
    // and a user-space fillRect(0,0,tw,th) then leaves that fraction of the
    // last column/row only partially covered — a translucent 1px edge in
    // the exported PNG (caught by the golden-image opacity assert)
    e.fillStyle='#0a0908';e.fillRect(0,0,exp.width,exp.height);
    e.scale(sc*ks,sc*ks);
    for(let y=0;y<G.h;y++)for(let x=0;x<G.w;x++){
      const idx=G.data[y*G.w+x];if(idx<0)continue;
      const bead=PAL[idx];if(!bead)continue;
      const cx=x*cs+cs/2,cy=y*cs+cs/2,r=cs*.42;
      e.fillStyle=bead.hex;e.beginPath();e.arc(cx,cy,r,0,Math.PI*2);e.fill();
      if(shade){
        e.strokeStyle='rgba(0,0,0,.18)';e.lineWidth=Math.max(.5,cs*.04);e.beginPath();e.arc(cx,cy,r,0,Math.PI*2);e.stroke();
        e.fillStyle='rgba(255,255,255,.16)';e.beginPath();e.arc(cx-r*.3,cy-r*.3,r*.35,0,Math.PI*2);e.fill();
      }
    }
    if(this.showGrid&&cs>=7){
      for(let x=0;x<=G.w;x++){const b=x%5===0;e.strokeStyle=b?'rgba(255,255,255,.16)':'rgba(255,255,255,.05)';e.lineWidth=b?1.2:.6;e.beginPath();e.moveTo(x*cs,0);e.lineTo(x*cs,bh);e.stroke()}
      for(let y=0;y<=G.h;y++){const b=y%5===0;e.strokeStyle=b?'rgba(255,255,255,.16)':'rgba(255,255,255,.05)';e.lineWidth=b?1.2:.6;e.beginPath();e.moveTo(0,y*cs);e.lineTo(bw,y*cs);e.stroke()}
    }
    if(this.showBoard){e.strokeStyle='rgba(245,166,35,.45)';e.lineWidth=2;
      for(let bx=0;bx<=G.w;bx+=this.BOARD_SIZE){e.beginPath();e.moveTo(bx*cs,0);e.lineTo(bx*cs,bh);e.stroke()}
      for(let by=0;by<=G.h;by+=this.BOARD_SIZE){e.beginPath();e.moveTo(0,by*cs);e.lineTo(bw,by*cs);e.stroke()}}
    if(counts.length>0){
      e.fillStyle='#1a1614';e.fillRect(0,bh+20,tw,legendH);
      e.fillStyle='#f0e9e0';e.font='bold 14px sans-serif';e.textBaseline='top';
      e.fillText('色卡清单 · 共 '+counts.length+' 色',0,bh+20);
      e.font='11px sans-serif';
      counts.forEach(([pi,cnt],i)=>{
        const bead=PAL[pi];if(!bead)return; // stale index while a palette-switch regen is in flight
        const col=i%legendCols,row=Math.floor(i/legendCols);
        const lx=col*lgW,ly=bh+44+row*lgH;
        e.fillStyle=bead.hex;e.beginPath();e.arc(lx+lgH/2,ly+lgH/2,lgH*.4,0,Math.PI*2);e.fill();
        e.strokeStyle='rgba(0,0,0,.2)';e.lineWidth=1;e.stroke();
        e.fillStyle='#f0e9e0';e.font='11px sans-serif';e.textAlign='left';
        e.fillText(bead.name,lx+lgH+4,ly+2);
        e.fillStyle='#a99c8f';e.font='10px monospace';
        e.fillText(bead.code+' ×'+cnt,lx+lgH+4,ly+15);
      });
    }
    return exp;
  }
  // async Blob export: toDataURL synchronously encodes the whole bitmap (up
  // to 16M px — seconds of frozen UI) and inflates it 1.33× as base64; toBlob
  // encodes off the critical path with no string inflation
  exportPngBlob(extra,grid){
    return new Promise((resolve,reject)=>{
      const cv=this.exportCanvas(extra,grid);
      cv.toBlob(b=>{
        // release the export bitmap NOW, not at GC's leisure: alongside the
        // live backing store a second 16M-px canvas held ~128MB of device
        // memory after a single click — the worst allocation path on
        // low-RAM phones. Plain JS properties survive the resize.
        const pxPerCell=cv._pxPerCell||0;
        cv.width=0;cv.height=0;
        if(!b){reject(new Error('PNG 编码失败'));return}
        // 5mm standard bead pitch: device px per cell ÷ 0.005 m = px per meter
        const ppm=pxPerCell>0?pxPerCell/0.005:0;
        physPng(b,ppm).then(resolve,()=>resolve(b));
      },'image/png');
    });
  }
}
// ---- PNG physical-resolution (pHYs) injection ----
// bead-hole display color: the surface color scaled by the hole-interior
// linear-light factor (physical.js' holeK, default 0.42) — memoized per hex
// (palettes repeat few distinct colors across redraws)
const HOLE_K=0.42,HOLE_CACHE=new Map();
function holeColor(hex){
  let c=HOLE_CACHE.get(hex);
  if(c===undefined){
    const r=parseInt(hex.slice(1,3),16),g=parseInt(hex.slice(3,5),16),bl=parseInt(hex.slice(5,7),16);
    const q=v=>linearToSrgb255(HOLE_K*srgbToLinear(v));
    c=`rgb(${q(r)},${q(g)},${q(bl)})`;
    HOLE_CACHE.set(hex,c);
  }
  return c;
}
// ---- PNG physical-resolution (pHYs) injection ----
// CRC-32 (IEEE polynomial, same table algorithm as lib/png.js — reimplemented
// because renderer.js is browser ESM and lib/png.js is Node CJS)
const CRC_TABLE=(()=>{const t=new Uint32Array(256);for(let n=0;n<256;n++){let c=n;for(let k=0;k<8;k++)c=c&1?0xEDB88320^(c>>>1):c>>>1;t[n]=c>>>0}return t})();
function crc32(u8){let c=0xFFFFFFFF;for(let i=0;i<u8.length;i++)c=CRC_TABLE[(c^u8[i])&0xFF]^(c>>>8);return(c^0xFFFFFFFF)>>>0}
// Set the single pHYs chunk (device pixels per meter) before the first IDAT: a PNG
// without physical resolution prints at the 72dpi default, so 100%-scale
// printing of a 5mm-bead pattern came out physically ~2× too large. Declaring
// the true density makes 100% printing bead-accurate; any failure degrades to
// the original blob (a print nicety must never fail an export).
async function physPng(blob,ppm){
  if(!(ppm>0))return blob;
  // The encoded image can be ~18 MB. Read only PNG headers to locate the
  // first image-data chunk; neither read nor duplicate its compressed bytes.
  const prefix=new DataView(await blob.slice(0,1024).arrayBuffer());
  if(prefix.byteLength<8||prefix.getUint32(0)!==0x89504e47||prefix.getUint32(4)!==0x0d0a1a0a)return blob;
  let off=8,found=false,densityAt=null;
  for(let i=0;i<64&&off+12<=blob.size;i++){
    const near=off+8<=prefix.byteLength;
    const header=near?prefix:new DataView(await blob.slice(off,off+8).arrayBuffer());
    const at=near?off:0,len=header.getUint32(at),type=header.getUint32(at+4);
    if(len>blob.size-off-12)return blob;
    if(type===0x49444154){found=true;break} // IDAT
    if(type===0x70485973){ // pHYs: an encoder may already have written 96 dpi
      if(len!==9||densityAt!==null)return blob;
      densityAt=off;
    }
    off+=12+len;
  }
  if(!found)return blob;
  const v=Math.round(ppm);
  const chunk=new Uint8Array(21);
  const cd=new DataView(chunk.buffer);
  cd.setUint32(0,9);                       // payload length
  chunk.set([0x70,0x48,0x59,0x73],4);      // 'pHYs'
  cd.setUint32(8,v);cd.setUint32(12,v);    // x/y pixels-per-unit
  chunk[16]=1;                             // unit: meter
  cd.setUint32(17,crc32(chunk.subarray(4,17)));
  const at=densityAt??off,end=densityAt===null?off:at+chunk.length;
  return new Blob([blob.slice(0,at),chunk,blob.slice(end)],{type:'image/png'});
}
