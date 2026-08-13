/* Beadify · cloud (app-cloud.js) */
'use strict';
(function(){
  const App=window.BeadifyApp;
  Object.assign(App,{
    // ---- shared result-view state (loadShared / restoreLocal) ----
    _applyView(){
      this.renderer.setData(this.state.result,this.state.gridW,this.state.gridH);
      this.renderer.setCellSize(+this.el.cellSize.value);
      this.renderer.setGrid(this.el.toggleGrid.classList.contains('on'));
      this.renderer.setRuler(this.el.toggleRuler.classList.contains('on'));
      this.renderer.setBoard(this.el.toggleBoard.classList.contains('on'));
      this.fitZoom();this.updatePalette();this.updatePills();
      this.el.canvasWrap.hidden=false;this.el.emptyState.style.display='none';
      this.setResultEnabled(true);
    },
    setResultEnabled(b){
      this.el.exportPngBtn.disabled=!b;this.el.exportCsvBtn.disabled=!b;this.el.saveCloudBtn.disabled=!b;
      this.el.printBtn.disabled=!b;this.el.saveLocalBtn.disabled=!b;this.el.assemblyBtn.disabled=!b;this.el.generateBtn.disabled=!b;
    },
    setModeCards(mode){
      this.state.mode=['perfect','medium','basic'].includes(mode)?mode:'perfect';
      this.el.modeGrid.querySelectorAll('.mode-card').forEach(c=>c.classList.toggle('active',c.dataset.mode===this.state.mode));
    },
    // install a decoded pattern as the current document (indices -> result grid
    // -> pseudo source -> view); undo/redo stacks come pre-decoded
    restoreState(indices,opt){
      this.invalidateCounts();
      this.undoStack=opt.undo||[];this.redoStack=opt.redo||[];
      this.el.undoBtn.disabled=this.undoStack.length===0;
      this.state.result=indices;this.state.gridW=opt.gridW;this.state.gridH=opt.gridH;
      this.setModeCards(opt.mode);
      this.state.src=this._resultAsSource(indices,opt.gridW,opt.gridH);
      this.state.srcName=opt.name;this.state.srcDims=opt.gridW+'×'+opt.gridH;
      this.el.imgPreview.hidden=false;this.el.imgName.textContent=opt.name;
      this.el.imgDims.textContent=opt.gridW+' × '+opt.gridH+' px';
      this.el.imgThumb.src=this.state.src.toDataURL('image/png');
      this._applyView();
    },
    // reconstruct a source canvas from indices so re-generate works on a loaded pattern
    _resultAsSource(indices,gw,gh){
      const c=document.createElement('canvas');c.width=gw;c.height=gh;const ctx=c.getContext('2d');
      const img=ctx.createImageData(gw,gh);const CS=window.ColorScience;
      // palette RGBs are pre-cached in ColorScience — avoid per-pixel hex parsing
      const rgbArr=CS.PAL_RGB||null;const PAL=window.BEAD_PALETTE;
      for(let i=0;i<indices.length;i++){
        const v=indices[i];
        if(v<0){img.data[i*4+3]=0;continue}
        const pr=rgbArr?v*3:-1;
        if(pr>=0){img.data[i*4]=rgbArr[pr][0];img.data[i*4+1]=rgbArr[pr][1];img.data[i*4+2]=rgbArr[pr][2]}
        else{const rgb=CS.hexToRgb(PAL[v].hex);img.data[i*4]=rgb[0];img.data[i*4+1]=rgb[1];img.data[i*4+2]=rgb[2]}
        img.data[i*4+3]=255;
      }
      ctx.putImageData(img,0,0);return c;
    },

    async loadShared(id){
      this.showLoader('正在加载分享的图纸…');
      try{
        const p=await window.Cloud.load(id);
        // align palette BEFORE interpreting indices — they are positions in the creator's brand+tier palette
        const wantBrand=(p.brand&&window.BRANDS.BYID[p.brand])?p.brand:'mard';
        this.state.brand=wantBrand;
        this.state.tier=Number(p.tier)||96;
        this.state.nospec=typeof p.nospec==='boolean'?p.nospec:true;
        this.state.maxColors=Number(p.maxColors)||0;
        this.applyPalette(); // snaps tier to the brand's supported tiers
        this.buildBrands();this.buildTiers();this.buildMaxColors();this.updateSpecToggle();this.updateConvOptions();
        const indices=window.Cloud.decode(p.data,p.gridW*p.gridH);
        const name=p.name||'分享图纸';
        this.restoreState(indices,{gridW:p.gridW,gridH:p.gridH,mode:p.mode,name,undo:[],redo:[]});
        this.hideLoader();
        this.toast('已加载分享图纸：'+name);
      }catch(e){
        this.hideLoader();
        const msg=e.status===503?'云存储不可用（需升级套餐）':'加载失败：'+(e.message||'');
        this.toast(msg);
      }
    },

    openSaveModal(){
      if(!this.state.result){this.toast('请先生成图纸');return}
      this.el.saveName.value=this.state.srcName||'未命名图纸';
      this.el.savePreviewMeta.textContent=`${this.state.gridW} × ${this.state.gridH} · ${this.el.colorPill.textContent} · ${this.el.beadPill.textContent}`;
      this.el.saveResult.hidden=true;this.el.saveModal.hidden=false;setTimeout(()=>this.el.saveName.focus(),0);
    },
    closeSaveModal(){this.el.saveModal.hidden=true},
    async doSave(){
      const name=this.el.saveName.value.trim()||'未命名图纸';
      this.el.saveConfirm.disabled=true;this.el.saveConfirm.textContent='保存中…';
      try{
        const counts=this.getColorCounts();
        const thumb=window.Cloud.makeThumb(this._resultAsSource(this.state.result,this.state.gridW,this.state.gridH),200);
        const payload={gridW:this.state.gridW,gridH:this.state.gridH,mode:this.state.mode,
          brand:this.state.brand,tier:this.state.tier,nospec:this.state.nospec,maxColors:this.state.maxColors,
          data:window.Cloud.encode(this.state.result),palette:window.Cloud.palettePayload(counts,this.pal()),thumb};
        const res=await window.Cloud.save(name,payload);
        const link=location.origin+location.pathname+'?p='+res.id;
        this.el.shareLink.value=link;
        this.el.saveResult.hidden=false;
        this.toast('已保存到云端');
      }catch(e){
        const msg=e.status===503?'云存储不可用（需升级套餐）':'保存失败：'+(e.message||'');
        this.toast(msg);
      }finally{
        this.el.saveConfirm.disabled=false;this.el.saveConfirm.textContent='保存';
      }
    },
    async copyShareLink(){
      try{await navigator.clipboard.writeText(this.el.shareLink.value);this.toast('链接已复制')}catch(e){this.el.shareLink.select();document.execCommand('copy');this.toast('链接已复制')}
    },

    async openGallery(){
      this.el.galleryOverlay.hidden=false;this.el.galleryGrid.innerHTML='<div class="gal-empty">加载中…</div>';
      this._galCursor=null;
      try{
        this._renderGalleryPage(await window.Cloud.list());
      }catch(e){
        this._renderGalleryError(e);
      }
    },
    async _loadGalleryMore(){
      const btn=this.el.galleryMore;
      btn.disabled=true;btn.textContent='加载中…';
      try{
        this._renderGalleryPage(await window.Cloud.list(this._galCursor));
      }catch(e){
        this._renderGalleryError(e);
      }finally{
        btn.disabled=false;
      }
    },
    _renderGalleryPage(res){
      const patterns=res.patterns,next=res.next;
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
        const load=()=>{this.el.galleryOverlay.hidden=true;this.loadShared(p.id);history.replaceState(null,'','?p='+p.id)};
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
      const msg=e.status===503?'<div class="gal-empty">云存储不可用<br>需升级套餐启用云端画廊</div>':'<div class="gal-empty">加载失败</div>';
      this.el.galleryGrid.innerHTML=msg;
      this.el.galleryMore.hidden=true;
    },

    async deleteFromGallery(id,card){
      if(!confirm('确定删除这张图纸？此操作不可恢复。'))return;
      try{
        await window.Cloud.remove(id);
        card.remove();
        if(!this.el.galleryGrid.children.length)this.el.galleryGrid.innerHTML='<div class="gal-empty">还没有保存的图纸</div>';
        this.toast('已删除');
      }catch(e){
        this.toast(e.status===503?'云存储不可用':'删除失败：'+(e.message||''));
      }
    },

    // ---- settings persistence ----
    // ---- local persistence (IndexedDB) ----
    async saveLocal(){
      if(!this.state.result){this.toast('请先生成图纸');return}
      const C=window.Cloud;
      // v3 snapshots carry their own dims (undo across size changes is safe)
      const snap=(stack)=>(stack||[]).map(s=>({w:s.gridW,h:s.gridH,d:C.encode(s.data)}));
      const obj={
        v:3, gridW:this.state.gridW, gridH:this.state.gridH, mode:this.state.mode, tier:this.state.tier,
        brand:this.state.brand, nospec:this.state.nospec, maxColors:this.state.maxColors,
        name:this.state.srcName||'未命名图纸',
        data:C.encode(this.state.result),
        undo:snap(this.undoStack), redo:snap(this.redoStack),
        ts:Date.now()
      };
      try{await window.LocalDB.set(obj);this.toast('已保存到本地（关闭后可恢复）')}
      catch(e){this.toast('本地保存失败')}
    },
    async restoreLocal(){
      let obj;
      try{obj=await window.LocalDB.get()}catch(e){this.toast('读取本地存档失败');return}
      if(!obj){this.toast('没有本地存档');return}
      const C=window.Cloud;
      // ensure the palette (brand + nospec + tier) matches the saved pattern BEFORE decoding indices
      if(obj.brand&&obj.brand!==this.state.brand){this.selectBrand(obj.brand)}
      if(typeof obj.nospec==='boolean'&&obj.nospec!==this.state.nospec){
        this.state.nospec=obj.nospec;this.updateSpecToggle();this.applyPalette();this.buildTiers();
      }
      if(typeof obj.maxColors==='number'&&obj.maxColors!==this.state.maxColors){
        this.state.maxColors=obj.maxColors;this.buildMaxColors();
      }
      if(obj.tier && obj.tier!==this.state.tier){this.selectTier(obj.tier)}
      const indices=C.decode(obj.data,obj.gridW*obj.gridH);
      // restore undo/redo stacks; v3 snapshots carry their own dims, legacy
      // v2 snapshots were plain base64 at the pattern's own dims
      const decSnap=(s)=>typeof s==='string'
        ?{data:C.decode(s,obj.gridW*obj.gridH),gridW:obj.gridW,gridH:obj.gridH}
        :{data:C.decode(s.d,s.w*s.h),gridW:s.w,gridH:s.h};
      this.restoreState(indices,{gridW:obj.gridW,gridH:obj.gridH,mode:obj.mode,name:obj.name||'未命名图纸',
        undo:(obj.undo||[]).map(decSnap),redo:(obj.redo||[]).map(decSnap)});
      this.el.esRestore.hidden=true;
      this.toast('已恢复上次图纸');
    },
    async checkLocalSaved(){
      if(!window.LocalDB.available())return;
      let obj;try{obj=await window.LocalDB.get()}catch(e){return}
      if(obj&&obj.gridW){this.el.esRestore.hidden=false}
    },

  });
  App.bindCloud=function(){
      // cloud
      this.el.saveCloudBtn.addEventListener('click',()=>this.openSaveModal());
      this.el.saveLocalBtn.addEventListener('click',()=>this.saveLocal());
      this.el.esRestore.addEventListener('click',()=>this.restoreLocal());
      this.el.galleryBtn.addEventListener('click',()=>this.openGallery());
      this.el.galleryMore.addEventListener('click',()=>this._loadGalleryMore());
      this.el.saveModalClose.addEventListener('click',()=>this.closeSaveModal());
      this.el.saveCancel.addEventListener('click',()=>this.closeSaveModal());
      this.el.saveConfirm.addEventListener('click',()=>this.doSave());
      this.el.copyLinkBtn.addEventListener('click',()=>this.copyShareLink());
      this.el.galleryClose.addEventListener('click',()=>this.el.galleryOverlay.hidden=true);
      this.el.galleryOverlay.addEventListener('click',e=>{if(e.target===this.el.galleryOverlay)this.el.galleryOverlay.hidden=true});
      this.el.saveModal.addEventListener('click',e=>{if(e.target===this.el.saveModal)this.closeSaveModal()});
  };
})();
