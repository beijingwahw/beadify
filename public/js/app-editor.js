/* Beadify · editor (app-editor.js) */
'use strict';
/* Beadify · editor mixin (app-editor.js) — merged into App by app.js. */
import * as BRANDS from './brands.js';
import * as CM from './colormath.js';
import {rotateCutout,cropCutout} from './cutout.js';
import {cropBetween,rotateCropRect,touchCropCorner} from './crop-geometry.js';
import {boardPlan,gridDimensions,fitsChart} from './board-plan.js';

const cropHint='拖动角点，或点两个对角。键盘用方向键移动，回车定点。';
const replaceText=s=>String(s||'').normalize('NFKC').trim().toLowerCase();

export const editorMixin={
    openCrop(fromCompare=false){
      if(!this.state.src||this._genQueued||this._pendingJob||this._sourcePrep)return;
      this._cropFromCompare=fromCompare;
      if(fromCompare)this.closeSourceCompare(false);
      const src=this.state.src;
      // working canvas = current source (so rotate is cumulative)
      this._cropSrc=src;
      this._cropCutout=this._cutout||null;
      this._cropRect={x:0,y:0,w:src.width,h:src.height}; // image-pixel coords
      // reset BOTH halves of the 1:1 lock together: a canceled session left
      // the field false while the checkbox still rendered checked, and the
      // next session's drags then ignored the lock the UI promised
      this._cropSquare=false;
      this.el.cropSquare.checked=false;
      this._resetCropPoints();
      this.el.cropOverlay.hidden=false;
      this._cropRender();
    },
    _cropBoardEstimate(r){
      const width=Math.max(1,Math.round(r.w)),height=Math.max(1,Math.round(r.h)),budget=this._boardBudget;
      const dims=gridDimensions(width,height,this.state.beadSize);
      const plan=budget?this._gridForBudget(budget,width,height):boardPlan(dims.gridW,dims.gridH,this.renderer.BOARD_SIZE);
      const format=!!plan&&fitsChart(plan.gridW,plan.gridH);
      return {width,height,budget,plan,format};
    },
    _paintCropBoardPlan(r){
      const el=this.el.cropPlan;
      if(!el)return;
      const {budget,plan,format}=this._cropBoardEstimate(r);
      const text=!plan?'当前选区放不进已选的 '+budget+' 板。请扩大选区。':
        !format?'当前比例会超出图纸范围。扩大选区可重新估算。':
          '裁剪后预计 '+plan.gridW+' × '+plan.gridH+' 格 · '+plan.boards+' 张拼板';
      if(el.textContent!==text)el.textContent=text;
      el.classList.toggle('crop-plan-warning',!format);
    },
    _cropRender(){
      const src=this._cropSrc;if(!src)return;
      const cv=this.el.cropCanvas,ctx=cv.getContext('2d');
      const max=480;
      const scale=Math.min(max/src.width,max/src.height,1);
      const dw=Math.max(1,Math.round(src.width*scale)),dh=Math.max(1,Math.round(src.height*scale));
      if(cv.width!==dw)cv.width=dw;if(cv.height!==dh)cv.height=dh;
      // CSS fits the intrinsic canvas into the current short or portrait
      // layout without changing any source coordinates or backing pixels.
      // Pointer input already maps the live bounding box back to the raster.
      // Cursor and crop-box moves need not begin by scaling the entire
      // camera image again or scanning the cutout mask. Keep just one
      // small, in-dialog raster and composite the transient controls over it.
      let bg=this._cropBackdrop;
      const mask=this._cropCutout;
      if(!bg||bg.src!==src||bg.mask!==mask||bg.canvas.width!==dw||bg.canvas.height!==dh){
        const canvas=document.createElement('canvas');canvas.width=dw;canvas.height=dh;
        const base=canvas.getContext('2d');
        base.fillStyle='#0a0908';base.fillRect(0,0,dw,dh);
        base.drawImage(src,0,0,dw,dh);
        if(mask)this.drawCutoutOn(canvas,mask);
        bg=this._cropBackdrop={src,mask,canvas};
      }
      ctx.clearRect(0,0,dw,dh);
      ctx.drawImage(bg.canvas,0,0);
      const r=this._cropRect;
      const rx=r.x*scale,ry=r.y*scale,rw=r.w*scale,rh=r.h*scale;
      // dim outside
      ctx.fillStyle='rgba(8,7,6,.6)';ctx.fillRect(0,0,dw,ry);ctx.fillRect(0,ry+rh,dw,dh-ry-rh);ctx.fillRect(0,ry,rx,rh);ctx.fillRect(rx+rw,ry,dw-rx-rw,rh);
      // border + handles
      ctx.strokeStyle='#f5a623';ctx.lineWidth=2;ctx.strokeRect(rx,ry,rw,rh);
      ctx.fillStyle='#f5a623';
      const hs=8;
      [[rx,ry],[rx+rw,ry],[rx,ry+rh],[rx+rw,ry+rh]].forEach(([hx,hy])=>{ctx.fillRect(hx-hs/2,hy-hs/2,hs,hs)});
      // Two-tone marks stay legible on light photos, dark photos and checkerboards.
      const dot=(p,color,size)=>{
        if(!p)return;
        ctx.beginPath();ctx.arc(p.x*scale,p.y*scale,size,0,2*Math.PI);
        ctx.lineWidth=4;ctx.strokeStyle='#15110e';ctx.stroke();
        ctx.lineWidth=2;ctx.strokeStyle=color;ctx.stroke();
      };
      dot(this._cropAnchor,'#ffd180',7);
      if(this._cropKeys)dot(this._cropCursor,'#fff',4);
      this.el.cropInfo.textContent=`${Math.round(r.w)}×${Math.round(r.h)} px`;
      this._paintCropBoardPlan(r);
    },
    _resetCropPoints(message=cropHint){
      this._cropAnchor=null;this._cropCursor=null;this._cropKeys=false;
      if(this.el.cropPointHint)this.el.cropPointHint.textContent=message;
      if(this.el.cropCursorStatus)this.el.cropCursorStatus.textContent='';
      if(this.el.cropApply)this.el.cropApply.disabled=false;
    },
    _chooseCropPoint(p){
      const src=this._cropSrc;
      if(!src)return;
      if(!this._cropAnchor){
        this._cropAnchor=p;
        this.el.cropApply.disabled=true;
        this.el.cropPointHint.textContent='第一角已定。点另一个对角，或用方向键后按回车。';
      }else{
        const r=cropBetween(this._cropAnchor,p,src.width,src.height,this._cropSquare);
        if(r){
          this._cropRect=r;this._cropAnchor=null;this.el.cropApply.disabled=false;
          this.el.cropPointHint.textContent='已选 '+r.w+' × '+r.h+' 像素。可应用，或重新框选。';
        }else this.el.cropPointHint.textContent='这两个点太近。请换一个更远的对角。';
      }
      this._cropRender();
    },
    _bindCropInteraction(){
      const cv=this.el.cropCanvas;
      let mode=null,sx,sy,orig,raf=0,down=null,moved=false;
      const cornerHit=(px,py,touch)=>{
        const src=this._cropSrc,scale=cv.width/Math.max(1,src.width);
        const r=this._cropRect;
        const rx=r.x*scale,ry=r.y*scale,rw=r.w*scale,rh=r.h*scale,hs=12;
        if(touch){
          const bounds=cv.getBoundingClientRect();
          const near=touchCropCorner({x:rx,y:ry,w:rw,h:rh},px,py,bounds.width/cv.width,bounds.height/cv.height);
          if(near)return near;
        }else{
          if(Math.abs(px-rx)<hs&&Math.abs(py-ry)<hs)return'nw';
          if(Math.abs(px-(rx+rw))<hs&&Math.abs(py-ry)<hs)return'ne';
          if(Math.abs(px-rx)<hs&&Math.abs(py-(ry+rh))<hs)return'sw';
          if(Math.abs(px-(rx+rw))<hs&&Math.abs(py-(ry+rh))<hs)return'se';
        }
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
        return[(e.clientX-rect.left)*(rect.width>0?cv.width/rect.width:1),(e.clientY-rect.top)*(rect.height>0?cv.height/rect.height:1)];
      };
      cv.addEventListener('pointerdown',e=>{
        if(e.button!==0||down||!this._cropSrc)return;
        const[px,py]=pt(e);
        down={id:e.pointerId,x:e.clientX,y:e.clientY};moved=false;
        mode=this._cropAnchor?null:cornerHit(px,py,e.pointerType==='touch');
        sx=px;sy=py;orig={...this._cropRect};
        cv.setPointerCapture?.(e.pointerId);
      });
      cv.addEventListener('pointermove',e=>{
        if(down?.id!==e.pointerId||!this._cropSrc)return;
        moved=moved||Math.hypot(e.clientX-down.x,e.clientY-down.y)>=4;
        if(!moved||!mode)return;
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
      const end=e=>{
        if(down?.id!==e.pointerId)return;
        down=null;mode=null;
        if(e.type!=='pointerup'||moved||!this._cropSrc)return;
        const [x,y]=pt(e),k=cv.width/this._cropSrc.width;
        this._cropKeys=false;this._chooseCropPoint({x:x/k,y:y/k});
      };
      cv.addEventListener('pointerup',end);cv.addEventListener('pointercancel',end);cv.addEventListener('lostpointercapture',end);
      cv.addEventListener('keydown',e=>{
        const src=this._cropSrc;if(!src)return;
        if(e.key==='Escape'&&this._cropAnchor){e.preventDefault();e.stopPropagation();this._resetCropPoints();this._cropRender();return}
        const dirs={ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]},delta=dirs[e.key];
        if(!Array.isArray(delta)&&e.key!=='Enter'&&e.key!==' ')return;
        e.preventDefault();e.stopPropagation();
        this._cropKeys=true;
        let p=this._cropCursor||{x:Math.round(src.width/2),y:Math.round(src.height/2)};
        if(Array.isArray(delta)){
          const k=e.shiftKey?12:1;
          p={x:Math.max(0,Math.min(src.width,p.x+delta[0]*k)),y:Math.max(0,Math.min(src.height,p.y+delta[1]*k))};
        }
        this._cropCursor=p;
        if(Array.isArray(delta)){
          this.el.cropCursorStatus.textContent='光标：横向 '+p.x+'，纵向 '+p.y+' 像素。';
          this._cropRender();
        }else this._chooseCropPoint(p);
      });
    },
    _cropRotate(dir){ // dir: 1 = CW, -1 = CCW
      // rotate the WORKING copy only — the dialog is transactional: state.src
      // (and the sidebar dims/thumbnail) is committed by _cropApply alone.
      // Writing state.src here meant rotate-then-close silently replaced the
      // live source with an unconfirmed rotated image the thumbnail never showed
      const src=this._cropSrc;const w=src.height,h=src.width;
      const c=document.createElement('canvas');c.width=w;c.height=h;
      const ctx=c.getContext('2d');ctx.translate(w/2,h/2);ctx.rotate(dir*Math.PI/2);ctx.drawImage(src,-src.width/2,-src.height/2);
      const selected=rotateCropRect(this._cropRect,src.width,src.height,dir);
      this._cropSrc=c;this._cropCutout=rotateCutout(this._cropCutout,dir);
      this._cropRect=selected||{x:0,y:0,w:c.width,h:c.height};
      this._resetCropPoints();
      this._cropRender();
    },
    // every dismiss path funnels here: the dialog is transactional (nothing
    // commits to state.src), so closing just hides — but it MUST also drop the
    // working copy: rotate builds a fresh canvas under _cropSrc, and a
    // 4096² source means tens of MB held for the rest of the session by a
    // dialog the user walked away from
    closeCrop(restoreCompare=true){
      const fromCompare=this._cropFromCompare;
      this._cropFromCompare=false;
      this.el.cropOverlay.hidden=true;
      this._cropSrc=null;this._cropRect=null;this._cropCutout=null;this._cropBackdrop=null;this._resetCropPoints();
      if(restoreCompare&&fromCompare){
        this.openSourceCompare();
        if(this.el.sourceCompareOverlay&&!this.el.sourceCompareOverlay.hidden)
          requestAnimationFrame(()=>{if(!this.el.sourceCompareOverlay.hidden)this.el.sourceCompareCrop?.focus({preventScroll:true})});
      }
    },
    _cropApply(){
      const r=this._cropRect,src=this._cropSrc;
      if(!r||!src||this._cropAnchor||this._genQueued||this._pendingJob||this._sourcePrep)return;
      if(src===this.state.src&&r.x===0&&r.y===0&&r.w===src.width&&r.h===src.height){this.closeCrop();return}
      const {width:w,height:h,budget,plan}=this._cropBoardEstimate(r);
      if(budget&&!plan){
        this.toast('这段裁剪放不进已选的 '+budget+' 板。请扩大选区，或取消后手动调整图纸尺寸。');return;
      }
      const mask=cropCutout(this._cropCutout,r,src.width,src.height);
      if(mask&&mask.removed===mask.w*mask.h){this.toast('裁剪区域只有已留空的背景，请扩大范围');return}
      const c=document.createElement('canvas');
      c.width=w;c.height=h;
      c.getContext('2d').drawImage(src,r.x,r.y,r.w,r.h,0,0,c.width,c.height);
      this.state.src=c;this._cutout=mask;this.refreshPhotoThumb(); // bounded: no full-res PNG encode on click
      this.state.srcDims=c.width+'×'+c.height;this.el.imgDims.textContent=c.width+' × '+c.height+' px';
      if(budget)this.selectBoardBudget(budget);else this.computeSizeHint();
      this.syncSourceReady?.();
      this.closeCrop(false);
      this.notePhotoContentEdit?.();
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
      const selected=this.pinnedColor===i?null:i;
      this.pinnedColor=selected;
      list.querySelectorAll('.palette-item').forEach(row=>{
        const on=selected!==null&&+row.dataset.idx===selected;
        row.classList.toggle('pinned',on);
        row.querySelector('.pi-pin')?.setAttribute('aria-pressed',String(on));
      });
      this.renderer.setHighlight(selected);
    },

    // ---- color replace + undo ----
    openReplace(fromIdx,keyboard=false){
      const palette=this.pal(),before=palette[fromIdx],result=this.state.result;
      if(!before||!result||this._resultStale()){this.closeReplace();return}
      this._replaceFrom=fromIdx;
      this._replaceToken=this._palTokOf();
      this._replaceResult=result;
      let used=0;for(const v of result)if(v===fromIdx)used++;
      const {replaceFrom,replaceOverlay,replaceSearch,colorPicker:cp}=this.el;
      const label=(before.brandName?before.brandName+' ':'')+before.code;
      replaceFrom.textContent=`将图纸中的 ${label}（${used} 颗）替换为：`;
      cp.replaceChildren(...palette.map((p,i)=>{
        const btn=document.createElement('button');btn.type='button';btn.className='cp-cell';
        btn.dataset.idx=i;btn.dataset.code=replaceText(p.code);btn.dataset.search=replaceText([p.code,p.name,p.brand,p.brandName,p.hex,this.state.brand].join(' '));
        const brand=p.brandName||'',current=i===fromIdx;
        btn.title=[brand,p.code,p.name,current?'当前颜色':''].filter(Boolean).join(' ');
        btn.setAttribute('aria-label',current?`${btn.title}，保留此色`:`替换为 ${btn.title}`);
        if(current){btn.classList.add('selected');btn.setAttribute('aria-current','true')}
        const sw=document.createElement('span');sw.className='cp-chip';sw.style.backgroundColor=p.hex;sw.setAttribute('aria-hidden','true');
        const label=document.createElement('span');label.className='cp-label';
        const code=document.createElement('strong');code.textContent=p.code;label.appendChild(code);
        if(brand||current){
          const sub=document.createElement('small');sub.textContent=current?(brand?brand+' · 当前':'当前'):brand;
          label.appendChild(sub);
        }
        btn.append(sw,label);return btn;
      }));
      replaceSearch.value='';
      // A touch-opened picker should not summon the software keyboard. A
      // keyboard opener (including on hybrid devices) may type immediately.
      const coarse=window.matchMedia?.('(pointer: coarse)')?.matches;
      replaceSearch.toggleAttribute?.('data-modal-initial-focus',keyboard||!coarse);
      this.filterReplaceColors();
      replaceOverlay.hidden=false;
    },
    filterReplaceColors(){
      const {replaceSearch,replaceStatus,colorPicker:cp}=this.el;
      const query=replaceText(replaceSearch.value),words=query.split(/\s+/).filter(Boolean);
      const buttons=[...cp.querySelectorAll('.cp-cell')];
      const candidates=buttons.filter(btn=>words.every(word=>btn.dataset.search.includes(word)));
      const exact=candidates.filter(btn=>query&&(btn.dataset.code===query||words.includes(btn.dataset.code)));
      const keys=new Set(exact.length?exact:candidates);
      for(const button of buttons)button.hidden=!keys.has(button);
      const matched=keys.size;
      replaceStatus.textContent=matched?`${matched} 种可选颜色`:'没有匹配的颜色。试试色号或品牌。';
      cp.scrollTop=0;
    },
    closeReplace(){
      this._replaceFrom=null;this._replaceToken=null;this._replaceResult=null;
      this.el.replaceOverlay.hidden=true;
    },
    // ---- undo/redo (snapshots carry their own grid dims AND palette token,
    //      so undoing across a brand/tier switch restores correct colors) ----
    pushSnapshot(){
      this._savedClean=false; // cross-module contract with app.js: an undo-able edit makes the state dirty (flag owned by app.js)
      if(!this.state.result)return;
      (this.undoStack=this.undoStack||[]).push({
        data:this.state.result.slice(),gridW:this.state.gridW,gridH:this.state.gridH,
        tok:this._paletteToken(),photoRev:this._resultPhotoRevision // indices only mean something against THIS palette
      });
      if(this.undoStack.length>30)this.undoStack.shift();
      this.redoStack=[];
    },
    // snapshot of the document as it stood when a save LANDED (recorded by the
    // save paths in app-cloud.js right after markClean). undo/redo recompute
    // _savedClean against it: undoing BACK to the saved grid re-clears the
    // beforeunload prompt — without this, save→edit→undo kept the 「未保存」
    // interception armed over a document identical to the saved one.
    _captureCleanPoint(){
      if(!this.state.result)return null;
      return {gridW:this.state.gridW,gridH:this.state.gridH,tok:this._paletteToken(),
        data:this.state.result.slice()};
    },
    _recordCleanPoint(){
      const point=this._captureCleanPoint();
      if(point)this._cleanSnap=point;
    },
    // does the LIVE document equal the recorded clean point? (content compare:
    // edits mutate result in place, so reference identity would lie both ways)
    _isCleanState(){
      const c=this._cleanSnap;
      if(!c||!this.state.result)return false;
      if(c.gridW!==this.state.gridW||c.gridH!==this.state.gridH)return false;
      // _paletteToken builds a fresh object on each call. Equal material
      // identity is a brand/tier/special-color decision, not object address.
      const a=c.tok,b=this._paletteToken();
      const samePalette=a===b||(a&&b&&typeof a==='object'&&typeof b==='object'&&
        a.brand===b.brand&&a.tier===b.tier&&a.nospec===b.nospec);
      if(!samePalette)return false;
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
      this._resultPhotoRevision=s.photoRev;this.syncPhotoResult?.();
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
      const P=this.pal(),fn=P[from],tn=P[toIdx],r=this.state.result;
      // A still-in-range material index can belong to a different palette or
      // a new chart. Apply the visible choice only to the chart that opened it.
      if(!fn||!tn||!r||this._replaceResult!==r||this._replaceToken!==this._palTokOf()||this._resultStale()){
        this.closeReplace();this.toast('调色板已切换或图纸已变更，请重新选择颜色');return;
      }
      if(toIdx===from){this.closeReplace();return}
      this.pushSnapshot();
      for(let i=0;i<r.length;i++){if(r[i]===from)r[i]=toIdx}
      this.invalidateCounts();
      this.pushPattern(); // re-apply the view rotation to the swapped grid
      this.updatePalette();this.updatePills();
      this.el.undoBtn.disabled=false;
      this.closeReplace();
      // The original palette row was rebuilt when its last peg was remapped.
      this.el.paletteList?.querySelector(`.pi-replace[data-idx="${toIdx}"]`)?.focus();
      this.toast(`${fn.name} → ${tn.name}`);
    },
    undo(){
      if(!this.undoStack||!this.undoStack.length)return;
      // the snapshot crossing to the OTHER stack keeps the same palette-token
      // contract as pushSnapshot — a tokenless entry is applied against
      // whatever palette is live at redo time, so undoing across a tier
      // switch and redoing back scrambled every color index
      (this.redoStack=this.redoStack||[]).push({data:this.state.result.slice(),gridW:this.state.gridW,gridH:this.state.gridH,
        tok:this._paletteToken(),photoRev:this._resultPhotoRevision});
      this._applySnapshot(this.undoStack.pop());
      this.toast('已撤销');
    },
    redo(){
      if(!this.redoStack||!this.redoStack.length)return;
      (this.undoStack=this.undoStack||[]).push({data:this.state.result.slice(),gridW:this.state.gridW,gridH:this.state.gridH,
        tok:this._paletteToken(),photoRev:this._resultPhotoRevision});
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
      // Native sibling controls keep keyboard activation independent.
      plist.addEventListener('click',e=>{
        const pin=e.target.closest('.pi-pin'),replace=e.target.closest('.pi-replace');
        if(pin){this.pinColor(+pin.closest('.palette-item').dataset.idx);return}
        if(replace)this.openReplace(+replace.dataset.idx,e.detail===0);
      });
      // color picker + undo
      this.el.replaceClose.addEventListener('click',()=>this.closeReplace());
      this.el.replaceOverlay.addEventListener('click',e=>{if(e.target===this.el.replaceOverlay)this.closeReplace()});
      this.el.replaceSearch.addEventListener('input',()=>this.filterReplaceColors());
      this.el.replaceSearch.addEventListener('keydown',e=>{
        if(e.key==='Enter'&&!e.isComposing){
          e.preventDefault();this.el.colorPicker.querySelector('.cp-cell:not([hidden])')?.focus();
        }
      });
      this.el.colorPicker.addEventListener('click',e=>{const c=e.target.closest('.cp-cell');if(c&&!c.hidden)this.doReplace(+c.dataset.idx)});
      this.el.undoBtn.addEventListener('click',()=>this.undo());
      // crop
      this.el.cropClose.addEventListener('click',()=>this.closeCrop());
      this.el.cropSkip.addEventListener('click',()=>this.closeCrop());
      this.el.cropApply.addEventListener('click',()=>this._cropApply());
      this.el.cropRotL.addEventListener('click',()=>this._cropRotate(-1));
      this.el.cropRotR.addEventListener('click',()=>this._cropRotate(1));
      this.el.cropSquare.addEventListener('change',e=>{this._cropSquare=e.target.checked;if(this._cropSquare&&this._cropRect){const m=Math.min(this._cropRect.w,this._cropRect.h);this._cropRect.w=m;this._cropRect.h=m;this._cropRender()}});
      this._bindCropInteraction();
    }
  };
