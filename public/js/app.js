/* Beadify · main app controller */
'use strict';
(function(){
  const $=id=>document.getElementById(id);
  const STORE_KEY='beadify:settings:v3';
  // mode labels (also used by the loader message and the export legend)
  const MODE_NAMES={perfect:'完美复现',medium:'中等质量',basic:'基础呈现'};

  const App={
    state:{src:null,srcName:'',srcDims:'',mode:'perfect',beadSize:48,pinnedColor:null,tier:96,brand:'mard',conv:'',nospec:true,maxColors:0,useStock:false,stockStrict:false,stockStep:1,stockOnlyUnentered:false,asmGrid:true,asmSort:'order',asmFocus:false,beginner:false},
    el:{},renderer:null,worker:null,jobId:0,_loadSeq:0,
    // live palette accessor — always reflects current brand + tier (a stale const broke tier switches >96)
    pal(){return window.BEAD_PALETTE},
    brand(){return window.BRANDS.byId(this.state.brand)},

    init(){
      this.el={
        beginnerToggle:$('beginnerToggle'),shell:$('shell'),
        dropzone:$('dropzone'),fileInput:$('fileInput'),
        imgPreview:$('imgPreview'),imgThumb:$('imgThumb'),imgName:$('imgName'),imgDims:$('imgDims'),imgRemove:$('imgRemove'),
        modeGrid:$('modeGrid'),
        brandGrid:$('brandGrid'),
        tierGrid:$('tierGrid'),tierLabel:$('tierLabel'),
        specToggleRow:$('specToggleRow'),toggleNospec:$('toggleNospec'),specHint:$('specHint'),
        maxColorsGrid:$('maxColorsGrid'),maxColorsLabel:$('maxColorsLabel'),
        stockToggleRow:$('stockToggleRow'),toggleUseStock:$('toggleUseStock'),stockHint:$('stockHint'),stockOpenBtn:$('stockOpenBtn'),
        stockOverlay:$('stockOverlay'),stockClose:$('stockClose'),stockGrid:$('stockGrid'),stockFilter:$('stockFilter'),
        stockBrandName:$('stockBrandName'),stockSummary:$('stockSummary'),stockDone:$('stockDone'),stockStrictBtn:$('stockStrictBtn'),
        stockOnlyUnentered:$('stockOnlyUnentered'),stockStep:$('stockStep'),
        stockImportBtn:$('stockImportBtn'),stockExportBtn:$('stockExportBtn'),stockImportOverlay:$('stockImportOverlay'),stockImportClose:$('stockImportClose'),
        stockImportText:$('stockImportText'),stockImportBrand:$('stockImportBrand'),stockImportResult:$('stockImportResult'),
        stockImportCancel:$('stockImportCancel'),stockImportApply:$('stockImportApply'),
        stockProfileSel:$('stockProfileSel'),stockProfileSave:$('stockProfileSave'),stockProfileDel:$('stockProfileDel'),
        shoppingBtn:$('shoppingBtn'),shoppingOverlay:$('shoppingOverlay'),shoppingClose:$('shoppingClose'),
        shoppingBrand:$('shoppingBrand'),shoppingExport:$('shoppingExport'),shoppingSummary:$('shoppingSummary'),shoppingTable:$('shoppingTable'),
        beadSize:$('beadSize'),beadSizeLabel:$('beadSizeLabel'),beadPresets:$('beadPresets'),sizeHint:$('sizeHint'),
        cellSize:$('cellSize'),cellSizeLabel:$('cellSizeLabel'),
        toggleGrid:$('toggleGrid'),toggleRuler:$('toggleRuler'),toggleBoard:$('toggleBoard'),
        generateBtn:$('generateBtn'),        exportPngBtn:$('exportPngBtn'),exportCsvBtn:$('exportCsvBtn'),printBtn:$('printBtn'),
        canvas:$('beadCanvas'),canvasWrap:$('canvasWrap'),canvasScroll:$('canvasScroll'),canvasStage:$('canvasStage'),
        emptyState:$('emptyState'),esUpload:$('esUpload'),
        gridPill:$('gridPill'),colorPill:$('colorPill'),beadPill:$('beadPill'),boardPill:$('boardPill'),
        paletteList:$('paletteList'),statColors:$('statColors'),statBeads:$('statBeads'),
        simplifyBox:$('simplifyBox'),
        convSelect:$('convSelect'),convTableBtn:$('convTableBtn'),
        compareOverlay:$('compareOverlay'),compareClose:$('compareClose'),compareWrap:$('compareWrap'),compareTabs:$('compareTabs'),
        compareBrand:$('compareBrand'),compareFilter:$('compareFilter'),compareExport:$('compareExport'),
        loader:$('loader'),loaderText:$('loaderText'),loaderBar:$('loaderBar'),
        toast:$('toast'),hoverTip:$('hoverTip'),htSwatch:$('htSwatch'),htName:$('htName'),htCode:$('htCode'),htConv:$('htConv'),
        zoomIn:$('zoomIn'),zoomOut:$('zoomOut'),zoomFit:$('zoomFit'),zoomDisplay:$('zoomDisplay'),
        saveCloudBtn:$('saveCloudBtn'),saveLocalBtn:$('saveLocalBtn'),galleryBtn:$('galleryBtn'),
        saveModal:$('saveModal'),saveModalClose:$('saveModalClose'),saveName:$('saveName'),
        savePreviewMeta:$('savePreviewMeta'),saveCancel:$('saveCancel'),saveConfirm:$('saveConfirm'),
        saveResult:$('saveResult'),shareLink:$('shareLink'),copyLinkBtn:$('copyLinkBtn'),
        galleryOverlay:$('galleryOverlay'),galleryClose:$('galleryClose'),galleryGrid:$('galleryGrid'),galleryMore:$('galleryMore'),
        esRestore:$('esRestore'),
        replaceOverlay:$('replaceOverlay'),replaceClose:$('replaceClose'),replaceFrom:$('replaceFrom'),colorPicker:$('colorPicker'),
        undoBtn:$('undoBtn'),
        cropOverlay:$('cropOverlay'),cropClose:$('cropClose'),cropCanvas:$('cropCanvas'),cropStage:$('cropStage'),
        cropRotL:$('cropRotL'),cropRotR:$('cropRotR'),cropSquare:$('cropSquare'),cropInfo:$('cropInfo'),cropSkip:$('cropSkip'),cropApply:$('cropApply'),
        assemblyBtn:$('assemblyBtn'),assemblyOverlay:$('assemblyOverlay'),assemblyPanel:$('assemblyPanel'),asmClose:$('asmClose'),asmStage:$('asmStage'),asmCanvas:$('asmCanvas'),
        asmBoardLabel:$('asmBoardLabel'),asmRowLabel:$('asmRowLabel'),asmShowGrid:$('asmShowGrid'),asmReset:$('asmReset'),
        asmSortBtn:$('asmSortBtn'),asmFocusBtn:$('asmFocusBtn'),
        asmColors:$('asmColors'),asmPrev:$('asmPrev'),asmNext:$('asmNext'),asmPrevBoard:$('asmPrevBoard'),asmNextBoard:$('asmNextBoard'),
        asmProgressFill:$('asmProgressFill'),asmHint:$('asmHint'),
      };
      this.renderer=new window.BeadRenderer(this.el.canvas,this.el.canvasWrap);
      this.renderer.attachScroll(this.el.canvasScroll);
      this.renderer.bindHover();
      this.renderer.onHover=info=>this.onHover(info);
      if(typeof ResizeObserver!=='undefined'&&this.el.asmStage){
        new ResizeObserver(()=>{if(!this.el.assemblyOverlay.hidden)this.renderAssembly()}).observe(this.el.asmStage);
      }
      this.loadSettings();
      this.loadStockData();
      this.applySettings();
      this.applyBeginner();
      this.buildBrands();
      this.buildTiers();
      this.buildMaxColors();
      this.updateStockHint();
      this.updateConvOptions();
      this.initWorker();
      this.bind();
      this.updateLabels();
      // load a shared pattern from ?p=ID if present
      const sid=window.Cloud.sharedId();
      if(sid)this.loadShared(sid);
      else this.checkLocalSaved();
    },

    // ---- cloud ----
    saveSettings(){
      const s={mode:this.state.mode,beadSize:this.state.beadSize,cellSize:+this.el.cellSize.value,tier:this.state.tier,
        brand:this.state.brand,conv:this.state.conv,nospec:this.state.nospec,maxColors:this.state.maxColors,useStock:this.state.useStock,
        stockStrict:this.state.stockStrict,stockStep:this.state.stockStep,stockOnlyUnentered:this.state.stockOnlyUnentered,
        asmGrid:this.state.asmGrid,asmSort:this.state.asmSort,asmFocus:this.state.asmFocus,
        beginner:this.state.beginner,
        showGrid:this.el.toggleGrid.classList.contains('on'),
        showRuler:this.el.toggleRuler.classList.contains('on'),
        showBoard:this.el.toggleBoard.classList.contains('on')};
      try{localStorage.setItem(STORE_KEY,JSON.stringify(s))}catch(e){}
    },
    loadSettings(){
      let s={};try{s=JSON.parse(localStorage.getItem(STORE_KEY)||'{}')}catch(e){}
      if(!Object.keys(s).length){try{s=JSON.parse(localStorage.getItem('beadify:settings:v2')||'{}')}catch(e){}}
      if(s.mode)this.state.mode=s.mode;
      if(s.beadSize)this.state.beadSize=s.beadSize;
      if(s.tier)this.state.tier=s.tier;
      if(s.brand&&window.BRANDS&&window.BRANDS.byId(s.brand))this.state.brand=s.brand;
      if(typeof s.conv==='string')this.state.conv=s.conv;
      if(typeof s.nospec==='boolean')this.state.nospec=s.nospec;
      if(typeof s.maxColors==='number'&&s.maxColors>=0)this.state.maxColors=s.maxColors;
      if(typeof s.useStock==='boolean')this.state.useStock=s.useStock;
      if(typeof s.stockStrict==='boolean')this.state.stockStrict=s.stockStrict;
      if(typeof s.stockStep==='number'&&[1,10,50].includes(s.stockStep))this.state.stockStep=s.stockStep;
      if(typeof s.stockOnlyUnentered==='boolean')this.state.stockOnlyUnentered=s.stockOnlyUnentered;
      if(typeof s.asmGrid==='boolean')this.state.asmGrid=s.asmGrid;
      if(s.asmSort==='order'||s.asmSort==='count')this.state.asmSort=s.asmSort;
      if(typeof s.asmFocus==='boolean')this.state.asmFocus=s.asmFocus;
      if(typeof s.beginner==='boolean')this.state.beginner=s.beginner;
      this._saved=s;
    },
    applySettings(){
      const s=this._saved||{};
      this.el.beadSize.value=this.state.beadSize;
      if(s.cellSize)this.el.cellSize.value=s.cellSize;
      this.el.modeGrid.querySelectorAll('.mode-card').forEach(c=>c.classList.toggle('active',c.dataset.mode===this.state.mode));
      // apply brand + tier to palette BEFORE first generate
      this.applyPalette();
      if(window.ColorScience)window.ColorScience.rebuild();
      this.updateSpecToggle();
      this.setSwitch('toggleGrid',s.showGrid!==false);
      this.setSwitch('toggleRuler',s.showRuler===true);
      this.setSwitch('toggleBoard',s.showBoard!==false);
      this.updatePresetActive();
    },
    // rebuild the active palette from brand + tier, then sync color science + worker LUT
    applyPalette(){
      const b=this.brand();
      const tiers=b.tiers(this.state.nospec);
      // snap tier to a value the brand supports
      if(!tiers.includes(this.state.tier))this.state.tier=tiers[tiers.length-1];
      window.BEAD_PALETTE=b.buildPalette(this.state.tier,this.state.nospec);
      if(window.ColorScience)window.ColorScience.rebuild();
      if(this.worker){try{this.worker.postMessage({type:'init',palette:window.BEAD_PALETTE})}catch(e){}}
    },

    // ---- worker ----
    initWorker(){
      try{
        this.worker=new Worker('js/worker.js?v21');
        // If the worker script fails to load/parse, fall back to sync processing
        // so the app never hangs on a broken worker.
        this.worker.onerror=()=>{
          this._fallbackToSync(this._pendingJob,'Worker 加载失败，改用同步处理');
        };
        this.worker.onmessage=e=>{
          const m=e.data;
          if(m.type==='ready')return;
          if(m.type==='progress'&&m.jobId===this.jobId){this.el.loaderText.textContent=`正在生成… ${Math.round(m.p*100)}%`;this.el.loaderBar.style.width=Math.round(m.p*100)+'%';return}
          if(m.type==='done'&&m.jobId===this.jobId){this._pendingJob=null;this.onProcessDone(m)}
          else if(m.type==='error'&&(!m.jobId||m.jobId===this.jobId)){clearTimeout(this._genTimer);this._pendingJob=null;this.hideLoader();this.toast('处理出错: '+m.message)}
        };
        this.worker.postMessage({type:'init',palette:this.pal()});
      }catch(e){
        console.warn('Worker init failed, will fallback',e);
        this.worker=null;
      }
    },

    // ---- events ----
    bind(){
      // beginner mode
      this.el.beginnerToggle.addEventListener('click',()=>this.toggleBeginner());
      // file
      this.el.dropzone.addEventListener('click',()=>this.el.fileInput.click());
      this.el.dropzone.addEventListener('keydown',e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();this.el.fileInput.click()}});
      this.el.esUpload.addEventListener('click',()=>this.el.fileInput.click());
      this.el.fileInput.addEventListener('change',e=>{if(e.target.files[0])this.loadFile(e.target.files[0])});
      this.el.imgRemove.addEventListener('click',()=>this.clearImage());
      ['dragenter','dragover'].forEach(ev=>this.el.dropzone.addEventListener(ev,e=>{e.preventDefault();this.el.dropzone.classList.add('dragover')}));
      ['dragleave','drop'].forEach(ev=>this.el.dropzone.addEventListener(ev,e=>{e.preventDefault();this.el.dropzone.classList.remove('dragover')}));
      this.el.dropzone.addEventListener('drop',e=>{const f=e.dataTransfer.files[0];if(f)this.loadFile(f)});
      // keyboard file paste
      window.addEventListener('paste',e=>{const items=e.clipboardData?.items;if(!items)return;for(const it of items)if(it.type.startsWith('image/')){this.loadFile(it.getAsFile());break}});
      // also allow drop anywhere on canvas
      const cs=this.el.canvasScroll;
      ['dragenter','dragover'].forEach(ev=>cs.addEventListener(ev,e=>e.preventDefault()));
      cs.addEventListener('drop',e=>{e.preventDefault();const f=e.dataTransfer.files[0];if(f)this.loadFile(f)});

      // mode
      this.el.modeGrid.addEventListener('click',e=>{const c=e.target.closest('.mode-card');if(!c)return;this.selectMode(c.dataset.mode)});
      this.el.modeGrid.addEventListener('keydown',e=>{const c=e.target.closest('.mode-card');if(!c)return;if(e.key==='Enter'||e.key===' '){e.preventDefault();this.selectMode(c.dataset.mode)}});
      // brand selector
      this.el.brandGrid.addEventListener('click',e=>{const c=e.target.closest('.brand-card');if(c)this.selectBrand(c.dataset.brand)});
      this.el.brandGrid.addEventListener('keydown',e=>{const c=e.target.closest('.brand-card');if(!c)return;if(e.key==='Enter'||e.key===' '){e.preventDefault();this.selectBrand(c.dataset.brand)}});
      // tier
      this.el.tierGrid.addEventListener('click',e=>{const b=e.target.closest('.tier-btn');if(b)this.selectTier(+b.dataset.tier)});
      // special-material exclusion toggle
      this.el.specToggleRow.addEventListener('click',()=>this.toggleNospec());
      this.el.specToggleRow.addEventListener('keydown',e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();this.toggleNospec()}});
      // color-count limiting
      this.el.maxColorsGrid.addEventListener('click',e=>{const b=e.target.closest('.tier-btn');if(b)this.selectMaxColors(+b.dataset.mc)});

      // bead size slider (live label, debounced regen)
      let sizeTimer;
      this.el.beadSize.addEventListener('input',()=>{this.state.beadSize=+this.el.beadSize.value;this.updateLabels();this.updatePresetActive();clearTimeout(sizeTimer);sizeTimer=setTimeout(()=>{this.computeSizeHint();if(this.state.src)this.generate()},400)});
      this.el.beadSize.addEventListener('change',()=>{clearTimeout(sizeTimer);this.computeSizeHint();if(this.state.src)this.generate();else this.saveSettings()});
      // presets
      this.el.beadPresets.addEventListener('click',e=>{const b=e.target.closest('button');if(!b)return;this.state.beadSize=+b.dataset.val;this.el.beadSize.value=this.state.beadSize;this.updateLabels();this.updatePresetActive();this.saveSettings();this.computeSizeHint();if(this.state.src)this.generate()});

      // cell size
      this.el.cellSize.addEventListener('input',()=>{const v=+this.el.cellSize.value;this.el.cellSizeLabel.textContent=v+' px';this.renderer.setCellSize(v);this.updateZoomLabel();this.saveSettings()});

      // toggles
      const bindToggle=(elKey,fn)=>{
        const row=this.el[elKey].closest('.toggle-row');
        const syncAria=()=>row.setAttribute('aria-pressed',this.el[elKey].classList.contains('on')?'true':'false');
        syncAria();
        row.addEventListener('click',()=>{this.el[elKey].classList.toggle('on');fn(this.el[elKey].classList.contains('on'));syncAria();this.saveSettings()});
        row.addEventListener('keydown',e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();row.click()}});
      };
      bindToggle('toggleGrid',b=>this.renderer.setGrid(b));
      bindToggle('toggleRuler',b=>this.renderer.setRuler(b));
      bindToggle('toggleBoard',b=>{this.renderer.setBoard(b);this.updatePills()});

      // buttons
      this.el.generateBtn.addEventListener('click',()=>this.generate());
      // zoom
      this.el.zoomIn.addEventListener('click',()=>{this.renderer.setZoom(this.renderer.zoom*1.2);this.updateZoomLabel()});
      this.el.zoomOut.addEventListener('click',()=>{this.renderer.setZoom(this.renderer.zoom/1.2);this.updateZoomLabel()});
      this.el.zoomFit.addEventListener('click',()=>this.fitZoom());

            // canvas pan + wheel zoom (hover bound in init)
      this.bindCanvasInteraction();

      // keyboard shortcuts
      window.addEventListener('keydown',e=>this.onKey(e));
      // feature modules (mixed in from app-*.js)
      this.bindStock?.();
      this.bindShopping?.();
      this.bindExport?.();
      this.bindCloud?.();
      this.bindEditor?.();
      this.bindAssembly?.();
    },
    bindCanvasInteraction(){
      const wrap=this.el.canvasWrap;
      // Multi-pointer: 1 finger = pan, 2 fingers = pinch-zoom + pan
      const pointers=new Map();
      let lastDist=0,lastMidX=0,lastMidY=0;
      wrap.addEventListener('pointerdown',e=>{
        if(e.button!==0&&e.pointerType==='mouse')return;
        pointers.set(e.pointerId,{x:e.clientX,y:e.clientY});
        wrap.setPointerCapture?.(e.pointerId);
        if(pointers.size===1)wrap.classList.add('grabbing');
        if(pointers.size===2){lastDist=pinchDist(pointers);const m=mid(pointers);lastMidX=m.x;lastMidY=m.y}
      });
      wrap.addEventListener('pointermove',e=>{
        if(!pointers.has(e.pointerId))return;
        pointers.set(e.pointerId,{x:e.clientX,y:e.clientY});
        if(pointers.size>=2){
          const dist=pinchDist(pointers),m=mid(pointers);
          if(lastDist>0){
            const r=this.renderer;if(r.data){
              const factor=dist/lastDist;const nz=Math.max(.15,Math.min(8,r.zoom*factor));
              const rect=wrap.getBoundingClientRect();const ruler=r.showRuler?22:0;
              const csx=m.x-rect.left,csy=m.y-rect.top;
              const cellz=r.cellPx();const offX=ruler-r.panX,offY=ruler-r.panY;
              const fx=(csx-offX)/cellz,fy=(csy-offY)/cellz;
              r.zoom=nz;const nc=r.cellPx();
              r.panX=ruler+fx*nc-csx;r.panY=ruler+fy*nc-csy;r._clampPan();r.scheduleRender();this.updateZoomLabel();
            }
          }
          const dx=m.x-lastMidX,dy=m.y-lastMidY;lastMidX=m.x;lastMidY=m.y;
          this.renderer.panBy(dx,dy);lastDist=dist;return;
        }
        if(pointers.size===1){
          const p=pointers.get(e.pointerId);const dx=e.clientX-p.x,dy=e.clientY-p.y;
          p.x=e.clientX;p.y=e.clientY;this.renderer.panBy(dx,dy);
        }
      });
      const endPtr=e=>{pointers.delete(e.pointerId);if(pointers.size<2)lastDist=0;if(pointers.size===0)wrap.classList.remove('grabbing')};
      wrap.addEventListener('pointerup',endPtr);wrap.addEventListener('pointercancel',endPtr);window.addEventListener('pointerup',endPtr);
      function pinchDist(pm){const v=[...pm.values()];return Math.hypot(v[0].x-v[1].x,v[0].y-v[1].y)}
      function mid(pm){const v=[...pm.values()];return{x:(v[0].x+v[1].x)/2,y:(v[0].y+v[1].y)/2}}
      // hover tip follows cursor
      wrap.addEventListener('mousemove',e=>{
        if(this.el.hoverTip.hidden)return;
        const r=wrap.getBoundingClientRect();
        this.el.hoverTip.style.left=Math.min(e.clientX-r.left+14, r.width-160)+'px';
        this.el.hoverTip.style.top=Math.max(4,e.clientY-r.top-34)+'px';
      });
      // wheel zoom centered on cursor
      wrap.addEventListener('wheel',e=>{
        e.preventDefault();if(!this.renderer.data)return;
        const r=this.renderer;const oldZoom=r.zoom;
        const factor=e.deltaY<0?1.1:1/1.1;const newZoom=Math.max(.15,Math.min(8,oldZoom*factor));
        if(newZoom===oldZoom)return;
        // keep cursor-pointed bead fixed: compute bead under cursor before & after
        const rect=wrap.getBoundingClientRect();
        const ruler=r.showRuler?22:0;const cellz=r.cellPx();
        const csx=e.clientX-rect.left,csy=e.clientY-rect.top;
        const offX=ruler-r.panX,offY=ruler-r.panY;
        const bxFrac=(csx-offX)/cellz,byFrac=(csy-offY)/cellz;
        r.setZoom(newZoom);
        const newCellz=r.cellPx();
        // keep same fractional bead under cursor: csx = ruler - panX + bxFrac*newCellz
        r.panX=ruler+bxFrac*newCellz-csx;
        r.panY=ruler+byFrac*newCellz-csy;
        r._clampPan();r.scheduleRender();
        this.updateZoomLabel();
      },{passive:false});
    },

    onKey(e){
      // undo/redo (works even when a button is focused)
      if((e.ctrlKey||e.metaKey)&&!e.altKey){
        const k=e.key.toLowerCase();
        if(k==='z'){e.preventDefault();if(e.shiftKey)this.redo();else this.undo();return}
        if(k==='y'){e.preventDefault();this.redo();return}
      }
      if(e.key==='Escape'){
        if(!this.el.saveModal.hidden){this.closeSaveModal();return}
        if(!this.el.galleryOverlay.hidden){this.el.galleryOverlay.hidden=true;return}
        if(!this.el.compareOverlay.hidden){this.el.compareOverlay.hidden=true;return}
        if(!this.el.stockImportOverlay.hidden){this.closeStockImport();return}
        if(!this.el.stockOverlay.hidden){this.el.stockOverlay.hidden=true;this.updateStockHint();return}
        if(!this.el.shoppingOverlay.hidden){this.el.shoppingOverlay.hidden=true;return}
        if(!this.el.replaceOverlay.hidden){this.el.replaceOverlay.hidden=true;return}
        if(!this.el.cropOverlay.hidden){this.el.cropOverlay.hidden=true;return}
        if(!this.el.assemblyOverlay.hidden){this.closeAssembly();return}
      }
      // guided assembly captures navigation while open
      if(!this.el.assemblyOverlay.hidden){
        if(e.key==='ArrowDown'||e.key==='ArrowRight'||e.key===' '||e.key==='Enter'){e.preventDefault();this.asmNext();return}
        if(e.key==='ArrowUp'||e.key==='ArrowLeft'){e.preventDefault();this.asmPrev();return}
        if(e.key==='PageDown'){e.preventDefault();this.asmNextBoard();return}
        if(e.key==='PageUp'){e.preventDefault();this.asmPrevBoard();return}
        return; // ignore other keys while assembling
      }
      if(e.target.matches('input,textarea,select'))return;
      const k=e.key.toLowerCase();
      if(k==='g'){this.el.toggleGrid.click()}
      else if(k==='r'){this.el.toggleRuler.click()}
      else if(k==='b'){this.el.toggleBoard.click()}
      else if(e.key==='+'||e.key==='='){this.el.zoomIn.click()}
      else if(e.key==='-'){this.el.zoomOut.click()}
      else if(e.key==='0'){this.fitZoom()}
      else if(e.key==='ArrowLeft'){e.preventDefault();this.renderer.panBy(-60,0)}
      else if(e.key==='ArrowRight'){e.preventDefault();this.renderer.panBy(60,0)}
      else if(e.key==='ArrowUp'){e.preventDefault();this.renderer.panBy(0,-60)}
      else if(e.key==='ArrowDown'){e.preventDefault();this.renderer.panBy(0,60)}
      else if(e.key===' '){if(e.target.closest('button,[role=button]'))return;e.preventDefault();if(this.state.src)this.generate()}
    },

    // ---- helpers ----
    esc(s){return String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))},
    setSwitch(id,on){this.el[id].classList.toggle('on',on)},
    // beginner mode: collapse advanced panels, keep upload -> size -> generate -> export
    toggleBeginner(){
      this.state.beginner=!this.state.beginner;
      this.saveSettings();
      this.applyBeginner();
      this.toast(this.state.beginner?'新手模式：已隐藏高级选项':'已恢复完整选项');
    },
    applyBeginner(){
      const on=this.state.beginner;
      this.el.shell.classList.toggle('beginner-mode',on);
      this.el.beginnerToggle.classList.toggle('on',on);
      this.el.beginnerToggle.setAttribute('aria-checked',on?'true':'false');
    },
    updateLabels(){this.el.beadSizeLabel.textContent=this.state.beadSize+' 列';this.el.cellSizeLabel.textContent=this.el.cellSize.value+' px'},
    updateZoomLabel(){this.el.zoomDisplay.textContent=this.renderer.zoomLabel},
    updatePresetActive(){const v=this.state.beadSize;this.el.beadPresets.querySelectorAll('button').forEach(b=>b.classList.toggle('active',+b.dataset.val===v))},
    toast(msg,action){
      const t=this.el.toast;
      t.textContent=msg;
      if(action){
        const b=document.createElement('button');
        b.className='toast-action';
        b.textContent=action.label;
        b.onclick=()=>{t.classList.remove('show');action.fn()};
        t.appendChild(b);
      }
      t.classList.add('show');
      clearTimeout(this._tt);
      this._tt=setTimeout(()=>t.classList.remove('show'),action?5200:2400);
    },
    showLoader(t){this.el.loaderText.textContent=t||'处理中…';this.el.loaderBar.style.width='0%';this.el.loader.classList.add('show')},
    hideLoader(){this.el.loader.classList.remove('show')},

    selectMode(m){this.state.mode=m;this.el.modeGrid.querySelectorAll('.mode-card').forEach(c=>c.classList.toggle('active',c.dataset.mode===m));this.saveSettings();if(this.state.src)this.generate()},

    // ---- brand selector ----
    buildBrands(){
      const g=this.el.brandGrid;g.innerHTML='';
      window.BRANDS.LIST.forEach(b=>{
        const c=document.createElement('div');
        c.className='brand-card'+(b.id===this.state.brand?' active':'');
        c.dataset.brand=b.id;c.tabIndex=0;c.setAttribute('role','button');
        c.innerHTML=`<div class="bc-name">${b.name}</div><div class="bc-sub">${b.sub}</div>`;
        c.title=b.name+' '+b.sub+(b.compat?'（色号与 MARD 通用，对照为同号映射）':'');
        g.appendChild(c);
      });
    },
    selectBrand(id){
      if(!window.BRANDS.byId(id)||id===this.state.brand)return;
      this.state.brand=id;
      this.el.brandGrid.querySelectorAll('.brand-card').forEach(c=>c.classList.toggle('active',c.dataset.brand===id));
      this.applyPalette();          // snaps tier to the brand's supported tiers
      this.buildTiers();
      this.updateSpecToggle();
      this.updateStockHint();
      this.updateConvOptions();
      this.saveSettings();
      if(this.state.src)this.generate();
      else this.updatePalette();
      this.toast('已切换品牌色卡：'+this.brand().name+' '+this.state.tier+' 色');
    },
    // palette panel: populate the conversion-target dropdown (all brands except the active one)
    updateConvOptions(){
      const sel=this.el.convSelect;if(!sel)return;
      const prev=this.state.conv;
      sel.innerHTML='';
      const none=document.createElement('option');none.value='';none.textContent='色号对照：不显示';sel.appendChild(none);
      window.BRANDS.LIST.forEach(b=>{
        if(b.id===this.state.brand)return;
        const o=document.createElement('option');o.value=b.id;o.textContent='对照 → '+b.name;sel.appendChild(o);
      });
      // keep previous choice if it's still a different brand
      this.state.conv=(prev&&prev!==this.state.brand&&window.BRANDS.byId(prev))?prev:'';
      sel.value=this.state.conv;
    },

    // ---- tiers (per active brand) ----
    buildTiers(){
      const g=this.el.tierGrid;g.innerHTML='';
      const b=this.brand();
      b.tiers(this.state.nospec).forEach(t=>{
        const btn=document.createElement('button');btn.className='tier-btn'+(t===this.state.tier?' active':'');btn.textContent=t;btn.dataset.tier=t;
        g.appendChild(btn);
      });
      this.el.tierLabel.textContent=this.state.tier+' 色';
    },
    selectTier(t){
      if(t===this.state.tier)return;
      this.state.tier=t;
      this.el.tierGrid.querySelectorAll('.tier-btn').forEach(b=>b.classList.toggle('active',+b.dataset.tier===t));
      this.el.tierLabel.textContent=t+' 色';
      // switch active palette + rebuild color science + re-init worker LUT
      this.applyPalette();
      this.saveSettings();
      if(this.state.src)this.generate();
      else this.updatePalette();
    },

    // ---- special-material exclusion (夜光/珍珠/闪 etc.) ----
    updateSpecToggle(){
      const b=this.brand();
      const avail=b.hasSpecial;
      this.el.specToggleRow.classList.toggle('disabled',!avail);
      this.el.toggleNospec.classList.toggle('on',this.state.nospec&&avail);
      this.el.specToggleRow.setAttribute('aria-pressed',(this.state.nospec&&avail)?'true':'false');
      this.el.specHint.textContent=avail
        ?(this.state.nospec?'夜光/珍珠/闪色系不参与配色':'特殊材质色参与配色（'+(b.full-b.fullClean)+' 色）')
        :'当前品牌无特殊材质色';
    },
    toggleNospec(){
      const b=this.brand();
      if(!b.hasSpecial)return;
      this.state.nospec=!this.state.nospec;
      this.updateSpecToggle();
      this.applyPalette();
      this.buildTiers();
      this.saveSettings();
      if(this.state.src)this.generate();
      else this.updatePalette();
      this.toast(this.state.nospec?'已排除特殊材质色':'已纳入特殊材质色');
    },

    // ---- color-count limiting ----
    buildMaxColors(){
      const g=this.el.maxColorsGrid;g.innerHTML='';
      [0,12,18,24,36,48,72].forEach(v=>{
        const b=document.createElement('button');
        b.className='tier-btn'+(v===this.state.maxColors?' active':'');
        b.textContent=v===0?'不限':v;
        b.dataset.mc=v;
        g.appendChild(b);
      });
      this.el.maxColorsLabel.textContent=this.state.maxColors===0?'不限':this.state.maxColors+' 色';
    },
    selectMaxColors(v){
      if(v===this.state.maxColors)return;
      this.state.maxColors=v;
      this.buildMaxColors();
      this.saveSettings();
      if(this.state.src)this.generate();
      this.toast(v===0?'已取消限色数':'限色数：将为图像智能挑选 ≤'+v+' 种豆色');
    },

    // ---- bead stock matching (use what you actually own) ----
    loadFile(file){
      if(!file.type.startsWith('image/')){this.toast('请选择图片文件');return}
      if(file.size>50*1024*1024){this.toast('图片过大（>50MB），请压缩后上传');return}
      this.showLoader('正在加载图片…');
      const seq=++this._loadSeq;
      const url=URL.createObjectURL(file);
      const img=new Image();
      img.onload=()=>{
        URL.revokeObjectURL(url); // cleanup regardless of staleness
        if(seq!==this._loadSeq)return; // stale read — a newer file was chosen meanwhile
        // guard against extremely large source images
        const MAX=4096;
        let sw=img.naturalWidth,sh=img.naturalHeight;
        if(sw>MAX||sh>MAX){const s=MAX/Math.max(sw,sh);sw=Math.round(sw*s);sh=Math.round(sh*s)}
        const c=document.createElement('canvas');c.width=sw;c.height=sh;
        c.getContext('2d').drawImage(img,0,0,sw,sh);
        URL.revokeObjectURL(url); // cleanup
        this.state.src=c;this.state.srcName=file.name;this.state.srcDims=sw+'×'+sh;
        this._simpDismissed=null; // new image -> resurface simplification suggestions
        this.computeSizeHint();
        this.el.imgPreview.hidden=false;
        this.el.imgThumb.src=c.toDataURL('image/png');
        this.el.imgName.textContent=file.name;
        this.el.imgDims.textContent=sw+' × '+sh+' px';
        this.el.generateBtn.disabled=false;
        this.hideLoader();
        this.openCrop();
      };
      img.onerror=()=>{URL.revokeObjectURL(url);if(seq!==this._loadSeq)return;this.hideLoader();this.toast('图片加载失败')};
      img.src=url;
    },

    // ---- crop/rotate editor ----
    clearImage(){
      this.state.src=null;this.state.srcName='';this.el.imgPreview.hidden=true;
      this.el.generateBtn.disabled=true;this.el.exportPngBtn.disabled=true;this.el.exportCsvBtn.disabled=true;this.el.saveCloudBtn.disabled=true;this.el.printBtn.disabled=true;this.el.saveLocalBtn.disabled=true;this.el.assemblyBtn.disabled=true;
      this.invalidateCounts();
      this.renderer.data=null;this.renderer.setHighlight(null);this.pinnedColor=null;this.undoStack=[];this.redoStack=[];this.el.undoBtn.disabled=true;this.el.canvasWrap.hidden=true;this.el.emptyState.style.display='';
      this.el.gridPill.textContent='— × —';this.el.colorPill.textContent='0 色';this.el.beadPill.textContent='0 豆';this.el.boardPill.hidden=true;
      this.el.paletteList.innerHTML='<div class="palette-empty">生成图纸后显示色卡</div>';
      this.el.simplifyBox.hidden=true;
      this._simpDismissed=null; // cleared source -> suggestions may resurface for the next image
      if(this.el.sizeHint)this.el.sizeHint.hidden=true;
      this.el.statColors.textContent='0';this.el.statBeads.textContent='0';
      this.el.fileInput.value='';
    },

    computeDims(){
      const sc=this.state.src;const tw=this.state.beadSize;const r=sc.height/sc.width;
      return{gridW:tw,gridH:Math.max(1,Math.round(tw*r))};
    },

    // ---- image-complexity size hint ----
    // fraction of beads whose 2x2 sub-area (at 2x grid resolution) has strong
    // color spread => sub-bead detail that will be lost at this column count
    measureDetail(src,gridW,gridH){
      const w=gridW*2,h=gridH*2;
      const c=document.createElement('canvas');c.width=w;c.height=h;
      const ctx=c.getContext('2d',{willReadFrequently:true});
      ctx.imageSmoothingEnabled=true;ctx.imageSmoothingQuality='medium';
      ctx.drawImage(src,0,0,w,h);
      let data;try{data=ctx.getImageData(0,0,w,h).data}catch(e){return 0}
      let detailed=0,total=0;
      for(let gy=0;gy<gridH;gy++)for(let gx=0;gx<gridW;gx++){
        const base=(2*gy)*w+(2*gx);
        const idxs=[base,base+1,base+w,base+w+1];
        let minR=255,maxR=0,minG=255,maxG=0,minB=255,maxB=0,any=false;
        for(let k=0;k<4;k++){const i=idxs[k];
          if(data[i*4+3]<128)continue;any=true;
          const r=data[i*4],g=data[i*4+1],b=data[i*4+2];
          if(r<minR)minR=r;if(r>maxR)maxR=r;
          if(g<minG)minG=g;if(g>maxG)maxG=g;
          if(b<minB)minB=b;if(b>maxB)maxB=b;}
        if(!any)continue;
        total++;
        if(Math.max(maxR-minR,maxG-minG,maxB-minB)>=48)detailed++;
      }
      return total?detailed/total:0;
    },
    computeSizeHint(){
      const hint=this.el.sizeHint;
      if(!hint)return;
      if(!this.state.src){hint.hidden=true;return}
      const {gridW,gridH}=this.computeDims();
      const ratio=this.measureDetail(this.state.src,gridW,gridH);
      if(ratio>=0.20&&this.state.beadSize<96){
        hint.textContent='细节较密，'+this.state.beadSize+' 列可能丢细节，建议 96+ 列';
        hint.hidden=false;
      }else{
        hint.hidden=true;
      }
    },

    // ---- generate via worker ----
    // shared fallback for a dead/hung worker: terminate, drop to sync, and
    // ignore the job if a newer one superseded it meanwhile
    _fallbackToSync(job,reason){
      clearTimeout(this._genTimer);
      if(reason)this.toast(reason);
      try{if(this.worker)this.worker.terminate()}catch(e){}
      this.worker=null;
      if(!job||this._pendingJob!==job)return;
      this._pendingJob=null;
      this.syncProcessJob(job);
    },
    generate(){
      if(!this.state.src)return;
      const{gridW,gridH}=this.computeDims();
      performance.mark('beadify:gen-start');
      // downsample via temp canvas (area averaging)
      const tmp=document.createElement('canvas');tmp.width=gridW;tmp.height=gridH;
      const tctx=tmp.getContext('2d',{willReadFrequently:true});
      tctx.imageSmoothingEnabled=true;tctx.imageSmoothingQuality='high';
      tctx.drawImage(this.state.src,0,0,gridW,gridH);
      const imgData=tctx.getImageData(0,0,gridW,gridH);
      performance.mark('beadify:downsample-end');
      this.showLoader(`正在生成图纸 · ${MODE_NAMES[this.state.mode]||this.state.mode} · ${gridW}×${gridH}`);
      this.jobId++;
      if(this.worker){
        // transfer the underlying buffer to avoid copy; but keep a detached-
        // safe copy on the job so the timeout / worker-error fallback can
        // still process synchronously (a transferred buffer is unusable)
        const buf=imgData.data.buffer;
        const keep=new ImageData(new Uint8ClampedArray(imgData.data),gridW,gridH);
        const stock=this.stockArrayForPalette();
        // explicit payload (no spread): keeps transfer + job payload in lockstep
        const job={imgData:keep,gridW,gridH,mode:this.state.mode,maxColors:this.state.maxColors,stock};
        this._pendingJob=job;
        this.worker.postMessage({type:'process',imgData:new ImageData(new Uint8ClampedArray(buf),gridW,gridH),gridW,gridH,mode:this.state.mode,maxColors:this.state.maxColors,stock,jobId:this.jobId},[buf]);
        // safety net: if the worker silently dies, fall back after 6s
        clearTimeout(this._genTimer);
        this._genTimer=setTimeout(()=>this._fallbackToSync(job,'Worker 超时，改用同步处理'),6000);
      } else {
        this.syncProcessJob({imgData,gridW,gridH,mode:this.state.mode,maxColors:this.state.maxColors,stock:this.stockArrayForPalette()});
      }
    },
    syncProcessJob(job){
      const out=this.syncProcess(job.imgData,job.gridW,job.gridH,job.mode,job.maxColors|0,job.stock||null);
      this.onProcessDone({result:out.result,dither:out.dither,sub:out.sub,out:out.out,swaps:out.swaps,gridW:job.gridW,gridH:job.gridH,mode:job.mode,dt:'0'});
    },
    onProcessDone(m){
      clearTimeout(this._genTimer);
      this.applyResult(m);
      // observability: record timing
      try{
        performance.mark('beadify:gen-end');
        performance.measure('beadify:downsample','beadify:gen-start','beadify:downsample-end');
        performance.measure('beadify:process','beadify:downsample-end','beadify:gen-end');
        performance.measure('beadify:total','beadify:gen-start','beadify:gen-end');
      }catch(e){}
      const stockIssue=this.state.useStock&&(m.out>0||m.swaps>0);
      this.toast(this.composeToast(m),stockIssue?{label:'查看还差哪些 →',fn:()=>this.openShopping()}:null);
    },
    applyResult(m){
      if(this.state.result)this.pushSnapshot(); // regenerate becomes undoable
      this.renderer.setData(m.result,m.gridW,m.gridH);
      this.renderer.setCellSize(+this.el.cellSize.value);
      this.renderer.setGrid(this.el.toggleGrid.classList.contains('on'));
      this.renderer.setRuler(this.el.toggleRuler.classList.contains('on'));
      this.renderer.setBoard(this.el.toggleBoard.classList.contains('on'));
      this.invalidateCounts();
      this.state.result=m.result;this.state.gridW=m.gridW;this.state.gridH=m.gridH;
      this.fitZoom();
      this.updatePalette();this.updatePills();
      this.el.canvasWrap.hidden=false;this.el.emptyState.style.display='none';
      this.el.exportPngBtn.disabled=false;this.el.exportCsvBtn.disabled=false;this.el.saveCloudBtn.disabled=false;this.el.printBtn.disabled=false;this.el.saveLocalBtn.disabled=false;this.el.assemblyBtn.disabled=false;
      this.el.undoBtn.disabled=this.undoStack.length===0;
      this.hideLoader();
    },
    composeToast(m){
      const dInfo=(this.state.mode==='perfect'&&typeof m.dither==='number')?(' · 自动抖动 '+Math.round(m.dither*100)+'%'):'';
      const sInfo=m.sub?(' · 限'+m.sub+'色'):'';
      let kInfo='';
      if(this.state.useStock){
        if(m.out)kInfo=' · 库存不足:'+m.out+'颗超额';
        else if(m.swaps)kInfo=' · 库存替换'+m.swaps+'颗';
        else kInfo=' · 库存充足';
      }
      return `图纸已生成 · ${m.dt}ms · ${m.gridW}×${m.gridH}${sInfo}${kInfo}${dInfo}`;
    },

    // sync fallback (if worker unavailable) — same shared pipeline as the worker
    syncProcess(imgData,gridW,gridH,mode,maxColors,stock){
      const CS=window.ColorScience;
      return window.BeadPipeline.process({
        src:imgData.data,gridW,gridH,mode,maxColors,stock,
        pal:{LAB:CS.PAL_LAB,RGB:CS.PAL_RGB,LIN:CS.PAL_LIN,C:CS.PAL_C},
        onProgress:null
      });
    },

    fitZoom(){this.renderer.fitZoom();this.updateZoomLabel()},

    updatePills(){
      const{gridW,gridH}=this.state;this.el.gridPill.textContent=`${gridW} × ${gridH}`;
      const c=this.getColorCounts();const total=this.state.result?this.state.result.filter(v=>v>=0).length:0;
      this.el.colorPill.textContent=`${c.length} 色`;this.el.beadPill.textContent=`${total} 豆`;
      const boards=this.renderer.boardCount();
      this.el.boardPill.textContent=`${boards} 板`;this.el.boardPill.hidden=false;
    },
    // cached per-result color counts (updatePills/updatePalette/export/share
    // all read this; invalidated whenever the grid mutates)
    invalidateCounts(){this._countsCache=null},
    getColorCounts(){
      if(this._countsCache)return this._countsCache;
      const map=new Map();if(!this.state.result)return[];
      const palLen=window.BEAD_PALETTE.length; // skip stale indices during a palette-switch regen
      for(let i=0;i<this.state.result.length;i++){const v=this.state.result[i];if(v<0||v>=palLen)continue;map.set(v,(map.get(v)||0)+1)}
      this._countsCache=[...map.entries()].sort((a,b)=>b[1]-a[1]);
      return this._countsCache;
    },
    updatePalette(){
      const counts=this.getColorCounts();const list=this.el.paletteList;list.innerHTML='';
      const PAL=this.pal();
      const convBrand=this.state.conv?window.BRANDS.byId(this.state.conv):null;
      const max=counts[0]?.[1]||1;let total=0;
      counts.forEach(([idx,cnt])=>{
        total+=cnt;const b=PAL[idx];
        const pct=(cnt/max*100).toFixed(0);
        let convHtml='';
        if(convBrand){
          const r=convBrand.nearestHex(b.hex);
          const near=r.dE<1.5;
          convHtml=`<div class="pi-conv${near?' exact':''}" title="对照 ${convBrand.name}：${r.entry.code} ${r.entry.hex} · ΔE≈${r.dE.toFixed(1)}${near?'（基本同色/通用色号）':''}">
            <span class="pic-swatch" style="background:${r.entry.hex}"></span>
            <span class="pic-brand">${convBrand.name}</span>
            <span class="pic-code">${r.entry.code}</span>
            <span class="pic-de">${near?'同色':'ΔE '+r.dE.toFixed(0)}</span>
          </div>`;
        }
        const row=document.createElement('div');row.className='palette-item';row.dataset.idx=idx;row.tabIndex=0;
        if(idx===this.pinnedColor)row.classList.add('pinned');
        row.innerHTML=`<div class="pi-swatch" style="background:${b.hex}"></div>
          <div class="pi-info"><div class="pi-name">${b.name}</div><div class="pi-code">${b.code} · ${b.hex}</div>
            ${convHtml}
            <div class="pi-bar"><span style="width:${pct}%"></span></div></div>
          <div class="pi-count">${cnt}</div>
          <button class="pi-replace" title="替换此色" data-idx="${idx}">换</button>`;
        list.appendChild(row);
      });
      this.el.statColors.textContent=counts.length;this.el.statBeads.textContent=total;
      this.renderSimplify();
    },

    // ---- palette simplification suggestions ----
    // find low-usage colors that have a near-identical sibling (ΔE2000 < 2) -> merge candidates
  };
  document.addEventListener('DOMContentLoaded',()=>App.init());
  window.BeadifyApp=App;
})();
