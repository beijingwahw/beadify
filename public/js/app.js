/* Beadify · main app controller — the single ESM entry.
   index.html loads ONLY this module; algorithm libs arrive via static imports
   and the feature mixins (app-cloud/stock/shopping/assembly/editor/export)
   merge into the App object below, replacing the old load-order-sensitive
   global script chain (the class of bug assets.test.js was written for). */
import * as BRANDS from './brands.js';
import * as Advisor from './advisor.js';
import * as Pipeline from './pipeline.js';
import * as Resample from './resample.js';
import {BeadRenderer} from './renderer.js';
import {Cloud} from './cloud.js';
import {setPalette,getPalette,ctx} from './colorscience.js';
import {cloudMixin} from './app-cloud.js';
import {stockMixin} from './app-stock.js';
import {shoppingMixin} from './app-shopping.js';
import {assemblyMixin} from './app-assembly.js';
import {editorMixin} from './app-editor.js';
import {exportMixin} from './app-export.js';
import {registerSW,loadWebFonts} from './sw-register.js';
import {BeadifyUtil as U} from './shared.js';

const $=id=>document.getElementById(id);
const STORE_KEY='beadify:settings:v3';
// mode labels (also used by the loader message and the export legend)
const MODE_NAMES={perfect:'完美复现',medium:'中等质量',basic:'基础呈现'};
// every modal dialog of the app (all carry role="dialog" aria-modal="true" in
// index.html) — single source for the shortcut gate + the focus manager
const OVERLAYS=['scanOverlay','saveModal','galleryOverlay','compareOverlay','convOverlay','stockImportOverlay',
  'stockOverlay','shoppingOverlay','replaceOverlay','cropOverlay','assemblyOverlay'];
// every element whose focused key semantics the global shortcut layer must
// neither override nor echo: native form/activation controls plus the ARIA
// widget roles this app renders (mode cards are role=radio, brand cards and
// toggle rows are role=button, palette rows role=button, gallery tabs
// role=tab…). role=application — the canvas itself, tabindex=0 with its own
// "方向键平移" contract — is deliberately NOT in the list: the canvas IS the
// shortcut surface (see the gate at the tail of onKey).
const INTERACTIVE_SEL='button,a[href],input,select,textarea,label,summary,[contenteditable],'+
  '[role=button],[role=radio],[role=checkbox],[role=switch],[role=option],[role=tab],'+
  '[role=menuitem],[role=menuitemcheckbox],[role=menuitemradio],[role=link],[role=treeitem],'+
  '[role=slider],[role=spinbutton],[role=combobox],[role=searchbox],[role=textbox]';

  const App={
    // NOTE: pinnedColor lives on the INSTANCE (this.pinnedColor — set by
    // pinColor, read by highlight/palette-render paths); it was once also
    // declared here as state.pinnedColor and NEVER read or written through
    // state — a dual-track trap for any future whole-state persistence
    state:{src:null,srcName:'',srcDims:'',mode:'perfect',beadSize:48,tier:96,brand:'mard',conv:'',nospec:true,maxColors:0,metric:'hellwig',useStock:false,stockStrict:false,stockStep:1,stockOnlyUnentered:false,asmGrid:true,asmSort:'order',asmFocus:false,beginner:false},
    el:{},renderer:null,worker:null,jobId:0,_loadSeq:0,
    // undo history — must exist from the start: applyResult reads undoStack on
    // the very first generate (before clearImage/restoreState ever ran) and
    // used to throw, leaving the loader overlay stuck with no error surfaced
    undoStack:[],redoStack:[],
    // live palette accessor — always reflects current brand + tier (a stale const broke tier switches >96)
    pal(){return getPalette()},
    brand(){return BRANDS.byId(this.state.brand)},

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
        metricGrid:$('metricGrid'),metricLabel:$('metricLabel'),
        stockToggleRow:$('stockToggleRow'),toggleUseStock:$('toggleUseStock'),stockHint:$('stockHint'),stockOpenBtn:$('stockOpenBtn'),
        stockOverlay:$('stockOverlay'),stockClose:$('stockClose'),stockGrid:$('stockGrid'),stockFilter:$('stockFilter'),
        stockBrandName:$('stockBrandName'),stockSummary:$('stockSummary'),stockDone:$('stockDone'),stockStrictBtn:$('stockStrictBtn'),
        stockOnlyUnentered:$('stockOnlyUnentered'),stockStep:$('stockStep'),
        stockImportBtn:$('stockImportBtn'),stockExportBtn:$('stockExportBtn'),stockImportOverlay:$('stockImportOverlay'),stockImportClose:$('stockImportClose'),
        stockImportText:$('stockImportText'),stockImportBrand:$('stockImportBrand'),stockImportResult:$('stockImportResult'),
        stockImportCancel:$('stockImportCancel'),stockImportApply:$('stockImportApply'),
        stockProfileSel:$('stockProfileSel'),stockProfileSave:$('stockProfileSave'),stockProfileDel:$('stockProfileDel'),
        shoppingBtn:$('shoppingBtn'),shoppingOverlay:$('shoppingOverlay'),shoppingClose:$('shoppingClose'),
        shoppingBrand:$('shoppingBrand'),shoppingExport:$('shoppingExport'),shoppingExportImg:$('shoppingExportImg'),shoppingSummary:$('shoppingSummary'),shoppingTable:$('shoppingTable'),
        beadSize:$('beadSize'),beadSizeLabel:$('beadSizeLabel'),beadPresets:$('beadPresets'),sizeHint:$('sizeHint'),
        cellSize:$('cellSize'),cellSizeLabel:$('cellSizeLabel'),
        toggleGrid:$('toggleGrid'),toggleRuler:$('toggleRuler'),toggleBoard:$('toggleBoard'),
        generateBtn:$('generateBtn'),        exportPngBtn:$('exportPngBtn'),exportCsvBtn:$('exportCsvBtn'),printBtn:$('printBtn'),boardsPdfBtn:$('boardsPdfBtn'),
        canvas:$('beadCanvas'),canvasWrap:$('canvasWrap'),canvasScroll:$('canvasScroll'),canvasStage:$('canvasStage'),
        emptyState:$('emptyState'),esUpload:$('esUpload'),
        gridPill:$('gridPill'),colorPill:$('colorPill'),beadPill:$('beadPill'),boardPill:$('boardPill'),
        canvasSummary:$('canvasSummary'),
        paletteList:$('paletteList'),statColors:$('statColors'),statBeads:$('statBeads'),statScore:$('statScore'),qualityHint:$('qualityHint'),
        scanBtn:$('scanBtn'),scanOverlay:$('scanOverlay'),scanClose:$('scanClose'),scanChart:$('scanChart'),
        scanLegend:$('scanLegend'),scanRec:$('scanRec'),scanApply:$('scanApply'),scanProgress:$('scanProgress'),
        simplifyBox:$('simplifyBox'),
        convSelect:$('convSelect'),convCur:$('convCur'),convTableBtn:$('convTableBtn'),
        convOverlay:$('convOverlay'),convClose:$('convClose'),convList:$('convList'),
        compareOverlay:$('compareOverlay'),compareClose:$('compareClose'),compareWrap:$('compareWrap'),compareTabs:$('compareTabs'),
        compareBrand:$('compareBrand'),compareFilter:$('compareFilter'),compareExport:$('compareExport'),compareExportImg:$('compareExportImg'),
        loader:$('loader'),loaderText:$('loaderText'),loaderBar:$('loaderBar'),
        toast:$('toast'),hoverTip:$('hoverTip'),htSwatch:$('htSwatch'),htName:$('htName'),htCode:$('htCode'),htConv:$('htConv'),
        zoomIn:$('zoomIn'),zoomOut:$('zoomOut'),zoomFit:$('zoomFit'),zoomDisplay:$('zoomDisplay'),
        heatBtn:$('heatBtn'),rotateBtn:$('rotateBtn'),
        mbControls:$('mbControls'),mbPalette:$('mbPalette'),mbGenerate:$('mbGenerate'),drawerScrim:$('drawerScrim'),
        saveCloudBtn:$('saveCloudBtn'),saveLocalBtn:$('saveLocalBtn'),galleryBtn:$('galleryBtn'),
        saveModal:$('saveModal'),saveModalClose:$('saveModalClose'),saveName:$('saveName'),
        savePreviewMeta:$('savePreviewMeta'),saveCancel:$('saveCancel'),saveConfirm:$('saveConfirm'),
        saveResult:$('saveResult'),shareLink:$('shareLink'),copyLinkBtn:$('copyLinkBtn'),
        galleryOverlay:$('galleryOverlay'),galleryClose:$('galleryClose'),galleryGrid:$('galleryGrid'),galleryMore:$('galleryMore'),
        galTabs:$('galTabs'),galTabCloud:$('galTabCloud'),galTabLocal:$('galTabLocal'),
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
      this.renderer=new BeadRenderer(this.el.canvas,this.el.canvasWrap);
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
      this.buildMetrics();
      this.updateStockHint();
      this.updateConvOptions();
      this.initWorker();
      this.bind();
      this.updateLabels();
      // load a shared pattern from ?p=ID if present
      const sid=Cloud.sharedId();
      if(sid)this.loadShared(sid);
      else this.checkLocalSaved();
      // PWA manifest shortcut「打开画廊」lands on ./?gallery=1 — open the
      // gallery once bind()'s overlay manager is armed (next tick)
      if(typeof location!=='undefined'&&location.search&&new URLSearchParams(location.search).get('gallery')==='1')
        setTimeout(()=>this.openGallery(),0);
    },

    // ---- cloud ----
    saveSettings(){
      const s={mode:this.state.mode,beadSize:this.state.beadSize,cellSize:+this.el.cellSize.value,tier:this.state.tier,
        brand:this.state.brand,mixIds:this.state.brand==='mix'?BRANDS.MIX.ids:null,conv:this.state.conv,nospec:this.state.nospec,maxColors:this.state.maxColors,metric:this.state.metric,useStock:this.state.useStock,
        stockStrict:this.state.stockStrict,stockStep:this.state.stockStep,stockOnlyUnentered:this.state.stockOnlyUnentered,
        asmGrid:this.state.asmGrid,asmSort:this.state.asmSort,asmFocus:this.state.asmFocus,
        beginner:this.state.beginner,
        showGrid:this.el.toggleGrid.classList.contains('on'),
        showRuler:this.el.toggleRuler.classList.contains('on'),
        showBoard:this.el.toggleBoard.classList.contains('on'),
        rot:this._viewRot||0};
      try{localStorage.setItem(STORE_KEY,JSON.stringify(s))}catch(e){}
    },
    loadSettings(){
      let s={};try{s=JSON.parse(localStorage.getItem(STORE_KEY)||'{}')}catch(e){}
      if(!Object.keys(s).length){try{s=JSON.parse(localStorage.getItem('beadify:settings:v2')||'{}')}catch(e){}}
      // validate mode/beadSize: a corrupted or hand-edited store ("abc",
      // 1e9, mode:"garbage") used to flow straight into computeDims ->
      // NaN grids -> new ImageData threw inside generate() with no toast
      if(['perfect','medium','basic'].includes(s.mode))this.state.mode=s.mode;
      if(Number.isFinite(+s.beadSize)){
        // clamp to the slider's declared range (read off the element; a stub
        // DOM without min/max leaves the finite value untouched)
        let v=+s.beadSize;
        const min=+this.el.beadSize.min,max=+this.el.beadSize.max;
        if(Number.isFinite(min)&&v<min)v=min;
        if(Number.isFinite(max)&&v>max)v=max;
        this.state.beadSize=v;
      }
      if(s.tier)this.state.tier=s.tier;
      if(s.brand&&BRANDS&&BRANDS.byId(s.brand))this.state.brand=s.brand;
      if(s.brand==='mix'&&Array.isArray(s.mixIds)&&s.mixIds.length)BRANDS.setMixIds(s.mixIds);
      if(typeof s.conv==='string')this.state.conv=s.conv;
      if(typeof s.nospec==='boolean')this.state.nospec=s.nospec;
      if(typeof s.maxColors==='number'&&s.maxColors>=0)this.state.maxColors=s.maxColors;
      if(['de2000','oklab','itp','hellwig'].includes(s.metric))this.state.metric=s.metric;
      if(typeof s.useStock==='boolean')this.state.useStock=s.useStock;
      if(typeof s.stockStrict==='boolean')this.state.stockStrict=s.stockStrict;
      if(typeof s.stockStep==='number'&&[1,10,50].includes(s.stockStep))this.state.stockStep=s.stockStep;
      if(typeof s.stockOnlyUnentered==='boolean')this.state.stockOnlyUnentered=s.stockOnlyUnentered;
      if(typeof s.asmGrid==='boolean')this.state.asmGrid=s.asmGrid;
      if(s.asmSort==='order'||s.asmSort==='count')this.state.asmSort=s.asmSort;
      if(typeof s.asmFocus==='boolean')this.state.asmFocus=s.asmFocus;
      if(typeof s.beginner==='boolean')this.state.beginner=s.beginner;
      this._viewRot=[0,90,180,270].includes(s.rot)?s.rot:0;
      this._saved=s;
    },
    applySettings(){
      const s=this._saved||{};
      this.el.beadSize.value=this.state.beadSize;
      if(s.cellSize)this.el.cellSize.value=s.cellSize;
      this.el.modeGrid.querySelectorAll('.mode-card').forEach(c=>c.classList.toggle('active',c.dataset.mode===this.state.mode));
      this.updateMetricLabel();
      // apply brand + tier to palette BEFORE first generate
      this.applyPalette();
      this.syncModeAria();
      this.updateSpecToggle();
      this.setSwitch('toggleGrid',s.showGrid!==false);
      this.setSwitch('toggleRuler',s.showRuler===true);
      this.setSwitch('toggleBoard',s.showBoard!==false);
      this.updatePresetActive();
      this.syncRotateUI();
    },
    // rebuild the active palette from brand + tier, then sync palette runtime + worker LUT
    applyPalette(){
      const b=this.brand();
      const tiers=b.tiers(this.state.nospec);
      // snap tier to a value the brand supports
      if(!tiers.includes(this.state.tier))this.state.tier=tiers[tiers.length-1];
      const pal=b.buildPalette(this.state.tier,this.state.nospec);
      setPalette(pal); // palette runtime: matcher ctx rebuilt in one place
      // identity token travels with the palette: the worker echoes it in every
      // done/error so results computed against a REPLACED palette (undo or
      // restore realigns it mid-generate, without a regen) can be dropped
      this._palTok=this._palTokOf();
      if(this.worker){try{this.worker.postMessage({type:'init',palette:pal,tok:this._palTok})}catch(e){}}
    },
    // string identity of the live palette — buildPalette is deterministic per
    // (brand, tier, nospec), so equal tokens ⇔ equal palettes (mix membership
    // is folded into the brand part via mixId)
    _palTokOf(){
      const t=this._paletteToken();
      return t.brand+'|'+t.tier+'|'+(t.nospec?1:0);
    },
    // immutable palette context: result grids and undo snapshots are indices
    // into ONE brand+tier palette — snapshots carry this token so undo/restore
    // realign the palette before interpreting indices (else colors silently
    // shift when the snapshot's brand differs from the live one)
    _paletteToken(){
      return {
        brand:this.state.brand==='mix'?BRANDS.mixId():this.state.brand,
        tier:this.state.tier,nospec:this.state.nospec
      };
    },
    // true when the adopted result's indices belong to a palette the app has
    // since REPLACED (brand/tier/nospec switch via applyPalette, or an undo/
    // restore realign). The result grid is then uninterpretable: in-range
    // indices point at DIFFERENT colors whenever the new palette is at least
    // as long (the old v>=palLen skip only filtered the shorter case), so
    // every result-derived consumer — counts, exports, compare/shopping/
    // assembly/save — must refuse instead of silently recoloring. Undefined
    // tokens = contract not established yet (boot, legacy call sites): never
    // block (same defensive default the export gate has always used).
    _resultStale(){
      return this._resultPalTok!==undefined&&this._palTok!==undefined&&this._resultPalTok!==this._palTok;
    },
    // programmatic palette switch WITHOUT regenerating (undo/restore paths —
    // a generate here would race with the state being restored)
    _alignPalette(tok){
      if(!tok)return false;
      const cur=this._paletteToken();
      if(cur.brand===tok.brand&&cur.tier===tok.tier&&cur.nospec===tok.nospec)return false;
      this._setBrand(tok.brand);
      if(typeof tok.nospec==='boolean')this.state.nospec=tok.nospec;
      if(tok.tier)this.state.tier=tok.tier;
      this.applyPalette(); // snaps tier into a tier the brand supports
      this.buildTiers();this.buildMaxColors();
      this.updateSpecToggle();this.updateStockHint();this.updateConvOptions();
      this.saveSettings();
      return true;
    },

    // ---- worker ----
    initWorker(){
      try{
        this.worker=new Worker('js/worker.js?v=68011470',{type:'module'});
        this._workerReady=false;
        this._scanAhead=false; // fresh worker = empty queue (respawn paths reuse this)
        // onerror fires for load failures AND runtime crashes — classify:
        //  - before 'ready': the script never parsed (404/syntax). A fresh
        //    Worker hits the same wall, so sync fallback is permanent.
        //  - after 'ready': the worker died MID-JOB; the feature itself is
        //    fine. Respawn once and re-dispatch the in-flight job (its
        //    imgData copy is kept detached-safe for exactly this); only a
        //    repeat crash downgrades to sync for the rest of the session.
        this.worker.onerror=()=>{
          const loadPhase=!this._workerReady;
          if(loadPhase){
            // the script never parsed (404/syntax): a fresh Worker hits the
            // same wall, so the sync fallback is permanent for this session
            this._workerFails=99;
            this._fallbackToSync(this._pendingJob,'Worker 加载失败，改用同步处理');
            return;
          }
          // runtime crash mid-job: respawn once + re-dispatch, sync on repeat
          this._workerFailed(this._pendingJob,'Worker 异常退出');
        };
        this.worker.onmessage=e=>{
          const m=e.data;
          // ready proves the script parses, nothing more: a crash-looping
          // worker would handshake fine every respawn, so the failure credit
          // is only re-earned when a job COMPLETES through the worker (below)
          if(m.type==='ready'){
            this._workerReady=true;
            // a slow first load (module worker + its import chain downloading
            // over a slow network) can legitimately exceed the 6s watchdog:
            // 'ready' is proof the worker is coming alive, so renew — the
            // probe asks "did the worker go silent", not "did it boot in 6s"
            this._renewWatchdog(); // no-op without a pending job
            return;
          }
          if(m.type==='scanProgress'){
            // stale replies (panel closed / a newer scan started) are dropped;
            // the seq travels app -> worker -> app in every scan message
            if(m.seq===this._scanSeq)this.el.scanProgress.textContent=`正在扫描 ${m.done}/${m.total} 种配置…`;
            // any scan reply — even a stale-seq one from a cancelled scan
            // still grinding its current config — proves scan work occupies
            // the worker's queue ahead of any pending generate: mark it so
            // _renewWatchdog arms the queue-exempt budget (see there)
            this._scanAhead=true;
            // a grinding scan IS proof the worker is alive — see _renewWatchdog
            this._renewWatchdog();
            // …and of the scan watchdog too (same liveness contract)
            if(m.seq===this._scanSeq)this._armScanWatchdog(this._scanSeq);
            return;
          }
          if(m.type==='scanDone'){
            // the scan queue drained either way — a pending generate is next
            // in line and the worker must ack it inside the NORMAL budget
            this._scanAhead=false;
            if(m.seq!==this._scanSeq)return;
            this._clearScanWatchdog(); // the scan finished — no zombie deadline
            // re-arm the generate watchdog from THIS drain point: the worker
            // starts our queued job next, so the 6s window begins here (it
            // was running on the 12s queue budget while the scan held the
            // queue — armed, not skipped, so a worker that dies right after
            // the scan still trips it)
            this._renewWatchdog();
            // palette-identity gate (same contract as process done): a scan
            // that crossed a palette switch scored a palette we replaced —
            // its recommendation would describe a config for the wrong colors
            if(m.tok!==undefined&&this._palTok!==undefined&&m.tok!==this._palTok){
              this.el.scanProgress.textContent='色板已切换，扫描结果已忽略，请重新扫描';
              return;
            }
            this._onScanDone(m.results);return
          }
          if(m.type==='scanError'){
            this._scanAhead=false; // the scan died — nothing scan-shaped is queued ahead anymore
            if(m.seq===this._scanSeq){this._clearScanWatchdog();this._renewWatchdog();this.el.scanProgress.textContent='扫描失败：'+m.message}
            return;
          }
          if(m.type==='progress'){
            if(m.jobId===this.jobId){
              this.el.loaderText.textContent=`正在生成… ${Math.round(m.p*100)}%`;this.el.loaderBar.style.width=Math.round(m.p*100)+'%';
            }
            // a process reply means the worker left the scan queue behind
            // (FIFO: it is executing OUR kind of work now) — back to the
            // normal 6s budget
            this._scanAhead=false;
            // liveness renewal is NOT jobId-filtered: progress from a QUEUED
            // predecessor still proves the worker is alive and that our job
            // will get its turn — the watchdog asks "did the worker go
            // silent", never "did MY job finish inside 6s"
            this._renewWatchdog();
            return;
          }
          if(m.type==='alive'){
            // phase beat (subset/gamut/dither) — same liveness contract. A
            // beat carrying seq belongs to a scan config (scan queue still
            // occupied); one carrying jobId belongs to a process run (queue
            // drained) — keep _scanAhead truthful in both directions.
            if(m.seq!==undefined)this._scanAhead=true;
            else this._scanAhead=false;
            this._renewWatchdog();return
          }
          if(m.type==='done'&&m.jobId===this.jobId){
            this._pendingJob=null;
            // palette-identity gate: this grid was matched against a palette
            // the app has since replaced (undo/restore realign it without a
            // regen). Applying it would reinterpret every index — the switch
            // already installed the state the user wants, so drop the result.
            if(m.tok!==undefined&&this._palTok!==undefined&&m.tok!==this._palTok){
              clearTimeout(this._genTimer); // the dead flight's watchdog dies with it
              // P2-12: a switch-triggered regen queued behind this flight
              // (generate() ran; its dispatch is still in the rAF/timer
              // window) repaints everything in a moment — the 请重新生成
              // toast asked for a redundant THIRD generation, hideLoader
              // flickered off the loader the queued flight still needs, and
              // resetting _genQuiet would un-quiet it. Silence is accurate:
              // the loader is already showing the truth. (_pendingJob cannot
              // discriminate — by this point it always held the just-finished
              // job; an undo-realign discard has NOTHING queued and must keep
              // the cleanup below or the loader would stay up forever.)
              if(this._genQueued)return;
              this._genQuiet=false; // the quiet flag must not leak past a dead flight
              this.hideLoader();
              this.setResultEnabled(!!(this.state.result||this.state.src));
              this.toast('色板已切换，本次生成结果已忽略，请重新生成');
              return;
            }
            this._workerFails=0; // a completed job re-earns the respawn credit
            // the adopted result provably belongs to the live palette — the
            // export mixin gates on this stamp to catch palette switches that
            // land AFTER a result (undo/restore realign) without a regen
            this._resultPalTok=this._palTok;
            this.onProcessDone(m);
          }
          else if(m.type==='error'&&(!m.jobId||m.jobId===this.jobId)){
            clearTimeout(this._genTimer);this._pendingJob=null;this._workerFails=0;this._genQuiet=false;this.hideLoader();
            this.setResultEnabled(!!(this.state.result||this.state.src));
            this.toast('处理出错: '+m.message);
          }
        };
        this._palTok=this._palTokOf(); // token for the initial palette below
        this.worker.postMessage({type:'init',palette:this.pal(),tok:this._palTok});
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
      this.el.fileInput.addEventListener('change',e=>{
        if(e.target.files[0])this.loadFile(e.target.files[0]);
        // reset so picking the SAME file again still fires change (the browser
        // dedupes an unchanged value — the app used to look like a dead button)
        e.target.value='';
      });
      this.el.imgRemove.addEventListener('click',()=>this.clearImage());
      ['dragenter','dragover'].forEach(ev=>this.el.dropzone.addEventListener(ev,e=>{e.preventDefault();this.el.dropzone.classList.add('dragover')}));
      ['dragleave','drop'].forEach(ev=>this.el.dropzone.addEventListener(ev,e=>{e.preventDefault();this.el.dropzone.classList.remove('dragover')}));
      this.el.dropzone.addEventListener('drop',e=>{const f=e.dataTransfer.files[0];if(f)this.loadFile(f)});
      // keyboard file paste — gated on overlays: pasting into a focused dialog
      // (e.g. the stock-import textarea) used to swap the image and pop the
      // crop editor BEHIND that dialog
      window.addEventListener('paste',e=>{
        if(this._anyOverlayOpen())return;
        const items=e.clipboardData?.items;if(!items)return;
        // getAsFile() returns null for kind==='string' image items (apps that
        // paste rich text/URLs) — loadFile(null) used to throw synchronously
        for(const it of items)if(it.type.startsWith('image/')){
          const f=it.getAsFile();
          if(f){this.loadFile(f);break}
        }
      });
      // also allow drop anywhere on canvas
      const cs=this.el.canvasScroll;
      ['dragenter','dragover'].forEach(ev=>cs.addEventListener(ev,e=>e.preventDefault()));
      cs.addEventListener('drop',e=>{e.preventDefault();const f=e.dataTransfer.files[0];if(f)this.loadFile(f)});
      // a drop anywhere ELSE (sidebar, header) used to make the browser
      // navigate to the file — silently discarding all unsaved work. But
      // only intercept drops that aren't aimed at editable content: an
      // unconditional preventDefault also swallowed text drops into inputs
      // (the stock-import textarea) — pass those through untouched
      const dropTargetsEditable=e=>{
        const t=e.target;
        return !!(t&&t.closest&&(t.closest('input,textarea,[contenteditable=""],[contenteditable="true"]')));
      };
      window.addEventListener('dragover',e=>{if(!dropTargetsEditable(e))e.preventDefault()});
      window.addEventListener('drop',e=>{if(!dropTargetsEditable(e))e.preventDefault()});
      // ...and warn before closing with an UNSAVED pattern on the canvas.
      // Saving (cloud/local, app-cloud.js) calls markClean() on success —
      // judging on state.result alone kept interrupting "saved & close"
      window.addEventListener('beforeunload',e=>{
        if(this.state.result&&!this._savedClean){e.preventDefault();e.returnValue=''}
      });

      // mode
      this.el.modeGrid.addEventListener('click',e=>{const c=e.target.closest('.mode-card');if(!c)return;this.selectMode(c.dataset.mode)});
      this.el.modeGrid.addEventListener('keydown',e=>{
        const c=e.target.closest('.mode-card');if(!c)return;
        if(e.key==='Enter'||e.key===' '){e.preventDefault();this.selectMode(c.dataset.mode);return}
        // arrow keys select AND focus (radio semantics: a screen reader that
        // announces "radio, 1 of 3" expects them; the group used to sit dead)
        if(e.key==='ArrowDown'||e.key==='ArrowRight'||e.key==='ArrowUp'||e.key==='ArrowLeft'){
          e.preventDefault();
          const cards=[...this.el.modeGrid.querySelectorAll('.mode-card')];
          if(cards.length<2)return;
          const i=cards.indexOf(c);
          const fwd=e.key==='ArrowDown'||e.key==='ArrowRight';
          const nxt=cards[(i+(fwd?1:cards.length-1)+cards.length)%cards.length];
          this.selectMode(nxt.dataset.mode);
          nxt.focus();
        }
      });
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
      this.el.metricGrid.addEventListener('click',e=>{const b=e.target.closest('.metric-btn');if(b)this.selectMetric(b.dataset.metric)});

      // bead size slider (live label, debounced regen)
      let sizeTimer;
      // did the 400ms debounce already regenerate since the last drag tick?
      // Pausing mid-drag ≥400ms fires it; release then fired 'change' too —
      // two generates + a junk undo snapshot for one gesture. The flag makes
      // 'change' the fallback, never the echo.
      let sizeDebounced=false;
      this.el.beadSize.addEventListener('input',()=>{this.state.beadSize=+this.el.beadSize.value;this.updateLabels();this.updatePresetActive();sizeDebounced=false;clearTimeout(sizeTimer);sizeTimer=setTimeout(()=>{sizeDebounced=true;this.computeSizeHint();if(this.state.src)this.generate()},400)});
      // persist on release, THEN maybe regenerate (same order as the presets
      // path below): the old else-branch only saved when there was NO image,
      // so a slider tweak + generate + close lost the setting
      this.el.beadSize.addEventListener('change',()=>{clearTimeout(sizeTimer);this.computeSizeHint();this.saveSettings();if(this.state.src&&!sizeDebounced)this.generate()});
      // presets
      this.el.beadPresets.addEventListener('click',e=>{const b=e.target.closest('button');if(!b)return;this.state.beadSize=+b.dataset.val;this.el.beadSize.value=this.state.beadSize;this.updateLabels();this.updatePresetActive();this.saveSettings();this.computeSizeHint();if(this.state.src)this.generate()});

      // cell size: apply live per tick, but persist only on release — every
      // drag pixel used to do a full JSON.stringify + synchronous setItem
      this.el.cellSize.addEventListener('input',()=>{const v=+this.el.cellSize.value;this.el.cellSizeLabel.textContent=v+' px';this.renderer.setCellSize(v);this.updateZoomLabel()});
      this.el.cellSize.addEventListener('change',()=>this.saveSettings());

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
      this.el.heatBtn.addEventListener('click',()=>this.toggleHeatmap());
      this.el.rotateBtn.addEventListener('click',()=>this.rotateView());
      // quality-cost advisor
      this.el.scanBtn.addEventListener('click',()=>this.openScan());
      this.el.scanClose.addEventListener('click',()=>this.closeScan());
      this.el.scanOverlay.addEventListener('click',e=>{if(e.target===this.el.scanOverlay)this.closeScan()});
      this.el.scanApply.addEventListener('click',()=>this.applyScanRec());

            // canvas pan + wheel zoom (hover bound in init)
      this.bindCanvasInteraction();

      // mobile (≤780px): sidebar/palette become off-canvas drawers
      this.bindDrawers();

      // keyboard shortcuts
      window.addEventListener('keydown',e=>this.onKey(e));
      // feature modules (mixed in from app-*.js)
      this.bindStock?.();
      this.bindShopping?.();
      this.bindExport?.();
      this.bindCloud?.();
      this.bindEditor?.();
      this.bindAssembly?.();
      // a11y: Tab trapping + focus save/restore for the modal dialogs
      this._bindOverlayFocus();
    },
    bindCanvasInteraction(){
      const wrap=this.el.canvasWrap;
      // Multi-pointer: 1 finger = pan, 2 fingers = pinch-zoom + pan
      const pointers=new Map();
      let lastDist=0,lastMidX=0,lastMidY=0;
      wrap.addEventListener('pointerdown',e=>{
        if(e.button!==0&&e.pointerType==='mouse')return;
        pointers.set(e.pointerId,{x:e.clientX,y:e.clientY});
        // capture can legally throw (pointer already released by the time the
        // handler runs) — pan must survive that
        try{wrap.setPointerCapture?.(e.pointerId)}catch(err){}
        if(pointers.size===1)wrap.classList.add('grabbing');
        if(pointers.size===2){lastDist=pinchDist(pointers);const m=mid(pointers);lastMidX=m.x;lastMidY=m.y}
      });
      wrap.addEventListener('pointermove',e=>{
        if(!pointers.has(e.pointerId))return;
        // the pan delta needs the position BEFORE this move — the pinch path
        // below overwrites the entry, so stash the old one up front
        const prev=pointers.get(e.pointerId);
        pointers.set(e.pointerId,{x:e.clientX,y:e.clientY});
        if(pointers.size>=2){
          const dist=pinchDist(pointers),m=mid(pointers);
          if(lastDist>0){
            const r=this.renderer;if(r.data){
              const factor=dist/lastDist;const nz=Math.max(r.minZoom(),Math.min(8,r.zoom*factor));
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
          const dx=e.clientX-prev.x,dy=e.clientY-prev.y;
          this.renderer.panBy(dx,dy);
        }
      });
      const endPtr=e=>{pointers.delete(e.pointerId);if(pointers.size<2)lastDist=0;if(pointers.size===0)wrap.classList.remove('grabbing')};
      wrap.addEventListener('pointerup',endPtr);wrap.addEventListener('pointercancel',endPtr);window.addEventListener('pointerup',endPtr);
      function pinchDist(pm){const v=[...pm.values()];return Math.hypot(v[0].x-v[1].x,v[0].y-v[1].y)}
      function mid(pm){const v=[...pm.values()];return{x:(v[0].x+v[1].x)/2,y:(v[0].y+v[1].y)/2}}
      // hover tip follows cursor — layout-thrash fix: every mousemove used to
      // read getBoundingClientRect + offsetWidth and then write left/top; the
      // writes dirty layout, so the NEXT event's reads forced a synchronous
      // reflow (read-write-read at pointer-event frequency). The wrap's
      // viewport rect only moves with page scroll / window resize, and the
      // content-sized tip's width only changes with the hovered bead's own
      // text — all observable through layout-free reads — so the rect+width
      // pair is cached behind those cheap counters and the write itself is
      // skipped whenever the computed position didn't move.
      let htRect=null,htKey='',htLeft=null,htTop=null;
      wrap.addEventListener('mousemove',e=>{
        if(this.el.hoverTip.hidden)return;
        const w=typeof window!=='undefined'?window:{};
        const key=(w.scrollX||0)+','+(w.scrollY||0)+','+(w.innerWidth||0)+','+(w.innerHeight||0)
          +'|'+this.el.htName.textContent+'|'+this.el.htCode.textContent;
        if(htKey!==key){
          // offsetWidth falls back to 160 in stub DOMs where it is undefined
          // — a hardcoded width used to drift from the CSS
          htRect={r:wrap.getBoundingClientRect(),tw:this.el.hoverTip.offsetWidth||160};
          htKey=key;
        }
        const left=Math.min(e.clientX-htRect.r.left+14, htRect.r.width-htRect.tw)+'px';
        const top=Math.max(4,e.clientY-htRect.r.top-34)+'px';
        if(left===htLeft&&top===htTop)return; // identical position — no write, no dirt
        htLeft=left;htTop=top;
        this.el.hoverTip.style.left=left;
        this.el.hoverTip.style.top=top;
      });
      // wheel zoom centered on cursor
      wrap.addEventListener('wheel',e=>{
        e.preventDefault();if(!this.renderer.data)return;
        const r=this.renderer;const oldZoom=r.zoom;
        const factor=e.deltaY<0?1.1:1/1.1;const newZoom=Math.max(r.minZoom(),Math.min(8,oldZoom*factor));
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

    // ---- mobile drawers (≤780px): the sidebar & palette panels slide over
    // the canvas, opened from the bottom action bar. One drawer at a time;
    // scrim tap / Escape / viewport growth all close them.
    bindDrawers(){
      const shell=this.el.shell;
      const sync=()=>{
        this.el.mbControls.setAttribute('aria-expanded',shell.classList.contains('dw-left')?'true':'false');
        this.el.mbPalette.setAttribute('aria-expanded',shell.classList.contains('dw-right')?'true':'false');
      };
      this.el.mbControls.addEventListener('click',()=>{shell.classList.remove('dw-right');shell.classList.toggle('dw-left');sync()});
      this.el.mbPalette.addEventListener('click',()=>{shell.classList.remove('dw-left');shell.classList.toggle('dw-right');sync()});
      // 生成 mirrors the sidebar's generate button; with no image it routes
      // the user INTO the controls drawer instead of failing silently
      this.el.mbGenerate.addEventListener('click',()=>{
        if(this.el.generateBtn.disabled){shell.classList.add('dw-left');shell.classList.remove('dw-right');sync();this.toast('请先上传图片')}
        else this.generate();
      });
      this.el.drawerScrim.addEventListener('click',()=>{this.closeDrawers();sync()});
      // growing past the breakpoint must not leave drawer classes behind
      // (matchMedia is guarded like ResizeObserver in init: the smoke-test
      // DOM shim has no viewport at all)
      if(typeof window.matchMedia==='function'){
        const mq=window.matchMedia('(max-width:780px)');
        const onChange=()=>{if(!mq.matches){this.closeDrawers();sync()}};
        if(mq.addEventListener)mq.addEventListener('change',onChange);else if(mq.addListener)mq.addListener(onChange);
      }
      // disabled-state sync (loadFile/clearImage/applyResult all touch the
      // sidebar button directly — one observer covers every call site)
      new MutationObserver(()=>{this.el.mbGenerate.disabled=this.el.generateBtn.disabled})
        .observe(this.el.generateBtn,{attributes:true,attributeFilter:['disabled']});
      this.el.mbGenerate.disabled=this.el.generateBtn.disabled;
    },
    closeDrawers(){
      this.el.shell.classList.remove('dw-left','dw-right');
      this.el.mbControls?.setAttribute('aria-expanded','false');
      this.el.mbPalette?.setAttribute('aria-expanded','false');
    },

    // any modal/overlay currently visible (guards global shortcuts)
    _anyOverlayOpen(){
      return OVERLAYS.some(k=>this.el[k]&&!this.el[k].hidden);
    },

    // ---- overlay focus manager (the aria-modal promise, made real) ----
    // role="dialog" aria-modal="true" tells assistive tech the dialog IS the
    // whole world — so Tab must cycle inside it, focus must start inside it
    // on open, and return to the opener on close. One MutationObserver over
    // every dialog in OVERLAYS powers all of it; the ~30 scattered
    // `overlay.hidden=true/false` call sites stay untouched.
    _openDialogs(){
      return OVERLAYS.map(k=>this.el[k]).filter(el=>el&&!el.hidden);
    },
    _topDialog(){
      const open=this._openDialogs();
      return open.length?open[open.length-1]:null; // DOM order == paint order
    },
    _focusables(root){
      const sel='a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';
      // getClientRects (not offsetParent — that is null for position:fixed
      // overlays) filters out anything visually hidden inside the dialog
      return [...root.querySelectorAll(sel)].filter(el=>el.getClientRects().length>0);
    },
    _bindOverlayFocus(){
      this._focusStack=this._focusStack||[]; // pre-open focus per nesting level
      let prevOpen=new Set();
      const apply=()=>{
        const open=this._openDialogs();
        const top=open[open.length-1]||null;
        // entering a NEW dialog: remember where the user came from
        for(const el of open)if(!prevOpen.has(el)){
          const a=document.activeElement;
          this._focusStack.push(a&&a!==document.body?a:null);
        }
        if(top){
          // focus enters the dialog unless it already sits inside it (e.g.
          // openSaveModal focuses its name field itself — never fight that)
          if(!top.contains(document.activeElement)){
            const f=this._focusables(top);
            if(f.length)f[0].focus();
          }
        }else if(this._focusStack.length){
          // last dialog(s) closed: MutationObserver batches attribute flips,
          // so two dialogs closing in the same batch must pop TWO openers —
          // the old single pop left the stack one level too deep and every
          // later close then restored focus to the wrong element. Pop the
          // (stack depth - open count) excess and restore the OUTERMOST
          // opener still connected to the DOM.
          const excess=Math.max(0,this._focusStack.length-open.length);
          let restore=null;
          for(let i=0;i<excess&&this._focusStack.length;i++){
            const cand=this._focusStack.pop();
            if(cand&&cand.isConnected&&cand!==document.body)restore=cand;
          }
          if(!restore&&this._focusStack.length){
            // every popped opener vanished (its markup was rebuilt mid-flight):
            // keep unwinding until a connected one shows up (partial self-heal)
            let cand;
            do{cand=this._focusStack.pop()}while(cand&&!cand.isConnected&&this._focusStack.length);
            if(cand&&cand.isConnected)restore=cand;
          }
          if(restore)restore.focus();
        }
        prevOpen=new Set(open);
      };
      const mo=new MutationObserver(apply);
      for(const k of OVERLAYS)if(this.el[k])mo.observe(this.el[k],{attributes:true,attributeFilter:['hidden']});
    },
    onKey(e){
      // Escape closes the topmost overlay even while typing — requiring a
      // defocus first made dialogs un-dismissable from the keyboard
      if(e.key==='Escape'){
        // a modal sheet OPEN ON TOP of a mobile drawer is the topmost
        // light-dismiss layer — it must close before the drawer under it
        // (conv sheet opens from inside the palette drawer)
        if(!this.el.convOverlay.hidden){this.closeConvSheet();return}
        // a mobile drawer closes first, like any topmost light-dismiss layer
        if(this.el.shell.classList.contains('dw-left')||this.el.shell.classList.contains('dw-right')){
          this.closeDrawers();return
        }
        if(!this.el.scanOverlay.hidden){this.closeScan();return}
        if(!this.el.saveModal.hidden){this.closeSaveModal();return}
        if(!this.el.galleryOverlay.hidden){this.el.galleryOverlay.hidden=true;return}
        if(!this.el.compareOverlay.hidden){this.closeCompare();return}
        if(!this.el.stockImportOverlay.hidden){this.closeStockImport();return}
        if(!this.el.stockOverlay.hidden){this.closeStock();return}
        if(!this.el.shoppingOverlay.hidden){this.el.shoppingOverlay.hidden=true;return}
        if(!this.el.replaceOverlay.hidden){this.el.replaceOverlay.hidden=true;return}
        if(!this.el.cropOverlay.hidden){this.closeCrop();return}
        if(!this.el.assemblyOverlay.hidden){this.closeAssembly();return}
      }
      // Tab cycles INSIDE the topmost dialog (the aria-modal promise) — even
      // when focus sits in one of the dialog's own inputs, hence BEFORE the
      // typing guard
      if(e.key==='Tab'){
        const top=this._topDialog();
        if(top){
          const f=this._focusables(top);
          e.preventDefault(); // Tab NEVER escapes an aria-modal dialog…
          if(f.length){
            const i=f.indexOf(document.activeElement);
            f[e.shiftKey?(i<=0?f.length-1:i-1):(i===f.length-1?0:i+1)].focus();
          }else{
            // …not even when every control inside is disabled/hidden (an
            // empty focusable list used to let focus walk into background
            // content the dialog declared nonexistent): pin it on the
            // dialog container itself
            top.setAttribute('tabindex','-1');
            top.focus();
          }
          return;
        }
        // no dialog open: keep native Tab behavior
      }
      // never hijack typing: text inputs keep their native editing keys
      // (Ctrl+Z inside a stock-import textarea used to undo the pattern)
      if(e.target.matches('input,textarea,select'))return;
      // undo/redo (works even when a button is focused)
      if((e.ctrlKey||e.metaKey)&&!e.altKey){
        const k=e.key.toLowerCase();
        if(k==='z'){e.preventDefault();if(e.shiftKey)this.redo();else this.undo();return}
        if(k==='y'){e.preventDefault();this.redo();return}
      }
      // guided assembly captures navigation while open
      if(!this.el.assemblyOverlay.hidden){
        // native activation first: Enter/Space on a focused BUTTON inside the
        // overlay (close/sort/focus/color chips) must click that button — the
        // typing guard above exempts only inputs, so keyboard users could
        // never press ANY overlay button without also advancing a row
        if((e.key===' '||e.key==='Enter')&&e.target.closest&&e.target.closest('button,[href],[role=button],[tabindex]'))return;
        if(e.key==='ArrowDown'||e.key==='ArrowRight'||e.key===' '||e.key==='Enter'){e.preventDefault();this.asmNext();return}
        if(e.key==='ArrowUp'||e.key==='ArrowLeft'){e.preventDefault();this.asmPrev();return}
        if(e.key==='PageDown'){e.preventDefault();this.asmNextBoard();return}
        if(e.key==='PageUp'){e.preventDefault();this.asmPrevBoard();return}
        return; // ignore other keys while assembling
      }
      // letter/zoom/pan shortcuts stay inert while any overlay is open — they
      // used to mutate the canvas invisibly BEHIND an open dialog
      if(this._anyOverlayOpen())return;
      // unmodified keys only: browser/OS combos (Ctrl+T new tab, Ctrl+R
      // reload, Ctrl+G/B, Ctrl+=/-/0 zoom) used to run their native action
      // AND flip canvas state at the same time — let them fall through
      if(e.ctrlKey||e.metaKey||e.altKey)return;
      // canvas/empty-focus gate — WCAG 2.1.4 (character-key shortcuts): the
      // bindings below are unmodified single-key shortcuts (g/r/b/t, +/-/0,
      // arrows, Space), so they may only be active while no interactive
      // control holds focus; a focused control keeps its own key semantics
      // without the global layer double-firing behind it. This one gate kills
      // the whole dual-trigger family: Space on a focused mode card
      // (role=radio) used to activate the card AND kick a generate, and
      // arrows on it used to switch modes AND pan the canvas. The old Space
      // guard only matched button/[role=button], so the radio cards slipped
      // through both ways. Body-focus and the canvas (role=application) pass
      // the gate — the shortcuts stay live exactly on their own surface.
      if(e.target&&e.target.closest&&e.target.closest(INTERACTIVE_SEL))return;
      const k=e.key.toLowerCase();
      if(k==='g'){e.preventDefault();this.el.toggleGrid.click()}
      else if(k==='r'){e.preventDefault();this.el.toggleRuler.click()}
      else if(k==='b'){e.preventDefault();this.el.toggleBoard.click()}
      else if(k==='t'){e.preventDefault();this.rotateView()}
      else if(e.key==='+'||e.key==='='){e.preventDefault();this.el.zoomIn.click()}
      else if(e.key==='-'){e.preventDefault();this.el.zoomOut.click()}
      else if(e.key==='0'){e.preventDefault();this.fitZoom()}
      else if(e.key==='ArrowLeft'){e.preventDefault();this.renderer.panBy(-60,0)}
      else if(e.key==='ArrowRight'){e.preventDefault();this.renderer.panBy(60,0)}
      else if(e.key==='ArrowUp'){e.preventDefault();this.renderer.panBy(0,-60)}
      else if(e.key==='ArrowDown'){e.preventDefault();this.renderer.panBy(0,60)}
      else if(e.key===' '){e.preventDefault();if(this.state.src)this.generate()}
    },

    // ---- helpers ----
    esc(s){return String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))},
    setSwitch(id,on){this.el[id].classList.toggle('on',on)},
    // dirty-flag for beforeunload: adopting any new result (generate/
    // applyResult — undo/redo in app-editor.js mirror this) clears the flag;
    // the save paths in app-cloud.js call markClean() on success so a saved
    // session closes without the confirmation prompt
    markClean(){this._savedClean=true},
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
    // preset buttons (29/48/…) are toggle-style chips: .active for the visual
    // state, aria-pressed for assistive tech (labels live in index.html)
    updatePresetActive(){
      const v=this.state.beadSize;
      this.el.beadPresets.querySelectorAll('button').forEach(b=>{
        const on=+b.dataset.val===v;
        b.classList.toggle('active',on);
        b.setAttribute('aria-pressed',on?'true':'false');
      });
    },
    toast(msg,action){
      const t=this.el.toast;
      t.textContent=msg;
      if(action){
        // the toast container is a role=status live region in index.html; the
        // action button just needs to stay a plain, labeled, non-submitting
        // button so its text stays visible and readable
        const b=document.createElement('button');
        b.type='button';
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

    // mode cards are a single-choice group (index.html: role=radiogroup on
    // #modeGrid, role=radio on each .mode-card) — the selected state is
    // aria-checked, NOT a toggle's aria-pressed; the .active class stays for
    // the visual styling
    syncModeAria(){
      this.el.modeGrid.querySelectorAll('.mode-card').forEach(c=>{
        const on=c.classList.contains('active');
        c.setAttribute('aria-checked',on?'true':'false');
        // roving tabindex (the radiogroup contract, same discipline as
        // gal-tabs): exactly the checked radio is tabbable — Tab lands on the
        // active mode, arrows (below) move within the group
        c.tabIndex=on?0:-1;
      });
    },
    selectMode(m){
      this.state.mode=m;
      this.el.modeGrid.querySelectorAll('.mode-card').forEach(c=>c.classList.toggle('active',c.dataset.mode===m));
      this.syncModeAria();
      this.saveSettings();
      // the mode toast below / this regen must not be followed by the generic
      // "图纸已生成" covering it — see onProcessDone
      if(this.state.src){this._genQuiet=true;this.generate()}
    },

    // ---- brand selector ----
    buildBrands(){
      const g=this.el.brandGrid;g.innerHTML='';
      // the JS-populated chip groups expose group semantics (selection state
      // rides on each chip's aria-pressed — see syncBrandCards)
      g.setAttribute('role','group');
      g.setAttribute('aria-label','品牌色卡');
      BRANDS.LIST.forEach(b=>{
        const c=document.createElement('div');
        c.className='brand-card';
        c.dataset.brand=b.id;c.tabIndex=0;c.setAttribute('role','button');
        c.innerHTML=`<div class="bc-name">${b.name}</div><div class="bc-sub">${b.sub}</div>`;
        c.title=b.name+' '+(b.sub||'')+(b.compat?'（色号与 MARD 通用，对照为同号映射）':'');
        g.appendChild(c);
      });
      // 混拼 card: cross-brand union palette (multi-select members)
      const m=document.createElement('div');
      m.className='brand-card mix-card';m.dataset.brand='mix';m.tabIndex=0;m.setAttribute('role','button');
      m.innerHTML='<div class="bc-name">混拼</div><div class="bc-sub">多品牌联合色板</div>';
      m.title='跨品牌联合配色：点亮品牌卡选择成员，误差更低、跨品牌采购';
      g.appendChild(m);
      this.syncBrandCards();
    },
    // programmatic brand set (shared links, local archive restore): force the
    // brand without the click-toggle semantics of selectBrand
    _setBrand(id){
      const B=BRANDS;
      if(id.indexOf('mix')===0){
        if(id!=='mix')B.setMixIds(id.slice(4).split('+'));
        if(this.state.brand!=='mix')this._lastSingleBrand=this.state.brand;
        this.state.brand='mix';
      }else if(B.byId(id)){this.state.brand=id}
      this.syncBrandCards();
    },
    // reflect brand-card visual state: single-select normally, or mixed mode
    // (mix card active + member cards picked)
    syncBrandCards(){
      const mixed=this.state.brand==='mix';
      const ids=mixed?BRANDS.MIX.ids:[];
      this.el.brandGrid.querySelectorAll('.brand-card').forEach(c=>{
        const id=c.dataset.brand;
        if(id==='mix')c.classList.toggle('active',mixed);
        else{
          c.classList.toggle('active',!mixed&&id===this.state.brand);
          c.classList.toggle('picked',mixed&&ids.includes(id));
        }
        c.setAttribute('aria-pressed',c.classList.contains('active')||c.classList.contains('picked')?'true':'false');
      });
    },
    selectBrand(id){
      const B=BRANDS;
      if(id==='mix'){
        if(this.state.brand==='mix'){ // exit mixed -> back to last single brand
          const back=B.byId(this._lastSingleBrand||'mard').id;
          this.state.brand=back;
        }else{
          this._lastSingleBrand=this.state.brand;
          this.state.brand='mix';
          this.toast('混拼模式：点亮品牌卡增减成员（当前 '+B.MIX.ids.length+' 个品牌 '+B.byId('mix').full+' 色）');
        }
      }else if(id.indexOf('mix:')===0){ // restore form (e.g. cloud/local archive)
        const ids=id.slice(4).split('+');
        B.setMixIds(ids);
        if(this.state.brand!=='mix')this._lastSingleBrand=this.state.brand;
        this.state.brand='mix';
      }else if(this.state.brand==='mix'){ // mixed active: toggle membership
        const b=B.byId(id);
        if(b.compat){this.toast(b.name+' 与 MARD 色号相同，混拼无需重复加入');return}
        const ids=B.MIX.ids.slice();
        const at=ids.indexOf(id);
        if(at>=0)ids.splice(at,1);else ids.push(id);
        B.setMixIds(ids.length?ids:['mard']);
      }else{
        if(!B.byId(id)||id===this.state.brand)return;
        this.state.brand=id;
      }
      this.syncBrandCards();
      this.applyPalette();          // snaps tier to the brand's supported tiers
      this.buildTiers();
      this.updateSpecToggle();
      this.updateStockHint();
      this.updateConvOptions();
      this.saveSettings();
      if(this.state.src){this._genQuiet=true;this.generate()}
      else this.updatePalette();
      if(id!=='mix'&&this.state.brand==='mix')
        this.toast('混拼成员：'+B.MIX.ids.map(i=>B.byId(i).name).join(' + ')+' · '+this.state.tier+' 色');
      else if(this.state.brand!=='mix')
        this.toast('已切换品牌色卡：'+this.brand().name+' '+this.state.tier+' 色');
    },
    // palette panel: conversion-target choices (all brands except the active one).
    // Rendered into the custom conv sheet — the native <select> popup is an
    // unstyled white dialog on mobile, so the trigger is a plain button now.
    updateConvOptions(){
      if(!this.el.convSelect)return;
      const prev=this.state.conv;
      this._convChoices=[{id:'',name:'不显示',sub:'仅显示当前品牌色号'}];
      BRANDS.LIST.forEach(b=>{
        if(b.id===this.state.brand)return;
        this._convChoices.push({id:b.id,name:'对照 → '+b.name,sub:b.sub});
      });
      // keep previous choice if it's still a different brand
      this.state.conv=(prev&&prev!==this.state.brand&&BRANDS.byId(prev))?prev:'';
      const cur=this._convChoices.find(c=>c.id===this.state.conv);
      this.el.convCur.textContent=cur&&cur.id?cur.name:'色号对照：不显示';
      this.renderConvSheet();
    },
    renderConvSheet(){
      const list=this.el.convList;if(!list)return;
      list.innerHTML='';
      (this._convChoices||[]).forEach(c=>{
        const on=c.id===this.state.conv;
        const row=document.createElement('button');
        row.type='button';row.className='conv-opt'+(on?' active':'');
        row.dataset.conv=c.id;row.setAttribute('aria-pressed',on?'true':'false');
        const txt=document.createElement('span');txt.className='co-txt';
        const nm=document.createElement('span');nm.className='co-name';nm.textContent=c.name;
        const sb=document.createElement('span');sb.className='co-sub';sb.textContent=c.sub;
        txt.append(nm,sb);
        const chk=document.createElement('span');chk.className='co-check';chk.textContent='✓';chk.setAttribute('aria-hidden','true');
        row.append(txt,chk);
        list.appendChild(row);
      });
    },
    openConvSheet(){
      if(!this.el.convOverlay||!this._convChoices)return;
      this.renderConvSheet(); // brand/choice may have changed since the sheet was last built
      this.el.convOverlay.hidden=false;
      this.el.convSelect.setAttribute('aria-expanded','true');
    },
    closeConvSheet(){
      if(!this.el.convOverlay)return;
      this.el.convOverlay.hidden=true;
      this.el.convSelect.setAttribute('aria-expanded','false');
    },
    pickConv(id){
      const c=(this._convChoices||[]).find(x=>x.id===id);
      this.closeConvSheet();
      if(!c||id===this.state.conv)return;
      this.state.conv=id;
      this.saveSettings();
      this.updatePalette();
      this.updateConvOptions();
      this.toast(c.id?'色号对照：'+c.name.replace('对照 → ',''):'已关闭色号对照');
    },

    // ---- tiers (per active brand) ----
    buildTiers(){
      const g=this.el.tierGrid;g.innerHTML='';
      g.setAttribute('role','group');
      g.setAttribute('aria-label','色卡档位');
      const b=this.brand();
      b.tiers(this.state.nospec).forEach(t=>{
        const btn=document.createElement('button');
        btn.className='tier-btn'+(t===this.state.tier?' active':'');
        btn.textContent=t;btn.dataset.tier=t;
        btn.setAttribute('aria-pressed',t===this.state.tier?'true':'false');
        g.appendChild(btn);
      });
      this.el.tierLabel.textContent=this.state.tier+' 色';
    },
    selectTier(t){
      if(t===this.state.tier)return;
      this.state.tier=t;
      this.el.tierGrid.querySelectorAll('.tier-btn').forEach(b=>{
        const on=+b.dataset.tier===t;
        b.classList.toggle('active',on);
        b.setAttribute('aria-pressed',on?'true':'false');
      });
      this.el.tierLabel.textContent=t+' 色';
      // switch active palette + rebuild color science + re-init worker LUT
      this.applyPalette();
      this.saveSettings();
      if(this.state.src){this._genQuiet=true;this.generate()}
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
      if(this.state.src){this._genQuiet=true;this.generate()}
      else this.updatePalette();
      this.toast(this.state.nospec?'已排除特殊材质色':'已纳入特殊材质色');
    },

    // ---- color-count limiting ----
    buildMaxColors(){
      const g=this.el.maxColorsGrid;g.innerHTML='';
      g.setAttribute('role','group');
      g.setAttribute('aria-label','限色数');
      [0,12,18,24,36,48,72].forEach(v=>{
        const b=document.createElement('button');
        b.className='tier-btn'+(v===this.state.maxColors?' active':'');
        b.textContent=v===0?'不限':v;
        b.dataset.mc=v;
        b.setAttribute('aria-pressed',v===this.state.maxColors?'true':'false');
        g.appendChild(b);
      });
      this.el.maxColorsLabel.textContent=this.state.maxColors===0?'不限':this.state.maxColors+' 色';
    },
    selectMaxColors(v){
      if(v===this.state.maxColors)return;
      this.state.maxColors=v;
      this.buildMaxColors();
      this.saveSettings();
      if(this.state.src){this._genQuiet=true;this.generate()}
      this.toast(v===0?'已取消限色数':'限色数：将为图像智能挑选 ≤'+v+' 种豆色');
    },

    // ---- perceptual matching metric (research spaces, appearance.js) ----
    METRIC_NAMES:{de2000:'CIEDE2000',oklab:'OKLab',itp:'ΔE ITP',hellwig:'Hellwig'},
    METRICS:[
      {id:'de2000',name:'CIEDE2000',desc:'CIE 2001 · 行业标准'},
      {id:'oklab',name:'OKLab',desc:'Ottosson 2020 · 快且稳'},
      {id:'itp',name:'ICtCp ΔE ITP',desc:'BT.2124 · HDR 感知'},
      {id:'hellwig',name:'Hellwig CAM',desc:'CAM 2022 · 最新模型'}
    ],
    updateMetricLabel(){this.el.metricLabel.textContent=this.METRIC_NAMES[this.state.metric]||'CIEDE2000'},
    buildMetrics(){
      const g=this.el.metricGrid;g.innerHTML='';
      this.METRICS.forEach(m=>{
        const b=document.createElement('button');
        b.className='metric-btn'+(m.id===this.state.metric?' active':'');
        b.dataset.metric=m.id;
        b.setAttribute('aria-pressed',m.id===this.state.metric?'true':'false');
        const name=document.createElement('span');name.className='metric-name';name.textContent=m.name;
        const desc=document.createElement('span');desc.className='metric-desc';desc.textContent=m.desc;
        b.append(name,desc);
        g.appendChild(b);
      });
    },
    selectMetric(m){
      if(m===this.state.metric)return;
      this.state.metric=m;
      this.el.metricGrid.querySelectorAll('.metric-btn').forEach(b=>{
        const on=b.dataset.metric===m;
        b.classList.toggle('active',on);
        b.setAttribute('aria-pressed',on?'true':'false');
      });
      this.updateMetricLabel();
      this.saveSettings();
      if(this.state.src){this._genQuiet=true;this.generate()}
      this.toast('色差度量：'+(this.METRIC_NAMES[m]||m));
    },

    // ---- bead stock matching (use what you actually own) ----
    // wholesale teardown of the RESULT half of the app — the single shared
    // exit for loadFile (a new source invalidates everything derived from the
    // old one: stale grids, pills, undo/redo entries — cross-image Ctrl+Z
    // pasted image A's beads onto image B's canvas — counts, heat, buttons)
    // and clearImage, which used to carry the same ~15 lines twice and had
    // already drifted (statColors/statBeads and the _genQuiet flag were only
    // reset on ONE side). generateBtn is deliberately NOT touched here:
    // loadFile re-enables it (a source is present), clearImage disables it.
    // The in-flight invalidation trio (jobId + watchdog + dispatch-seq) also
    // kills the quiet flag: _genQuiet belongs to a flight that is now dead,
    // and leaking it across an image swap suppressed the FIRST done-toast of
    // the next image.
    _resetResultState(){
      this.jobId++;                       // late worker results die at the done-gate
      clearTimeout(this._genTimer);       // the dead flight's watchdog dies with it
      this._pendingJob=null;
      this._genSeq=(this._genSeq||0)+1;   // cancels a dispatch still in its rAF window
      this._genQuiet=false;
      this.state.result=null;this.state.gridW=0;this.state.gridH=0;this._srcGrid=null;
      this.invalidateCounts();
      this._heatOn=false;this.el.heatBtn.classList.remove('on');this.el.heatBtn.setAttribute('aria-pressed','false');
      this.renderer.setHeatmap(null);
      this.renderer.data=null;this.renderer.setHighlight(null);this.pinnedColor=null;
      this.undoStack=[];this.redoStack=[];this.el.undoBtn.disabled=true;
      this.el.canvasWrap.hidden=true;this.el.emptyState.style.display='';
      this.el.exportPngBtn.disabled=true;this.el.exportCsvBtn.disabled=true;this.el.saveCloudBtn.disabled=true;
      this.el.printBtn.disabled=true;this.el.saveLocalBtn.disabled=true;this.el.assemblyBtn.disabled=true;this.el.boardsPdfBtn.disabled=true;
      this.el.gridPill.textContent='— × —';this.el.colorPill.textContent='0 色';this.el.beadPill.textContent='0 豆';this.el.boardPill.hidden=true;
      this.el.paletteList.innerHTML='<div class="palette-empty">生成图纸后显示色卡</div>';
      this.el.simplifyBox.hidden=true;
      this.el.statScore.textContent='—';this.el.qualityHint.hidden=true;
      this.el.statColors.textContent='0';this.el.statBeads.textContent='0';
    },
    loadFile(file){
      if(!file)return; // null File (paste of a non-file item) — belt & braces for the paste path
      if(!file.type.startsWith('image/')){this.toast('请选择图片文件');return}
      if(file.size>50*1024*1024){this.toast('图片过大（>50MB），请压缩后上传');return}
      this.showLoader('正在加载图片…');
      const seq=++this._loadSeq;
      const url=URL.createObjectURL(file);
      const img=new Image();
      img.onload=()=>{
        URL.revokeObjectURL(url); // cleanup regardless of staleness
        if(seq!==this._loadSeq)return; // stale read — a newer file was chosen meanwhile
        // SVGs without intrinsic dimensions decode to 0×0 — every downstream
        // dimension would go NaN and generate() would throw on new ImageData
        if(!img.naturalWidth||!img.naturalHeight){this.hideLoader();this.toast('无法读取图片尺寸（SVG 需声明宽高）');return}
        // guard against extremely large source images
        const MAX=4096;
        let sw=img.naturalWidth,sh=img.naturalHeight;
        if(sw>MAX||sh>MAX){const s=MAX/Math.max(sw,sh);sw=Math.round(sw*s);sh=Math.round(sh*s)}
        const c=document.createElement('canvas');c.width=sw;c.height=sh;
        c.getContext('2d').drawImage(img,0,0,sw,sh);
        this.state.src=c;this.state.srcName=file.name;this.state.srcDims=sw+'×'+sh;
        this._simpDismissed=null; // new image -> resurface simplification suggestions
        // the previous image's result is now meaningless against this source
        // (shared wholesale reset — see _resetResultState)
        this._resetResultState();
        this.computeSizeHint();
        this.el.imgPreview.hidden=false;
        // bounded thumbnail: encoding the full 4096² canvas as PNG froze the
        // main thread for seconds inside this onload — the preview only needs
        // a few hundred px
        this.el.imgThumb.src=U.thumbDataUrl(c,320);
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
      // the in-flight invalidation happens FIRST inside the shared reset
      // (jobId bump + watchdog + dispatch-seq): without bumping jobId a late
      // worker result still passes the m.jobId===this.jobId done-gate and
      // "resurrects" the deleted image (canvas back, exports re-enabled,
      // beforeunload dirty again); the watchdog's respawn path would land it a
      // second time. Mirror of restoreState's ordering.
      this._resetResultState();
      this.state.src=null;this.state.srcName='';this._srcCache=null;this.el.imgPreview.hidden=true;
      this.el.imgThumb.src=''; // release the old thumbnail data-URL string
      this.el.generateBtn.disabled=true;
      this._simpDismissed=null; // cleared source -> suggestions may resurface for the next image
      if(this.el.sizeHint)this.el.sizeHint.hidden=true;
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
    // (re)arm the 6s liveness watchdog over the pending generate job. Its
    // question is "has the worker gone SILENT (crashed or hung)", never "has
    // the job finished in 6s": every worker message — the process ack, phase
    // beats, progress of ANY job (a queued predecessor counts), scan ticks —
    // renews it, so legitimately long jobs on slow devices survive.
    // Queue-depth exemption: 6s is calibrated for a worker that is FREE to
    // start our job right away. A job queued behind in-flight scan work can
    // legitimately see more silence than that from a HEALTHY worker: the scan
    // runs one config per turn, and a config's pixel loop emits nothing (scan
    // rows pass onProgress:null; only phase boundaries beat) — the queue-wait
    // plus one heavy config blows past 6s while the worker is alive and
    // grinding, which used to terminate it mid-scan AND force a frozen sync
    // re-run. While scan work is provably still ahead (_scanAhead — set by
    // every scan-scope reply, cleared when the worker demonstrably reaches a
    // process job or the watched scan drains), the window borrows the scan
    // watchdog's own 12s budget: the app's declared tolerance for
    // scan-phase silence (a truly dead worker still trips it, just later).
    _renewWatchdog(){
      if(!this._pendingJob)return;
      clearTimeout(this._genTimer);
      this._genTimer=setTimeout(()=>this._workerFailed(this._pendingJob,'Worker 超时'),this._scanAhead?12000:6000);
    },
    // worker died (onerror) or went silent (watchdog): respawn ONCE and
    // re-dispatch the in-flight job — its imgData copy is kept detached-safe
    // for exactly this. Only a repeat failure downgrades the session to the
    // synchronous pipeline (a terminated worker used to be dropped forever:
    // one 6s hiccup and every later generate froze the UI thread).
    _workerFailed(job,reason){
      clearTimeout(this._genTimer);
      try{if(this.worker)this.worker.terminate()}catch(e){}
      this.worker=null;this._workerReady=false;
      this._workerFails=(this._workerFails||0)+1;
      // an open scan dies with the worker — close it instead of leaving a
      // progress panel that can never finish
      if(this.el.scanOverlay&&!this.el.scanOverlay.hidden)this.closeScan();
      if(this._workerFails<=1){
        this.toast(reason+'，正在重启 Worker…');
        this.initWorker();
        if(this.worker&&job&&this._pendingJob===job){
          this._renewWatchdog();
          const {imgData,gridW,gridH,mode,maxColors,metric,stock}=job;
          // same copy+transfer discipline as the first dispatch (04-P2-14):
          // the job keeps its own copy for a further sync fallback
          if(typeof ImageData==='function'&&imgData&&imgData.data){
            const send=new ImageData(new Uint8ClampedArray(imgData.data),imgData.width||gridW,imgData.height||gridH);
            this.worker.postMessage({type:'process',imgData:send,gridW,gridH,mode,maxColors,metric,stock,jobId:this.jobId},[send.data.buffer]);
          }else{
            this.worker.postMessage({type:'process',imgData,gridW,gridH,mode,maxColors,metric,stock,jobId:this.jobId});
          }
        }else if(job&&this._pendingJob===job){
          // the respawn itself failed (constructor throw / CSP'd worker):
          // without this leg the job hung forever with the loader up —
          // _genTimer was already cleared and nothing re-armed it
          this._fallbackToSync(job,reason+'，改用同步处理');
        }
        return;
      }
      this._fallbackToSync(job,reason+'，改用同步处理');
    },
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
      this.closeDrawers(); // mobile: the loader & result live behind the drawer
      this._savedClean=false; // a new result is about to land: dirty until saved
      const{gridW,gridH}=this.computeDims();
      performance.mark('beadify:gen-start');
      this.showLoader(`正在生成图纸 · ${MODE_NAMES[this.state.mode]||this.state.mode} · ${gridW}×${gridH}`);
      // result-encoding buttons encode state.result, which is still the
      // PREVIOUS grid until applyResult lands (the loader covers only the
      // canvas area — the sidebar stays clickable). Disable them for the
      // flight; every terminal path re-enables. Entry guards in the save/
      // export mixins (_pendingJob checks) cover the keyboard/other paths.
      this.setResultEnabled(false);
      // paint the loader BEFORE the synchronous downsample can freeze the
      // frame: the first generate on a >2048px source runs _capSourcePixels
      // (a full linear-light resample) inside _gridPixels — hundreds of ms
      // with the loader never drawn, because a paint can never happen inside
      // one task. Double rAF guarantees one committed loader frame first
      // (same discipline _buildScanJobs uses for its chunked loops). The seq
      // token cancels the queued dispatch if clearImage/restoreState lands
      // inside the window (a dispatched-then-dropped job would otherwise
      // race the just-restored state); rAF-less shims run inline.
      const seq=this._genSeq=(this._genSeq||0)+1;
      // P2-12 companion: _genQueued marks "a dispatch is waiting in the
      // rAF/timer window below" — the palette-switch discard in the worker
      // done handler reads it to stay quiet while a switch-triggered regen is
      // already queued behind a dead flight. kick() clears it even when the
      // dispatch was cancelled (seq bumped by clearImage/restoreState): the
      // window is over the moment kick runs, fired or not.
      const kick=()=>{this._genQueued=false;if(seq===this._genSeq&&this.state.src)this._dispatchGenerate()};
      this._genQueued=true;
      // rAF callbacks NEVER fire while the tab is hidden: the double-rAF
      // would park the kick forever — loader stuck on 正在生成 and the
      // watchdog unarmed (it only arms inside _dispatchGenerate), with no
      // timeout fallback until the tab returns. Hidden tabs dispatch on a
      // short timer instead: no paint is coming anyway, so the double-rAF's
      // purpose (let the loader paint first) is moot there. document.hidden
      // is guarded for sparse test environments where it is undefined.
      if(typeof document!=='undefined'&&document&&document.hidden===true){
        setTimeout(kick,16); // ~one frame; background timers throttle, but they FIRE — rAF does not
      }else if(typeof requestAnimationFrame==='function'){
        requestAnimationFrame(()=>requestAnimationFrame(kick));
      }else{
        kick();
      }
    },
    _dispatchGenerate(){
      const{gridW,gridH}=this.computeDims();
      const imgData=new ImageData(this._gridPixels(gridW,gridH),gridW,gridH);
      performance.mark('beadify:downsample-end');
      // keep a grid-resolution copy of the SOURCE pixels for deviation scoring
      // (must happen before any transfer below detaches a buffer)
      this._srcGrid=new Uint8ClampedArray(imgData.data);
      this.jobId++;
      if(this.worker){
        // keep a detached-safe copy on the job so the timeout / worker-error
        // fallback can still process synchronously (a transferred buffer is
        // unusable) — this copy is unavoidable: the fallback paths reuse it
        const keep=new ImageData(new Uint8ClampedArray(imgData.data),gridW,gridH);
        const stock=this.stockArrayForPalette();
        // explicit payload (no spread): keeps transfer + job payload in lockstep
        const job={imgData:keep,gridW,gridH,mode:this.state.mode,maxColors:this.state.maxColors,metric:this.state.metric,stock};
        this._pendingJob=job;
        // 04-P2-14: copy once + transfer THAT copy's buffer. The job's keep
        // copy above is reused by the watchdog/respawn fallbacks, so one copy
        // is needed regardless; what the transfer actually saves is the
        // structured clone's second full scan of the ImageData wrapper (the
        // old code transferred the ORIGINAL buffer while the message carried
        // an untransferred clone — the transfer list bought nothing)
        if(typeof ImageData==='function'){
          const send=new ImageData(new Uint8ClampedArray(keep.data),gridW,gridH);
          this.worker.postMessage({type:'process',imgData:send,gridW,gridH,mode:this.state.mode,maxColors:this.state.maxColors,metric:this.state.metric,stock,jobId:this.jobId},[send.data.buffer]);
        }else{
          // stub shims without an ImageData ctor: send the keep copy as-is
          this.worker.postMessage({type:'process',imgData:keep,gridW,gridH,mode:this.state.mode,maxColors:this.state.maxColors,metric:this.state.metric,stock,jobId:this.jobId});
        }
        // liveness watchdog (see _renewWatchdog): silent worker, not slow job
        this._renewWatchdog();
      } else {
        this.syncProcessJob({imgData,gridW,gridH,mode:this.state.mode,maxColors:this.state.maxColors,metric:this.state.metric,stock:this.stockArrayForPalette()});
      }
    },
    // full-res source pixels, cached per source canvas (load/crop/rotate swap
    // the canvas object, which invalidates the cache naturally). Above the
    // 2048 cap the cache stores a linear-light downsample instead: a 4096²
    // RGBA block is ~67MB resident for the cache's whole lifetime, while the
    // largest downstream consumer (grid resampling) targets ≤128 columns —
    // visually lossless for it, half the peak memory on low-RAM phones.
    // Pure function (unit-tested directly): ≤cap is the identity, >cap is an
    // exact linear-light area average with max edge ≤ cap.
    _capSourcePixels(data,w,h,cap){
      if(!data||Math.max(w,h)<=cap)return{data,w,h};
      const scale=cap/Math.max(w,h);
      const nw=Math.max(1,Math.round(w*scale)),nh=Math.max(1,Math.round(h*scale));
      return{data:Resample.resampleLinear(data,w,h,nw,nh),w:nw,h:nh};
    },
    _srcPixels(){
      const c=this.state.src;
      if(this._srcCache&&this._srcCache.c===c)return this._srcCache;
      try{
        const ctx=c.getContext('2d',{willReadFrequently:true});
        const raw=ctx.getImageData(0,0,c.width,c.height);
        const capped=this._capSourcePixels(raw.data,raw.width,raw.height,2048);
        this._srcCache={c,data:capped.data,w:capped.w,h:capped.h};
        return this._srcCache;
      }catch(e){return null}
    },
    // gamma-correct downscale for the bead grid: exact area average in LINEAR
    // light with alpha premultiplication (browser canvas resamples in encoded
    // sRGB, which measurably darkens high-contrast detail — checkerboard 188
    // vs 128, ΔE up to ~23 on starfield content)
    _gridPixels(gridW,gridH){
      const s=this._srcPixels();
      // s.data is the (possibly capped) raw RGBA buffer — see _capSourcePixels
      if(s)return Resample.resampleLinear(s.data,s.w,s.h,gridW,gridH);
      // readback failed (rare) — fall back to canvas resampling
      const tmp=document.createElement('canvas');tmp.width=gridW;tmp.height=gridH;
      const tctx=tmp.getContext('2d',{willReadFrequently:true});
      tctx.imageSmoothingEnabled=true;tctx.imageSmoothingQuality='high';
      tctx.drawImage(this.state.src,0,0,gridW,gridH);
      return tctx.getImageData(0,0,gridW,gridH).data;
    },
    syncProcessJob(job){
      // the sync pipeline shares the worker's code — the same input that
      // crashed the worker would throw here too, and _fallbackToSync calls
      // this from event handlers (onerror, watchdog timers) where an
      // uncaught throw leaves the loader up forever with no toast
      try{
        const out=this.syncProcess(job.imgData,job.gridW,job.gridH,job.mode,job.maxColors|0,job.stock||null,job.metric||null);
        // the sync path never reports progress — the loader's last painted
        // frame must not read as a frozen 0% bar, so fill it before the hide
        this.el.loaderBar.style.width='100%';
        // sync ran against the live palette by construction — stamp it for
        // the export gate (same contract as the worker's done branch)
        this._resultPalTok=this._palTok;
        this.onProcessDone({result:out.result,dither:out.dither,sub:out.sub,out:out.out,swaps:out.swaps,gridW:job.gridW,gridH:job.gridH,mode:job.mode,dt:'0'});
      }catch(e){
        clearTimeout(this._genTimer);
        this._pendingJob=null;
        this._genQuiet=false; // the quiet flag must not leak past a dead flight
        this.hideLoader();
        this.setResultEnabled(!!(this.state.result||this.state.src));
        this.toast('处理出错: '+((e&&e.message)||e));
      }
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
      // operation-triggered regens (mode/tier/brand/metric/限色 toggles) toast
      // their own action — the generic "已生成" would cover it 2400ms later
      if(this._genQuiet)this._genQuiet=false;
      else this.toast('图纸已生成');
    },
    applyResult(m){
      this._savedClean=false; // a freshly adopted result is unsaved work
      // record WHICH palette this result indexes — exports check the stamp
      // against the live token to catch palette switches that land after the
      // result without a regen (undo/restore realignment)
      this._resultPalTok=this._palTok;
      if(this.state.result)this.pushSnapshot(); // regenerate becomes undoable
      this.state.result=m.result;this.state.gridW=m.gridW;this.state.gridH=m.gridH;
      this.pushPattern(); // renderer always receives the view-rotated grid
      this.renderer.setCellSize(+this.el.cellSize.value);
      this.renderer.setGrid(this.el.toggleGrid.classList.contains('on'));
      this.renderer.setRuler(this.el.toggleRuler.classList.contains('on'));
      this.renderer.setBoard(this.el.toggleBoard.classList.contains('on'));
      this.invalidateCounts();
      this.fitZoom();
      this.updatePalette();this.updatePills();
      this.el.canvasWrap.hidden=false;this.el.emptyState.style.display='none';
      // re-enable the FULL result button set via the single symmetric
      // counterpart of generate()'s setResultEnabled(false). The manual list
      // that used to live here named only the seven result-encoding buttons —
      // generateBtn was missing, so the FIRST successful generate left the
      // main button disabled forever (mobile mbGenerate mirrored it dead via
      // the MutationObserver) until some error/load path reset it. The shared
      // helper is also sparse-el tolerant, unlike the bare property writes.
      this.setResultEnabled(true);
      this.el.undoBtn.disabled=this.undoStack.length===0;
      // overlays that render FROM the result must not keep showing the
      // previous pattern now that a new one landed: the loader covers only
      // the canvas area, so the sidebar assembly/shopping buttons stay
      // clickable while a generate is in flight (open-guarded at entry, but
      // an overlay opened BEFORE the regen still holds stale boards/list)
      this._refreshResultOverlays();
      this.hideLoader();
    },
    // shared by applyResult (regen landed) and _applySnapshot (undo/redo with
    // a dialog open — Ctrl+Z is processed BEFORE the overlay gate, so undo is
    // fully reachable with any dialog open): refresh whatever result-derived
    // overlay is currently visible, and kill any in-flight compare fill
    _refreshResultOverlays(){
      if(this.el.assemblyOverlay&&!this.el.assemblyOverlay.hidden&&this._refreshAssembly)this._refreshAssembly();
      if(this.el.shoppingOverlay&&!this.el.shoppingOverlay.hidden&&this.renderShopping)this.renderShopping();
      // the replace dialog holds from/picker indices into the palette the
      // result was built against; a snapshot restore realigns the palette
      // mid-dialog (undo runs before the overlay gate) — close it rather
      // than let openReplace/doReplace consume stale indices
      if(this.el.replaceOverlay&&!this.el.replaceOverlay.hidden){this.el.replaceOverlay.hidden=true;this._replaceFrom=null}
      // the compare dialog streams rows in chunks keyed to a render token.
      // The 图纸用色 tab renders FROM the result: bump-only left it showing
      // the pre-undo usage counts (or a truncated fill) until the next tab
      // flip — rebuild instead; renderCompare bumps the token itself, which
      // kills any streaming fill. The full-card tab ignores the result, so
      // the plain token bump (dying fill only) stays enough there.
      if(this.el.compareOverlay&&!this.el.compareOverlay.hidden){
        if(this._compareTab==='used'&&this.renderCompare)this.renderCompare();
        else this._cmpRenderT=(this._cmpRenderT||0)+1;
      }
      // stock overlay: regenerate after a job lands — stock edits skipped due to the pending job are re-applied there (method lives in app-stock.js; optional call: sparse harnesses/older snapshots must not throw)
      this.stockResultRefresh?.();
    },
    // sync fallback (if worker unavailable) — same shared pipeline as the worker
    syncProcess(imgData,gridW,gridH,mode,maxColors,stock,metric){
      // LUT cache handoff: the medium tier's 1MB step-4 cube is a pure
      // function of (palette, metric, gamut) — reuse it across regens of the
      // same settings instead of refilling per call (worker side mirrors this)
      if(!this._lutCache)this._lutCache={key:null,lut:null};
      return Pipeline.process({
        src:imgData.data,gridW,gridH,mode,maxColors,stock,metric,
        pal:ctx(),
        lutCache:this._lutCache,
        lutKey:(this._palTok||'')+'|'+(metric||'de2000'),
        onProgress:null
      });
    },

    fitZoom(){this.renderer.fitZoom();this.updateZoomLabel()},

    // ---- view rotation (display-only: exports/assembly/PDF keep the true orientation) ----
    rotateView(){
      this._viewRot=((this._viewRot||0)+90)%360;
      this.saveSettings();
      this.syncRotateUI();
      if(this.state.result){this.pushPattern();this.pushHeat();this.fitZoom()}
    },
    syncRotateUI(){
      const r=this._viewRot||0;
      if(this.el.rotateBtn){
        this.el.rotateBtn.classList.toggle('on',!!r);
        this.el.rotateBtn.setAttribute('aria-pressed',r?'true':'false');
        this.el.rotateBtn.title=r?`旋转显示（当前 ${r}°，点击再转 90°；导出方向不变）`:'旋转显示 90°（横屏查看图纸，导出方向不变）';
      }
    },
    // (re)push the current pattern into the renderer under the view rotation
    pushPattern(){
      const{result,gridW,gridH}=this.state;
      if(!result)return;
      const v=BeadRenderer.rotateGrid(result,gridW,gridH,this._viewRot);
      this.renderer.setData(v.data,v.w,v.h);
    },
    pushHeat(){
      if(!this.state.result)return;
      const hv=this._heatOn?BeadRenderer.rotateGrid(this._deviation||null,this.state.gridW,this.state.gridH,this._viewRot):null;
      this.renderer.setHeatmap(hv?hv.data:null);
    },

    updatePills(){
      // no result yet (initial state / after clearImage): restore the
      // placeholders instead of rendering "undefined × undefined" — toggling
      // 拼板 before any generate used to do exactly that
      if(!this.state.result){
        this.el.gridPill.textContent='— × —';
        this.el.colorPill.textContent='0 色';
        this.el.beadPill.textContent='0 豆';
        this.el.boardPill.hidden=true;
        if(this.el.canvasSummary)this.el.canvasSummary.textContent='尚未生成图纸';
        return;
      }
      const{gridW,gridH}=this.state;this.el.gridPill.textContent=`${gridW} × ${gridH}`;
      // bead count from the SAME basis as getColorCounts/statBeads (the old
      // result.filter(v=>v>=0).length counted stale indices during a
      // palette-switch regen window and allocated an O(n) copy just to count)
      const c=this.getColorCounts();
      const total=c.reduce((s,[,n])=>s+n,0);
      this.el.colorPill.textContent=`${c.length} 色`;this.el.beadPill.textContent=`${total} 豆`;
      // offscreen live-region digest of the canvas (index.html: sr-only span)
      if(this.el.canvasSummary)
        this.el.canvasSummary.textContent=`图纸 ${gridW}×${gridH}，${total} 豆，${c.length} 色`;
      const boards=this.renderer.boardCount();
      this.el.boardPill.textContent=`${boards} 板`;this.el.boardPill.hidden=false;
      this.updateQuality();
      this.pushHeat();
    },
    // cached per-result color counts (updatePills/updatePalette/export/share
    // all read this; invalidated whenever the grid mutates)
    invalidateCounts(){this._countsCache=null;this._countsTok=null;this._deviation=null;this._devStats=null},

    // ---- quality intelligence: per-cell ΔE deviation + fidelity score ----
    // deviation[i] = CIEDE2000(source pixel i, chosen bead i) against the
    // ORIGINAL image at grid resolution. Cached with the counts; recomputed
    // lazily after any mutation (edits keep scoring against the original).
    // The math lives in advisor.js (shared with the worker + Pareto scan):
    // perCell feeds the heatmap; the block-mean (2×2, linear-light average)
    // feeds the score — it measures what the eye actually integrates.
    getDevStats(){
      const src=this._srcGrid,res=this.state.result;
      if(!src||!res||src.length!==res.length*4){this._deviation=null;this._devStats=null;return null}
      if(this._devStats)return this._devStats;
      const f=Advisor.fidelity(res,src,ctx(),
        this.state.gridW,this.state.gridH);
      if(!f.perCell){this._deviation=null;this._devStats={mean:0,p95:0,none:true};return this._devStats}
      this._deviation=f.perCell;
      this._devStats={mean:f.blockMean,p95:f.blockP95,cellMean:f.mean,bad:f.bad||0};
      return this._devStats;
    },
    // score = 100 - 7·meanΔE (clamped) — delegate to the shared advisor
    // mapping (Advisor is a namespace import, always truthy; the old ternary
    // fallback was dead code)
    qualityScore(mean){
      return Advisor.scoreOf(mean);
    },
    updateQuality(){
      const st=this.state.result?this.getDevStats():null;
      if(!st||st.none){this.el.statScore.textContent='—';this.el.statScore.classList.remove('warn','hot');this.el.qualityHint.hidden=true;return}
      if(st.bad){
        // sync-path twin of the worker's palette-token gate: cells whose
        // index doesn't address the current palette (undo/restore realigned
        // it without a regen) used to score as PERFECT deviation — a score
        // over corrupted state that read better than the truth
        this.el.statScore.textContent='—';this.el.statScore.classList.remove('warn','hot');
        this.el.qualityHint.textContent='色板已切换，统计数据暂不可用，请重新生成';
        this.el.qualityHint.hidden=false;
        return;
      }
      const score=this.qualityScore(st.mean);
      this.el.statScore.textContent=score;
      this.el.statScore.classList.toggle('warn',score<75&&score>=55);
      this.el.statScore.classList.toggle('hot',score<55);
      const tips=[];
      if(score<75&&this.state.beadSize<96)tips.push('增大列数可提升细节还原');
      if(score<75&&this.state.mode!=='perfect')tips.push('「完美复现」模式配合抖动可提升渐变还原');
      const c=this.getColorCounts();
      if(c.length>40&&this.state.maxColors===0)tips.push('开启限色可减少购豆种类（当前 '+c.length+' 色）');
      this.el.qualityHint.textContent=`区域平均色差 ΔE ${st.mean.toFixed(1)} · P95 ${st.p95.toFixed(1)}`+(tips.length?' · '+tips[0]:'');
      this.el.qualityHint.hidden=false;
    },
    toggleHeatmap(){
      this._heatOn=!this._heatOn;
      this.el.heatBtn.classList.toggle('on',this._heatOn);
      this.el.heatBtn.setAttribute('aria-pressed',this._heatOn?'true':'false');
      if(this._heatOn)this.getDevStats();
      this.pushHeat();
      if(this._heatOn&&!this._deviation)this.toast('暂无偏差数据（需先从图片生成图纸）');
    },

    // ---- quality-cost advisor (Pareto scan across columns × mode) ----
    openScan(){
      if(!this.state.src){this.toast('请先上传图片');return}
      // a previous scan may still be grinding its configs inside the worker
      // queue (the seq gate drops its RESULTS, but the compute still runs and
      // delays the next generate behind it): cancel before starting a new one
      if(this.worker){try{this.worker.postMessage({type:'scanCancel'})}catch(e){}}
      this._scanSeq=(this._scanSeq||0)+1;
      this._clearScanWatchdog(); // a fresh scan starts with a clean deadline
      this.el.scanApply.disabled=true;
      this.el.scanRec.hidden=true;
      this.el.scanLegend.innerHTML='';
      this.el.scanProgress.textContent='正在准备扫描…';
      const cv=this.el.scanChart;const c=cv.getContext('2d');c.fillStyle='#141110';c.fillRect(0,0,cv.width,cv.height);
      this.el.scanOverlay.hidden=false;
      this._runScan(this._scanSeq);
    },
    closeScan(){
      if(this.el.scanOverlay.hidden)return;
      this.el.scanOverlay.hidden=true;
      // invalidate any results still in flight AND tell the worker to stop
      // grinding the remaining configs for a panel nobody is looking at
      this._scanSeq=(this._scanSeq||0)+1;
      this._clearScanWatchdog();
      if(this.worker){try{this.worker.postMessage({type:'scanCancel'})}catch(e){}}
    },
    // generate has a 6s liveness probe, but a scan that posts its jobs and
    // then goes silent (hung worker, no crash) left the panel stuck on
    // "正在扫描 x/y" forever with a disabled 应用 button. 12s, renewed by
    // every scanProgress tick — same "is the worker silent, not is it slow"
    // contract as the generate watchdog. On expiry: toast + close, and do
    // NOT restart the worker — a scan is advisory, so the conservative
    // choice is letting the user retry rather than killing an otherwise
    // healthy worker that might be mid-generate next.
    _armScanWatchdog(seq){
      this._clearScanWatchdog();
      this._scanTimer=setTimeout(()=>{
        if(seq!==this._scanSeq)return; // closed/superseded meanwhile
        this.toast('扫描超时，请重试');
        this.closeScan();
      },12000);
    },
    _clearScanWatchdog(){
      clearTimeout(this._scanTimer);
      this._scanTimer=null;
    },
    // one gamma-correct downsample per column count (linear-light area
    // average), then a job per mode; scan reflects the user's 限色 setting
    // (stock is advisory-only and ignored here)
    // Async + chunked: each downsample is a full O(w·h) pass over the source
    // (a 4096² image ×5 froze the tab — and Escape — for seconds before the
    // scan even started). One column count per macrotask, progress per block;
    // the resample itself is UNCHANGED, only the scheduling. seq (the same
    // token openScan/closeScan already use) invalidates a preparation run
    // whose panel was closed or superseded mid-loop.
    async _buildScanJobs(seq){
      const COLS=[29,48,64,96,128];
      const w=this.state.src.width,h=this.state.src.height;
      const jobs=[];
      for(let i=0;i<COLS.length;i++){
        if(seq!==this._scanSeq)return null; // closed/superseded mid-prep
        this.el.scanProgress.textContent=`正在准备扫描 ${i+1}/${COLS.length}…`;
        await new Promise(r=>setTimeout(r,0)); // yield so the overlay paints & Escape works
        if(seq!==this._scanSeq)return null;
        const cols=COLS[i];
        const gh=Math.max(1,Math.round(cols*h/w));
        const data=this._gridPixels(cols,gh);
        for(const mode of ['perfect','medium','basic'])
          jobs.push({src:new ImageData(new Uint8ClampedArray(data),cols,gh),gridW:cols,gridH:gh,mode,maxColors:this.state.maxColors,metric:this.state.metric});
      }
      return jobs;
    },
    async _runScan(seq){
      // palette identity at scan START — mirrors the worker path's PAL_TOK
      // snapshot (worker.js startScan): the sync chunked run spans macrotask
      // yields, so a brand/tier/nospec switch can land mid-scan and the
      // worker's done-gate equivalent must apply here too (the recommendation
      // would otherwise describe configs for a palette we replaced)
      const tok=this._palTok;
      let jobs;
      try{jobs=await this._buildScanJobs(seq)}
      catch(e){
        if(seq===this._scanSeq)this.el.scanProgress.textContent='扫描失败：'+((e&&e.message)||e);
        return;
      }
      if(!jobs||seq!==this._scanSeq)return; // closed/superseded while preparing
      this.el.scanProgress.textContent=`正在扫描 0/${jobs.length} 种配置…`;
      if(this.worker){
        // seq rides along: every scan reply carries it back so stale scans
        // (closed panel, superseded scan) can be dropped on arrival
        this.worker.postMessage({type:'scan',jobs,seq},jobs.map(j=>j.src.data.buffer));
        // scan work now sits in the worker's queue ahead of any generate
        // dispatched while the scan grinds (armed BEFORE the first beat: the
        // worker's done:0 scanProgress only arrives after this post races a
        // same-tick generate's watchdog arm)
        this._scanAhead=true;
        // scan watchdog (see _armScanWatchdog): silent worker, not slow scan
        this._armScanWatchdog(seq);
        return;
      }
      // no worker: cooperative chunked run — one config per macrotask so the
      // overlay paints per-config progress and Escape/close stays live. The
      // old single-shot loop froze the tab for all 15 configs (precisely in
      // the degraded sessions that lost the worker), and a throw inside it
      // stranded the modal on 正在扫描 forever with no handler
      Advisor.scanChunked(jobs,ctx(),
        (d,t)=>{if(seq===this._scanSeq)this.el.scanProgress.textContent=`正在扫描 ${d}/${t} 种配置…`},
        null, // no phase beats needed: every chunk boundary renews nothing
              // (no worker to watch) but yields the thread to paint
        ()=>new Promise(r=>setTimeout(r,0)),
        ()=>seq!==this._scanSeq)
        .then(results=>{
          if(seq!==this._scanSeq)return; // closed/superseded while chunking
          if(!results)return;            // cancelled mid-scan
          if(results.error){this.el.scanProgress.textContent='扫描失败：'+results.error;return}
          // palette-identity gate, same predicate and wording as the worker
          // scanDone branch — the sync path never had it, so a switch that
          // landed mid-scan used to adopt a recommendation scored against
          // the replaced palette
          if(tok!==undefined&&this._palTok!==undefined&&tok!==this._palTok){
            this.el.scanProgress.textContent='色板已切换，扫描结果已忽略，请重新扫描';
            return;
          }
          this._onScanDone(results);
        })
        .catch(e=>{
          // scanChunked catches per-config throws into {error}, but the then
          // chain itself can still throw (a poisoned stub el inside
          // _onScanDone/renderScanChart, a future regression): without this
          // the panel stranded on 正在扫描 forever with only an unhandled
          // rejection in the console
          if(seq===this._scanSeq)this.el.scanProgress.textContent='扫描失败：'+((e&&e.message)||e);
        });
    },
    _onScanDone(results){
      if(!results||!results.length){this.el.scanProgress.textContent='扫描失败';return}
      this._scanResults=results;
      this.renderScanChart(results);
      const MC={perfect:'#f5a623',medium:'#5eb887',basic:'#6b9fd6'};
      const MN={perfect:'完美复现',medium:'中等质量',basic:'基础呈现'};
      this.el.scanLegend.innerHTML=Object.keys(MN).map(m=>`<span class="lg"><span class="dot" style="background:${MC[m]}"></span>${MN[m]}</span>`).join('');
      const adv=Advisor.advise(results);
      if(!adv){this.el.scanProgress.textContent='扫描完成（无可推荐配置）';return}
      this._scanRec=adv.best;
      const r=this.el.scanRec;
      const fmt=x=>`${x.cols} 列 · ${MN[x.mode]}（还原度 ${x.score} · ${x.colors} 色 · ${x.beads} 豆）`;
      let alt='';
      if(adv.leaner!==adv.best&&adv.leaner)alt+=`<div class="scan-alt">更省：${fmt(adv.leaner)}</div>`;
      if(adv.finer!==adv.best&&adv.finer)alt+=`<div class="scan-alt">更精：${fmt(adv.finer)}</div>`;
      r.innerHTML=`<div class="scan-rec-main">推荐：<b>${fmt(adv.best)}</b><br>质量/成本平衡点（Pareto 前沿的边际收益拐点——再往上加豆，还原度增益开始骤降；参考尺度 ΔE ${(adv.best.refMean!=null?adv.best.refMean:adv.best.mean).toFixed(1)}）</div>${alt}`;
      r.hidden=false;
      this.el.scanApply.disabled=false;
      this.el.scanProgress.textContent='扫描完成';
    },
    renderScanChart(results){
      const cv=this.el.scanChart,dpr=window.devicePixelRatio||1;
      const W=560,H=220;
      cv.width=W*dpr;cv.height=H*dpr;cv.style.width='100%';cv.style.height=H+'px';
      const ctx=cv.getContext('2d');ctx.setTransform(dpr,0,0,dpr,0,0);
      ctx.fillStyle='#141110';ctx.fillRect(0,0,W,H);
      const padL=34,padR=12,padT=14,padB=26;
      const cols=[...new Set(results.map(r=>r.cols))].sort((a,b)=>a-b);
      const X=c=>padL+(W-padL-padR)*(cols.length>1?cols.indexOf(c)/(cols.length-1):.5);
      const Y=s=>padT+(H-padT-padB)*(1-Math.max(0,Math.min(100,s))/100);
      ctx.font='9px monospace';
      for(let s=0;s<=100;s+=25){
        ctx.strokeStyle='rgba(255,255,255,.08)';ctx.lineWidth=1;
        ctx.beginPath();ctx.moveTo(padL,Y(s));ctx.lineTo(W-padR,Y(s));ctx.stroke();
        ctx.fillStyle='rgba(240,233,224,.45)';ctx.textAlign='right';ctx.fillText(s,padL-6,Y(s)+3);
      }
      ctx.textAlign='center';ctx.fillStyle='rgba(240,233,224,.55)';
      cols.forEach(c=>ctx.fillText(c+' 列',X(c),H-8));
      const MC={perfect:'#f5a623',medium:'#5eb887',basic:'#6b9fd6'};
      for(const mode of ['perfect','medium','basic']){
        const pts=results.filter(r=>r.mode===mode).sort((a,b)=>a.cols-b.cols);
        if(!pts.length)continue;
        ctx.strokeStyle=MC[mode];ctx.lineWidth=1.6;ctx.beginPath();
        pts.forEach((p,i)=>{const x=X(p.cols),y=Y(p.score);i?ctx.lineTo(x,y):ctx.moveTo(x,y)});
        ctx.stroke();
        pts.forEach(p=>{
          ctx.fillStyle=MC[mode];ctx.beginPath();ctx.arc(X(p.cols),Y(p.score),3,0,Math.PI*2);ctx.fill();
          ctx.fillStyle='rgba(240,233,224,.5)';ctx.font='8.5px monospace';ctx.textAlign='center';
          ctx.fillText(p.colors+'色',X(p.cols),Y(p.score)-8);
        });
      }
    },
    applyScanRec(){
      const rec=this._scanRec;if(!rec)return;
      this.closeScan();
      this.state.beadSize=rec.cols;
      this.el.beadSize.value=rec.cols;
      this.updateLabels();this.updatePresetActive();this.saveSettings();
      this.computeSizeHint();
      this.selectMode(rec.mode); // persists + regenerates (src is present)
      this.toast(`已应用推荐配置：${rec.cols} 列 · 还原度 ${rec.score}`);
    },
    getColorCounts(){
      // counts are indices into ONE palette — refuse to interpret a result
      // whose palette was switched out from under it (_resultStale). This is
      // the root of the compare/shopping/export guards: the OLD in-loop
      // v>=palLen skip only helped when the NEW palette was shorter; a longer
      // one (MARD→优肯) reinterpreted every index as a different color and the
      // wrong counts/cache then fed the buy list and CSV/image exports.
      if(!this.state.result)return[];
      if(this._resultStale())return[];
      // cache hit must ALSO be palette-stamped: applyPalette swaps the palette
      // without invalidating counts, and a cache computed under the OLD token
      // must never be served under the NEW one
      if(this._countsCache&&this._countsTok===this._palTok)return this._countsCache;
      const map=new Map();
      const palLen=this.pal().length; // belt: skip out-of-range indices (shorter-new-palette case)
      for(let i=0;i<this.state.result.length;i++){const v=this.state.result[i];if(v<0||v>=palLen)continue;map.set(v,(map.get(v)||0)+1)}
      this._countsTok=this._palTok;
      this._countsCache=[...map.entries()].sort((a,b)=>b[1]-a[1]);
      return this._countsCache;
    },
    updatePalette(){
      const counts=this.getColorCounts();const list=this.el.paletteList;list.innerHTML='';
      const PAL=this.pal();
      const convBrand=this.state.conv?BRANDS.byId(this.state.conv):null;
      const max=counts[0]?.[1]||1;let total=0;
      counts.forEach(([idx,cnt])=>{
        total+=cnt;const b=PAL[idx];
        const pct=(cnt/max*100).toFixed(0);
        let convHtml='';
        if(convBrand){
          const r=convBrand.convert(b);
          const near=r.strict||r.dE<1.5;
          // every interpolated value passes esc() — this is the one innerHTML
          // assembly point that used to bypass it; today's data is the static
          // brand table (esc is a no-op on it), but a future custom/user-named
          // palette must not turn into an XSS entry
          convHtml=`<div class="pi-conv${near?' exact':''}" title="对照 ${this.esc(convBrand.name)}：${this.esc(r.entry.code)} ${this.esc(r.entry.hex)}${r.strict?' · 严格色号对照（同源色号/官方对应）':' · 近似对照 ΔE≈'+r.dE.toFixed(1)}">
            <span class="pic-swatch" style="background:${this.esc(r.entry.hex)}"></span>
            <span class="pic-brand">${this.esc(convBrand.name)}</span>
            <span class="pic-code">${this.esc(r.entry.code)}</span>
            <span class="pic-de">${r.strict?'严格':near?'同色':'ΔE '+r.dE.toFixed(0)}</span>
          </div>`;
        }
        const row=document.createElement('div');row.className='palette-item';row.dataset.idx=idx;row.tabIndex=0;row.setAttribute('role','button');
        if(idx===this.pinnedColor)row.classList.add('pinned');
        row.innerHTML=`<div class="pi-swatch" style="background:${this.esc(b.hex)}"></div>
          <div class="pi-info"><div class="pi-name">${this.esc(b.name)}</div><div class="pi-code">${b.brandName?`<span class="pi-brand-tag">${this.esc(b.brandName)}</span>`:''}${this.esc(b.code)} · ${this.esc(b.hex)}</div>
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

  // merge the feature mixins into the single App object — the ESM-era
  // replacement for the six <script> tags that used to extend window.BeadifyApp
  Object.assign(App,cloudMixin,stockMixin,shoppingMixin,assemblyMixin,editorMixin,exportMixin);

  document.addEventListener('DOMContentLoaded',()=>App.init());
  registerSW();
  loadWebFonts(); // decorative web fonts AFTER the shell paints (cold start)
  window.BeadifyApp=App; // console debugging hook (BeadifyApp.state, …)
