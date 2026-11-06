/* Beadify · editor (app-editor.js) */
'use strict';
/* Beadify · editor mixin (app-editor.js) — merged into App by app.js. */
import * as BRANDS from './brands.js';
import * as CM from './colormath.js';
import {BeadifyUtil as U} from './shared.js';

export const editorMixin={
    openCrop(){
      if(!this.state.src)return;
      const src=this.state.src;
      // working canvas = current source (so rotate is cumulative)
      this._cropSrc=src;
      this._cropRect={x:0,y:0,w:src.width,h:src.height}; // image-pixel coords
      // reset BOTH halves of the 1:1 lock together: a canceled session left
      // the field false while the checkbox still rendered checked, and the
      // next session's drags then ignored the lock the UI promised
      this._cropSquare=false;
      this.el.cropSquare.checked=false;
      this.el.cropOverlay.hidden=false;
      this._cropRender();
    },
    _cropRender(){
      const src=this._cropSrc;if(!src)return;
      const cv=this.el.cropCanvas,ctx=cv.getContext('2d');
      const max=480;
      const scale=Math.min(max/src.width,max/src.height,1);
      const dw=Math.max(1,Math.round(src.width*scale)),dh=Math.max(1,Math.round(src.height*scale));
      cv.width=dw;cv.height=dh;
      // DISPLAY size: capped to the stage so phones (modal ≈ viewport wide)
      // never clip the canvas — the pointer handler converts display px back
      // to canvas px, so hit-testing survives any shrink factor
      const fit=Math.min(1,Math.max(1,this.el.cropStage.clientWidth-4)/dw);
      cv.style.width=Math.round(dw*fit)+'px';cv.style.height=Math.round(dh*fit)+'px';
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
      // canvas px ≠ display px once _cropRender shrinks the element for a
      // narrow screen — normalize the pointer into canvas px up front
      const pt=e=>{
        const rect=cv.getBoundingClientRect();
        const k=rect.width>0?cv.width/rect.width:1;
        return[(e.clientX-rect.left)*k,(e.clientY-rect.top)*k];
      };
      cv.addEventListener('pointerdown',e=>{
        const[px,py]=pt(e);
        mode=cornerHit(px,py);if(!mode)return;
        sx=px;sy=py;orig={...this._cropRect};
        cv.setPointerCapture?.(e.pointerId);
      });
      cv.addEventListener('pointermove',e=>{
        if(!mode)return;
        const[px,py]=pt(e);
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
          if(this._cropSquare){
            const m=Math.min(r.w,r.h);
            r.w=m;r.h=m;
            // re-anchor the FIXED opposite corner (the oppOf contract): the
            // naive shrink kept x/y, so ne/nw/sw drags let the fixed corner
            // slide away while the square collapsed toward the top-left
            r.x=Math.max(0,Math.min(src.width-m,cx>=fx?fx:fx-m));
            r.y=Math.max(0,Math.min(src.height-m,cy>=fy?fy:fy-m));
          }
          this._cropRect=r;
        }
        cv.style.cursor=cursorFor[mode]||'default';
        if(!raf){raf=requestAnimationFrame(()=>{raf=0;this._cropRender()})}
      });
      const end=()=>{mode=null};
      cv.addEventListener('pointerup',end);cv.addEventListener('pointercancel',end);
    },
    _cropRotate(dir){ // dir: 1 = CW, -1 = CCW
      // rotate the WORKING copy only — the dialog is transactional: state.src
      // (and the sidebar dims/thumbnail) is committed by _cropApply alone.
      // Writing state.src here meant rotate-then-close silently replaced the
      // live source with an unconfirmed rotated image the thumbnail never showed
      const src=this._cropSrc;const w=src.height,h=src.width;
      const c=document.createElement('canvas');c.width=w;c.height=h;
      const ctx=c.getContext('2d');ctx.translate(w/2,h/2);ctx.rotate(dir*Math.PI/2);ctx.drawImage(src,-src.width/2,-src.height/2);
      this._cropSrc=c;this._cropRect={x:0,y:0,w:c.width,h:c.height};
      this._cropRender();
    },
    // every dismiss path funnels here: the dialog is transactional (nothing
    // commits to state.src), so closing just hides — but it MUST also drop the
    // working copy: rotate builds a fresh canvas under _cropSrc, and a
    // 4096² source means tens of MB held for the rest of the session by a
    // dialog the user walked away from
    closeCrop(){
      this.el.cropOverlay.hidden=true;
      this._cropSrc=null;this._cropRect=null;
    },
    // 「跳过」= keep the full image and go straight to generating
    cropSkipGo(){
      this.closeCrop();
      this.generate();
    },
    _cropApply(){
      const r=this._cropRect,src=this._cropSrc;
      const c=document.createElement('canvas');
      c.width=Math.max(1,Math.round(r.w));c.height=Math.max(1,Math.round(r.h));
      c.getContext('2d').drawImage(src,r.x,r.y,r.w,r.h,0,0,c.width,c.height);
      this.state.src=c;this.el.imgThumb.src=U.thumbDataUrl(c,320); // bounded: no full-res PNG encode on click
      this.state.srcDims=c.width+'×'+c.height;this.el.imgDims.textContent=c.width+' × '+c.height+' px';
      this.computeSizeHint();
      this.el.cropOverlay.hidden=true;
      this._cropSrc=null;this._cropRect=null; // the cropped canvas is now state.src; the working copy is done
      this.generate();
    },

    computeSimplify(){
      if(!this.state.result)return [];
      const counts=this.getColorCounts();
      const total=counts.reduce((s,e)=>s+e[1],0);
      if(!total||counts.length<2)return [];
      // signature cache: the suggestion set depends only on the color counts
      // and the active palette — skip the O(n²) ΔE2000 scan when unchanged.
      // MIX COMPOSITION IS PART OF THE IDENTITY: state.brand stays the literal
      // 'mix' while the member set changes, so a bare brand key made
      // mix:mard+manman and mix:mard+youken collide — the palette (and every
      // suggestion) differs, but the cache answered the stale set anyway.
      // BRANDS.mixId() folds the live members in ('mix:a+b', the same id
      // doSave archives)
      const sig=counts.map(c=>c[0]+':'+c[1]).join('|')+'|'+(this.state.brand==='mix'?BRANDS.mixId():this.state.brand)+':'+this.state.tier+':'+this.state.nospec;
      if(sig===this._simpSig)return this._simpCache;
      const PAL=this.pal();
      const lowThr=Math.max(2,Math.round(total*0.01)); // ≤1% of beads (min 2)
      const labs=counts.map(([idx])=>{const rgb=CM.hexToRgb(PAL[idx].hex);if(!rgb)return null;return CM.rgbToLab(rgb[0],rgb[1],rgb[2])});
      const sug=[];
      counts.forEach(([idx,cnt],i)=>{
        if(cnt>lowThr||!labs[i])return;
        let bestJ=-1,bestD=2;
        for(let j=0;j<counts.length;j++){
          if(j===i||counts[j][1]<=cnt||!labs[j])continue; // merge the rarer one into the more-used one
          const d=CM.deltaE2000(labs[i][0],labs[i][1],labs[i][2],labs[j][0],labs[j][1],labs[j][2]);
          if(d<bestD){bestD=d;bestJ=j}
        }
        if(bestJ>=0)sug.push({from:idx,to:counts[bestJ][0],cnt,dE:bestD});
      });
      // TRANSITIVE CLOSURE: pairwise suggestions can chain (A→B, B→C when
      // counts are 2,3,400 and both links are ΔE<2). The suggestions shown —
      // and the remap below — must land every chain member on its TERMINAL
      // target, or the merged-away color survives with the merged-in count
      // and the promised purchase reduction doesn't happen
      const closed=this._resolveSimplifyMap(sug);
      // re-pointed suggestions (A landed on C, not B) carry the OLD ΔE —
      // recompute so the displayed number describes the merge that happens
      const rowOf=new Map(counts.map((c,i)=>[c[0],i]));
      for(const s of closed){
        if(!s.dEChained)continue;
        const j=rowOf.get(s.to);
        if(j!=null&&labs[j]&&labs[rowOf.get(s.from)])s.dE=CM.deltaE2000(
          labs[rowOf.get(s.from)][0],labs[rowOf.get(s.from)][1],labs[rowOf.get(s.from)][2],
          labs[j][0],labs[j][1],labs[j][2]);
      }
      this._simpSig=sig;this._simpCache=closed;
      return closed;
    },
    // resolve {from:to} suggestion chains to terminal targets. The graph is
    // acyclic by construction (every edge points at a strictly more-used
    // color), so a bounded walk terminates.
    _resolveSimplifyMap(sug){
      const byFrom=new Map(sug.map(s=>[s.from,s.to]));
      return sug.map(s=>{
        let to=s.to,guard=0;
        while(byFrom.has(to)&&guard++<64)to=byFrom.get(to);
        return to===s.to?s:{...s,to,dEChained:true};
      }).filter(s=>s.from!==s.to);
    },
    renderSimplify(){
      const box=this.el.simplifyBox;if(!box)return;
      const sug=this.computeSimplify();
      const sig=sug.map(s=>s.from+'>'+s.to).join(',');
      if(!sug.length){box.hidden=true;return}
      if(sig===this._simpDismissed){box.hidden=true;return}
      this._simpList=sug;
      const PAL=this.pal();
      // codes/hexes interpolate through esc() like every other innerHTML
      // site (app.js hardening policy): palette entries are ours today, but
      // the box must not become an injection surface for custom palettes
      const detail=sug.map(s=>`${this.esc(PAL[s.from].code)} → ${this.esc(PAL[s.to].code)} (ΔE ${s.dE.toFixed(1)})`).join('　·　');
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
      // resolve chains AGAIN at apply time (defense in depth: _simpList is
      // already closed by computeSimplify, but a stale list from any path
      // must not remap in one pass and resurrect a merged-away color)
      const closed=this._resolveSimplifyMap(sug);
      const map={};closed.forEach(s=>map[s.from]=s.to);
      const r=this.state.result;
      for(let i=0;i<r.length;i++){if(r[i]>=0&&map[r[i]]!==undefined)r[i]=map[r[i]]}
      this.invalidateCounts();
      this.pushPattern(); // re-apply the view rotation to the merged grid
      this._simpDismissed=null;
      this.updatePalette();this.updatePills();
      this.el.undoBtn.disabled=false;
      this.toast('已合并 '+closed.length+' 组近似色');
    },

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
      const PAL=this.pal();
      const b=PAL[fromIdx];
      // stale-index guard: Ctrl+Z/Y run BEFORE the overlay gate, so a palette
      // realign via _applySnapshot can land between the palette list render
      // and this call — a fromIdx past the new palette's end used to throw
      // right here (every sibling consumer — onHover, renderer, worker tok
      // gate — defends this; close the dialog instead of crashing)
      if(!b){this._replaceFrom=null;this.el.replaceOverlay.hidden=true;return}
      this._replaceFrom=fromIdx;
      // esc() on every interpolation INCLUDING the style attribute — the
      // app.js hardening policy this file was missing (a quote-bearing hex
      // or name must not break the attribute open)
      this.el.replaceFrom.innerHTML=`将 <span class="pi-swatch" style="display:inline-block;width:16px;height:16px;background:${this.esc(b.hex)};vertical-align:middle"></span> <b>${this.esc(b.name)}</b> (${this.esc(b.code)}) 替换为：`;
      // build picker from ALL palette colors
      const cp=this.el.colorPicker;cp.innerHTML='';
      // buttons (not divs) so the color picker is keyboard/screen-reader
      // reachable — this core flow used to be mouse-only
      PAL.forEach((p,i)=>{const c=document.createElement('button');c.type='button';c.className='cp-cell';c.dataset.idx=i;c.style.background=p.hex;c.title=p.name+' '+p.code;c.setAttribute('aria-label',`替换为 ${p.name} ${p.code}`);if(i===fromIdx)c.classList.add('selected');cp.appendChild(c)});
      this.el.replaceOverlay.hidden=false;
    },
    // ---- undo/redo (snapshots carry their own grid dims AND palette token,
    //      so undoing across a brand/tier switch restores correct colors) ----
    pushSnapshot(){
      this._savedClean=false; // cross-module contract with app.js: an undo-able edit makes the state dirty (flag owned by app.js)
      if(!this.state.result)return;
      (this.undoStack=this.undoStack||[]).push({
        data:this.state.result.slice(),gridW:this.state.gridW,gridH:this.state.gridH,
        tok:this._paletteToken() // indices only mean something against THIS palette
      });
      if(this.undoStack.length>30)this.undoStack.shift();
      this.redoStack=[];
    },
    // snapshot of the document as it stood when a save LANDED (recorded by the
    // save paths in app-cloud.js right after markClean). undo/redo recompute
    // _savedClean against it: undoing BACK to the saved grid re-clears the
    // beforeunload prompt — without this, save→edit→undo kept the 「未保存」
    // interception armed over a document identical to the saved one.
    _recordCleanPoint(){
      if(!this.state.result)return;
      this._cleanSnap={gridW:this.state.gridW,gridH:this.state.gridH,tok:this._paletteToken(),
        data:this.state.result.slice()};
    },
    // does the LIVE document equal the recorded clean point? (content compare:
    // edits mutate result in place, so reference identity would lie both ways)
    _isCleanState(){
      const c=this._cleanSnap;
      if(!c||!this.state.result)return false;
      if(c.gridW!==this.state.gridW||c.gridH!==this.state.gridH||c.tok!==this._paletteToken())return false;
      const d=c.data,r=this.state.result;
      if(d.length!==r.length)return false;
      for(let i=0;i<d.length;i++){if(d[i]!==r[i])return false}
      return true;
    },
    _applySnapshot(s){
      // realign brand+tier before reading indices (no regen — the snapshot IS
      // the result); snapshots saved before tokens existed skip this safely
      this._alignPalette(s.tok);
      this.invalidateCounts();
      this.state.result=s.data;this.state.gridW=s.gridW;this.state.gridH=s.gridH;
      // the snapshot's indices are valid against the palette realigned above
      // — stamp BEFORE the counts readers below (updatePalette/updatePills
      // call getColorCounts, which refuses uninterpreted un-stamped indices;
      // applyResult/restoreState carry the identical contract)
      this._resultPalTok=this._palTok;
      this.pushPattern(); // re-apply the view rotation to the restored grid
      this.fitZoom();
      this.updatePalette();this.updatePills();
      this.el.undoBtn.disabled=this.undoStack.length===0;
      this.pinnedColor=null;this.renderer.setHighlight(null);
      // undo/redo is processed BEFORE the overlay gate, so a dialog can be
      // open while the grid swaps underneath it — refresh whatever result-
      // derived overlay is visible (and kill any streaming compare fill)
      this._refreshResultOverlays();
      // undo/redo never went through pushSnapshot, so _savedClean kept
      // whatever value it held: save→edit→undo left the 「未保存」
      // beforeunload interception armed over a document IDENTICAL to the
      // saved one (the flag owned by app.js; recomputed here against the
      // clean point the save paths record — equal re-clears it, anything
      // else keeps the guard honestly armed)
      this._savedClean=this._isCleanState();
    },
    doReplace(toIdx){
      const from=this._replaceFrom;if(from==null)return;
      const P=this.pal();
      const fn=P[from],tn=P[toIdx];
      // stale-index guard, same contract as openReplace: undo/redo can swap
      // the palette between opening the dialog and committing. An out-of-range
      // index used to TypeError on the toast line; an in-range-but-different
      // one silently remapped SEMANTICALLY different colors into the pattern
      // and persisted them — every other result consumer gates on the palette
      // token, this was the only bare one
      if(!fn||!tn){this._replaceFrom=null;this.el.replaceOverlay.hidden=true;this.toast('调色板已切换，请重新选择颜色');return}
      if(toIdx===from){this.el.replaceOverlay.hidden=true;return}
      // push snapshot to undo stack, clear redo (new branch)
      this.pushSnapshot();
      const r=this.state.result;
      for(let i=0;i<r.length;i++){if(r[i]===from)r[i]=toIdx}
      this.invalidateCounts();
      this.pushPattern(); // re-apply the view rotation to the swapped grid
      this.updatePalette();this.updatePills();
      this.el.undoBtn.disabled=false;
      this.el.replaceOverlay.hidden=true;
      this.toast(`${fn.name} → ${tn.name}`);
    },
    undo(){
      if(!this.undoStack||!this.undoStack.length)return;
      // the snapshot crossing to the OTHER stack keeps the same palette-token
      // contract as pushSnapshot — a tokenless entry is applied against
      // whatever palette is live at redo time, so undoing across a tier
      // switch and redoing back scrambled every color index
      (this.redoStack=this.redoStack||[]).push({data:this.state.result.slice(),gridW:this.state.gridW,gridH:this.state.gridH,
        tok:this._paletteToken()});
      this._applySnapshot(this.undoStack.pop());
      this.toast('已撤销');
    },
    redo(){
      if(!this.redoStack||!this.redoStack.length)return;
      (this.undoStack=this.undoStack||[]).push({data:this.state.result.slice(),gridW:this.state.gridW,gridH:this.state.gridH,
        tok:this._paletteToken()});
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
        if(this.state.conv){const cb=BRANDS.byId(this.state.conv);const r=cb.convert(b);
          this.el.htConv.textContent=`⇄ ${cb.name} ${r.entry.code}${r.strict?'（严格对照）':r.dE<1.5?'（同色）':' ΔE≈'+r.dE.toFixed(0)}`;this.el.htConv.hidden=false}}
      else{this.el.htSwatch.style.background='transparent';this.el.htName.textContent='透明';this.el.htCode.textContent=`[${info.x},${info.y}]`}
      this.el.hoverTip.hidden=false;
    },

    // ---- export ----

    bindEditor(){
      // palette interaction (bound ONCE — updatePalette only rebuilds innerHTML)
      const plist=this.el.paletteList;
      plist.addEventListener('mouseover',e=>{const it=e.target.closest('.palette-item');if(!it)return;if(this.pinnedColor===null)this.renderer.setHighlight(+it.dataset.idx)});
      plist.addEventListener('mouseleave',()=>{if(this.pinnedColor===null)this.renderer.setHighlight(null)});
      // pin-on-click must ignore the row's「换」button: this listener is
      // registered BEFORE the replace handler below, so the replace button's
      // stopPropagation can never un-run it — a replace click also flipped
      // the pin. Short-circuit on the button at the top instead.
      plist.addEventListener('click',e=>{if(e.target.closest('.pi-replace'))return;const it=e.target.closest('.palette-item');if(it)this.pinColor(+it.dataset.idx)});
      plist.addEventListener('keydown',e=>{const it=e.target.closest('.palette-item');if(!it)return;if(e.key==='Enter'||e.key===' '){e.preventDefault();this.pinColor(+it.dataset.idx)}});
      // replace (delegated; opens color picker)
      plist.addEventListener('click',e=>{const b=e.target.closest('.pi-replace');if(b){e.stopPropagation();this.openReplace(+b.dataset.idx)}});
      // color picker + undo
      this.el.replaceClose.addEventListener('click',()=>this.el.replaceOverlay.hidden=true);
      this.el.replaceOverlay.addEventListener('click',e=>{if(e.target===this.el.replaceOverlay)this.el.replaceOverlay.hidden=true});
      this.el.colorPicker.addEventListener('click',e=>{const c=e.target.closest('.cp-cell');if(c)this.doReplace(+c.dataset.idx)});
      this.el.undoBtn.addEventListener('click',()=>this.undo());
      // crop
      this.el.cropClose.addEventListener('click',()=>this.closeCrop());
      this.el.cropSkip.addEventListener('click',()=>this.cropSkipGo());
      this.el.cropApply.addEventListener('click',()=>this._cropApply());
      this.el.cropRotL.addEventListener('click',()=>this._cropRotate(-1));
      this.el.cropRotR.addEventListener('click',()=>this._cropRotate(1));
      this.el.cropSquare.addEventListener('change',e=>{this._cropSquare=e.target.checked;if(this._cropSquare&&this._cropRect){const m=Math.min(this._cropRect.w,this._cropRect.h);this._cropRect.w=m;this._cropRect.h=m;this._cropRender()}});
      this._bindCropInteraction();
    }
  };
