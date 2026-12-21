/* Beadify · cloud mixin (app-cloud.js)
   Merged into the App object by app.js (single ESM entry). */
import {Cloud} from './cloud.js';
import * as BRANDS from './brands.js';
import * as CM from './colormath.js';
import {LocalDB} from './localdb.js';
import {ctx as paletteCtx} from './colorscience.js';

export const cloudMixin={
    // ---- shared result-view state (loadShared / restoreLocal) ----
    _applyView(){
      this.pushPattern(); // renderer always receives the view-rotated grid
      this.renderer.setCellSize(+this.el.cellSize.value);
      this.renderer.setGrid(this.el.toggleGrid.classList.contains('on'));
      this.renderer.setRuler(this.el.toggleRuler.classList.contains('on'));
      this.renderer.setBoard(this.el.toggleBoard.classList.contains('on'));
      this.setPatternVisible(true);
      this.fitZoom();this.updatePalette();this.updatePills();
      this.setResultEnabled(true);
    },
    setResultEnabled(b){
      if(this.el.paperOptionsBtn)this.el.paperOptionsBtn.disabled=!b;
      // sparse-el tolerant: supervision tests drive these paths with partial
      // el maps — a missing button is simply skipped
      const set=(k,v)=>{const e=this.el[k];if(e)e.disabled=v};
      const exporting=!!(b&&this.state.result);
      const generating=!!b;
      set('exportPngBtn',!exporting);set('exportCsvBtn',!exporting);set('saveCloudBtn',!exporting);
      set('printBtn',!exporting);set('saveLocalBtn',!exporting);set('assemblyBtn',!exporting);
      set('boardsPdfBtn',!exporting);set('sourceCompareBtn',!exporting);set('cellEditBtn',!exporting);
      set('generateBtn',!generating);set('esGenerate',!generating);set('esCrop',!generating);set('esCraft',!generating);
      set('esCutout',!generating);set('esRestoreBackground',!generating);
      this.syncMobilePrimary?.();
      this.syncPortable?.();
      this.syncStockFit?.(exporting);
    },
    setModeCards(mode){
      this.state.mode=['perfect','medium','basic'].includes(mode)?mode:'perfect';
      this.el.modeGrid.querySelectorAll('.mode-card').forEach(c=>c.classList.toggle('active',c.dataset.mode===this.state.mode));
      this.syncModeAria();
    },
    // install a decoded pattern as the current document (indices -> result grid
    // -> pseudo source -> view); undo/redo stacks come pre-decoded
    restoreState(indices,opt){
      this.retireAdvisorDocument?.();
      // supersede any in-flight worker job: a tier switch during restore used
      // to post a generate whose 'done' then OVERWROTE the restored pattern;
      // _genSeq also cancels a dispatch still parked in generate's double-rAF
      // window (it would re-dispatch against the JUST-restored jobId)
      // _genQuiet dies with the flight it was quieting: its done handler never
      // runs (the job is dropped here), so a leaked flag silenced the NEXT
      // plain generation's 已生成 toast forever after (app.js resets it on
      // every other dead-flight path — restore must too)
      this._filePickSeq=(this._filePickSeq||0)+1;
      this._loadSeq++; // a pending photo decode cannot overwrite a restored pattern
      this._workingDocument=(this._workingDocument||0)+1;
      this._restoreCompactBoardWidth?.();
      this._sourceIsPhoto=false;this._cutout=null;this._boardBudget=null;this._recentChart=null;
      this._srcCache=null; // an opened chart has a small reconstructed source, not the prior photo
      this._pixelProbePng=false;this.resetPixelGrid?.();
      this.setSourceBuildFeedback?.('');
      this.stopSourcePrep?.();this._sourcePrepBypass=null;
      this.jobId++;clearTimeout(this._genTimer);this._pendingJob=null;this._genQuiet=false;
      this._genSeq=(this._genSeq||0)+1;
      this.invalidateCounts();
      this._srcGrid=null;this._resultPhotoRevision=undefined; // loaded patterns have no original image to diff against
      this.undoStack=opt.undo||[];this.redoStack=opt.redo||[];
      this.el.undoBtn.disabled=this.undoStack.length===0;
      this.state.result=indices;this.state.gridW=opt.gridW;this.state.gridH=opt.gridH;
      // stamp BEFORE _applyView below: updatePalette/updatePills inside it
      // read getColorCounts, and counts refuse to interpret indices whose
      // palette token isn't stamped yet (_resultStale). The palette was
      // already realigned by the caller (loadShared/_alignPalette), so the
      // stamp describes exactly the indices just installed
      this._resultPalTok=this._palTok;
      this.setModeCards(opt.mode);
      this.state.src=this._resultAsSource(indices,opt.gridW,opt.gridH);
      this.state.srcName=opt.name;this.state.srcDims=opt.gridW+'×'+opt.gridH;
      this.el.imgPreview.hidden=false;this.el.imgName.textContent=opt.name;
      this.el.imgDims.textContent=opt.gridW+' × '+opt.gridH+' px';
      // bounded thumbnail like every sibling path (loadFile/_cropApply use
      // U.thumbDataUrl, saves use makeThumb): a full-res synchronous PNG
      // encode of the reconstructed source froze the main thread on every
      // share-link open / gallery-card restore
      const thumb=Cloud.makeThumb(this.state.src,320);
      if(thumb)this.el.imgThumb.src=thumb;
      this._applyView();
    },
    // reconstruct a source canvas from indices so re-generate works on a loaded pattern
    _resultAsSource(indices,gw,gh){
      const c=document.createElement('canvas');c.width=gw;c.height=gh;const ctx=c.getContext('2d');
      const img=ctx.createImageData(gw,gh);
      // palette RGBs are pre-cached in the palette runtime — avoid per-pixel hex parsing
      const rgbArr=paletteCtx().RGB;const PAL=this.pal();
      for(let i=0;i<indices.length;i++){
        const v=indices[i];
        if(v<0){img.data[i*4+3]=0;continue}
        // a snapshot's recorded tier can be out of line with the CURRENT
        // palette capacity (applyPalette snaps tiers per brand), so v may
        // address past PAL's end — PAL[v].hex used to throw a bare TypeError
        // that surfaced as a meaningless「加载失败：Cannot read properties of
        // undefined」. Out-of-capacity indices paint as transparent instead.
        if(v>=PAL.length){img.data[i*4+3]=0;continue}
        // RGB is an array of [r,g,b] triples indexed by palette entry — only
        // LAB is flat (v*3). The v*3 lookup here read past the palette end
        // (v >= N/3) and threw, silently killing saveLocal/doSave/restoreState
        const rgb=(rgbArr&&rgbArr[v])||CM.hexToRgb(PAL[v].hex);
        img.data[i*4]=rgb[0];img.data[i*4+1]=rgb[1];img.data[i*4+2]=rgb[2];img.data[i*4+3]=255;
      }
      ctx.putImageData(img,0,0);return c;
    },

    // cloud error copy: distinguish offline / plan-gated / timeout / generic
    // failures (the SW answers /api/* with a JSON 503 {code:'offline'} when
    // offline; cloud.js bounds every fetch, and AbortSignal.timeout rejects
    // with a DOMException named 'TimeoutError')
    cloudErrMsg(e,fallback){
      if(e&&e.status===503){
        const code=e.body&&e.body.code;
        if(code==='offline')return '当前离线，无法访问云存储';
        if(code==='db-disabled')return '云存储不可用（需升级套餐）';
        return '云存储暂时不可用，请稍后再试';
      }
      if(e&&e.name==='TimeoutError')return '网络请求超时，请检查网络后重试';
      if(e&&e.name==='AbortError')return '网络请求已取消';
      return fallback+((e&&e.message)||'');
    },

    // The latest explicit source choice wins across photo and chart routes,
    // not just between two public links. Keep a separate ticket for the
    // document loader so an old response cannot hide a newer task.
    beginSourceIntent(){
      const intent=this._sourceIntent=(this._sourceIntent||0)+1;
      if(this._sourceIntentLoader!=null){
        this._sourceIntentLoader=null;
        if(!this._genQueued&&!this._pendingJob&&!this._sourcePrep)this.hideLoader();
      }
      return intent;
    },
    showSourceIntentLoader(intent,text){
      this._sourceIntentLoader=intent;this.showLoader(text);
    },
    finishSourceIntentLoader(intent){
      if(this._sourceIntentLoader!==intent)return;
      this._sourceIntentLoader=null;this.hideLoader();
    },
    async loadShared(id){
      const seq=this.beginSourceIntent();
      this.showSourceIntentLoader(seq,'正在加载分享的图纸…');
      try{
        const p=await Cloud.load(id);
        if(seq!==this._sourceIntent)return; // superseded by a newer source choice
        const indices=Cloud.decode(p.data,p.gridW*p.gridH); // decode before changing the live palette
        // Align before installing indices — these positions belong to the creator's brand+tier palette
        // ('mix' / 'mix:a+b' resolve through byId and rebuild the union palette)
        let wantBrand='mard';
        if(p.brand){
          if(p.brand.indexOf('mix')===0)wantBrand=p.brand;
          else if(BRANDS.BYID[p.brand])wantBrand=p.brand;
        }
        this._setBrand(wantBrand); // force-set (no click-toggle semantics) + syncs cards
        this.state.tier=Number(p.tier)||96;
        this.state.nospec=typeof p.nospec==='boolean'?p.nospec:true;
        this.state.maxColors=Number(p.maxColors)||0;
        this.applyPalette(); // snaps tier to the brand's supported tiers
        this.buildBrands();this.buildTiers();this.buildMaxColors();this.updateSpecToggle();this.updateConvOptions();
        const name=p.name||'分享图纸';
        this.restoreState(indices,{gridW:p.gridW,gridH:p.gridH,mode:p.mode,name,undo:[],redo:[]});
        this.finishSourceIntentLoader(seq);
        this.toast('已加载分享图纸：'+name);
      }catch(e){
        if(seq!==this._sourceIntent)return; // a newer source choice owns the UI now
        this.finishSourceIntentLoader(seq);
        this.toast(this.cloudErrMsg(e,'加载失败：'));
      }
    },

    openSaveModal(){
      if(!this.state.result){this.toast('请先生成图纸');return}
      // mid-generate: state.result is still the PREVIOUS grid — a share link
      // created now would point at a pattern nobody is looking at anymore
      if(this._pendingJob||this._sourcePrep){this.toast('正在生成图纸，请稍候…');return}
      // palette-token guard: the payload pairs state.result indices with the
      // CURRENT brand/tier — a save during the switch window would archive a
      // grid whose indices mean different colors in the recorded brand,
      // corrupting every future restore/share-load of it (same gate as the
      // exports; doSave reads getColorCounts which answers [] when stale)
      if(this._resultStale()){this.toast('调色板已切换，请重新生成后再保存');return}
      // A camera or filesystem name was shared with the local file chooser,
      // not necessarily with anyone who can open the public gallery.
      this.el.saveName.value='';
      this.el.savePreviewMeta.textContent=`${this.state.gridW} × ${this.state.gridH} · ${this.el.colorPill.textContent} · ${this.el.beadPill.textContent}`;
      this.el.toast?.classList.remove('show');
      this.el.saveResult.hidden=true;this.el.saveModal.hidden=false;setTimeout(()=>this.el.saveName.focus(),0);
    },
    closeSaveModal(){this.el.saveModal.hidden=true;try{this.el.saveCloudBtn.focus()}catch(e){}}, // return focus to the opener
    beginSaveReceipt(){
      const snapshot=this._captureCleanPoint?.();
      if(!snapshot)return null;
      const seq=this._saveReceiptSeq=(this._saveReceiptSeq||0)+1;
      return {snapshot,seq,document:this._workingDocument};
    },
    finishSaveReceipt(receipt){
      if(!receipt){this.markClean?.();this._recordCleanPoint?.();return true}
      // The store/server acknowledges the bytes from submit time, never
      // whatever currently occupies the workbench. Old independent jobs do
      // not replace the clean point of a different or more recently saved chart.
      if(receipt.document!==this._workingDocument||receipt.seq<(this._appliedSaveReceipt||0))return this._savedClean===true;
      this._appliedSaveReceipt=receipt.seq;
      this._cleanSnap=receipt.snapshot;
      return this._savedClean=this._isCleanState();
    },
    async doSave(){
      const name=this.el.saveName.value.trim()||'未命名图纸';
      this.el.saveConfirm.disabled=true;this.el.saveConfirm.textContent='发布中…';
      try{
        const receipt=this.beginSaveReceipt();
        const data=receipt?.snapshot.data||this.state.result;
        const counts=this.getColorCounts();
        const thumb=Cloud.makeThumb(this._resultAsSource(data,this.state.gridW,this.state.gridH),200);
        const payload={gridW:this.state.gridW,gridH:this.state.gridH,mode:this.state.mode,
          // mixed patterns store their member ids ('mix:a+b') so the server OG
          // renderer and any restore rebuild the exact same union palette
          brand:this.state.brand==='mix'?BRANDS.mixId():this.state.brand,
          tier:this.state.tier,nospec:this.state.nospec,maxColors:this.state.maxColors,
          data:Cloud.encode(data),palette:Cloud.palettePayload(counts,this.pal()),thumb};
        const res=await Cloud.save(name,payload);
        // vault-mirror the delete token into IndexedDB: localStorage is the
        // fast path, but clearing site data must not strand this pattern as
        // permanently undeletable (best-effort — localStorage already has it)
        try{await LocalDB.putToken(res.id,res.delToken)}catch(e){}
        const link=location.origin+location.pathname+'?p='+res.id;
        this.el.shareLink.value=link;
        this.el.saveResult.hidden=false;
        const currentClean=this.finishSaveReceipt(receipt);
        this.toast('已发布到公开画廊'+(this.state.result&&!currentClean?'；当前修改未保存':''));
      }catch(e){
        this.toast(this.cloudErrMsg(e,'发布失败：'));
      }finally{
        this.el.saveConfirm.disabled=false;this.el.saveConfirm.textContent='发布图纸';
      }
    },
    async copyShareLink(){
      try{await navigator.clipboard.writeText(this.el.shareLink.value);this.toast('链接已复制')}
      catch(e){
        // execCommand('copy') is deprecated but remains the only clipboard
        // fallback; its RETURN VALUE says whether anything actually landed on
        // the clipboard — reporting success on a false return was a fake
        // 「已复制」while the clipboard kept its old content. The selection is
        // kept either way so the user can finish the copy manually (Ctrl+C).
        this.el.shareLink.select();
        let ok=false;try{ok=document.execCommand('copy')}catch(e2){ok=false}
        if(ok)this.toast('链接已复制');
        else this.toast('复制失败，请手动复制');
      }
    },

    // gallery = two tabs: cloud (shared, paginated) and local (IndexedDB
    // library, offline-capable). tab defaults to the previously open one.
    // Rapid tab switches race their async loads: every load carries the tab
    // generation it started under, and a reply from a superseded generation
    // is dropped instead of overwriting the active tab's content (the old
    // code let a slow cloud reply clobber the local list AND _galCursor).
    async openGallery(tab){
      this.el.galleryOverlay.hidden=false;
      this._setGalTab(tab||this._galTab||'cloud');
    },
    _setGalTab(tab){
      // tombstones for ids deleted during THIS gallery session: a pagination
      // reply fetched before the DELETE committed still carries them, and
      // re-appending minted a ghost card whose load click 404s. A fresh tab
      // load reflects server truth, so the set resets with the session.
      this._galDeleted=new Set();
      this._galTab=tab;
      this._galSeq=(this._galSeq||0)+1; // invalidates every in-flight load
      this.el.galTabCloud.classList.toggle('active',tab==='cloud');
      this.el.galTabLocal.classList.toggle('active',tab==='local');
      this.el.galTabCloud.setAttribute('aria-selected',String(tab==='cloud'));
      this.el.galTabLocal.setAttribute('aria-selected',String(tab==='local'));
      // ARIA tabs pattern: the shared panel is labelled by the SELECTED tab
      // (so AT announces which tab owns the visible list) and the roving
      // tabindex keeps one tab in the dialog's Tab cycle — Left/Right move
      // between them (key handler in bindCloud)
      this.el.galTabCloud.tabIndex=tab==='cloud'?0:-1;
      this.el.galTabLocal.tabIndex=tab==='local'?0:-1;
      this.el.galleryGrid.setAttribute('aria-labelledby',tab==='local'?'galTabLocal':'galTabCloud');
      this.el.galleryGrid.innerHTML='<div class="gal-empty">加载中…</div>';
      this.el.galleryMore.hidden=true;
      if(tab==='local')this._loadLocalGallery(this._galSeq);else this._loadCloudGallery(this._galSeq);
    },
    async _loadCloudGallery(seq){
      this._galCursor=null;
      try{
        const res=await Cloud.list();
        if(seq!==this._galSeq)return; // a newer tab click superseded this reply
        this._renderGalleryPage(res);
      }catch(e){
        if(seq===this._galSeq)this._renderGalleryError(e);
      }
    },
    async _loadLocalGallery(seq){
      let rows;
      try{rows=await LocalDB.listPatterns()}
      catch(e){if(seq===this._galSeq)this.el.galleryGrid.innerHTML='<div class="gal-empty">本地存档读取失败</div>';return}
      if(seq!==this._galSeq)return;
      if(!rows.length){this.el.galleryGrid.innerHTML='<div class="gal-empty">本地还没有保存的图纸</div>';return}
      this.el.galleryGrid.innerHTML='';
      rows.forEach(p=>this.el.galleryGrid.appendChild(this._localCard(p)));
    },
    // offline twin of a cloud gallery card: same a11y surface (focusable card,
    // Enter/Space activate, hover-revealed delete), restore straight from IDB
    _localCard(p){
      const card=document.createElement('div');card.className='gal-card';
      const d=new Date(p.ts||Date.now());
      const dateStr=isNaN(d)?'':(d.getMonth()+1)+'/'+d.getDate();
      const thumb=(typeof p.thumb==='string'&&p.thumb.startsWith('data:image/'))
        ?`<img src="${this.esc(p.thumb)}" alt="">`:`<div class="gal-ph">🫧</div>`;
      card.innerHTML=`<div class="gal-thumb">${thumb}</div><div class="gal-meta"><div class="gal-name">${this.esc(p.name||'未命名图纸')}</div><div class="gal-sub">${p.gridW|0}×${p.gridH|0} · 本地 · ${this.esc(dateStr)}</div></div>
        <button class="gal-del" title="删除此图纸" aria-label="删除此图纸">✕</button>`;
      card.tabIndex=0;
      const load=()=>{this.el.galleryOverlay.hidden=true;this.restoreLocal(p.id)};
      card.addEventListener('click',load);
      card.addEventListener('keydown',e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();load()}});
      card.querySelector('.gal-del').addEventListener('click',e=>{e.stopPropagation();this.deleteLocal(p.id,card)});
      return card;
    },
    async deleteLocal(id,card){
      if(!confirm('确定删除这张本地图纸？此操作不可恢复。'))return;
      const del=card.querySelector('.gal-del');if(del)del.disabled=true; // same double-click discipline as the cloud delete
      try{
        await LocalDB.removePattern(id);
        card.remove();
        if(!this.el.galleryGrid.children.length)this.el.galleryGrid.innerHTML='<div class="gal-empty">本地还没有保存的图纸</div>';
        this.toast('已删除');
      }catch(e){if(del)del.disabled=false;this.toast('本地删除失败')}
    },
    async _loadGalleryMore(){
      const btn=this.el.galleryMore;
      const seq=this._galSeq; // a pagination reply must not land in a switched tab
      btn.disabled=true;btn.textContent='加载中…';
      try{
        const res=await Cloud.list(this._galCursor);
        if(seq!==this._galSeq)return;
        this._renderGalleryPage(res);
      }catch(e){
        if(seq!==this._galSeq)return;
        // a FAILED pagination must not wipe the cards already on screen
        // (_renderGalleryError clears the grid — right for a dead FIRST
        // page, destructive for page N): keep the loaded list, surface the
        // error as a toast and restore the button so the user can retry
        this.toast(this.cloudErrMsg(e,'加载更多失败：'));
        btn.textContent='加载更多';
      }finally{
        btn.disabled=false;
      }
    },
    _renderGalleryPage(res){
      const next=res.next;
      // drop ids deleted while this page was in flight (see _setGalTab)
      const dead=this._galDeleted;
      const patterns=(dead&&dead.size)?res.patterns.filter(p=>!dead.has(p.id)):res.patterns;
      if(this._galCursor===null){
        this.el.galleryGrid.innerHTML='';
        if(!patterns.length){this.el.galleryGrid.innerHTML='<div class="gal-empty">还没有保存的图纸</div>';this.el.galleryMore.hidden=true;this._galCursor=null;return}
      }
      patterns.forEach(p=>{
        const card=document.createElement('div');card.className='gal-card';
        const d=new Date(p.created_at);
        const dateStr=isNaN(d)?'':(d.getMonth()+1)+'/'+d.getDate();
        // only accept data-URL thumbnails; names are escaped (server-provided content)
        const thumb=(typeof p.thumb==='string'&&p.thumb.startsWith('data:image/'))
          ?`<img src="${this.esc(p.thumb)}" alt="">`:`<div class="gal-ph">🫧</div>`;
        card.innerHTML=`<div class="gal-thumb">${thumb}</div><div class="gal-meta"><div class="gal-name">${this.esc(p.name||'未命名图纸')}</div><div class="gal-sub">${p.grid_w|0}×${p.grid_h|0} · ${this.esc(dateStr)}</div></div>
          <button class="gal-del" title="删除此图纸" aria-label="删除此图纸">✕</button>`;
        card.tabIndex=0;
        // encode the id like Cloud.load does — a raw paste would silently
        // truncate the query string the moment an id carries &/#/space
        const load=()=>{this.el.galleryOverlay.hidden=true;this.loadShared(p.id);history.replaceState(null,'','?p='+encodeURIComponent(p.id))};
        card.addEventListener('click',load);
        card.addEventListener('keydown',e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();load()}});
        card.querySelector('.gal-del').addEventListener('click',e=>{e.stopPropagation();this.deleteFromGallery(p.id,card)});
        this.el.galleryGrid.appendChild(card);
      });
      this._galCursor=next||null;
      this.el.galleryMore.hidden=!this._galCursor;
      this.el.galleryMore.textContent='加载更多';
    },
    _renderGalleryError(e){
      this.el.galleryGrid.innerHTML='<div class="gal-empty">'+this.esc(this.cloudErrMsg(e,'加载失败'))+'</div>';
      this.el.galleryMore.hidden=true;
    },

    async deleteFromGallery(id,card){
      if(!confirm('确定删除这张图纸？此操作不可恢复。'))return;
      // latch the tombstone + disable the ✕ immediately: the DELETE round
      // trip used to leave it live, and a double-click fired a second DELETE
      // whose 404 toasted a misleading「删除失败」for a pattern already gone
      if(this._galDeleted)this._galDeleted.add(id);
      const del=card.querySelector('.gal-del');if(del)del.disabled=true;
      try{
        // localStorage copy first; if site data was cleared, rescue the token
        // from the IndexedDB vault (mirrored at save time) before giving up
        let t=Cloud.getToken(id);
        if(!t){try{t=await LocalDB.getToken(id)}catch(e){}}
        await Cloud.remove(id,t||undefined);
        // the pattern is gone — its delete credential is dead weight on both
        // storage tiers (the maps only ever grew before)
        Cloud.dropToken(id);
        try{await LocalDB.removeToken(id)}catch(e){}
        card.remove();
        if(!this.el.galleryGrid.children.length)this.el.galleryGrid.innerHTML='<div class="gal-empty">还没有保存的图纸</div>';
        this.toast('已删除');
      }catch(e){
        if(del)del.disabled=false; // failed: the card stays, so its button must work again
        // and the tombstone must go too: it was latched optimistically, but
        // the DELETE failed — the pattern still exists server-side, and a
        // surviving tombstone filtered it out of every later pagination
        // reply (the not-deleted pattern vanished from the gallery)
        if(this._galDeleted)this._galDeleted.delete(id);
        this.toast(this.cloudErrMsg(e,'删除失败：'));
      }
    },

    // ---- settings persistence ----
    // ---- local persistence (IndexedDB pattern library) ----
    async saveLocal(){
      if(!this.state.result){this.toast('请先生成图纸');return}
      // same mid-generate guard as openSaveModal: archiving the previous grid
      // while the UI announces a new one creates an archive nobody meant
      if(this._pendingJob||this._sourcePrep){this.toast('正在生成图纸，请稍候…');return}
      // and the same palette-token guard: a local archive recorded with the
      // NEW brand over OLD-brand indices misrepaints on every restore
      if(this._resultStale()){this.toast('调色板已切换，请重新生成后再保存');return}
      const C=Cloud;
      // v3 snapshots carry their own dims (undo across size changes is safe)
      // undo entries are {data,gridW,gridH,tok} — gridL was a typo that saved
      // w:undefined and corrupted restored undo history
      const snap=(stack)=>(stack||[]).map(s=>({w:s.gridW,h:s.gridH,d:C.encode(s.data)}));
      // the whole build sits inside the try: a throw in encode/makeThumb used
      // to reject the click handler unhandled — a dead button with no toast
      const btn=this.el.saveLocalBtn;
      if(btn)btn.disabled=true; // busy discipline like every other async button:
                                // a double-click used to archive the pattern TWICE
                                // (sparse test contexts carry no button — guard)
      try{
        const receipt=this.beginSaveReceipt();
        const data=receipt?.snapshot.data||this.state.result;
        const obj={
          v:3, gridW:this.state.gridW, gridH:this.state.gridH, mode:this.state.mode, tier:this.state.tier,
          brand:this.state.brand==='mix'?BRANDS.mixId():this.state.brand, nospec:this.state.nospec, maxColors:this.state.maxColors,
          name:this.state.srcName||'未命名图纸',
          data:C.encode(data),
          thumb:C.makeThumb(this._resultAsSource(data,this.state.gridW,this.state.gridH),200),
          undo:snap(this.undoStack), redo:snap(this.redoStack),
          ts:Date.now()
        };
        await LocalDB.addPattern(obj);
        const currentClean=this.finishSaveReceipt(receipt);
        this.toast('已保存到本地画廊'+(this.state.result&&!currentClean?'；当前修改未保存':''));
      }catch(e){
        // symmetric with doSave's cloudErrMsg: IndexedDB quota / version
        // errors used to collapse into a bare「本地保存失败」with the cause
        // nowhere to be found (not even the console)
        console.warn('saveLocal failed',e);
        this.toast('本地保存失败：'+(e&&e.message||e));
      }finally{
        if(btn)btn.disabled=!this.state.result; // back to the result-gated state
      }
    },
    // decode a stored library record into the live app: palette context first
    // (indices are positions in the saved brand+tier palette — aligning
    // piecemeal left a stale palette and selectTier() used to race the restore).
    // DECODE comes before ANY state mutation: a corrupt record used to throw
    // midway — after _alignPalette had already swapped brand/tier/maxColors —
    // leaving a half-applied state with no result on screen (restoreLocal's
    // catch toast said 存档损坏 while the app silently sat on the archive's
    // palette). All throws now happen on the untouched app.
    async restoreFromRecord(obj){
      const C=Cloud;
      // pure decode phase (can only throw — nothing applied yet)
      const indices=C.decode(obj.data,obj.gridW*obj.gridH);
      // restore undo/redo stacks; v3 snapshots carry their own dims, legacy
      // v2 snapshots were plain base64 at the pattern's own dims
      const decSnap=(s)=>typeof s==='string'
        ?{data:C.decode(s,obj.gridW*obj.gridH),gridW:obj.gridW,gridH:obj.gridH}
        :{data:C.decode(s.d,s.w*s.h),gridW:s.w,gridH:s.h};
      const undo=(obj.undo||[]).map(decSnap),redo=(obj.redo||[]).map(decSnap);
      // The archive decoded successfully. Capture the previous chart before
      // palette realignment changes the meaning of any unsaved indices.
      this.rememberSessionDraft?.();
      // apply phase (state mutations)
      this._alignPalette({
        brand:obj.brand||this.state.brand,
        tier:obj.tier||this.state.tier,
        nospec:typeof obj.nospec==='boolean'?obj.nospec:this.state.nospec
      });
      if(typeof obj.maxColors==='number'&&obj.maxColors!==this.state.maxColors){
        this.state.maxColors=obj.maxColors;this.buildMaxColors();
      }
      // snapshots restored from an archive are palette-bound indices like any
      // other — stamp them with the palette the record was JUST aligned to
      // (captured after _alignPalette/applyPalette snapped it) so a later
      // tier switch + undo realigns instead of reinterpreting the indices
      const tok=this._paletteToken();
      undo.forEach(d=>{d.tok=tok});redo.forEach(d=>{d.tok=tok});
      this.restoreState(indices,{gridW:obj.gridW,gridH:obj.gridH,mode:obj.mode,name:obj.name||'未命名图纸',
        undo,redo});
    },
    // id omitted -> newest library record (boot banner); corrupt archives fail
    // per-record without touching the rest of the library. The no-id path
    // resolves the newest id from the SUMMARY list, then loads the full
    // record via getPattern — list rows are metadata-only since the
    // gallery stopped materializing every archive's payload
    async restoreLocal(id){
      const seq=this.beginSourceIntent();
      let rec;
      try{
        if(id)rec=await LocalDB.getPattern(id);
        else{
          const rows=await LocalDB.listPatterns();
          rec=rows[0]?await LocalDB.getPattern(rows[0].id):null;
        }
      }catch(e){if(seq===this._sourceIntent)this.toast('读取本地存档失败');return}
      if(seq!==this._sourceIntent)return;
      if(!rec||!rec.gridW){this.toast('没有本地存档');return}
      try{await this.restoreFromRecord(rec)}
      catch(e){if(seq===this._sourceIntent)this.toast('恢复失败：存档可能已损坏');return}
      if(seq!==this._sourceIntent)return;
      this.markClean?.();this._recordCleanPoint?.();
      this.el.esRestore.hidden=true;
      this.toast('已恢复：'+(rec.name||'未命名图纸'));
    },
    async checkLocalSaved(){
      // available() became async (trial-open probe, 500ms budget): a broken
      // IndexedDB now answers "no" instead of promising and failing later
      if(!(await LocalDB.available()))return;
      let rows;try{rows=await LocalDB.listPatterns()}catch(e){return}
      if(rows&&rows.length&&rows[0].gridW)this.el.esRestore.hidden=false;
    },

    bindCloud(){
      // cloud
      this.el.saveCloudBtn.addEventListener('click',()=>this.openSaveModal());
      this.el.saveLocalBtn.addEventListener('click',()=>this.saveLocal());
      this.el.esRestore.addEventListener('click',()=>this.restoreLocal());
      this.el.galleryBtn.addEventListener('click',()=>this.openGallery());
      this.el.galTabCloud.addEventListener('click',()=>this._setGalTab('cloud'));
      this.el.galTabLocal.addEventListener('click',()=>this._setGalTab('local'));
      // arrow-key tab navigation (ARIA tabs pattern): Left/Right select + move
      // focus between the two tabs; Tab itself stays in the dialog's cycle
      // via the roving tabindex maintained in _setGalTab
      this.el.galTabs.addEventListener('keydown',e=>{
        if(e.key!=='ArrowRight'&&e.key!=='ArrowLeft')return;
        e.preventDefault();
        this._setGalTab(this._galTab==='cloud'?'local':'cloud');
        (this._galTab==='local'?this.el.galTabLocal:this.el.galTabCloud).focus();
      });
      this.el.galleryMore.addEventListener('click',()=>{if(this._galTab!=='local')this._loadGalleryMore()});
      this.el.saveModalClose.addEventListener('click',()=>this.closeSaveModal());
      this.el.saveCancel.addEventListener('click',()=>this.closeSaveModal());
      this.el.saveConfirm.addEventListener('click',()=>this.doSave());
      this.el.copyLinkBtn.addEventListener('click',()=>this.copyShareLink());
      this.el.galleryClose.addEventListener('click',()=>this.el.galleryOverlay.hidden=true);
      this.el.galleryOverlay.addEventListener('click',e=>{if(e.target===this.el.galleryOverlay)this.el.galleryOverlay.hidden=true});
      this.el.saveModal.addEventListener('click',e=>{if(e.target===this.el.saveModal)this.closeSaveModal()});
    }
  };
