/* Beadify · editor (app-editor.js) */
'use strict';
(function(){
  const App=window.BeadifyApp;
  Object.assign(App,{
    openCrop(){
      if(!this.state.src)return;
      const src=this.state.src;
      // working canvas = current source (so rotate is cumulative)
      this._cropSrc=src;
      this._cropRect={x:0,y:0,w:src.width,h:src.height}; // image-pixel coords
      this._cropSquare=false;
      this.el.cropOverlay.hidden=false;
      this._cropRender();
    },
    _cropRender(){
      const src=this._cropSrc;if(!src)return;
      const cv=this.el.cropCanvas,ctx=cv.getContext('2d');
      const max=480;
      const scale=Math.min(max/src.width,max/src.height,1);
      const dw=Math.max(1,Math.round(src.width*scale)),dh=Math.max(1,Math.round(src.height*scale));
      cv.width=dw;cv.height=dh;cv.style.width=dw+'px';cv.style.height=dh+'px';
      ctx.fillStyle='#0a0908';ctx.fillRect(0,0,dw,dh);
      ctx.drawImage(src,0,0,dw,dh);
      const r=this._cropRect;
      const rx=r.x*scale,ry=r.y*scale,rw=r.w*scale,rh=r.h*scale;
      // dim outside
      ctx.fillStyle='rgba(8,7,6,.6)';ctx.fillRect(0,0,dw,ry);ctx.fillRect(0,ry+rh,dw,dh-ry-rh);ctx.fillRect(0,ry,rx,rh);ctx.fillRect(rx+rw,ry,dw-rx-rw,rh);
      // border + handles
      ctx.strokeStyle='#f5a623';ctx.lineWidth=2;ctx.strokeRect(rx,ry,rw,rh);
      ctx.fillStyle='#f5a623';
      const hs=8;
      [[rx,ry],[rx+rw,ry],[rx,ry+rh],[rx+rw,ry+rh]].forEach(([hx,hy])=>{ctx.fillRect(hx-hs/2,hy-hs/2,hs,hs)});
      this.el.cropInfo.textContent=`${Math.round(r.w)}×${Math.round(r.h)} px`;
    },
    _bindCropInteraction(){
      const cv=this.el.cropCanvas;
      let mode=null,sx,sy,orig,raf=0;
      const cornerHit=(px,py)=>{
        const src=this._cropSrc,scale=cv.width/Math.max(1,src.width);
        const r=this._cropRect;
        const rx=r.x*scale,ry=r.y*scale,rw=r.w*scale,rh=r.h*scale,hs=12;
        if(Math.abs(px-rx)<hs&&Math.abs(py-ry)<hs)return'nw';
        if(Math.abs(px-(rx+rw))<hs&&Math.abs(py-ry)<hs)return'ne';
        if(Math.abs(px-rx)<hs&&Math.abs(py-(ry+rh))<hs)return'sw';
        if(Math.abs(px-(rx+rw))<hs&&Math.abs(py-(ry+rh))<hs)return'se';
        if(px>rx&&px<rx+rw&&py>ry&&py<ry+rh)return'move';
        return null;
      };
      const cursorFor={nw:'nwse-resize',se:'nwse-resize',ne:'nesw-resize',sw:'nesw-resize',move:'move'};
      // fixed opposite corner (image coords) for each drag corner
      const oppOf={nw:r=>[r.x+r.w,r.y+r.h],ne:r=>[r.x,r.y+r.h],sw:r=>[r.x+r.w,r.y],se:r=>[r.x,r.y]};
      const cornerPos={nw:r=>[r.x,r.y],ne:r=>[r.x+r.w,r.y],sw:r=>[r.x,r.y+r.h],se:r=>[r.x+r.w,r.y+r.h]};
      cv.addEventListener('pointerdown',e=>{
        const rect=cv.getBoundingClientRect();
        const px=e.clientX-rect.left,py=e.clientY-rect.top;
        mode=cornerHit(px,py);if(!mode)return;
        sx=px;sy=py;orig={...this._cropRect};
        cv.setPointerCapture?.(e.pointerId);
      });
      cv.addEventListener('pointermove',e=>{
        if(!mode)return;const rect=cv.getBoundingClientRect();
        const px=e.clientX-rect.left,py=e.clientY-rect.top;
        const scale=cv.width/Math.max(1,this._cropSrc.width);
        const dx=(px-sx)/scale,dy=(py-sy)/scale;
        const src=this._cropSrc;
        if(mode==='move'){
          const r={...orig};
          r.x=Math.max(0,Math.min(src.width-r.w,orig.x+dx));
          r.y=Math.max(0,Math.min(src.height-r.h,orig.y+dy));
          this._cropRect=r;
        }else{
          const cp=cornerPos[mode](orig); // dragged corner orig pos
          const cx=cp[0]+dx, cy=cp[1]+dy;   // dragged corner current pos
          const [fx,fy]=oppOf[mode](orig);  // fixed opposite corner
          const left=Math.max(0,Math.min(cx,fx)), right=Math.min(src.width,Math.max(cx,fx));
          const top=Math.max(0,Math.min(cy,fy)), bottom=Math.min(src.height,Math.max(cy,fy));
          let r={x:left,y:top,w:Math.max(8,right-left),h:Math.max(8,bottom-top)};
          if(this._cropSquare){const m=Math.min(r.w,r.h);r.w=m;r.h=m}
          this._cropRect=r;
        }
        cv.style.cursor=cursorFor[mode]||'default';
        if(!raf){raf=requestAnimationFrame(()=>{raf=0;this._cropRender()})}
      });
      const end=()=>{mode=null};
      cv.addEventListener('pointerup',end);cv.addEventListener('pointercancel',end);
    },
    _cropRotate(dir){ // dir: 1 = CW, -1 = CCW
      const src=this._cropSrc;const w=src.height,h=src.width;
      const c=document.createElement('canvas');c.width=w;c.height=h;
      const ctx=c.getContext('2d');ctx.translate(w/2,h/2);ctx.rotate(dir*Math.PI/2);ctx.drawImage(src,-src.width/2,-src.height/2);
      this._cropSrc=c;this._cropRect={x:0,y:0,w:c.width,h:c.height};
      this.state.src=c;this.state.srcDims=c.width+'×'+c.height;this.el.imgDims.textContent=c.width+' × '+c.height+' px';
      this._cropRender();
    },
    _cropApply(){
      const r=this._cropRect,src=this._cropSrc;
      const c=document.createElement('canvas');
      c.width=Math.max(1,Math.round(r.w));c.height=Math.max(1,Math.round(r.h));
      c.getContext('2d').drawImage(src,r.x,r.y,r.w,r.h,0,0,c.width,c.height);
      this.state.src=c;this.el.imgThumb.src=c.toDataURL('image/png');
      this.state.srcDims=c.width+'×'+c.height;this.el.imgDims.textContent=c.width+' × '+c.height+' px';
      this.computeSizeHint();
      this.el.cropOverlay.hidden=true;
      this.generate();
    },

    computeSimplify(){
      if(!this.state.result)return [];
      const counts=this.getColorCounts();
      const total=counts.reduce((s,e)=>s+e[1],0);
      if(!total||counts.length<2)return [];
      // signature cache: the suggestion set depends only on the color counts
      // and the active palette — skip the O(n²) ΔE2000 scan when unchanged
      const sig=counts.map(c=>c[0]+':'+c[1]).join('|')+'|'+this.state.brand+':'+this.state.tier+':'+this.state.nospec;
      if(sig===this._simpSig)return this._simpCache;
      const CS=window.ColorScience;
      const PAL=this.pal();
      const lowThr=Math.max(2,Math.round(total*0.01)); // ≤1% of beads (min 2)
      const labs=counts.map(([idx])=>{const rgb=CS.hexToRgb(PAL[idx].hex);return CS.rgbToLab(rgb[0],rgb[1],rgb[2])});
      const sug=[];
      counts.forEach(([idx,cnt],i)=>{
        if(cnt>lowThr)return;
        let bestJ=-1,bestD=2;
        for(let j=0;j<counts.length;j++){
          if(j===i||counts[j][1]<=cnt)continue; // merge the rarer one into the more-used one
          const d=CS.deltaE2000(labs[i][0],labs[i][1],labs[i][2],labs[j][0],labs[j][1],labs[j][2]);
          if(d<bestD){bestD=d;bestJ=j}
        }
        if(bestJ>=0)sug.push({from:idx,to:counts[bestJ][0],cnt,dE:bestD});
      });
      this._simpSig=sig;this._simpCache=sug;
      return sug;
    },
    renderSimplify(){
      const box=this.el.simplifyBox;if(!box)return;
      const sug=this.computeSimplify();
      const sig=sug.map(s=>s.from+'>'+s.to).join(',');
      if(!sug.length){box.hidden=true;return}
      if(sig===this._simpDismissed){box.hidden=true;return}
      this._simpList=sug;
      const PAL=this.pal();
      const detail=sug.map(s=>`${PAL[s.from].code} → ${PAL[s.to].code} (ΔE ${s.dE.toFixed(1)})`).join('　·　');
      box.innerHTML=`<div class="simp-text">发现 <b>${sug.length}</b> 组低用量近似色（ΔE&lt;2），合并后可少买 ${sug.length} 种豆</div>
        <div class="simp-detail" title="${detail}">${detail}</div>
        <div class="simp-actions"><button class="btn btn-primary simp-apply">一键合并</button><button class="btn btn-ghost simp-dismiss">忽略</button></div>`;
      box.hidden=false;
      box.querySelector('.simp-apply').addEventListener('click',()=>this.applySimplify());
      box.querySelector('.simp-dismiss').addEventListener('click',()=>{this._simpDismissed=sig;box.hidden=true});
    },
    applySimplify(){
      const sug=this._simpList;if(!sug||!sug.length)return;
      this.pushSnapshot();
      const map={};sug.forEach(s=>map[s.from]=s.to);
      const r=this.state.result;
      for(let i=0;i<r.length;i++){if(r[i]>=0&&map[r[i]]!==undefined)r[i]=map[r[i]]}
      this.invalidateCounts();
      this.renderer.setData(r,this.state.gridW,this.state.gridH);
      this._simpDismissed=null;
      this.updatePalette();this.updatePills();
      this.el.undoBtn.disabled=false;
      this.toast('已合并 '+sug.length+' 组近似色');
    },

    // palette interaction (bound ONCE in bind() to avoid listener accumulation)
    // palette interaction (bound ONCE in bind() to avoid listener accumulation)
    pinColor(i){
      const list=this.el.paletteList;
      const wasPinned=this.pinnedColor;
      list.querySelectorAll('.palette-item').forEach(x=>x.classList.remove('pinned'));
      if(wasPinned===i){this.pinnedColor=null;this.renderer.setHighlight(null)}
      else{this.pinnedColor=i;const it=list.querySelector(`.palette-item[data-idx="${i}"]`);it&&it.classList.add('pinned');this.renderer.setHighlight(i)}
    },

    // ---- color replace + undo ----
    openReplace(fromIdx){
      this._replaceFrom=fromIdx;
      const PAL=this.pal();
      const b=PAL[fromIdx];
      this.el.replaceFrom.innerHTML=`将 <span class="pi-swatch" style="display:inline-block;width:16px;height:16px;background:${b.hex};vertical-align:middle"></span> <b>${b.name}</b> (${b.code}) 替换为：`;
      // build picker from ALL palette colors
      const cp=this.el.colorPicker;cp.innerHTML='';
      PAL.forEach((p,i)=>{const c=document.createElement('div');c.className='cp-cell';c.dataset.idx=i;c.style.background=p.hex;c.title=p.name+' '+p.code;if(i===fromIdx)c.classList.add('selected');cp.appendChild(c)});
      this.el.replaceOverlay.hidden=false;
    },
    // ---- undo/redo (snapshots carry their own grid dims, so undoing a
    //      regenerate that changed the size restores correctly) ----
    pushSnapshot(){
      if(!this.state.result)return;
      (this.undoStack=this.undoStack||[]).push({data:this.state.result.slice(),gridW:this.state.gridW,gridH:this.state.gridH});
      if(this.undoStack.length>30)this.undoStack.shift();
      this.redoStack=[];
    },
    _applySnapshot(s){
      this.invalidateCounts();
      this.state.result=s.data;this.state.gridW=s.gridW;this.state.gridH=s.gridH;
      this.renderer.setData(s.data,s.gridW,s.gridH);
      this.fitZoom();
      this.updatePalette();this.updatePills();
      this.el.undoBtn.disabled=this.undoStack.length===0;
      this.pinnedColor=null;this.renderer.setHighlight(null);
    },
    doReplace(toIdx){
      const from=this._replaceFrom;if(from==null)return;
      if(toIdx===from){this.el.replaceOverlay.hidden=true;return}
      // push snapshot to undo stack, clear redo (new branch)
      this.pushSnapshot();
      const r=this.state.result;
      for(let i=0;i<r.length;i++){if(r[i]===from)r[i]=toIdx}
      this.invalidateCounts();
      this.renderer.setData(r,this.state.gridW,this.state.gridH);
      this.updatePalette();this.updatePills();
      this.el.undoBtn.disabled=false;
      this.el.replaceOverlay.hidden=true;
      const P=this.pal();
      this.toast(`${P[from].name} → ${P[toIdx].name}`);
    },
    undo(){
      if(!this.undoStack||!this.undoStack.length)return;
      (this.redoStack=this.redoStack||[]).push({data:this.state.result.slice(),gridW:this.state.gridW,gridH:this.state.gridH});
      this._applySnapshot(this.undoStack.pop());
      this.toast('已撤销');
    },
    redo(){
      if(!this.redoStack||!this.redoStack.length)return;
      (this.undoStack=this.undoStack||[]).push({data:this.state.result.slice(),gridW:this.state.gridW,gridH:this.state.gridH});
      this._applySnapshot(this.redoStack.pop());
      this.toast('已重做');
    },

    onHover(info){
      if(!info){this.el.hoverTip.hidden=true;return}
      if(this.el.canvasWrap.hidden)return;
      this.el.htConv.hidden=true;
      if(info.idx>=0){const b=this.pal()[info.idx];
        if(!b){this.el.hoverTip.hidden=true;return} // stale index mid-regen
        this.el.htSwatch.style.background=b.hex;this.el.htName.textContent=b.name;this.el.htCode.textContent=`${b.code} · [${info.x},${info.y}]`;
        if(this.state.conv){const cb=window.BRANDS.byId(this.state.conv);const r=cb.nearestHex(b.hex);
          this.el.htConv.textContent=`⇄ ${cb.name} ${r.entry.code}${r.dE<1.5?'（同色）':' ΔE≈'+r.dE.toFixed(0)}`;this.el.htConv.hidden=false}}
      else{this.el.htSwatch.style.background='transparent';this.el.htName.textContent='透明';this.el.htCode.textContent=`[${info.x},${info.y}]`}
      this.el.hoverTip.hidden=false;
    },

    // ---- export ----
  });
  App.bindEditor=function(){
      // palette interaction (bound ONCE — updatePalette only rebuilds innerHTML)
      const plist=this.el.paletteList;
      plist.addEventListener('mouseover',e=>{const it=e.target.closest('.palette-item');if(!it)return;if(this.pinnedColor===null)this.renderer.setHighlight(+it.dataset.idx)});
      plist.addEventListener('mouseleave',()=>{if(this.pinnedColor===null)this.renderer.setHighlight(null)});
      plist.addEventListener('click',e=>{const it=e.target.closest('.palette-item');if(it)this.pinColor(+it.dataset.idx)});
      plist.addEventListener('keydown',e=>{const it=e.target.closest('.palette-item');if(!it)return;if(e.key==='Enter'||e.key===' '){e.preventDefault();this.pinColor(+it.dataset.idx)}});
      // replace (delegated; opens color picker)
      plist.addEventListener('click',e=>{const b=e.target.closest('.pi-replace');if(b){e.stopPropagation();this.openReplace(+b.dataset.idx)}});
      // color picker + undo
      this.el.replaceClose.addEventListener('click',()=>this.el.replaceOverlay.hidden=true);
      this.el.replaceOverlay.addEventListener('click',e=>{if(e.target===this.el.replaceOverlay)this.el.replaceOverlay.hidden=true});
      this.el.colorPicker.addEventListener('click',e=>{const c=e.target.closest('.cp-cell');if(c)this.doReplace(+c.dataset.idx)});
      this.el.undoBtn.addEventListener('click',()=>this.undo());
      // crop
      this.el.cropClose.addEventListener('click',()=>this.el.cropOverlay.hidden=true);
      this.el.cropSkip.addEventListener('click',()=>{this.el.cropOverlay.hidden=true;this.generate()});
      this.el.cropApply.addEventListener('click',()=>this._cropApply());
      this.el.cropRotL.addEventListener('click',()=>this._cropRotate(-1));
      this.el.cropRotR.addEventListener('click',()=>this._cropRotate(1));
      this.el.cropSquare.addEventListener('change',e=>{this._cropSquare=e.target.checked;if(this._cropSquare&&this._cropRect){const m=Math.min(this._cropRect.w,this._cropRect.h);this._cropRect.w=m;this._cropRect.h=m;this._cropRender()}});
      this._bindCropInteraction();
  };
})();
