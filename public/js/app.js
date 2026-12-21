/* Beadify · main app controller — the single ESM entry.
   index.html loads ONLY this module; algorithm libs arrive via static imports
   and the feature mixins (app-cloud/stock/shopping/assembly/editor/export)
   merge into the App object below, replacing the old load-order-sensitive
   global script chain (the class of bug assets.test.js was written for). */
import * as BRANDS from './brands.js';
import * as CM from './colormath.js';
import * as Advisor from './advisor.js';
import * as Pipeline from './pipeline.js';
import * as Resample from './resample.js';
import * as PHYS from './physical.js';
import * as CAL from './calibrate.js';
import * as OB from './observer.js';
import {BeadRenderer} from './renderer.js';
import {gridDimensions,boardPlan,largestGridWithinBoards,fitsChart,CHART_LIMITS} from './board-plan.js';
import {Cloud} from './cloud.js';
import {setPalette,getPalette,ctx} from './colorscience.js';
import {cloudMixin} from './app-cloud.js';
import {stockMixin} from './app-stock.js';
import {shoppingMixin} from './app-shopping.js';
import {assemblyMixin} from './app-assembly.js';
import {assemblySupplyMixin} from './app-assembly-supply.js';
import {editorMixin} from './app-editor.js';
import {cutoutMixin} from './app-cutout.js';
import {silhouetteMixin} from './app-silhouette.js';
import {guardedBeadsMixin} from './app-guarded-beads.js';
import {photoPrepMixin} from './app-photo-prep.js';
import {advisorSamplingMixin} from './app-advisor-sampling.js';
import {capPhotoPixels,SOURCE_CAP} from './photo-prep.js';
import {applyCutoutAlpha} from './cutout.js';
import {PHOTO_HEADER_BYTES,normalType,genericType,heifType,photoFormat} from './photo-format.js';
import {pngDefaultPoster} from './png-default-poster.js';
import {hasHdrJpegProfile} from './jpeg-hdr-profile.js';
import {compatibleUnit,EXACT_PIXEL_LIMIT} from './exact-pixel-grid.js';
import {exportMixin} from './app-export.js';
import {portableMixin} from './app-portable.js';
import {cellEditMixin} from './app-cell-edit.js';
import {RecentChart,recentChartKey} from './recent-chart.js';
import {registerSW,loadWebFonts} from './sw-register.js';
import {BeadifyUtil as U} from './shared.js';

const $=id=>document.getElementById(id);
const STORE_KEY='beadify:settings:v3';
// mode labels (also used by the loader message and the export legend)
const MODE_NAMES={perfect:'精细复现',medium:'均衡配色',basic:'基础呈现'};
// Only the initial match supplies a numeric completion fraction. Further
// stages work for an unknown duration and use descriptive feedback instead.
const GEN_PHASES={
  subset:[1,'正在从实物色卡里选色'],gamut:[1,'正在核对照片色域'],
  dither:[2,'正在匹配豆色'],
  review:[3,'正在复核图纸'],adaptive:[3,'正在比较可用配色'],
  crown:[4,'正在优化远观效果'],apex:[4,'正在优化远观效果'],
  'craft-clean':[5,'正在整理孤珠']
};
// PHYS preset display names (physical.js keys → product copy for the report panel)
const PHYS_PRESET_NAMES={ironed:'熨烫成品',board:'未熨拼板',mini:'迷你 2.6mm'};
// every modal dialog of the app (all carry role="dialog" aria-modal="true" in
// index.html) — single source for the shortcut gate + the focus manager
const OVERLAYS=['scanOverlay','saveModal','galleryOverlay','compareOverlay','convOverlay','stockImportOverlay',
  'stockOverlay','shoppingOverlay','replaceOverlay','cropOverlay','cutoutOverlay','sourceCompareOverlay','paperOverlay','assemblyOverlay','asmSupplyOverlay','asmResetOverlay','cellEditOverlay','portableOverlay'];
const CLOSE_MODAL={
  scanOverlay:'closeScan',saveModal:'closeSaveModal',compareOverlay:'closeCompare',convOverlay:'closeConvSheet',
  stockImportOverlay:'closeStockImport',stockOverlay:'closeStock',replaceOverlay:'closeReplace',cropOverlay:'closeCrop',
  cutoutOverlay:'closeCutout',sourceCompareOverlay:'closeSourceCompare',paperOverlay:'closePaperOptions',
  assemblyOverlay:'closeAssembly',asmSupplyOverlay:'closeAsmSupply',asmResetOverlay:'closeAsmReset',
  cellEditOverlay:'closeCellEdit',portableOverlay:'closePortable',
};
// every element whose focused key semantics the global shortcut layer must
// neither override nor echo: native form/activation controls plus the ARIA
// widget roles this app renders (mode cards are role=radio, brand cards and
// toggle rows are role=button, palette rows role=button, gallery tabs
// role=tab…). role=application — the canvas itself, tabindex=0 with its own
// "方向键平移" contract — is deliberately NOT in the list: the canvas IS the
// shortcut surface (see the gate at the tail of onKey).
const chartSizeHelp='当前尺寸超出图纸范围。请降低列数，或先裁剪照片。';
// Match the solver's exact printable-alpha boundary, not thumbnail alpha.
const hasPrintableAlpha=data=>{for(let i=3;i<data.length;i+=4)if(data[i]>=128)return true;return false};
const INTERACTIVE_SEL='button,a[href],input,select,textarea,label,summary,[contenteditable],'+
  '[role=button],[role=radio],[role=checkbox],[role=switch],[role=option],[role=tab],'+
  '[role=menuitem],[role=menuitemcheckbox],[role=menuitemradio],[role=link],[role=treeitem],'+
  '[role=slider],[role=spinbutton],[role=combobox],[role=searchbox],[role=textbox]';

  const App={
    // NOTE: pinnedColor lives on the INSTANCE (this.pinnedColor — set by
    // pinColor, read by highlight/palette-render paths); it was once also
    // declared here as state.pinnedColor and NEVER read or written through
    // state — a dual-track trap for any future whole-state persistence
    state:{src:null,srcName:'',srcDims:'',mode:'perfect',beadSize:48,tier:96,brand:'mard',conv:'',nospec:true,maxColors:0,metric:'hellwig',resample:'area',dither:'fs',clean:false,pel:false,repair:false,feas:false,jps:false,hull:false,crown:true,adaptive:true,phys:true,vds:false,calib:null,calibChart:'full',visDist:1000,visPitch:5,useStock:false,stockStrict:false,stockStep:1,stockOnlyUnentered:false,asmGrid:true,asmSort:'order',asmFocus:false,asmGuide:false,beginner:true},
    el:{},renderer:null,worker:null,jobId:0,_loadSeq:0,_sourceIsPhoto:false,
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
        resampleGrid:$('resampleGrid'),resampleLabel:$('resampleLabel'),
        ditherGrid:$('ditherGrid'),ditherLabel:$('ditherLabel'),
        cleanToggleRow:$('cleanToggleRow'),toggleClean:$('toggleClean'),
        pelToggleRow:$('pelToggleRow'),togglePel:$('togglePel'),
        repairToggleRow:$('repairToggleRow'),toggleRepair:$('toggleRepair'),
        feasToggleRow:$('feasToggleRow'),toggleFeas:$('toggleFeas'),
        jpsToggleRow:$('jpsToggleRow'),toggleJps:$('toggleJps'),
        vdsToggleRow:$('vdsToggleRow'),toggleVds:$('toggleVds'),
        hullToggleRow:$('hullToggleRow'),toggleHull:$('toggleHull'),
        crownToggleRow:$('crownToggleRow'),toggleCrown:$('toggleCrown'),
        adaptiveToggleRow:$('adaptiveToggleRow'),toggleAdaptive:$('toggleAdaptive'),
        physToggleRow:$('physToggleRow'),togglePhys:$('togglePhys'),
        stockToggleRow:$('stockToggleRow'),toggleUseStock:$('toggleUseStock'),stockHint:$('stockHint'),stockOpenBtn:$('stockOpenBtn'),stockFit:$('stockFit'),stockFitSummary:$('stockFitSummary'),stockFitDetails:$('stockFitDetails'),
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
        toggleGrid:$('toggleGrid'),toggleRuler:$('toggleRuler'),toggleBoard:$('toggleBoard'),toggleReal:$('toggleReal'),
        physReport:$('physReport'),
        calibBox:$('calibBox'),calibSwatchBtn:$('calibSwatchBtn'),calibPhotoBtn:$('calibPhotoBtn'),calibFile:$('calibFile'),
        calibRef:$('calibRef'),calibOut:$('calibOut'),calibApplyRow:$('calibApplyRow'),calibApplyBtn:$('calibApplyBtn'),
        calibDiscardBtn:$('calibDiscardBtn'),calibActiveRow:$('calibActiveRow'),calibClearBtn:$('calibClearBtn'),
        calibChartRow:$('calibChartRow'),calibChartQuick:$('calibChartQuick'),calibChartFull:$('calibChartFull'),calibChartInfo:$('calibChartInfo'),
        visBox:$('visBox'),visDist:$('visDist'),visPitch:$('visPitch'),visOut:$('visOut'),
        generateBtn:$('generateBtn'),        exportPngBtn:$('exportPngBtn'),exportCsvBtn:$('exportCsvBtn'),printBtn:$('printBtn'),boardsPdfBtn:$('boardsPdfBtn'),
        paperOptionsBtn:$('paperOptionsBtn'),paperOverlay:$('paperOverlay'),paperClose:$('paperClose'),paperColor:$('paperColor'),
        paperMono:$('paperMono'),paperScale:$('paperScale'),paperPitchPanel:$('paperPitchPanel'),paperPitch:$('paperPitch'),paperFormat:$('paperFormat'),paperFootprint:$('paperFootprint'),paperReceipt:$('paperReceipt'),paperFixedHint:$('paperFixedHint'),paperDownload:$('paperDownload'),paperBlankOption:$('paperBlankOption'),paperSkipBlank:$('paperSkipBlank'),paperBlankLabel:$('paperBlankLabel'),paperSingleOption:$('paperSingleOption'),paperSingle:$('paperSingle'),
        canvas:$('beadCanvas'),canvasWrap:$('canvasWrap'),canvasScroll:$('canvasScroll'),canvasStage:$('canvasStage'),
        canvasArea:$('canvasArea'),emptyState:$('emptyState'),startCard:$('startCard'),esUpload:$('esUpload'),esSample:$('esSample'),
        sourceReady:$('sourceReady'),sourceReadyImage:$('sourceReadyImage'),sourceReadyName:$('sourceReadyName'),sourceReadyDims:$('sourceReadyDims'),sourceReadyHdr:$('sourceReadyHdr'),sourceReadyTitle:$('sourceReadyTitle'),
        sourceExtra:$('sourceExtra'),sourceExtraActive:$('sourceExtraActive'),esGenerate:$('esGenerate'),esCrop:$('esCrop'),esReplace:$('esReplace'),esCraft:$('esCraft'),
        esCutout:$('esCutout'),esRestoreBackground:$('esRestoreBackground'),
        cutoutOverlay:$('cutoutOverlay'),cutoutClose:$('cutoutClose'),cutoutCancel:$('cutoutCancel'),cutoutCanvas:$('cutoutCanvas'),
        cutoutInfo:$('cutoutInfo'),cutoutTolerance:$('cutoutTolerance'),cutoutToleranceLabel:$('cutoutToleranceLabel'),
        cutoutAuto:$('cutoutAuto'),cutoutApply:$('cutoutApply'),
        boardPlanChoices:$('boardPlanChoices'),boardPlanSummary:$('boardPlanSummary'),pixelGridChoice:$('pixelGridChoice'),
        resultActions:$('resultActions'),sessionDraftNotice:$('sessionDraftNotice'),sessionDraftRestore:$('sessionDraftRestore'),sourceCompareBtn:$('sourceCompareBtn'),sourceCompareCrop:$('sourceCompareCrop'),sourceResultNotice:$('sourceResultNotice'),sourceBuildFeedback:$('sourceBuildFeedback'),sourceCompareOverlay:$('sourceCompareOverlay'),
        sourceCompareClose:$('sourceCompareClose'),sourceCompareImage:$('sourceCompareImage'),sourceComparePattern:$('sourceComparePattern'),
        sourceComparePatternCaption:$('sourceComparePatternCaption'),sourceComparePair:$('sourceComparePair'),
        sourceViewControls:$('sourceViewControls'),sourceViewChoices:$('sourceViewChoices'),sourceViewOpen:$('sourceViewOpen'),
        sourceViewPair:$('sourceViewPair'),sourceViewPhoto:$('sourceViewPhoto'),sourceViewChart:$('sourceViewChart'),
        sourceCompareDownload:$('sourceCompareDownload'),sourceCompareFeedback:$('sourceCompareFeedback'),silhouettePanel:$('silhouettePanel'),silhouetteCheck:$('silhouetteCheck'),
        silhouetteActions:$('silhouetteActions'),silhouetteStatus:$('silhouetteStatus'),silhouetteMark:$('silhouetteMark'),
        silhouetteApply:$('silhouetteApply'),silhouetteCancel:$('silhouetteCancel'),
        guardPanel:$('guardPanel'),guardCheck:$('guardCheck'),guardContourCheck:$('guardContourCheck'),guardStatus:$('guardStatus'),guardActions:$('guardActions'),
        guardApply:$('guardApply'),guardCancel:$('guardCancel'),guardMark:$('guardMark'),
        sourceCompareMetrics:$('sourceCompareMetrics'),sourceCompareCraft:$('sourceCompareCraft'),
        gridPill:$('gridPill'),colorPill:$('colorPill'),beadPill:$('beadPill'),boardPill:$('boardPill'),
        canvasSummary:$('canvasSummary'),
        paletteList:$('paletteList'),statColors:$('statColors'),statBeads:$('statBeads'),statScore:$('statScore'),statSingles:$('statSingles'),qualityHint:$('qualityHint'),
        scanBtn:$('scanBtn'),scanOverlay:$('scanOverlay'),scanClose:$('scanClose'),scanChart:$('scanChart'),
        scanLegend:$('scanLegend'),scanRec:$('scanRec'),scanApply:$('scanApply'),scanProgress:$('scanProgress'),
        scanDetails:$('scanDetails'),scanRows:$('scanRows'),scanAnnounce:$('scanAnnounce'),
        simplifyBox:$('simplifyBox'),
        convSelect:$('convSelect'),convCur:$('convCur'),convTableBtn:$('convTableBtn'),
        convOverlay:$('convOverlay'),convClose:$('convClose'),convList:$('convList'),
        compareOverlay:$('compareOverlay'),compareClose:$('compareClose'),compareWrap:$('compareWrap'),compareTabs:$('compareTabs'),
        compareBrand:$('compareBrand'),compareFilter:$('compareFilter'),compareExport:$('compareExport'),compareExportImg:$('compareExportImg'),
        loader:$('loader'),loaderText:$('loaderText'),loaderPercent:$('loaderPercent'),loaderBar:$('loaderBar'),photoPrepCancel:$('photoPrepCancel'),
        toast:$('toast'),hoverTip:$('hoverTip'),htSwatch:$('htSwatch'),htName:$('htName'),htCode:$('htCode'),htConv:$('htConv'),
        zoomIn:$('zoomIn'),zoomOut:$('zoomOut'),zoomFit:$('zoomFit'),zoomDisplay:$('zoomDisplay'),
        heatBtn:$('heatBtn'),rotateBtn:$('rotateBtn'),diagramTools:$('diagramTools'),diagramToolsSummary:$('diagramToolsSummary'),
        mbControls:$('mbControls'),mbPalette:$('mbPalette'),mbGenerate:$('mbGenerate'),mbNativeIntake:$('mbNativeIntake'),drawerScrim:$('drawerScrim'),
        saveCloudBtn:$('saveCloudBtn'),saveLocalBtn:$('saveLocalBtn'),galleryBtn:$('galleryBtn'),
        cellEditBtn:$('cellEditBtn'),cellEditOverlay:$('cellEditOverlay'),cellEditClose:$('cellEditClose'),
        cellEditOverview:$('cellEditOverview'),cellEditY:$('cellEditY'),cellEditX:$('cellEditX'),
        cellEditActive:$('cellEditActive'),cellEditWindow:$('cellEditWindow'),cellEditColor:$('cellEditColor'),
        cellEditReason:$('cellEditReason'),cellEditApply:$('cellEditApply'),cellEditNotice:$('cellEditNotice'),
        cellEditReplacement:$('cellEditReplacement'),cellEditReplacementHint:$('cellEditReplacementHint'),cellEditReplacementBtn:$('cellEditReplacementBtn'),
        portableOpen:$('portableOpen'),portableOverlay:$('portableOverlay'),portableClose:$('portableClose'),
        portableDownload:$('portableDownload'),portableCurrent:$('portableCurrent'),portableInput:$('portableInput'),
        portableStatus:$('portableStatus'),portablePreview:$('portablePreview'),portableMeta:$('portableMeta'),
        portableCanvas:$('portableCanvas'),portableChoose:$('portableChoose'),portableApply:$('portableApply'),portableWarning:$('portableWarning'),
        saveModal:$('saveModal'),saveModalClose:$('saveModalClose'),saveName:$('saveName'),
        savePreviewMeta:$('savePreviewMeta'),saveCancel:$('saveCancel'),saveConfirm:$('saveConfirm'),
        saveResult:$('saveResult'),shareLink:$('shareLink'),copyLinkBtn:$('copyLinkBtn'),
        galleryOverlay:$('galleryOverlay'),galleryClose:$('galleryClose'),galleryGrid:$('galleryGrid'),galleryMore:$('galleryMore'),
        galTabs:$('galTabs'),galTabCloud:$('galTabCloud'),galTabLocal:$('galTabLocal'),
        esRestore:$('esRestore'),
        replaceOverlay:$('replaceOverlay'),replaceClose:$('replaceClose'),replaceFrom:$('replaceFrom'),replaceSearch:$('replaceSearch'),replaceStatus:$('replaceStatus'),colorPicker:$('colorPicker'),
        undoBtn:$('undoBtn'),
        cropOverlay:$('cropOverlay'),cropClose:$('cropClose'),cropCanvas:$('cropCanvas'),cropPointHint:$('cropPointHint'),cropCursorStatus:$('cropCursorStatus'),cropStage:$('cropStage'),
        cropRotL:$('cropRotL'),cropRotR:$('cropRotR'),cropSquare:$('cropSquare'),cropInfo:$('cropInfo'),cropPlan:$('cropPlan'),cropSkip:$('cropSkip'),cropApply:$('cropApply'),
        assemblyBtn:$('assemblyBtn'),assemblyOverlay:$('assemblyOverlay'),assemblyPanel:$('assemblyPanel'),asmClose:$('asmClose'),asmStage:$('asmStage'),asmCanvas:$('asmCanvas'),
        asmBoardLabel:$('asmBoardLabel'),asmRowLabel:$('asmRowLabel'),asmShowGrid:$('asmShowGrid'),asmReset:$('asmReset'),
        asmResetOverlay:$('asmResetOverlay'),asmResetScope:$('asmResetScope'),asmResetError:$('asmResetError'),
        asmResetCancel:$('asmResetCancel'),asmResetConfirm:$('asmResetConfirm'),
        asmSortBtn:$('asmSortBtn'),asmFocusBtn:$('asmFocusBtn'),asmGuideBtn:$('asmGuideBtn'),
        asmGuidePanel:$('asmGuidePanel'),asmGuideStrip:$('asmGuideStrip'),
        asmColors:$('asmColors'),asmPrev:$('asmPrev'),asmNext:$('asmNext'),asmPrevBoard:$('asmPrevBoard'),asmNextBoard:$('asmNextBoard'),
        asmProgressFill:$('asmProgressFill'),asmProgress:$('asmProgress'),asmHint:$('asmHint'),asmUnmark:$('asmUnmark'),
        asmMapPanel:$('asmMapPanel'),asmMapToggle:$('asmMapToggle'),asmBoardMap:$('asmBoardMap'),
        asmSupplyOverlay:$('asmSupplyOverlay'),asmSupplyBtn:$('asmSupplyBtn'),asmSupplyClose:$('asmSupplyClose'),
        asmSupplyMeta:$('asmSupplyMeta'),asmSupplyQuery:$('asmSupplyQuery'),asmSupplyList:$('asmSupplyList'),
        asmSupplyCopy:$('asmSupplyCopy'),asmSupplyDownload:$('asmSupplyDownload'),asmSupplyFallback:$('asmSupplyFallback'),asmSupplyNotice:$('asmSupplyNotice'),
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
      this._renderCalibState(); // calibration card: restore visibility/radios/active state after settings load
      this._renderVis(); // observer card: restore distance/pitch + critical table after settings load
      this.applyBeginner();
      this.buildBrands();
      this.buildTiers();
      this.buildMaxColors();
      this.buildMetrics();
      this.buildResample();
      this.buildDither();
      this.updateStockHint();
      this.updateConvOptions();
      this.initWorker();
      this.bind();
      this.updateLabels();
      // The native chooser and intake shell can leave one explicit local photo
      // selected before boot. The normal listeners now own subsequent intake.
      window.dispatchEvent(new window.Event('beadify:intake-ready'));
      // Adopt the staged photo before any automatic restore/share route.
      const alreadyPicked=this._consumePickedPhoto();
      if(!alreadyPicked){
        const sid=Cloud.sharedId();
        if(sid)this.loadShared(sid);
        else this.checkLocalSaved();
      }
      // PWA manifest shortcut「打开画廊」lands on ./?gallery=1 — open the
      // gallery once bind()'s overlay manager is armed (next tick)
      if(!alreadyPicked&&typeof location!=='undefined'&&location.search&&new URLSearchParams(location.search).get('gallery')==='1')
        setTimeout(()=>this.openGallery(),0);
    },

    // ---- cloud ----
    saveSettings(){
      const s={mode:this.state.mode,beadSize:this._compactBoardWidth?.previous??this.state.beadSize,cellSize:+this.el.cellSize.value,tier:this.state.tier,
        brand:this.state.brand,mixIds:this.state.brand==='mix'?BRANDS.MIX.ids:null,conv:this.state.conv,nospec:this.state.nospec,maxColors:this.state.maxColors,metric:this.state.metric,resample:this.state.resample,dither:this.state.dither,clean:this.state.clean,pel:this.state.pel,repair:this.state.repair,feas:this.state.feas,jps:this.state.jps,hull:this.state.hull,crown:this.state.crown,adaptive:this.state.adaptive,phys:this.state.phys,vds:this.state.vds,useStock:this.state.useStock,
        calib:this.state.calib?{mode:this.state.calib.mode||'affine',kc:this.state.calib.kc,add:this.state.calib.add,
          per:this.state.calib.mode==='per'&&this.state.calib.per?Array.from(this.state.calib.per):null,
          meta:this.state.calib.meta||null}:null,
        calibChart:this.state.calibChart==='quick'?'quick':'full',
        visDist:[300,500,1000,1500,2300,4600,6500].includes(+this.state.visDist)?+this.state.visDist:1000,
        visPitch:+this.state.visPitch===2.6?2.6:5,
        calibSwatch:this._calibSwatch?{labels:Array.from(this._calibSwatch.labels),size:this._calibSwatch.size,ring:this._calibSwatch.ring,full:this._calibSwatch.full,tok:this._calibSwatch.tok||''}:null,
        stockStrict:this.state.stockStrict,stockStep:this.state.stockStep,stockOnlyUnentered:this.state.stockOnlyUnentered,
        asmGrid:this.state.asmGrid,asmSort:this.state.asmSort,asmFocus:this.state.asmFocus,asmGuide:this.state.asmGuide,
        beginner:this.state.beginner,
        showGrid:this.el.toggleGrid.classList.contains('on'),
        showRuler:this.el.toggleRuler.classList.contains('on'),
        showBoard:this.el.toggleBoard.classList.contains('on'),
        showReal:this.el.toggleReal?this.el.toggleReal.classList.contains('on'):false,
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
      if(['de2000','oklab','itp','hellwig','hybrid','hyab'].includes(s.metric))this.state.metric=s.metric;
      if(['area','dominant','nearest'].includes(s.resample))this.state.resample=s.resample;
      if(['fs','blue','bayer','none'].includes(s.dither))this.state.dither=s.dither;
      if(typeof s.clean==='boolean'||s.clean==='contour')this.state.clean=s.clean;
      if(typeof s.pel==='boolean')this.state.pel=s.pel;
      if(typeof s.repair==='boolean')this.state.repair=s.repair;
      if(typeof s.feas==='boolean')this.state.feas=s.feas;
      if(typeof s.jps==='boolean')this.state.jps=s.jps;
      if(typeof s.hull==='boolean')this.state.hull=s.hull;
      if(typeof s.crown==='boolean')this.state.crown=s.crown;
      if(typeof s.adaptive==='boolean')this.state.adaptive=s.adaptive;
      if(typeof s.phys==='boolean')this.state.phys=s.phys;
      // VDS (round 32): the viewing-distance solver rides the VIS geometry
      // (visDist/visPitch below); the toggle itself is a plain boolean
      if(typeof s.vds==='boolean')this.state.vds=s.vds;
      // photometric calibration (rounds 29-30): the measured affine pair
      // (kc, add) + optional per-color table (mode 'per') + fit diagnostics,
      // applied as phys:{measured:…} by _physOpt. Validated hard — a corrupted
      // store must fall back to the nominal preset, never silently
      // mis-compensate every future generation.
      if(s.calib&&Number.isFinite(+s.calib.kc)&&+s.calib.kc>0&&+s.calib.kc<=1.05&&
         /^#[0-9a-f]{6}$/i.test(String(s.calib.add))){
        const m=s.calib.meta||{};
        let per=null;
        if(s.calib.mode==='per'&&Array.isArray(s.calib.per)&&s.calib.per.length>=9&&s.calib.per.length%3===0&&
           s.calib.per.every(v=>typeof v==='number'&&Number.isFinite(v)&&v>=0&&v<=2))
          per=s.calib.per.map(v=>+v);
        // 'per' survives only with a validated table — a corrupt table
        // degrades the record to its still-valid affine pair
        const mode=per?'per':'affine';
        this.state.calib={mode,kc:+s.calib.kc,add:String(s.calib.add),per,
          meta:{residDE:+m.residDE||0,nullDE:+m.nullDE||0,r2:+m.r2||0,n:+m.n||0,R:+m.R||0,at:+m.at||0,
            gamma:+m.gamma||1,fieldOk:!!m.fieldOk,fieldRange:+m.fieldRange||0,
            perMeanDE:+m.perMeanDE||0,perMaxDE:+m.perMaxDE||0,perN:+m.perN||0,
            tok:typeof m.tok==='string'?m.tok:''}};
      }
      if(s.calibChart==='quick'||s.calibChart==='full')this.state.calibChart=s.calibChart;
      // VIS (round 31): viewing distance + bead pitch for the CSF observer
      if([300,500,1000,1500,2300,4600,6500].includes(+s.visDist))this.state.visDist=+s.visDist;
      if(+s.visPitch===2.6||+s.visPitch===5)this.state.visPitch=+s.visPitch;
      if(s.calibSwatch&&Array.isArray(s.calibSwatch.labels)&&s.calibSwatch.labels.every(v=>Number.isInteger(v)&&v>=0)&&
         Number.isInteger(s.calibSwatch.size)&&s.calibSwatch.size>=3&&s.calibSwatch.size<=24&&
         s.calibSwatch.labels.length===s.calibSwatch.size*s.calibSwatch.size){
        this._calibSwatch={labels:Int32Array.from(s.calibSwatch.labels),size:s.calibSwatch.size,
          ring:s.calibSwatch.ring|0,full:(s.calibSwatch.size|0)+2,tok:String(s.calibSwatch.tok||'')};
      }
      if(typeof s.useStock==='boolean')this.state.useStock=s.useStock;
      if(typeof s.stockStrict==='boolean')this.state.stockStrict=s.stockStrict;
      if(typeof s.stockStep==='number'&&[1,10,50].includes(s.stockStep))this.state.stockStep=s.stockStep;
      if(typeof s.stockOnlyUnentered==='boolean')this.state.stockOnlyUnentered=s.stockOnlyUnentered;
      if(typeof s.asmGrid==='boolean')this.state.asmGrid=s.asmGrid;
      if(s.asmSort==='order'||s.asmSort==='count')this.state.asmSort=s.asmSort;
      if(typeof s.asmFocus==='boolean')this.state.asmFocus=s.asmFocus;
      if(typeof s.asmGuide==='boolean')this.state.asmGuide=s.asmGuide;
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
      this.updateResampleLabel();
      this.updateDitherLabel();
      this.syncCleanupUI();
      this.setSwitch('togglePel',this.state.pel);
      this.setSwitch('toggleRepair',this.state.repair);
      this.setSwitch('toggleFeas',this.state.feas);
      this.setSwitch('toggleJps',this.state.jps);
      this.setSwitch('toggleHull',this.state.hull);
      this.setSwitch('toggleCrown',this.state.crown);
      this.setSwitch('toggleAdaptive',this.state.adaptive);
      this.setSwitch('togglePhys',this.state.phys);
      this.setSwitch('toggleVds',this.state.vds);
      // sync solver-row aria-pressed to state (setSwitch only toggles the class;
      // the HTML attribute is just the pre-JS default — returning users may have
      // saved a different choice, so reconcile here for screen readers)
      for(const [rowKey,flag] of [['pelToggleRow','pel'],['repairToggleRow','repair'],['feasToggleRow','feas'],['jpsToggleRow','jps'],['hullToggleRow','hull'],['crownToggleRow','crown'],['adaptiveToggleRow','adaptive'],['physToggleRow','phys'],['vdsToggleRow','vds']]){
        if(this.el[rowKey])this.el[rowKey].setAttribute('aria-pressed',this.state[flag]?'true':'false');
      }
      // apply brand + tier to palette BEFORE first generate
      this.applyPalette();
      this.syncModeAria();
      this.updateSpecToggle();
      this.setSwitch('toggleGrid',s.showGrid!==false);
      this.setSwitch('toggleRuler',s.showRuler===true);
      this.setSwitch('toggleBoard',s.showBoard!==false);
      if(this.el.toggleReal)this.setSwitch('toggleReal',s.showReal===true);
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
      // palette switch: the chart-size info line and the stale-calibration
      // markers both depend on the live palette — refresh the card
      if(this._calibSwatch&&this._calibSwatch.tok&&this._calibSwatch.tok!==this._palTok)
        this._renderCalibOut(); // mark a persisted swatch as stale immediately
      this._renderCalibState?.();
      this._renderVis?.(); // the observer judges via _advPal — palette-dependent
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
        const worker=this.worker=new Worker('js/worker.js?v=e6d6541a',{type:'module'});
        this._workerReady=false;
        this._scanAhead=false; // fresh worker = empty queue (respawn paths reuse this)
        // onerror fires for load failures AND runtime crashes — classify:
        //  - before 'ready': the script never parsed (404/syntax). A fresh
        //    Worker hits the same wall, so sync fallback is permanent.
        //  - after 'ready': the worker died MID-JOB; the feature itself is
        //    fine. Respawn once and re-dispatch the in-flight job (its
        //    imgData copy is kept detached-safe for exactly this); only a
        //    repeat crash downgrades to sync for the rest of the session.
        worker.onerror=()=>{
          if(this.worker!==worker)return;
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
        worker.onmessage=e=>{
          if(this.worker!==worker)return;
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
            if(m.jobId===this.jobId&&!this._genQueued)this.paintGenerationProgress(m.p);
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
            if(m.jobId===this.jobId&&!this._genQueued)this.paintGenerationPhase(m.phase);
            this._renewWatchdog();return
          }
          if(m.type==='done'&&m.jobId===this.jobId){
            const completed=this._pendingJob;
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
            this.rememberChart(completed,m);
            this.onProcessDone(m,completed?.imgData?.data);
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

    _consumePickedPhoto(){
      const input=this.el.fileInput,f=input.files?.[0];
      if(!f)return false;
      input.value=''; // keep same-file replacement possible after every choice
      this.loadFile(f);
      return true;
    },

    // ---- events ----
    bind(){
      // beginner mode
      this.el.beginnerToggle.addEventListener('click',()=>this.toggleBeginner());
      // file
      this.el.dropzone.addEventListener('click',()=>this.el.fileInput.click());
      this.el.dropzone.addEventListener('keydown',e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();this.el.fileInput.click()}});
      this.el.esSample.addEventListener('click',()=>this.loadImage('assets/sample-earth.jpg','地球 · NASA 阿波罗 17 号',{sample:true}));
      this.el.esSample.disabled=false;
      this.el.esReplace.addEventListener('click',()=>this.el.fileInput.click());
      this.el.esGenerate.addEventListener('click',e=>this.photoPrimaryAction(e));
      // Do not redirect somebody who starts to navigate while generation is
      // running. Keyboard activation only offers a landing when focus was lost
      // along with the old, now-hidden Generate action.
      document.addEventListener('focusin',e=>{
        const pending=this._firstChartKeyboardLanding;
        if(pending&&e.target!==pending.trigger&&e.target!==document.body)this._firstChartKeyboardLanding=null;
      });
      document.addEventListener('pointerdown',()=>{this._firstChartKeyboardLanding=null},{capture:true});
      this.el.esCrop.addEventListener('click',()=>this.openCrop());
      this.el.esCraft.addEventListener('click',()=>this.toggleCraft(false));
      this.el.boardPlanChoices.addEventListener('click',e=>{
        const b=e.target.closest('button[data-budget]');
        if(b)this.selectBoardBudget(+b.dataset.budget);
      });
      this.el.pixelGridChoice?.addEventListener('click',()=>this.choosePixelGrid());
      this.el.sourceCompareBtn.addEventListener('click',()=>this.photoResultIsOld()?this.openCrop():this.openSourceCompare());
      this.el.sourceCompareCrop?.addEventListener('click',()=>this.openCrop(true));
      this.el.sourceCompareDownload?.addEventListener('click',()=>{
        if(this.el.sourceCompareOverlay.hidden||!this.el.guardActions?.hidden||!this.el.silhouetteActions?.hidden)return;
        this.exportBoardsPdf({comparison:true});
      });
      this.el.sourceViewOpen?.addEventListener('click',()=>this.setSourceProofView('chart',true));
      this.el.sourceViewPair?.addEventListener('click',()=>this.setSourceProofView('',true));
      this.el.sourceViewPhoto?.addEventListener('click',()=>this.setSourceProofView('photo'));
      this.el.sourceViewChart?.addEventListener('click',()=>this.setSourceProofView('chart'));
      if(typeof window.matchMedia==='function'){
        // A lone canvas only helps when its chooser and more artwork fit.
        // The lower bound grows with the width of the paired canvases.
        this._sourceProofNarrow=window.matchMedia('(max-width: 520px) and (min-height: calc(247px + 43vw))');
        this._sourceProofNarrow.addEventListener?.('change',()=>{
          if(!this.el.sourceCompareOverlay.hidden)this.setSourceProofView('');
        });
      }
      this.el.sourceCompareCraft.addEventListener('click',()=>this.toggleCraft(true));
      this.el.sourceCompareClose.addEventListener('click',()=>this.closeSourceCompare());
      this.el.sourceCompareOverlay.addEventListener('click',e=>{if(e.target===this.el.sourceCompareOverlay)this.closeSourceCompare()});
      this.el.fileInput.addEventListener('change',()=>this._consumePickedPhoto());
      this.el.imgRemove.addEventListener('click',()=>this.clearImage());
      ['dragenter','dragover'].forEach(ev=>this.el.dropzone.addEventListener(ev,e=>{e.preventDefault();this.el.dropzone.classList.add('dragover')}));
      ['dragleave','drop'].forEach(ev=>this.el.dropzone.addEventListener(ev,e=>{e.preventDefault();this.el.dropzone.classList.remove('dragover')}));
      this.el.dropzone.addEventListener('drop',e=>{const f=e.dataTransfer.files[0];if(f)this.loadFile(f)});
      // keyboard file paste — gated on overlays: pasting into a focused dialog
      // (e.g. the stock-import textarea) used to swap the image and pop the
      // crop editor BEHIND that dialog
      window.addEventListener('paste',e=>{
        if(this._anyOverlayOpen()||e.target?.closest?.('input,textarea,select,[contenteditable]'))return;
        const items=e.clipboardData?.items;if(!items)return;
        // getAsFile() returns null for kind==='string' image items (apps that
        // paste rich text/URLs) — loadFile(null) used to throw synchronously
        for(const it of items)if(it.kind==='file'&&(normalType(it.type).startsWith('image/')||genericType(normalType(it.type)))){
          const f=it.getAsFile();
          if(f){e.preventDefault();this.loadFile(f);break}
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
        if(this._sessionDraft||(this.state.result&&!this._savedClean)){e.preventDefault();e.returnValue=''}
      });

      this.el.sessionDraftRestore?.addEventListener('click',()=>this.restoreSessionDraft());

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
      if(this.el.resampleGrid)this.el.resampleGrid.addEventListener('click',e=>{const b=e.target.closest('.metric-btn');if(b)this.selectResample(b.dataset.resample)});
      if(this.el.ditherGrid)this.el.ditherGrid.addEventListener('click',e=>{const b=e.target.closest('.metric-btn');if(b)this.selectDither(b.dataset.dither)});
      if(this.el.cleanToggleRow){
        this.el.cleanToggleRow.addEventListener('click',()=>this.toggleClean());
        this.el.cleanToggleRow.addEventListener('keydown',e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();this.toggleClean()}});
      }
      for(const [rowKey,flag] of [['pelToggleRow','pel'],['repairToggleRow','repair'],['feasToggleRow','feas'],['jpsToggleRow','jps'],['hullToggleRow','hull'],['crownToggleRow','crown'],['adaptiveToggleRow','adaptive'],['physToggleRow','phys'],['vdsToggleRow','vds']]){
        const row=this.el[rowKey];if(!row)continue;
        row.addEventListener('click',()=>this.toggleSolver(flag));
        row.addEventListener('keydown',e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();this.toggleSolver(flag)}});
      }
      // photometric calibration (rounds 29-30): chart generation + photo fit.
      // The photo NEVER routes through loadFile — it must not replace the
      // working source image; it is analysis input only.
      if(this.el.calibSwatchBtn)this.el.calibSwatchBtn.addEventListener('click',()=>this._genCalibSwatch());
      if(this.el.calibPhotoBtn)this.el.calibPhotoBtn.addEventListener('click',()=>{if(this.el.calibFile)this.el.calibFile.click()});
      // chart mode radios (round 30): full-palette per-color chart (default)
      // vs quick 6×6 representative swatch (affine pair only)
      if(this.el.calibChartFull)this.el.calibChartFull.addEventListener('change',()=>{if(this.el.calibChartFull.checked){this.state.calibChart='full';this.saveSettings();this._renderCalibState()}});
      if(this.el.calibChartQuick)this.el.calibChartQuick.addEventListener('change',()=>{if(this.el.calibChartQuick.checked){this.state.calibChart='quick';this.saveSettings();this._renderCalibState()}});
      if(this.el.calibFile)this.el.calibFile.addEventListener('change',e=>{
        const f=e.target.files&&e.target.files[0];e.target.value='';
        if(f)this._onCalibPhoto(f);
      });
      if(this.el.calibApplyBtn)this.el.calibApplyBtn.addEventListener('click',()=>this._applyCalib());
      if(this.el.calibDiscardBtn)this.el.calibDiscardBtn.addEventListener('click',()=>{this._calibFit=null;this._renderCalibOut()});
      if(this.el.calibClearBtn)this.el.calibClearBtn.addEventListener('click',()=>this._clearCalib());
      // VIS observer (round 31): distance/pitch drive the critical-distance
      // table + this pattern's CSF-weighted error; the card serves phys
      if(this.el.visDist)this.el.visDist.addEventListener('change',()=>{this.state.visDist=+this.el.visDist.value||1000;this.saveSettings();this._renderVis()});
      if(this.el.visPitch)this.el.visPitch.addEventListener('change',()=>{this.state.visPitch=+this.el.visPitch.value||5;this.saveSettings();this._renderVis()});

      // bead size slider (live label, debounced regen)
      let sizeTimer;
      // did the 400ms debounce already regenerate since the last drag tick?
      // Pausing mid-drag ≥400ms fires it; release then fired 'change' too —
      // two generates + a junk undo snapshot for one gesture. The flag makes
      // 'change' the fallback, never the echo.
      let sizeDebounced=false;
      this.el.beadSize.addEventListener('input',()=>{this.setManualColumns(+this.el.beadSize.value);sizeDebounced=false;clearTimeout(sizeTimer);sizeTimer=setTimeout(()=>{sizeDebounced=true;this.computeSizeHint();if(this.state.src)this.generate()},400)});
      // persist on release, THEN maybe regenerate (same order as the presets
      // path below): the old else-branch only saved when there was NO image,
      // so a slider tweak + generate + close lost the setting
      this.el.beadSize.addEventListener('change',()=>{clearTimeout(sizeTimer);this.computeSizeHint();this.saveSettings();if(this.state.src&&!sizeDebounced)this.generate()});
      // presets
      this.el.beadPresets.addEventListener('click',e=>{const b=e.target.closest('button');if(!b)return;this.setManualColumns(+b.dataset.val);this.saveSettings();this.computeSizeHint();if(this.state.src)this.generate()});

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
      if(this.el.toggleReal)bindToggle('toggleReal',b=>this.renderer.setRealism(b));

      // buttons
      this.el.generateBtn.addEventListener('click',e=>this.generate(e));
      // zoom
      this.el.zoomIn.addEventListener('click',()=>{this.renderer.setZoom(this.renderer.zoom*1.2);this.updateZoomLabel()});
      this.el.zoomOut.addEventListener('click',()=>{this.renderer.setZoom(this.renderer.zoom/1.2);this.updateZoomLabel()});
      this.el.zoomFit.addEventListener('click',()=>this.fitZoom());
      this.el.heatBtn.addEventListener('click',()=>this.toggleHeatmap());
      this.el.rotateBtn.addEventListener('click',()=>this.rotateView());
      const tools=this.el.diagramTools;
      if(tools){
        const dismiss=target=>{
          if(tools.open&&target&&!tools.contains(target)&&!this._anyOverlayOpen())tools.open=false;
        };
        document.addEventListener('pointerdown',e=>dismiss(e.target));
        tools.addEventListener('focusout',e=>dismiss(e.relatedTarget));
      }
      // quality-cost advisor
      this.el.scanBtn.addEventListener('click',()=>this.openScan());
      this.el.scanClose.addEventListener('click',()=>this.closeScan());
      this.el.scanOverlay.addEventListener('click',e=>{if(e.target===this.el.scanOverlay)this.closeScan()});
      this.el.scanApply.addEventListener('click',()=>this.applyScanRec());
      const refreshScanChart=()=>{
        if(this._scanResults?.length&&!this.el.scanOverlay.hidden&&this.el.scanDetails?.open)
          this.renderScanChart(this._scanResults);
      };
      this.el.scanDetails?.addEventListener('toggle',refreshScanChart);
      window.addEventListener('resize',refreshScanChart);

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
      this.bindPortable?.();
      this.bindCellEdit?.();
      this.bindEditor?.();
      this.bindCutout?.();
      this.bindSilhouette?.();
      this.bindGuardedBeads?.();
      this.bindSourcePrep?.();
      this.bindAssembly?.();
      this.bindAsmSupply?.();
      // a11y: Tab trapping + focus save/restore for the modal dialogs
      this._bindOverlayFocus();
    },
    _shortChartScroll(){
      return typeof window!=='undefined'&&window.matchMedia?.('(max-width:350px) and (max-height:250px)').matches===true;
    },
    bindCanvasInteraction(){
      const wrap=this.el.canvasWrap;
      // Multi-pointer: 1 finger = pan, 2 fingers = pinch-zoom + pan
      const pointers=new Map();
      let lastPinch=null;
      const pinch=()=>{
        const values=pointers.values(),a=values.next().value,b=values.next().value;
        if(!b)return null;
        const rect=wrap.getBoundingClientRect();
        return {span:Math.hypot(a.x-b.x,a.y-b.y),
          x:(a.x+b.x)/2-rect.left,y:(a.y+b.y)/2-rect.top};
      };
      wrap.addEventListener('pointerdown',e=>{
        if(e.button!==0&&e.pointerType==='mouse')return;
        pointers.set(e.pointerId,{x:e.clientX,y:e.clientY});
        // Capture may fail if the pointer is no longer active.
        try{wrap.setPointerCapture?.(e.pointerId)}catch(err){}
        if(pointers.size===1)wrap.classList.add('grabbing');
        if(pointers.size===2)lastPinch=pinch();
      });
      wrap.addEventListener('pointermove',e=>{
        const prev=pointers.get(e.pointerId);
        if(!prev)return;
        pointers.set(e.pointerId,{x:e.clientX,y:e.clientY});
        if(pointers.size>=2){
          const next=pinch(),prior=lastPinch,r=this.renderer;
          lastPinch=next;
          if(prior?.span>0&&next.span>0&&r.data){
            const zoom=Math.max(r.minZoom(),Math.min(8,r.zoom*next.span/prior.span));
            const ruler=r.showRuler?22:0,cell=r.cellPx();
            // The bead under the OLD midpoint follows the fingers to the
            // NEW midpoint. Scaling around the new position and then panning
            // separately drifts when both change and clamps at two stages.
            const x=(prior.x-ruler+r.panX)/cell,y=(prior.y-ruler+r.panY)/cell;
            r.zoom=zoom;
            const newCell=r.cellPx();
            r.panX=ruler+x*newCell-next.x;r.panY=ruler+y*newCell-next.y;
            r._clampPan();r.scheduleRender();this.updateZoomLabel();
          }
          return;
        }
        this.renderer.panBy(e.clientX-prev.x,e.clientY-prev.y);
      });
      const endPtr=e=>{
        if(!pointers.delete(e.pointerId))return;
        // If one finger lifts and a third remains, rebase the new pair at
        // its current spacing rather than taking the former pair's ratio.
        lastPinch=pinch();
        if(!pointers.size)wrap.classList.remove('grabbing');
      };
      for(const type of ['pointerup','pointercancel','lostpointercapture'])wrap.addEventListener(type,endPtr);
      window.addEventListener('pointerup',endPtr);
      window.addEventListener('blur',()=>{
        pointers.clear();lastPinch=null;wrap.classList.remove('grabbing');
      });
      // hover tip follows cursor — layout-thrash fix: every mousemove used to
      // read getBoundingClientRect + offsetWidth and then write left/top; the
      // writes dirty layout, so the NEXT event's reads forced a synchronous
      // reflow (read-write-read at pointer-event frequency). The wrap's
      // viewport rect only moves with scroll / window resize, and the
      // content-sized tip's width only changes with the hovered bead's own
      // text — all observable through layout-free reads — so the rect+width
      // pair is cached behind those cheap counters and the write itself is
      // skipped whenever the computed position didn't move.
      let htRect=null,htKey='',htLeft=null,htTop=null;
      wrap.addEventListener('mousemove',e=>{
        if(this.el.hoverTip.hidden)return;
        const w=typeof window!=='undefined'?window:{};
        const key=(w.scrollX||0)+','+(w.scrollY||0)+','+(this.el.canvasArea?.scrollTop||0)+','+(w.innerWidth||0)+','+(w.innerHeight||0)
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
        // At very short heights, plain vertical scrolling must still reach
        // the action strip above the chart. Pinch/modified wheel, zoom
        // buttons and chart keys retain their existing behavior.
        if(!e.ctrlKey&&this._shortChartScroll())return;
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
      const toggle=(open,other)=>{
        shell.classList.remove(other);
        if(shell.classList.toggle(open))this.el.toast?.classList.remove('show');
        sync();
      };
      this.el.mbControls.addEventListener('click',()=>toggle('dw-left','dw-right'));
      this.el.mbPalette.addEventListener('click',()=>toggle('dw-right','dw-left'));
      // The same action as the desktop workbench. It is still invoked by
      // the real click, so a camera picker keeps mobile's trusted gesture.
      this.el.mbGenerate.addEventListener('click',e=>this.photoPrimaryAction(e));
      if(this.el.mbNativeIntake)this.el.mbNativeIntake.hidden=true;
      this.el.mbGenerate.hidden=false;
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
      new MutationObserver(()=>this.syncMobilePrimary())
        .observe(this.el.generateBtn,{attributes:true,attributeFilter:['disabled']});
      this.syncMobilePrimary();
    },
    photoNeedsCrop(){
      if(!this._sourceIsPhoto||!this.state.src)return false;
      const {gridW,gridH}=this.computeDims();
      return !fitsChart(gridW,gridH);
    },
    photoPrimaryAction(event){
      if(!this.state.src){this.el.fileInput.click();return}
      if(this.photoNeedsCrop()){this.openCrop();return}
      this.generate(event);
    },
    syncMobilePrimary(){
      const {mbGenerate:button,esGenerate}=this.el;
      const hasSource=!!this.state.src,hasResult=!!(hasSource&&this.state.result),crop=this.photoNeedsCrop();
      const label=crop?'先裁剪照片':hasResult?'重新生成':'生成图纸';
      const dialogSemantics=node=>{
        if(!node)return;
        if(crop){node.setAttribute?.('aria-haspopup','dialog');node.setAttribute?.('aria-controls','cropOverlay')}
        else{node.removeAttribute?.('aria-haspopup');node.removeAttribute?.('aria-controls')}
      };
      if(esGenerate){esGenerate.textContent=label;dialogSemantics(esGenerate)}
      if(!button)return;
      button.disabled=hasSource&&this.el.generateBtn.disabled;
      const span=button.querySelector('span');
      button.classList.toggle('has-result',hasResult);
      button.classList.toggle('needs-crop',crop);
      dialogSemantics(button);
      if(span)span.textContent=hasSource?label:'选择照片';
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
      const visible=OVERLAYS.map(k=>this.el[k]).filter(el=>el&&!el.hidden);
      if(visible.length<2)return visible;
      // Dialogs are fixed siblings. Equal z-index paints in DOM order, not
      // in the arbitrary registry order used to attach shortcut listeners.
      const z=el=>Number.parseInt(window.getComputedStyle?.(el).zIndex,10)||0;
      return visible.map(el=>({el,z:z(el)})).sort((a,b)=>{
        const order=a.el.compareDocumentPosition?.(b.el)||0;
        return a.z-b.z||(order&4?-1:order&2?1:0);
      }).map(x=>x.el);
    },
    _topDialog(){
      const open=this._openDialogs();
      return open[open.length-1]||null;
    },
    _focusables(root){
      const sel='a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),details>summary:first-of-type,[tabindex]:not([tabindex="-1"])';
      // Native disclosures keep their own tab stop in a dialog. Some engines
      // still return rectangles for their collapsed contents, so exclude
      // those explicitly rather than tabbing into invisible controls.
      return [...root.querySelectorAll(sel)].filter(el=>{
        if(!el.getClientRects().length)return false;
        const selector='details:not([open])';
        for(let d=el.closest(selector);d;d=d.parentElement?.closest(selector)){
          if(!d.querySelector(':scope > summary:first-of-type')?.contains(el))return false;
        }
        return true;
      });
    },
    _bindOverlayFocus(){
      const openers=new Map();
      let previous=[];
      const apply=()=>{
        const current=this._openDialogs(),top=current[current.length-1]||null,active=document.activeElement;
        for(const dialog of current){
          if(!openers.has(dialog))openers.set(dialog,active&&active!==document.body&&!dialog.contains(active)?active:null);
          dialog.inert=dialog!==top; // nested sheets must not expose underlying controls
        }
        let restore=null;
        for(const dialog of previous.slice().reverse()){
          if(current.includes(dialog))continue;
          const button=openers.get(dialog);openers.delete(dialog);dialog.inert=false;
          if(!restore&&button?.isConnected&&button.getClientRects().length&&(!top||top.contains(button)))restore=button;
        }
        if(top&&!top.contains(document.activeElement)){
          const f=this._focusables(top);
          (restore||f.find(el=>el.hasAttribute?.('data-modal-initial-focus'))||f[0])?.focus();
        }else if(!top&&restore)restore.focus();
        previous=current;
      };
      const mo=new MutationObserver(apply);
      for(const k of OVERLAYS)if(this.el[k])mo.observe(this.el[k],{attributes:true,attributeFilter:['hidden']});
    },
    onKey(e){
      // Escape closes the topmost overlay even while typing — requiring a
      // defocus first made dialogs un-dismissable from the keyboard
      if(e.key==='Escape'){
        const dialog=this._topDialog();
        if(dialog){
          e.preventDefault();
          if(dialog===this.el.assemblyOverlay&&this.el.asmMapPanel?.open&&this._asmMapIsPopover?.()){
            this.el.asmMapPanel.open=false;
            this.el.asmMapToggle?.focus({preventScroll:true});
            return;
          }
          const close=CLOSE_MODAL[dialog.id];
          if(close)this[close]();else dialog.hidden=true;
          return;
        }
        if(this.el.shell.classList.contains('dw-left')||this.el.shell.classList.contains('dw-right')){
          this.closeDrawers();return
        }
        if(this._sourcePrep){this.cancelSourcePrep();return}
        if(this.canCancelColorSolve?.()){e.preventDefault();this.cancelActiveGeneration();return}
        if(this.el.diagramTools?.open){
          e.preventDefault();this.el.diagramTools.open=false;
          this.el.diagramToolsSummary?.focus({preventScroll:true});return
        }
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
      if((this.el.asmSupplyOverlay&&!this.el.asmSupplyOverlay.hidden)||(this.el.asmResetOverlay&&!this.el.asmResetOverlay.hidden)||
        (this.el.portableOverlay&&!this.el.portableOverlay.hidden))return;
      if(e.target.matches('input,textarea,select'))return;
      // Chart history is separate from the maker's physical progress.
      if((e.ctrlKey||e.metaKey)&&!e.altKey){
        const k=e.key.toLowerCase();
        if(k==='z'||k==='y'){
          e.preventDefault();
          // Undoing or redoing the diagram here could change the materials
          // under the maker or switch to a chart with separate row marks.
          if(this.el.assemblyOverlay.hidden){
            if(k==='y'||e.shiftKey)this.redo();else this.undo();
          }
          return;
        }
      }
      // guided assembly captures navigation while open
      if(!this.el.assemblyOverlay.hidden){
        // native activation first: Enter/Space on a focused BUTTON inside the
        // overlay (close/sort/focus/color chips) must click that button — the
        // typing guard above exempts only inputs, so keyboard users could
        // never press ANY overlay button without also advancing a row
        if(e.target.closest?.('#asmMapPanel,#asmGuideStrip'))return;
        const activate=e.key===' '||e.key==='Enter';
        const interactive=e.target.closest?.('button,[href],[role=button],[tabindex]');
        // Holding a key is one deliberate press, not permission to mark
        // several physical rows complete. Native Enter generates a click for each
        // keydown, so also stop repeat before a focused row action fires.
        if(activate&&e.repeat&&(!interactive||e.target.closest?.('#asmNext,#asmUnmark'))){
          e.preventDefault();return;
        }
        if(activate&&interactive)return;
        if(activate){e.preventDefault();this.asmNext();return}
        if(e.key==='ArrowDown'||e.key==='ArrowRight'){e.preventDefault();this.asmBrowseNext();return}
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
      this.toast(this.state.beginner?'已收起高级设置':'已展开高级设置');
    },
    applyBeginner(){
      const on=this.state.beginner;
      this.el.shell.classList.toggle('beginner-mode',on);
      this.el.beginnerToggle.classList.toggle('on',!on);
      this.el.beginnerToggle.setAttribute('aria-expanded',on?'false':'true');
    },
    updateLabels(){this.el.beadSizeLabel.textContent=this.state.beadSize+' 列';this.el.cellSizeLabel.textContent=this.el.cellSize.value+' px';this.updateBoardPlan()},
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
    showLoader(t){
      this._resetGenerationFeedback(t||'处理中…');
      this.el.loader.classList.add('show');
    },
    _resetGenerationFeedback(text,waiting=false){
      this._paintGenId=null;this._paintStage=0;
      if(this.el.loaderText)this.el.loaderText.textContent=text;
      this._paintGenerationMeter(null,waiting);
    },
    _paintGenerationMeter(percent,waiting){
      const {loaderPercent,loaderBar}=this.el;
      if(loaderPercent){
        loaderPercent.hidden=percent==null;
        if(percent!=null)loaderPercent.textContent=percent+'%';
      }
      if(loaderBar){
        loaderBar.classList?.toggle('indeterminate',waiting);
        loaderBar.style.width=waiting?'36%':(percent??0)+'%';
      }
    },
    _currentPaintStage(){
      if(this._paintGenId!==this.jobId){this._paintGenId=this.jobId;this._paintStage=0}
      return this._paintStage;
    },
    paintGenerationPhase(phase){
      if(!Object.hasOwn(GEN_PHASES,phase))return;
      const [stage,text]=GEN_PHASES[phase],current=this._currentPaintStage(),label=this.el.loaderText;
      // Candidate sub-runs can emit subset/dither again while the outer job
      // is already refining. Never regress or re-announce duplicate beats.
      if(stage<current||!label||label.textContent===text)return;
      this._paintStage=stage;label.textContent=text;
      this._paintGenerationMeter(null,true);
    },
    paintGenerationProgress(p){
      if(!Number.isFinite(p)||p<=0||this._currentPaintStage()>2)return;
      if(p>=1){this.paintGenerationPhase('review');return}
      this._paintStage=2;
      const label=this.el.loaderText;
      if(label&&label.textContent!==GEN_PHASES.dither[1])label.textContent=GEN_PHASES.dither[1];
      this._paintGenerationMeter(Math.min(99,Math.round(p*100)),false);
    },
    hideLoader(){
      if(this.el.photoPrepCancel)this.el.photoPrepCancel.hidden=true;
      this.el.loader.classList.remove('show');
    },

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
    METRIC_NAMES:{de2000:'CIEDE2000',oklab:'OKLab',itp:'ΔE ITP',hellwig:'Hellwig',hybrid:'Hybrid 混合',hyab:'HyAB'},
    METRICS:[
      {id:'de2000',name:'CIEDE2000',desc:'CIE 2001 · 行业标准'},
      {id:'oklab',name:'OKLab',desc:'Ottosson 2020 · 快且稳'},
      {id:'itp',name:'ICtCp ΔE ITP',desc:'BT.2124 · HDR 感知'},
      {id:'hellwig',name:'Hellwig CAM',desc:'CAM 2022 · 最新模型'},
      {id:'hybrid',name:'Hybrid 混合',desc:'0.72·ΔE00 + 0.28·HyAB'},
      {id:'hyab',name:'HyAB',desc:'|ΔL| + 色度欧氏 · 快'}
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

    // ---- L1 resample mode (area / dominant / nearest) ----
    RESAMPLE_NAMES:{area:'区域平均',dominant:'主导色',nearest:'最近邻'},
    RESAMPLES:[
      {id:'area',name:'区域平均',desc:'线性光面积均值 · 默认'},
      {id:'dominant',name:'主导色',desc:'显著度加权 · 保边缘'},
      {id:'nearest',name:'最近邻',desc:'中心像素 · 像素画'}
    ],
    updateResampleLabel(){if(this.el.resampleLabel)this.el.resampleLabel.textContent=this.RESAMPLE_NAMES[this.state.resample]||'区域平均'},
    buildResample(){
      const g=this.el.resampleGrid;if(!g)return;g.innerHTML='';
      this.RESAMPLES.forEach(m=>{
        const b=document.createElement('button');
        b.className='metric-btn'+(m.id===this.state.resample?' active':'');
        b.dataset.resample=m.id;
        b.setAttribute('aria-pressed',m.id===this.state.resample?'true':'false');
        const name=document.createElement('span');name.className='metric-name';name.textContent=m.name;
        const desc=document.createElement('span');desc.className='metric-desc';desc.textContent=m.desc;
        b.append(name,desc);g.appendChild(b);
      });
    },
    selectResample(m){
      if(m===this.state.resample)return;
      this.state.resample=m;
      this.el.resampleGrid.querySelectorAll('.metric-btn').forEach(b=>{
        const on=b.dataset.resample===m;b.classList.toggle('active',on);b.setAttribute('aria-pressed',on?'true':'false');
      });
      this.updateResampleLabel();this.saveSettings();
      if(this.state.src){this._genQuiet=true;this.generate()}
      this.toast('重采样：'+(this.RESAMPLE_NAMES[m]||m));
    },

    // ---- L3 dither kernel (perfect tier only) ----
    DITHER_NAMES:{fs:'Floyd-Steinberg',blue:'蓝噪声',bayer:'Bayer 有序',none:'关闭'},
    DITHERS:[
      {id:'fs',name:'F-S 误差扩散',desc:'蛇形扩散 · 默认'},
      {id:'blue',name:'蓝噪声',desc:'各向同性细颗粒'},
      {id:'bayer',name:'Bayer 有序',desc:'8×8 阈值矩阵'},
      {id:'none',name:'关闭抖动',desc:'逐格最近色'}
    ],
    updateDitherLabel(){if(this.el.ditherLabel)this.el.ditherLabel.textContent=this.DITHER_NAMES[this.state.dither]||'Floyd-Steinberg'},
    buildDither(){
      const g=this.el.ditherGrid;if(!g)return;g.innerHTML='';
      this.DITHERS.forEach(m=>{
        const b=document.createElement('button');
        b.className='metric-btn'+(m.id===this.state.dither?' active':'');
        b.dataset.dither=m.id;
        b.setAttribute('aria-pressed',m.id===this.state.dither?'true':'false');
        const name=document.createElement('span');name.className='metric-name';name.textContent=m.name;
        const desc=document.createElement('span');desc.className='metric-desc';desc.textContent=m.desc;
        b.append(name,desc);g.appendChild(b);
      });
    },
    selectDither(m){
      if(m===this.state.dither)return;
      this.state.dither=m;
      this.el.ditherGrid.querySelectorAll('.metric-btn').forEach(b=>{
        const on=b.dataset.dither===m;b.classList.toggle('active',on);b.setAttribute('aria-pressed',on?'true':'false');
      });
      this.updateDitherLabel();this.saveSettings();
      if(this.state.src){this._genQuiet=true;this.generate()}
      this.toast('抖动：'+(this.DITHER_NAMES[m]||m));
    },
    syncCleanupUI(){
      const classic=this.state.clean===true,contour=this.state.clean==='contour';
      if(this.el.toggleClean)this.setSwitch('toggleClean',classic);
      this.el.cleanToggleRow?.setAttribute('aria-pressed',String(classic));
      this.el.esCraft?.setAttribute('aria-pressed',String(contour));
      this.syncSourceExtras?.();
      if(this.el.sourceCompareCraft){
        this.el.sourceCompareCraft.setAttribute('aria-pressed',String(contour));
        this.el.sourceCompareCraft.textContent=contour?'关闭少孤珠':'试试少孤珠';
      }
    },
    _cleanupMode(){
      // A saved grid's reconstructed pseudo-source is not the original
      // photo. Do not claim to preserve source marks in that situation.
      return this.state.clean==='contour'&&!this._sourceIsPhoto?false:this.state.clean;
    },
    toggleCraft(regenerate){
      if(!this._sourceIsPhoto)return;
      this.state.clean=this.state.clean==='contour'?false:'contour';
      this.syncCleanupUI();
      this.saveSettings();
      if(regenerate){this.closeSourceCompare(false);this.el.canvasWrap.focus({preventScroll:true});this.generate()}
    },
    toggleClean(){
      this.state.clean=this.state.clean!==true;
      this.syncCleanupUI();
      this.saveSettings();
      if(this.state.src){this._genQuiet=true;this.generate()}
      this.toast(this.state.clean?'已开启孤立单珠清理':'已关闭孤立单珠清理');
    },
    // B-tier iterative solvers (opt-in; default off keeps the classic pipeline
    // bit-identical). Mirrors toggleClean: flip state, sync switch + aria,
    // persist, quiet-regenerate, toast the action.
    toggleSolver(flag){
      const meta={pel:['togglePel','pelToggleRow','PEL 感知能量标号'],repair:['toggleRepair','repairToggleRow','DPP 多尺度修复'],feas:['toggleFeas','feasToggleRow','FEAS20 可行域约束'],jps:['toggleJps','jpsToggleRow','JPS 联合选色'],hull:['toggleHull','hullToggleRow','凸包光学混色'],crown:['toggleCrown','crownToggleRow','感知金标准冠军采样'],adaptive:['toggleAdaptive','adaptiveToggleRow','区域自适应采样'],phys:['togglePhys','physToggleRow','物理正向模型预补偿'],vds:['toggleVds','vdsToggleRow','观视距离精修 VDS']}[flag];
      if(!meta)return;
      this.state[flag]=!this.state[flag];
      this.setSwitch(meta[0],this.state[flag]);
      if(this.el[meta[1]])this.el[meta[1]].setAttribute('aria-pressed',this.state[flag]?'true':'false');
      this.saveSettings();
      if(this.state.src){this._genQuiet=true;this.generate()}
      this.toast((this.state[flag]?'已开启 ':'已关闭 ')+meta[2]);
      if(flag==='phys'){this._renderCalibState?.();this._renderVis?.()} // the calibration + observer UIs serve the phys feature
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
      this.retireAdvisorDocument?.();
      this._workingDocument=(this._workingDocument||0)+1;
      this.resetPixelGrid();
      this._pixelProbePng=false;
      this.setSourceBuildFeedback('');
      this._recentChart=null;
      // The cache owns both the old full-size canvas and its capped RGBA.
      // A valid replacement/removal must release them before any new solve.
      this._srcCache=null;
      this.stopSourcePrep?.();this._sourcePrepBypass=null;
      this.jobId++;                       // late worker results die at the done-gate
      clearTimeout(this._genTimer);       // the dead flight's watchdog dies with it
      this._pendingJob=null;
      this._genSeq=(this._genSeq||0)+1;   // cancels a dispatch still in its rAF window
      this._genQuiet=false;
      if(this.el.sourceCompareOverlay&&!this.el.sourceCompareOverlay.hidden)this.closeSourceCompare(false);
      else this.resetSilhouetteReview?.(false);
      this.closeCellEdit?.();
      this.state.result=null;this.state.gridW=0;this.state.gridH=0;this._srcGrid=null;this._resultPhotoRevision=undefined;this._contourSourceSeed=null;
      this._firstChartKeyboardLanding=null;
      this.invalidateCounts();
      this._heatOn=false;this.el.heatBtn.classList.remove('on');this.el.heatBtn.setAttribute('aria-pressed','false');
      this.renderer.setHeatmap(null);
      this.renderer.data=null;this.renderer.setHighlight(null);this.pinnedColor=null;
      this.undoStack=[];this.redoStack=[];this.el.undoBtn.disabled=true;
      this.setPatternVisible(false);
      this.syncStockFit?.(false);
      this.el.exportPngBtn.disabled=true;this.el.exportCsvBtn.disabled=true;this.el.saveCloudBtn.disabled=true;
      this.el.printBtn.disabled=true;this.el.saveLocalBtn.disabled=true;this.el.assemblyBtn.disabled=true;this.el.boardsPdfBtn.disabled=true;
      if(this.el.paperOptionsBtn)this.el.paperOptionsBtn.disabled=true;
      if(this.el.cellEditBtn)this.el.cellEditBtn.disabled=true;
      if(this.el.paperOverlay&&!this.el.paperOverlay.hidden)this.closePaperOptions();
      this.el.gridPill.textContent='— × —';this.el.colorPill.textContent='0 色';this.el.beadPill.textContent='0 豆';this.el.boardPill.hidden=true;
      this.el.paletteList.innerHTML='<div class="palette-empty">生成图纸后显示色卡</div>';
      this.el.simplifyBox.hidden=true;
      this.el.statScore.textContent='—';this.el.qualityHint.hidden=true;
      this.el.statColors.textContent='0';this.el.statBeads.textContent='0';
      this._lastPhys=null; // the phys report panel describes A result — none survives the teardown
      if(this.el.physReport){this.el.physReport.hidden=true;this.el.physReport.innerHTML=''}
    },
    captureSessionDraft(){
      const {result,gridW,gridH,mode,srcName}=this.state;
      if(!result||this._savedClean||this._resultStale()||!fitsChart(gridW,gridH)||result.length!==gridW*gridH)return null;
      if(this._isCleanState?.())return null;
      // One editable grid ≤1 MiB, never the canvas, colors from the original
      // photo, or 30 history snapshots. No persistence, transfer or upload.
      return {indices:Int32Array.from(result),gridW,gridH,mode,name:srcName,tok:this._paletteToken()};
    },
    rememberSessionDraft(){
      const draft=this.captureSessionDraft();
      if(draft){this._sessionDraft=draft;this.syncSessionDraft()}
    },
    syncSessionDraft(){
      if(this.el.sessionDraftNotice)this.el.sessionDraftNotice.hidden=!this._sessionDraft;
    },
    restoreSessionDraft(){
      const back=this._sessionDraft;
      if(!back)return;
      if(this._pendingJob||this._genQueued||this._sourcePrep){this.toast('正在生成图纸，请稍候…');return}
      // Restoring is reversible if this tab already has a newer unsaved
      // chart: trade the slot, and never interpret it in a new photo context.
      this.beginSourceIntent();
      this._sessionDraft=this.captureSessionDraft();
      this._resetResultState();
      this._alignPalette(back.tok);
      this.restoreState(back.indices,{gridW:back.gridW,gridH:back.gridH,mode:back.mode,name:back.name||'暂存图纸',undo:[],redo:[]});
      this._savedClean=false;this.syncSourceReady();this.syncSessionDraft();this.hideLoader();
      if(!this._sessionDraft)this.el.canvasWrap?.focus({preventScroll:true});
      this.toast('已恢复暂存图纸（不含原照片）');
    },
    async loadFile(file){
      if(!file)return;
      const intent=this.beginSourceIntent();
      const pick=this._filePickSeq=(this._filePickSeq||0)+1;
      if(file.size>50*1024*1024){this.toast('图片过大（超过 50 MB），请缩小后再试');return}
      const declared=normalType(file.type);
      let type=declared;
      if(!declared.startsWith('image/')){
        if(!genericType(declared)){this.toast('请选择图片文件');return}
        try{type=photoFormat(new Uint8Array(await file.slice(0,PHOTO_HEADER_BYTES).arrayBuffer()))}
        catch(e){if(pick===this._filePickSeq&&intent===this._sourceIntent)this.toast('无法读取这个文件，请重新选择');return}
        if(pick!==this._filePickSeq||intent!==this._sourceIntent)return;
        if(!type){
          this.toast(/\.beadify$/i.test(file.name||'')?'请从页面顶部的「图纸文件」打开这个文件。':'没有识别出图片，请选择 JPEG、PNG 或 WebP。');return;
        }
      }
      const png=type==='image/png'||type==='image/apng';
      let blob=declared===type?file:new Blob([file],{type});
      const pngProfile=png?{hdrProfile:false}:null;
      if(pngProfile){
        try{blob=await pngDefaultPoster(blob,pngProfile)||blob}catch(_){/* native decoder owns unreadable file receipts */}
      }
      if(pick!==this._filePickSeq||intent!==this._sourceIntent)return;
      const hdrProfile=type==='image/jpeg'?hasHdrJpegProfile(blob).catch(()=>false):
        pngProfile?.hdrProfile?Promise.resolve(true):null;
      this.loadImage(URL.createObjectURL(blob),file.name,{release:true,heif:heifType(type),png,jxl:type==='image/jxl',hdrProfile,intent});
    },
    loadImage(url,name,{release=false,sample=false,heif=false,png=false,jxl=false,hdrProfile=null,intent=this.beginSourceIntent()}={}){
      const dispose=()=>{if(release)URL.revokeObjectURL(url)};
      if(intent!==this._sourceIntent){dispose();return}
      this._filePickSeq=(this._filePickSeq||0)+1; // direct demo selection also supersedes a pending metadata read
      // A retry takes over from any previous toast. A corrupt-image error
      // must not linger over the newly successful photo.
      this.el.toast?.classList.remove('show');
      this.showSourceIntentLoader(intent,'正在加载图片…');
      const seq=++this._loadSeq;
      const img=new Image();
      img.onload=()=>{
        dispose(); // cleanup regardless of staleness
        if(seq!==this._loadSeq||intent!==this._sourceIntent)return; // stale decode
        // SVGs without intrinsic dimensions decode to 0×0 — every downstream
        // dimension would go NaN and generate() would throw on new ImageData
        if(!img.naturalWidth||!img.naturalHeight){this.finishSourceIntentLoader(intent);this.toast('无法读取图片尺寸（SVG 需声明宽高）');return}
        // guard against extremely large source images
        const MAX=4096;
        let sw=img.naturalWidth,sh=img.naturalHeight;
        if(sw>MAX||sh>MAX){const s=MAX/Math.max(sw,sh);sw=Math.max(1,Math.round(sw*s));sh=Math.max(1,Math.round(sh*s))}
        const c=document.createElement('canvas');c.width=sw;c.height=sh;
        c.getContext('2d').drawImage(img,0,0,sw,sh);
        this.rememberSessionDraft();
        this._restoreCompactBoardWidth();
        this.state.src=c;this.state.srcName=name;this.state.srcDims=sw+'×'+sh;this._sourceIsPhoto=true;this._cutout=null;
        this._boardBudget=null;
        this._simpDismissed=null; // new image -> resurface simplification suggestions
        // the previous image's result is now meaningless against this source
        // (shared wholesale reset — see _resetResultState)
        this._resetResultState();
        this._pixelProbePng=png;this.probePixelGrid();
        this.computeSizeHint();
        this.el.imgPreview.hidden=false;
        // bounded thumbnail: encoding the full 4096² canvas as PNG froze the
        // main thread for seconds inside this onload — the preview only needs
        // a few hundred px
        this.el.imgThumb.src=U.thumbDataUrl(c,320);
        this.el.imgName.textContent=name;
        this.el.imgDims.textContent=sw+' × '+sh+' px';
        this.setResultEnabled(true);
        this._hdrPhotoProfile=false;
        this.syncSourceReady();
        if(hdrProfile)hdrProfile.then(hdr=>{
          if(!hdr||seq!==this._loadSeq||intent!==this._sourceIntent||!this._sourceIsPhoto)return;
          this._hdrPhotoProfile=true;this.syncPhotoColorNotice();
        });
        this.finishSourceIntentLoader(intent);
        if(sample)this.generate();
        else this.closeDrawers();
      };
      img.onerror=()=>{
        dispose();if(seq!==this._loadSeq||intent!==this._sourceIntent)return;this.finishSourceIntentLoader(intent);
        if(heif)this.toast('当前浏览器打不开这张 HEIC/HEIF 照片。请在设备上另存为 JPEG 或 PNG。',{
          label:'换一张',fn:()=>this.el.fileInput.click()
        });
        else if(jxl)this.toast('当前浏览器无法打开这张 JPEG XL。可另存为 JPEG 或 PNG 后重新选择。',{
          label:'换一张',fn:()=>this.el.fileInput.click()
        });
        else this.toast(sample?'示例照片加载失败，请重试':'图片加载失败，请尝试其他照片');
      };
      img.src=url;
    },
    syncSourceExtras(){
      if(this.el.sourceExtraActive)this.el.sourceExtraActive.hidden=!(this._cutout||this.state.clean==='contour');
    },
    syncPhotoColorNotice(){
      const note=this.el.sourceReadyHdr;
      if(!note)return;
      const show=this._hdrPhotoProfile&&this._sourceIsPhoto&&!!this.state.src;
      note.hidden=!show;
      const text=show?'这张照片的主图使用 HDR。不同浏览器的颜色可能不同；想统一效果，可先另存为标准动态范围的 sRGB JPEG 或 PNG。':'';
      if(note.textContent!==text)note.textContent=text;
    },
    syncSourceReady(){
      const {startCard,sourceReady,sourceReadyImage,sourceReadyName,sourceReadyDims,imgThumb}=this.el;
      if(!sourceReady)return;
      const hasSource=!!this.state.src;
      const active=document.activeElement;
      const focused=startCard.contains(active);
      this.el.shell?.classList?.toggle?.('photo-ready',hasSource);
      if(!hasSource&&this.el.sourceExtra)this.el.sourceExtra.open=false;
      this.syncSourceExtras();this.syncPhotoColorNotice?.();
      const widePhoto=!!(hasSource&&this._sourceIsPhoto&&this.state.src.height>0&&this.state.src.width>=2.5*this.state.src.height);
      sourceReady.classList?.toggle('photo-panoramic',widePhoto);
      sourceReady.classList?.toggle('photo-strip',widePhoto&&this.state.src.width>=6.5*this.state.src.height);
      if(widePhoto)sourceReady.style?.setProperty('--ready-photo-ratio',this.state.src.width+' / '+this.state.src.height);
      else sourceReady.style?.removeProperty('--ready-photo-ratio');
      startCard.hidden=hasSource;sourceReady.hidden=!hasSource;
      if(this.el.esCutout)this.el.esCutout.textContent=this._cutout?'调整背景留空':'背景留空';
      if(this.el.esRestoreBackground)this.el.esRestoreBackground.hidden=!this._cutout;
      if(hasSource){
        sourceReadyImage.src=imgThumb.src;
        sourceReadyName.textContent=this.state.srcName;sourceReadyName.title=this.state.srcName;
        sourceReadyDims.textContent=this.state.srcDims+' px';
        this.updateBoardPlan();
        if(focused)this.el.sourceReadyTitle.focus({preventScroll:true});
      }else sourceReadyImage.removeAttribute('src');
      this.syncMobilePrimary();
    },
    setPatternVisible(on){
      const {canvasArea,canvasWrap,emptyState,resultActions}=this.el;
      const shouldFocus=!!(on&&emptyState?.contains?.(document.activeElement));
      const firstChart=on&&canvasArea&&!canvasArea.classList.contains('has-pattern');
      canvasArea?.classList.toggle('has-pattern',on);
      const shell=this.el.shell;
      shell?.classList?.toggle?.('chart-ready',on);
      if(!on&&shell?.classList?.contains?.('dw-right'))this.closeDrawers();
      if(!on&&this.el.diagramTools)this.el.diagramTools.open=false;
      canvasWrap.hidden=!on;emptyState.style.display=on?'none':'';
      if(resultActions)resultActions.hidden=!on;
      this.syncPhotoResult(on);
      if(shouldFocus&&this._openDialogs().length===0)canvasWrap.focus({preventScroll:true});
      if(firstChart&&this._shortChartScroll()){
        const centered=Math.max(0,(canvasWrap.clientHeight-canvasArea.clientHeight)/2);
        canvasArea.scrollTop=canvasArea.scrollHeight-canvasArea.clientHeight-centered;
      }
    },
    // Only small in-session revision counters enter the undo history, not photos.
    photoResultIsOld(){
      return !!(this._sourceIsPhoto&&this.state.result&&this._resultPhotoRevision!==(this._photoRevision||0));
    },
    syncPhotoResult(on=!!this.state.result){
      const old=on&&this.photoResultIsOld(),{sourceCompareBtn,sourceResultNotice}=this.el;
      if(sourceResultNotice)sourceResultNotice.hidden=!old;
      if(sourceCompareBtn){
        sourceCompareBtn.hidden=!on||!this._sourceIsPhoto;
        sourceCompareBtn.textContent=old?'调整裁剪':'对照原图';
        sourceCompareBtn.setAttribute('aria-controls',old?'cropOverlay':'sourceCompareOverlay');
      }
      if(old&&this.el.sourceCompareOverlay&&!this.el.sourceCompareOverlay.hidden)this.closeSourceCompare(false);
      if(old&&this._heatOn){
        this._heatOn=false;this.el.heatBtn.classList.remove('on');this.el.heatBtn.setAttribute('aria-pressed','false');
        this.pushHeat();
      }
    },
    notePhotoContentEdit(){
      this.retireAdvisorDocument?.();
      this.probePixelGrid();
      this.setSourceBuildFeedback('');
      this._recentChart=null;
      this._photoRevision=(this._photoRevision||0)+1;
      this._srcCache=null;this.syncPhotoResult();
      if(this.state.result)this.updateQuality();
    },
    // The width is used by one existing canvas at a time. No bitmap,
    // chart history, or candidate/export state changes when switching views.
    setSourceProofView(view='',moveFocus=false){
      const {sourceComparePair:pair,sourceCompareOverlay:overlay,sourceCompareImage:photo,sourceComparePattern:chart,
        sourceCompareClose:close,sourceViewControls:controls,sourceViewChoices:choices,sourceViewOpen:open,
        sourceViewPhoto:photoButton,sourceViewChart:chartButton}=this.el;
      if(!controls)return;
      const scroller=pair.parentElement;
      const eligible=this._sourceProofNarrow?.matches&&this.state.gridW*5>=this.state.gridH*6;
      const wasInside=controls.contains(document.activeElement);
      if(!eligible)view='';
      // In detail view the chooser comes first in visual and reading order.
      // Keep the paired artwork in the foreground until someone asks to zoom.
      if(view){
        if(pair.previousElementSibling!==controls)pair.before(controls);
        pair.dataset.view=view;
      }else{
        if(pair.nextElementSibling!==controls)pair.after(controls);
        delete pair.dataset.view;
      }
      photo.closest('figure').hidden=view==='chart';
      chart.closest('figure').hidden=view==='photo';
      choices.hidden=!view;open.hidden=!!view;controls.hidden=!eligible;
      photoButton.setAttribute('aria-pressed',String(view==='photo'));
      chartButton.setAttribute('aria-pressed',String(view==='chart'));
      if(moveFocus||wasInside&&(!eligible||document.activeElement.closest('[hidden]'))){
        if(moveFocus||!eligible)scroller.scrollTop=0;
        if(!overlay.hidden)(!eligible?close:view==='photo'?photoButton:view==='chart'?chartButton:open).focus({preventScroll:true});
      }
    },
    openSourceCompare(){
      if(!this._sourceIsPhoto||!this.state.src||!this.state.result||this.photoResultIsOld()||this._exportBlocked())return;
      // A previous download or generate toast must not sit over the actions
      // in the comparison the maker has just chosen to open.
      this.el.toast?.classList.remove('show');
      const {sourceCompareImage:photo,sourceComparePattern:pattern,sourceCompareOverlay:overlay,sourceCompareMetrics:metrics}=this.el;
      const src=this.state.src;
      const scale=Math.min(1,960/Math.max(src.width,src.height));
      photo.width=Math.max(1,Math.round(src.width*scale));photo.height=Math.max(1,Math.round(src.height*scale));
      photo.getContext('2d',{willReadFrequently:!!this._cutout}).drawImage(src,0,0,photo.width,photo.height);
      this.drawCutoutOn(photo);
      const matte=!!this._cutout||this._silhouetteAllowed();
      photo.classList.toggle('has-matte',matte);pattern.classList.toggle('has-matte',matte);
      pattern.width=this.state.gridW;pattern.height=this.state.gridH;
      this.el.sourceComparePair?.style.setProperty('--compare-ratio',pattern.width+' / '+pattern.height);
      this.setSourceProofView();
      if(this.el.sourceCompareFeedback)this.el.sourceCompareFeedback.textContent='';
      pattern.getContext('2d').drawImage(this._resultAsSource(this.state.result,pattern.width,pattern.height),0,0);
      const stats=this.getDevStats();
      const colors=this.getColorCounts().length;
      const details=[pattern.width+' × '+pattern.height+' 格 · '+colors+' 色'];
      if(stats&&!stats.none&&!stats.bad)details.push('区域平均色差 ΔE '+stats.mean.toFixed(1),
        '孤珠 '+(this._comparePhysicalSingles?.()??stats.singletons)+' 颗');
      metrics.replaceChildren(...details.flatMap(text=>{
        const line=document.createElement('span');line.textContent=text;return [line,' '];
      }));
      this.syncCleanupUI();
      this.resetSilhouetteReview(false);this.resetGuardedReview?.(false);
      if(this.el.sourceComparePatternCaption){
        this.el.sourceComparePatternCaption.textContent='当前拼豆配色';
        pattern.setAttribute('aria-label','当前拼豆配色');
      }
      overlay.hidden=false;
    },
    closeSourceCompare(returnFocus=true){
      const {sourceCompareOverlay:overlay,sourceCompareBtn:trigger}=this.el,wasOpen=!overlay.hidden;
      overlay.hidden=true;
      this.resetSilhouetteReview(false);this.resetGuardedReview?.(false);
      if(this.el.guardPanel)this.el.guardPanel.open=false;
      this.el.sourceCompareImage.width=1;
      this.el.sourceComparePattern.width=1;
      // Crop returns through a replacement sheet, so the generic focus
      // observer's new opener can be a now-hidden crop button. After a real
      // dismiss, put keyboard users back on the actual workbench trigger.
      if(returnFocus&&wasOpen&&trigger&&!trigger.hidden)requestAnimationFrame(()=>{
        if(!this._anyOverlayOpen()&&
          (document.activeElement===document.body||overlay.contains(document.activeElement)))
          trigger.focus({preventScroll:true});
      });
    },

    // ---- crop/rotate editor ----
    clearImage(){
      // the in-flight invalidation happens FIRST inside the shared reset
      // (jobId bump + watchdog + dispatch-seq): without bumping jobId a late
      // worker result still passes the m.jobId===this.jobId done-gate and
      // "resurrects" the deleted image (canvas back, exports re-enabled,
      // beforeunload dirty again); the watchdog's respawn path would land it a
      // second time. Mirror of restoreState's ordering.
      this.beginSourceIntent();
      this._filePickSeq=(this._filePickSeq||0)+1;
      this._loadSeq++; // a photo decode still in flight must not resurrect a removed source
      this.rememberSessionDraft();
      this._resetResultState();
      this._restoreCompactBoardWidth();
      this.state.src=null;this.state.srcName='';this._sourceIsPhoto=false;this._cutout=null;this.el.imgPreview.hidden=true;
      this.el.imgThumb.src=''; // release the old thumbnail data-URL string
      this.setResultEnabled(false);
      this.syncSourceReady();
      this.hideLoader();
      this._simpDismissed=null; // cleared source -> suggestions may resurface for the next image
      if(this.el.sizeHint)this.el.sizeHint.hidden=true;
      this.el.fileInput.value='';
    },

    computeDims(){
      const {width,height}=this.state.src;
      return gridDimensions(width,height,this.state.beadSize);
    },
    _gridForBudget(budget,width=this.state.src.width,height=this.state.src.height){
      // The general slider's minimum is a detail preference, not a pegboard
      // constraint. Only a selected board cap may borrow a smaller width.
      return largestGridWithinBoards(width,height,budget,1,+this.el.beadSize.max,this.renderer.BOARD_SIZE);
    },
    _manualColumnFloor(){return this._compactBoardWidth?.minimum??+this.el.beadSize.min},
    _restoreCompactBoardWidth(previous=true){
      const compact=this._compactBoardWidth;
      if(!compact)return;
      this._compactBoardWidth=null;
      this.el.beadSize.min=String(compact.minimum);
      if(!previous)return;
      this.state.beadSize=compact.previous;this.el.beadSize.value=compact.previous;
      this.el.beadSizeLabel.textContent=compact.previous+' 列';
      this.updatePresetActive();
    },
    _setBoardColumns(columns){
      const minimum=this._manualColumnFloor();
      if(columns<minimum){
        this._compactBoardWidth??={minimum,previous:Math.max(minimum,this.state.beadSize)};
        this.el.beadSize.min=String(columns);
      }else this._restoreCompactBoardWidth(false);
      this.state.beadSize=columns;this.el.beadSize.value=columns;
    },
    updateBoardPlan(){
      const {boardPlanChoices,boardPlanSummary}=this.el;
      if(!this.state.src||!boardPlanChoices||!boardPlanSummary)return;
      const {gridW,gridH}=this.computeDims();
      const plan=boardPlan(gridW,gridH,this.renderer.BOARD_SIZE);
      const minimum=this._manualColumnFloor();
      let oneBoardFits=true;
      for(const button of boardPlanChoices.querySelectorAll('button')){
        const budget=+button.dataset.budget;
        const fitted=this._gridForBudget(budget);
        if(budget===1)oneBoardFits=!!fitted;
        button.disabled=!fitted;
        button.setAttribute('aria-pressed',budget===this._boardBudget&&fitted?.gridW===gridW?'true':'false');
        button.title=fitted?(fitted.gridW<minimum?'保留整张照片，但会减少细节：':'在板数内保留最多格子：')+
          fitted.gridW+'×'+fitted.gridH:'当前照片比例下放不进该板数，可以裁剪后再试';
      }
      if(!fitsChart(gridW,gridH)){
        boardPlanSummary.textContent=gridW+' × '+gridH+' 格 · '+chartSizeHelp;
        this.syncMobilePrimary?.();
        return;
      }
      boardPlanSummary.textContent=gridW+' × '+gridH+' 格 · '+plan.boards+' 板（'+plan.across+'×'+plan.down+'）· 最多 '+
        plan.maxBeads.toLocaleString('zh-CN')+' 颗豆'+(oneBoardFits?'':'。单板放不下，可裁剪后再试。')+
        (gridW<minimum?'。整张照片会保留，但细节较少。':'');
      this.syncMobilePrimary?.();
    },
    // Manual sizing and a selected board cap are distinct intents. If a
    // maker asks for columns explicitly, subsequent recrops retain them
    // instead of reviving an unrelated earlier automatic plate constraint.
    setManualColumns(columns){
      this._boardBudget=null;
      if(this._compactBoardWidth&&columns>=this._compactBoardWidth.minimum)this._restoreCompactBoardWidth(false);
      this.state.beadSize=columns;this.el.beadSize.value=columns;
      this.updateLabels();this.updatePresetActive();this.syncPixelGridChoice();
    },
    resetPixelGrid(){
      this._pixelProbeSeq=(this._pixelProbeSeq||0)+1;
      this._pixelGridHint=null;this.syncPixelGridChoice();
    },
    probePixelGrid(){
      this.resetPixelGrid();
      const src=this.state.src,seq=this._pixelProbeSeq;
      // Fingerprint only relatively small lossless inputs. Do not read
      // large JPEGs just to rule them out, or score a masked preview.
      if(!src||!this._pixelProbePng||this._cutout||src.width*src.height>EXACT_PIXEL_LIMIT)return;
      const inspect=()=>{
        if(seq!==this._pixelProbeSeq||src!==this.state.src||this._cutout||this._genQueued||this._pendingJob||this._sourcePrep)return;
        try{
          const im=src.getContext('2d').getImageData(0,0,src.width,src.height);
          this._pixelGridHint=compatibleUnit(im.data,im.width,im.height);
          this.syncPixelGridChoice();
        }catch(e){} // an unavailable readback is not evidence of any lattice
      };
      if(typeof window.requestIdleCallback==='function')window.requestIdleCallback(inspect,{timeout:500});
      else setTimeout(inspect,0);
    },
    syncPixelGridChoice(){
      const btn=this.el.pixelGridChoice,d=this._pixelGridHint;
      if(!btn)return;
      btn.hidden=!d;
      if(d){
        const same=this.state.beadSize===d.columns;
        const {boards}=boardPlan(d.columns,d.rows,this.renderer.BOARD_SIZE);
        btn.textContent='按原像素格 · '+d.columns+'×'+d.rows+' · '+boards+' 板';
        btn.setAttribute('aria-pressed',String(same));
      }
    },
    choosePixelGrid(){
      const exact=this._pixelGridHint;
      if(!exact||!this.state.src)return;
      this.setManualColumns(exact.columns);this.computeSizeHint();this.saveSettings();
    },
    selectBoardBudget(budget){
      if(!this.state.src)return;
      const best=this._gridForBudget(budget);
      if(!best)return;
      this._boardBudget=budget;
      this._setBoardColumns(best.gridW);
      this.updateLabels();this.updatePresetActive();this.syncPixelGridChoice();this.computeSizeHint();
      this.saveSettings();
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
      if(!fitsChart(gridW,gridH)){hint.textContent=chartSizeHelp;hint.hidden=false;return}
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
          this._resetGenerationFeedback('正在重新计算图纸',true);
          this._renewWatchdog();
          const {imgData,gridW,gridH,mode,maxColors,metric,dither,clean,pel,repair,feas,jps,hull,crown,adaptive,phys,vds,stock}=job;
          // same copy+transfer discipline as the first dispatch (04-P2-14):
          // the job keeps its own copy for a further sync fallback
          if(typeof ImageData==='function'&&imgData&&imgData.data){
            const send=new ImageData(new Uint8ClampedArray(imgData.data),imgData.width||gridW,imgData.height||gridH);
            this.worker.postMessage({type:'process',imgData:send,gridW,gridH,mode,maxColors,metric,dither,clean,pel,repair,feas,jps,hull,crown,adaptive,phys,vds,stock,jobId:this.jobId},[send.data.buffer]);
          }else{
            this.worker.postMessage({type:'process',imgData,gridW,gridH,mode,maxColors,metric,dither,clean,pel,repair,feas,jps,hull,crown,adaptive,phys,vds,stock,jobId:this.jobId});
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
      if(this.el.photoPrepCancel)this.el.photoPrepCancel.hidden=true;
      this._resetGenerationFeedback('正在用后备方式生成图纸',true);
      this.syncProcessJob(job);
    },
    canCancelColorSolve(){
      // A palette switch invalidates the previous chart's indices. In that
      // case allow completion rather than exposing a stale chart on cancel.
      return !!(this._pendingJob&&this.worker&&(!this.state.result||!this._resultStale()));
    },
    cancelActiveGeneration(){
      if(this._sourcePrep){this.cancelSourcePrep();return}
      if(!this.canCancelColorSolve())return;
      const worker=this.worker;
      this.worker=null;this._workerReady=false;this._scanAhead=false;this._workerAfterCancel=true;
      this.jobId++;clearTimeout(this._genTimer);this._pendingJob=null;
      this._genSeq=(this._genSeq||0)+1;this._genQueued=false;this._genQuiet=false;
      try{worker.terminate()}catch(e){}
      if(this.el.scanOverlay&&!this.el.scanOverlay.hidden)this.closeScan();
      this._savedClean=this.state.result?this._isCleanState():true;
      this.setResultEnabled(!!(this.state.result||this.state.src));this.hideLoader();
      const action=[this.el.mbGenerate,this.el.esGenerate,this.el.generateBtn].find(node=>node?.getClientRects?.().length);
      action?.focus({preventScroll:true});
      this.toast(this.state.result?'已取消，照片和原图纸未改动':'已取消，照片仍可继续使用');
    },
    setSourceBuildFeedback(text){
      const node=this.el.sourceBuildFeedback;
      if(node){node.textContent=text;node.hidden=!text}
    },
    stopEmptyPhotoGrid(gridW,gridH){
      this.jobId++;clearTimeout(this._genTimer);this._pendingJob=null;this._genQuiet=false;
      this._savedClean=this.state.result?this._isCleanState():true;
      const old=this.state.result&&!this._resultStale(),src=this._srcCache?.data;
      const help=this._cutout?'试试恢复背景、裁剪放大主体或增加拼板。'
        :src&&!hasPrintableAlpha(src)?'这张照片太透明，请换一张。':'试试裁剪放大主体或增加拼板。';
      this.setResultEnabled(!!this.state.src);this.hideLoader();
      this.setSourceBuildFeedback(gridW+'×'+gridH+' 没有可排入图纸的格子。'+help+(old?'保留了上次的图纸。':''));
    },
    generate(event){
      this._firstChartKeyboardLanding=null;
      if(!this.state.src)return;
      const trigger=event?.detail===0&&typeof document!=='undefined'&&document.activeElement===event.currentTarget?
        event.currentTarget:null;
      const firstKeyboardPhoto=!!(trigger&&this._sourceIsPhoto&&!this.state.result);
      this.setSourceBuildFeedback('');
      const{gridW,gridH}=this.computeDims();
      if(!fitsChart(gridW,gridH)){this._genQuiet=false;this.toast(chartSizeHelp);return}
      this.closeDrawers(); // mobile: the loader & result live behind the drawer
      this._savedClean=false; // a new result is about to land: dirty until saved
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
      if(firstKeyboardPhoto)this._firstChartKeyboardLanding={seq,src:this.state.src,revision:this._photoRevision||0,trigger};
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
      // Size can change during the two-frame handoff or source preparation.
      if(!fitsChart(gridW,gridH)){
        if(this._pendingJob){this.jobId++;clearTimeout(this._genTimer);this._pendingJob=null}
        this._genQuiet=false;this._savedClean=this.state.result?this._isCleanState():true;
        this.hideLoader();this.setResultEnabled(!!this.state.src);this.toast(chartSizeHelp);return;
      }
      if(this.maybePrepareSource?.())return;
      const imgData=new ImageData(this._gridPixels(gridW,gridH),gridW,gridH);
      performance.mark('beadify:downsample-end');
      if(this._sourceIsPhoto&&!hasPrintableAlpha(imgData.data)){
        this.stopEmptyPhotoGrid(gridW,gridH);return;
      }
      this.jobId++;
      // Use the same settings object for equality, worker and sync. A hit
      // requires the exact palette token, settings and resampled pixel bytes.
      const options={gridW,gridH,mode:this.state.mode,maxColors:this.state.maxColors,metric:this.state.metric,dither:this.state.dither,clean:this._cleanupMode(),pel:this.state.pel,repair:this.state.repair,feas:this.state.feas,jps:this.state.jps,hull:this.state.hull,crown:this.state.crown,adaptive:this.state.adaptive,phys:this._physOpt(),vds:this._vdsOpt(),stock:this.stockArrayForPalette()};
      const memoKey=this._sourceIsPhoto?recentChartKey(this._palTok,options):null;
      const hit=this._recentChart?.match(memoKey,imgData.data);
      if(hit){
        this._pendingJob=null;this._resultPalTok=this._palTok;
        this.onProcessDone({...hit,dt:'0',memoHit:true},imgData.data);return;
      }
      const memoTok=this._palTok,memoOptions=options;
      if(!this.worker&&this._workerAfterCancel){this._workerAfterCancel=false;this.initWorker()}
      if(this.worker){
        const keep=new ImageData(new Uint8ClampedArray(imgData.data),gridW,gridH);
        this._pendingJob={imgData:keep,...options,memoKey,memoTok,memoOptions};
        // The job's recovery copy does not detach when the send copy transfers.
        const send=new ImageData(new Uint8ClampedArray(keep.data),gridW,gridH);
        this.worker.postMessage({type:'process',imgData:send,...options,jobId:this.jobId},[send.data.buffer]);
        if(this.el.photoPrepCancel)this.el.photoPrepCancel.hidden=!this.canCancelColorSolve();
        this._renewWatchdog();
      }else this.syncProcessJob({imgData,...options,memoKey,memoTok,memoOptions});
    },
    rememberChart(job,message){
      if(!job?.memoKey||!job.imgData?.data||job.memoTok!==this._palTok||recentChartKey(job.memoTok,job.memoOptions)!==job.memoKey)return;
      if(!this._recentChart)this._recentChart=new RecentChart();
      this._recentChart.remember(job.memoKey,job.imgData.data,message);
    },
    // full-res source pixels, cached per source canvas (load/crop/rotate swap
    // the canvas object, which invalidates the cache naturally). Above the
    // 2048 cap the cache stores a linear-light downsample instead: a 4096²
    // RGBA block is ~67MB resident for the cache's whole lifetime, while the
    // largest downstream consumer (grid resampling) targets ≤128 columns —
    // visually lossless for it, half the peak memory on low-RAM phones.
    // Pure function (unit-tested directly): ≤cap is the identity, >cap is an
    // exact linear-light area average with max edge ≤ cap.
    _capSourcePixels(data,w,h,cap){return capPhotoPixels(data,w,h,cap)},
    _srcPixels(){
      const c=this.state.src;
      const cutout=this._cutout;
      if(this._srcCache&&this._srcCache.c===c&&this._srcCache.cutout===cutout)return this._srcCache;
      try{
        const ctx=c.getContext('2d',{willReadFrequently:true});
        const raw=ctx.getImageData(0,0,c.width,c.height);
        const capped=this._capSourcePixels(raw.data,raw.width,raw.height,SOURCE_CAP);
        if(cutout)applyCutoutAlpha(capped.data,capped.w,capped.h,cutout);
        this._srcCache={c,cutout,data:capped.data,w:capped.w,h:capped.h};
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
      if(s)return Resample.resample(s.data,s.w,s.h,gridW,gridH,this.state.resample);
      // readback failed (rare) — fall back to canvas resampling
      const tmp=document.createElement('canvas');tmp.width=gridW;tmp.height=gridH;
      const tctx=tmp.getContext('2d',{willReadFrequently:true});
      tctx.imageSmoothingEnabled=true;tctx.imageSmoothingQuality='high';
      tctx.drawImage(this.state.src,0,0,gridW,gridH);
      return applyCutoutAlpha(tctx.getImageData(0,0,gridW,gridH).data,gridW,gridH,this._cutout);
    },
    syncProcessJob(job){
      // the sync pipeline shares the worker's code — the same input that
      // crashed the worker would throw here too, and _fallbackToSync calls
      // this from event handlers (onerror, watchdog timers) where an
      // uncaught throw leaves the loader up forever with no toast
      try{
        const out=this.syncProcess(job.imgData,job.gridW,job.gridH,job.mode,job.maxColors|0,job.stock||null,job.metric||null,job.dither||'fs',job.clean,{pel:job.pel,repair:job.repair,feas:job.feas,jps:job.jps,hull:job.hull,crown:job.crown,adaptive:job.adaptive,phys:job.phys,vds:job.vds});
        // the sync path never reports progress — the loader's last painted
        // frame must not read as a frozen 0% bar, so fill it before the hide
        this.el.loaderBar.style.width='100%';
        // sync ran against the live palette by construction — stamp it for
        // the export gate (same contract as the worker's done branch)
        this._resultPalTok=this._palTok;
        const message={result:out.result,dither:out.dither,sub:out.sub,out:out.out,swaps:out.swaps,cleaned:out.cleaned,repaired:out.repaired,jps:out.jps,hull:out.hull,crown:out.crown,adaptive:out.adaptive,vds:out.vds||null,phys:out.phys||null,craft:out.craft||null,gridW:job.gridW,gridH:job.gridH,mode:job.mode,dt:'0'};
        this.rememberChart(job,message);
        this.onProcessDone(message,job.imgData?.data);
      }catch(e){
        clearTimeout(this._genTimer);
        this._pendingJob=null;
        this._genQuiet=false; // the quiet flag must not leak past a dead flight
        this.hideLoader();
        this.setResultEnabled(!!(this.state.result||this.state.src));
        this.toast('处理出错: '+((e&&e.message)||e));
      }
    },
    onProcessDone(m,sample){
      clearTimeout(this._genTimer);
      const landing=this._firstChartKeyboardLanding;
      this._firstChartKeyboardLanding=null;
      const firstKeyboardPhoto=!!(landing&&landing.seq===this._genSeq&&landing.src===this.state.src&&
        landing.revision===(this._photoRevision||0)&&!this.state.result&&document.hidden!==true&&
        (document.activeElement===document.body||document.activeElement===landing.trigger));
      // Map a comparison sample to its adopted chart, not to the last
      // pending job. If a later job is cancelled the heat map remains exact.
      if(sample)this._srcGrid=new Uint8ClampedArray(sample);
      // The experimental preview is for the generated picture, not for
      // overwriting someone else's hand edits or another optical correction.
      const contourSized=m.gridW>0&&m.gridH>0&&Math.ceil(m.gridW/29)*Math.ceil(m.gridH/29)<=4;
      this._contourSourceSeed=this._sourceIsPhoto&&sample&&contourSized&&m.result instanceof Int32Array?m.result.slice():null;
      this.applyResult(m);
      const comparison=this.el.sourceCompareBtn;
      const land=firstKeyboardPhoto&&comparison&&!comparison.hidden&&!comparison.disabled&&!this._anyOverlayOpen();
      if(land)comparison.focus();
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
      else {
        let text='图纸已生成';
        if(m.memoHit)text+=' · 已复用相同照片和设置';
        else if(m.craft){
          const {before,after}=m.craft;
          text+=before>after?'；孤珠 '+before+' → '+after+'，豆子总数不变':
            before?'；为保留图中细节，没有改动孤珠':'，当前没有孤珠';
        }
        // In the 250px-tall chart workspace, a floating success toast may
        // cover the very action we just focused. The underlying status is
        // already live; keep the success there only for this handoff.
        if(land&&this._shortChartScroll()&&document.activeElement===comparison&&this.el.canvasSummary){
          this.el.toast?.classList.remove('show');
          this.el.canvasSummary.textContent+='。'+text;
        }else this.toast(text);
      }
    },
    applyResult(m){
      this._savedClean=false; // a freshly adopted result is unsaved work
      // record WHICH palette this result indexes — exports check the stamp
      // against the live token to catch palette switches that land after the
      // result without a regen (undo/restore realignment)
      this._resultPalTok=this._palTok;
      if(this.state.result)this.pushSnapshot(); // regenerate becomes undoable
      this._resultPhotoRevision=this._sourceIsPhoto?(this._photoRevision||0):undefined;
      this.state.result=m.result;this.state.gridW=m.gridW;this.state.gridH=m.gridH;
      this._lastRepaired=m.repaired||0;this._lastJps=m.jps||null;this._lastHull=m.hull||0;this._lastCrown=m.crown||null;this._lastAdaptive=m.adaptive||null;this._lastPhys=m.phys||null;this._lastVds=m.vds||null;
      this.pushPattern(); // renderer always receives the view-rotated grid
      this.renderer.setCellSize(+this.el.cellSize.value);
      this.renderer.setGrid(this.el.toggleGrid.classList.contains('on'));
      this.renderer.setRuler(this.el.toggleRuler.classList.contains('on'));
      this.renderer.setBoard(this.el.toggleBoard.classList.contains('on'));
      this.invalidateCounts();
      this.setPatternVisible(true);
      this.fitZoom();
      this.updatePalette();this.updatePills();
      this._renderPhysReport();
      this._renderVis?.();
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
      if(this.el.cellEditOverlay&&!this.el.cellEditOverlay.hidden)this.refreshCellEdit();
      if(this.el.sourceCompareOverlay&&!this.el.sourceCompareOverlay.hidden)this.openSourceCompare();
      if(this.el.assemblyOverlay&&!this.el.assemblyOverlay.hidden&&this._refreshAssembly)this._refreshAssembly();
      if(this.el.shoppingOverlay&&!this.el.shoppingOverlay.hidden&&this.renderShopping)this.renderShopping();
      if(this.el.paperOverlay&&!this.el.paperOverlay.hidden)this.syncPaperOptions();
      // the replace dialog holds from/picker indices into the palette the
      // result was built against; a snapshot restore realigns the palette
      // mid-dialog (undo runs before the overlay gate) — close it rather
      // than let openReplace/doReplace consume stale indices
      if(this.el.replaceOverlay&&!this.el.replaceOverlay.hidden)this.closeReplace();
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
    syncProcess(imgData,gridW,gridH,mode,maxColors,stock,metric,dither,clean,solvers){
      // LUT cache handoff: the medium tier's 1MB step-4 cube is a pure
      // function of (palette, metric, gamut) — reuse it across regens of the
      // same settings instead of refilling per call (worker side mirrors this)
      if(!this._lutCache)this._lutCache={key:null,lut:null};
      return Pipeline.process({
        src:imgData.data,gridW,gridH,mode,maxColors,stock,metric,dither:dither||'fs',clean:clean==='contour'?'contour':!!clean,
        pel:solvers&&solvers.pel,repair:solvers&&solvers.repair,feas:solvers&&solvers.feas,jps:solvers&&solvers.jps,hull:solvers&&solvers.hull,pds:solvers&&solvers.pds,apex:solvers&&solvers.apex,crown:solvers&&solvers.crown,adaptive:solvers&&solvers.adaptive,
        phys:solvers&&solvers.phys||undefined,
        vds:solvers&&solvers.vds||undefined,
        pal:ctx(),
        lutCache:this._lutCache,
        lutKey:(this._palTok||'')+'|'+(metric||'de2000'),
        onProgress:null
      });
    },
    // vds option for pipeline dispatches: off → undefined (the pipeline stays
    // bit-identical); on → the VIS panel's LIVE geometry (pitch/dist in mm) so
    // the solver descends EXACTLY the energy the VIS card judges with — one
    // source of truth for both sides of round 31's judge/generator pair.
    // Rounds bounded: each round is a full scan; the bench times real grids.
    _vdsOpt(){
      if(!this.state.vds)return undefined;
      return {pitch:+this.state.visPitch||5,dist:+this.state.visDist||1000,rounds:2};
    },
    // phys option for pipeline dispatches: the toggle is boolean; a loaded
    // calibration upgrades it to the MEASURED model ({measured:{kc,add}} —
    // round 29 affine, plus per-table in 'per' mode — round 30), else the
    // pipeline's default preset. Kept as a helper so every dispatch site
    // (process/scan/worker/sync) changes in ONE place.
    // STALE GUARD (round 30): a calibration is fitted against ONE palette
    // (its beads ARE the palette's colors); after a brand/tier switch the
    // pair describes different plastic. The affine pair degrades gracefully,
    // but the per table is index-aligned and CANNOT — so any calibration
    // carrying a fit-time palette token that no longer matches falls back to
    // the nominal preset, loudly (one toast), instead of silently
    // mis-compensating.
    _physOpt(){
      if(!this.state.phys)return undefined;
      const c=this.state.calib;
      if(!c)return true;
      if(c.meta&&c.meta.tok&&this._palTok&&c.meta.tok!==this._palTok){
        if(!this._calibStaleWarned){this._calibStaleWarned=true;this.toast('色板已更换，实测标定不再适用——已回退标称预设，请重新标定')}
        return true;
      }
      const m={kc:c.kc,add:c.add};
      if(c.mode==='per'&&c.per)m.per=c.per;
      return {measured:m};
    },
    // the phys params object the app currently runs with (calibrated when a
    // calibration is loaded) — single source for _advPal, the report panel
    // and tests; validates loudly through physical.params. Carries the same
    // stale guard as _physOpt so scorer and generator can never disagree.
    _physParams(){
      const c=this.state.calib;
      if(c&&!(c.meta&&c.meta.tok&&this._palTok&&c.meta.tok!==this._palTok)){
        const m={kc:c.kc,add:c.add};
        if(c.mode==='per'&&c.per)m.per=c.per;
        return PHYS.params({measured:m});
      }
      return PHYS.params({});
    },
    // advisor-space consistency: with the physical forward model active, the
    // fidelity score / deviation heatmap / Pareto scan must judge the artwork
    // the user will actually hold (effective colors), not the flat
    // idealization the generator moved AWAY from. Memoized per palette token
    // + param digest; params() validates once on first use — and the memo
    // key covers the calibrated pair too (digest separates it).
    _advPal(){
      const base=ctx();
      if(!this.state.phys)return base;
      const p=this._physParams();
      const key=(this._palTok||'')+'|'+PHYS.digest(p);
      if(this._advPhys&&this._advPhysKey===key)return this._advPhys;
      this._advPhys=PHYS.effectiveCtx(base,p);
      this._advPhysKey=key;
      return this._advPhys;
    },

    // ---- PHYS report panel (物理正向模型 panel group) ----
    // Surfaces _lastPhys — the forward-model geometry the CURRENT result was
    // pre-compensated with — as a to-scale one-cell diagram (lit bead face /
    // hole / exposed plate), the geometry coefficients, and the medium bias
    // of the live palette under that preset (mean ΔE2000 catalog→effective
    // + signed ΔL/ΔC: the darkening/desaturation being pre-compensated).
    // Pure display: grid/score/exports untouched. Hidden when the result
    // wasn't phys-built; sparse-el tolerant; a malformed report hides the
    // panel instead of killing result adoption (display layer only).
    _renderPhysReport(){
      const el=this.el.physReport;
      if(!el)return;
      const rep=this._lastPhys;
      if(!rep){el.hidden=true;el.innerHTML='';return}
      try{
        // PROFILE live-match (round 30): a per-mode report carries only the
        // affine pair (the per table never crosses the worker boundary), so
        // when the live calibration IS the one that built this result, swap
        // in the full per params — the panel then shows the very table the
        // matching ran with, not its affine null
        let p=PHYS.params(rep); // validates + normalizes (kc/kp extras ignored)
        const cal0=this.state.calib;
        const perLive=rep.measured&&rep.measured.mode==='per'&&cal0&&cal0.mode==='per'&&cal0.per&&
          cal0.kc===rep.measured.kc&&cal0.add===rep.measured.add;
        if(perLive)p=PHYS.params({measured:{kc:rep.measured.kc,add:rep.measured.add,per:cal0.per}});
        const fr=PHYS.fractions(p);
        const pal=ctx(); // numeric ctx, same source as _advPal
        const n=pal.RGB.length;
        const bias=this._physBias(p);
        const eff=PHYS.effectiveCtx(pal,p);
        const pc=v=>(100*v).toFixed(1)+'%',f3=v=>v.toFixed(3),sg=v=>(v>=0?'+':'')+v.toFixed(1);
        const rgb=a=>`rgb(${a[0]},${a[1]},${a[2]})`;
        const byL=n?[...Array(n).keys()].sort((a,b)=>pal.LAB[a*3]-pal.LAB[b*3]):[];
        const mid=n?byL[Math.floor(n/2)]:-1;
        // representative pairs (spread by lightness): each bead's catalog
        // swatch vs what it physically reads at distance under this model
        const picks=n?[...new Set([0,.25,.5,.75,1].map(q=>byL[Math.round(q*(n-1))]))]:[];
        const pairs=picks.map(i=>`<span class="pr-pair" title="目录色 → 成品观感（色板第 ${i+1} 色）">`+
          `<i style="background:${rgb(pal.RGB[i])}"></i><em>→</em>`+
          `<i style="background:${rgb(eff.RGB[i])}"></i></span>`).join('');
        let head,bar,rows;
        if(p.measured){
          // CALIBRATED: the affine pair came from the user's own photo —
          // geometry segments are not meaningful; show the measured budget
          // (bead-surface share kc + additive plate term + the remainder the
          // fit leaves as absorbed light) and the fit's own honesty numbers.
          // PROFILE (per-live): the forward model IS the per-color table —
          // no budget bar exists; show the measured spread vs the affine null
          const addLin=[0,1,2].map(c=>CM.srgbToLinear(CM.hexToRgb(p.measured.add)[c]));
          const addFrac=Math.min(1-p.measured.kc,Math.max(0,(addLin[0]+addLin[1]+addLin[2])/3));
          const rest=Math.max(0,1-p.measured.kc-addFrac);
          const face=mid>=0?rgb(eff.RGB[mid]):'#3a332d';
          const cal=this.state.calib;
          const meta=cal&&cal.kc===p.measured.kc&&cal.add===p.measured.add&&cal.meta?cal.meta:null;
          if(perLive){
            head=`<div class="pr-head"><div class="pr-title">成品空间报告</div>`+
              `<div class="pr-preset">全色实测（逐色 ${rep.measured.perN} 色）</div></div>`;
            bar=`<div class="pr-bar" title="前向模型 = 逐色实测表：每个色板色的成品观感直接来自标定照片，无参数族">`+
              `<span style="width:100%;background:${face}"></span></div>`+
              `<div class="pr-legend">前向模型 = <b>逐色实测表</b>（照片直测，无参数族） · 相对仿射零模型：平均 <b>ΔE ${meta.perMeanDE.toFixed(2)}</b> · 最大 <b>${meta.perMaxDE.toFixed(2)}</b></div>`;
            rows=`<div class="pr-row">γ̂ ${meta.gamma.toFixed(3)} · 光照场 ±${(meta.fieldRange*100).toFixed(0)}%（纸边实测，已校正） · 仿射零模型 kc ${f3(p.measured.kc)} · 加性<span class="sw" style="background:${this.esc(p.measured.add)}"></span>${this.esc(p.measured.add)}</div>`+
              (meta?`<div class="pr-legend" style="margin-top:5px">拟合残差 <b>ΔE2000 ${meta.residDE.toFixed(2)}</b> · 平面模型残差 <b>${meta.nullDE.toFixed(2)}</b> · r² ${meta.r2.toFixed(3)}（${meta.n} 格）——逐颜料物理被实测，而非被假设</div>`:'');
          }else{
            head=`<div class="pr-head"><div class="pr-title">成品空间报告</div>`+
              `<div class="pr-preset">${rep.measured&&rep.measured.mode==='per'?'全色实测（逐色）':'已标定（实测）'}</div></div>`;
            bar=`<div class="pr-bar" title="实测仿射的一格预算：珠面贡献 + 加性底色 + 未归属（吸收）">`+
              `<span style="width:${pc(p.measured.kc)};background:${face}"></span>`+
              `<span style="width:${pc(addFrac)};background:${this.esc(p.measured.add)}"></span>`+
              `<span style="width:${pc(rest)};background:#0c0a09"></span></div>`+
              `<div class="pr-legend">珠面系数 <b>${pc(p.measured.kc)}</b> · 加性底色 <b>${pc(addFrac)}</b> · 其余 <b>${pc(rest)}</b>（实测仿射预算，非几何面积）</div>`;
            rows=`<div class="pr-row">实测 kc ${f3(p.measured.kc)} · 加性底色<span class="sw" style="background:${this.esc(p.measured.add)}"></span>${this.esc(p.measured.add)}</div>`+
              (meta?`<div class="pr-legend" style="margin-top:5px">拟合残差 <b>ΔE2000 ${meta.residDE.toFixed(2)}</b> · 平面模型残差 <b>${meta.nullDE.toFixed(2)}</b>（${meta.n} 格 · r² ${meta.r2.toFixed(3)}）${meta.gamma!=null?' · γ̂ '+meta.gamma.toFixed(3):''}——介质条件被量化，而非假设</div>`:'');
          }
        }else{
          // the bar doubles as a to-scale "what one cell looks like" diagram:
          // lit face carries the median-lightness bead's EFFECTIVE color, the
          // hole its holeK-darkened interior, the plate the preset plate color
          const face=mid>=0?rgb(eff.RGB[mid]):'#3a332d';
          // hole interior = holeK·beadLin mapped back through sRGB — the same
          // linear-light route renderer.js pixel-verifies for the realism preview
          const hole=mid>=0?rgb(pal.RGB[mid].map(v=>CM.linearToSrgb255(p.holeK*CM.srgbToLinear(v)))):'#0c0a09';
          head=`<div class="pr-head"><div class="pr-title">成品空间报告</div>`+
            `<div class="pr-preset">${PHYS_PRESET_NAMES[p.preset]||this.esc(p.preset)}</div></div>`;
          bar=`<div class="pr-bar" title="一格的面积构成（按预设几何比例）">`+
            `<span style="width:${pc(fr.fDisk-fr.fHole)};background:${face}"></span>`+
            `<span style="width:${pc(fr.fHole)};background:${hole}"></span>`+
            `<span style="width:${pc(fr.fPlate)};background:${this.esc(p.plate)}"></span></div>`+
            `<div class="pr-legend">珠面 <b>${pc(fr.fDisk-fr.fHole)}</b> · 孔洞 <b>${pc(fr.fHole)}</b> · 底板 <b>${pc(fr.fPlate)}</b>（一格面积占比）</div>`;
          rows=`<div class="pr-row">kc ${f3(fr.kc)} · kp ${f3(fr.kp)} · 孔壁遮光 ${f3(p.holeK)} · 底板<span class="sw" style="background:${this.esc(p.plate)}"></span>${this.esc(p.plate)}</div>`;
        }
        el.innerHTML=head+bar+rows+
          `<div class="pr-legend" style="margin-top:5px">介质偏差（本图色板 ${bias.n} 色 · 目录色 → 成品观感）：平均 <b>ΔE2000 ${bias.de.toFixed(2)}</b> · ΔL ${sg(bias.dl)}（偏暗） · ΔC ${sg(bias.dc)}（偏灰）</div>`+
          (pairs?`<div class="pr-pairs">${pairs}</div>`:'')+
          (p.measured&&p.measured.per
            ?`<div class="pr-note">本图已按<b>你的逐色实测前向模型</b>匹配并预补偿：每个色板色的成品观感都来自你标定照片的直测值（色调 γ 与光照场同张照片实测）——不再有参数族假设。</div>`
            :p.measured
            ?`<div class="pr-note">本图已按<b>你的实测仿射模型</b>（照片标定）匹配并预补偿；标定把「补偿幅度」从标称几何换成了你手上豆子的测量值。</div>`
            :`<div class="pr-note">本图已在成品空间匹配并预补偿（自动反偏暗、反去饱和）；数值以标称几何为条件（见上方说明）。</div>`);
        el.hidden=false;
      }catch(e){
        el.hidden=true;el.innerHTML='';
      }
    },
    // palette-level medium bias (PHYS.biasOf: mean ΔE2000 catalog→effective
    // + signed ΔL/ΔC), memoized by palette token + param digest — recomputed
    // only when the palette or preset changes, never per regen (same keying
    // discipline as _advPal)
    _physBias(p){
      const key=(this._palTok||'')+'|'+PHYS.digest(p);
      if(this._physBiasCache&&this._physBiasKey===key)return this._physBiasCache;
      this._physBiasCache=PHYS.biasOf(ctx(),p);
      this._physBiasKey=key;
      return this._physBiasCache;
    },

    // ---- CAL: photometric calibration (round 29) -----------------------------
    // Breaks the round-28 honesty boundary "geometry constants are nominal,
    // magnitude not robust": the user builds a swatch of representative
    // palette colors (black border ring), photographs the FINISHED piece on
    // white paper, and the app fits the affine forward model to THEIR beads
    // (calibrate.js). Ironed/un-ironed are calibrated independently — the fit
    // measures whichever physics was photographed. Result: state.calib holds
    // the measured pair, _physOpt dispatches phys:{measured:…} and every
    // space (matching/dither/solvers/crown/adaptive/advisor) follows for free.

    // step ① : emit the calibration chart as a normal RESULT (border ring +
    // inner grid) so export/print/BOM/assembly serve it like any pattern.
    // The working source image is NOT touched — the next 生成 returns to it.
    // Chart modes (round 30): 全色 — every palette color gets its own patch
    // (⌈√n⌉², per-color table becomes identifiable); 快速 — the round-29
    // representative 6×6 (affine pair only).
    _genCalibSwatch(){
      let sw;
      try{sw=CAL.swatchLabels(ctx(),this.state.calibChart==='quick'?{size:6}:{full:true})}
      catch(e){this.toast('无法生成标定图: '+((e&&e.message)||e));return}
      this._calibSwatch={labels:Array.from(sw.labels),size:sw.size,ring:sw.ring,full:sw.full,tok:this._palTok||''};
      this.saveSettings();
      this.applyResult({result:sw.grid,gridW:sw.full,gridH:sw.full,phys:null});
      this._renderCalibOut();
      const beads=sw.full*sw.full;
      this.toast(this.state.calibChart==='quick'
        ?`快速标定图已生成（${sw.full}×${sw.full}，${beads} 颗）：导出图纸 → 用你的豆拼好 → 放白纸上俯拍（四边留纸边）→ 上传照片`
        :`全色标定图已生成（${sw.full}×${sw.full}，${beads} 颗，覆盖色板全部 ${ctx().RGB.length} 色）：拼好（熨烫或不熨均可）→ 放白纸上俯拍 → 上传照片`);
    },
    // step ④ : decode the photo (orientation-aware, downscaled — cell means
    // survive resampling; the analysis needs ≤ a few hundred px per cell)
    async _onCalibPhoto(file){
      try{
        const bmp=await createImageBitmap(file,{imageOrientation:'from-image'});
        const MAX=768,sc=Math.min(1,MAX/Math.max(bmp.width,bmp.height));
        const w=Math.max(1,Math.round(bmp.width*sc)),h=Math.max(1,Math.round(bmp.height*sc));
        const cv=document.createElement('canvas');cv.width=w;cv.height=h;
        const g=cv.getContext('2d',{willReadFrequently:true});
        g.drawImage(bmp,0,0,w,h);
        const id=g.getImageData(0,0,w,h);
        if(bmp.close)bmp.close();
        this._runCalibFit(id.data,w,h);
      }catch(e){this.toast('无法读取照片: '+((e&&e.message)||e))}
    },
    // the fit itself: loud failures carry user-actionable guidance from
    // calibrate.js; a stale swatch (palette switched since ①) rejects hard —
    // fitting a photo against the wrong color map would silently mis-compensate
    _runCalibFit(data,w,h){
      if(!this._calibSwatch){this.toast('请先生成标定图，拼好并拍摄后再上传');return}
      if(this._calibSwatch.tok&&(this._palTok||'')!==this._calibSwatch.tok){
        this.toast('色板已更换，标定图失效——请重新生成标定图并重拼重拍');return;
      }
      let fit;
      try{
        const R=+((this.el.calibRef&&this.el.calibRef.value)||0.85);
        fit=CAL.calibratePhoto(data,w,h,{labels:Int32Array.from(this._calibSwatch.labels),size:this._calibSwatch.size},ctx().LIN,{refLin:[R,R,R]});
      }catch(e){this.toast('标定失败: '+((e&&e.message)||e));return}
      fit.R=+((this.el.calibRef&&this.el.calibRef.value)||0.85);
      fit.at=Date.now();
      this._calibFit=fit;
      this._renderCalibOut();
    },
    _applyCalib(){
      const f=this._calibFit;
      if(!f)return;
      const per=f.per&&f.perN>0?Array.from(f.per):null;
      this.state.calib={mode:per?'per':'affine',kc:f.kc,add:f.addHex,per,
        meta:{residDE:f.residDE,nullDE:f.nullDE,r2:f.r2,n:f.n,R:f.R,at:f.at,
          gamma:f.gamma==null?1:+f.gamma,fieldOk:!!(f.field&&f.field.ok),fieldRange:f.field?+f.field.range||0:0,
          perMeanDE:f.perMeanDE||0,perMaxDE:f.perMaxDE||0,perN:f.perN||0,
          tok:this._calibSwatch?this._calibSwatch.tok||'':(this._palTok||'')}};
      this._calibFit=null;
      this._calibStaleWarned=false;
      this.saveSettings();
      this._renderCalibOut();
      this.toast(this.state.phys
        ?(per?'已应用全色实测标定（逐色）:下次生成将按你豆子的逐色实测参数预补偿':'已应用实测标定：下次生成将按你豆子的实测参数预补偿')
        :'已应用实测标定（当前「物理正向模型」为关闭状态，开启后生效）');
      if(this.state.src){this._genQuiet=true;this.generate()}
    },
    _clearCalib(){
      this.state.calib=null;
      this._calibStaleWarned=false;
      this.saveSettings();
      this._renderCalibOut();
      this.toast('已清除标定：回到标称几何预设');
      if(this.state.src){this._genQuiet=true;this.generate()}
    },
    // the calibration card: steps + chart-mode radios + reference picker +
    // fit readout + actions. Sparse-el tolerant like every panel (stub
    // harnesses must not throw).
    _renderCalibOut(){
      const box=this.el.calibBox;
      if(box)box.hidden=!this.state.phys;
      const out=this.el.calibOut,applyRow=this.el.calibApplyRow,activeRow=this.el.calibActiveRow;
      if(!out&&!applyRow&&!activeRow)return;
      const f=this._calibFit,cal=this.state.calib;
      if(out){
        if(f){
          out.hidden=false;
          const gm=f.gamma==null?1:f.gamma;
          const tone=Math.abs(gm-1)<0.02?'与标准 sRGB 一致':`偏离 ${(gm>=1?'+':'')}${((gm-1)*100).toFixed(1)}%（已实测并校正）`;
          const field=f.field&&f.field.ok
            ?`光照场 ±${(f.field.range*100).toFixed(0)}%（纸边实测，已逐格校正）`
            :'光照场未校正（纸边不足）';
          out.innerHTML=`<div class="co-line">${f.perN>0?'<b>全色逐色实测</b> '+f.perN+' 色':'快速仿射实测'} · <b>kc ${f.kc.toFixed(3)}</b> · 加性底色<span class="sw" style="background:${this.esc(f.addHex)}"></span>${this.esc(f.addHex)}</div>`+
            `<div class="co-line">色调响应 γ̂ <b>${gm.toFixed(3)}</b>（${tone}） · ${field}</div>`+
            `<div class="co-line">拟合残差 <b>ΔE2000 ${f.residDE.toFixed(2)}</b> · 平面模型残差 ${f.nullDE.toFixed(2)} · r² ${f.r2.toFixed(3)}（${f.n} 格 · 旋转 ${f.rot*90}° 自动识别）</div>`+
            (f.perN>0
              ?`<div class="co-line">逐色 vs 仿射：平均 ${f.perMeanDE.toFixed(2)} · 最大 ${f.perMaxDE.toFixed(2)} ΔE${f.perMeanDE>0.8?'——逐颜料差异真实存在，全色实测有效':'——本批豆的偏差可用仿射描述'}</div>`:'')+
            (f.nullDE-f.residDE>1
              ?`<div class="co-line co-good">实测模型显著优于平面模型（−${(f.nullDE-f.residDE).toFixed(1)} ΔE）——介质偏差真实存在，标定有效</div>`
              :`<div class="co-line co-note">平面模型残差与实测持平——这批豆/工艺的介质偏差可忽略，标定如实反映</div>`);
        }else if(cal){
          out.hidden=false;
          const stale=cal.meta&&cal.meta.tok&&this._palTok&&cal.meta.tok!==this._palTok;
          out.innerHTML=`<div class="co-line">当前生效：${stale?'<b>（色板已更换，标定失效）</b> ':''}${cal.mode==='per'?`<b>全色逐色实测</b> ${cal.meta.perN} 色`:`实测 <b>kc ${cal.kc.toFixed(3)}</b> · 加性底色<span class="sw" style="background:${this.esc(cal.add)}"></span>${this.esc(cal.add)}`}`+
            (cal.meta?` · 拟合残差 ΔE ${cal.meta.residDE.toFixed(2)} / 平面 ${cal.meta.nullDE.toFixed(2)}${cal.meta.gamma!=null?' · γ̂ '+cal.meta.gamma.toFixed(3):''}`:'')+
            (stale?`<div class="co-line co-note">标定针对的色板与当前不同——生成已回退标称预设，请重新标定</div>`:'')+`</div>`;
        }else out.hidden=true;
      }
      if(applyRow)applyRow.hidden=!f;
      if(activeRow)activeRow.hidden=!cal;
    },
    // visibility entry (toggle + init + chart-mode radios): the whole card
    // serves the phys feature; the radios reflect state.calibChart and the
    // info line shows what the CURRENT palette's chart will look like
    _renderCalibState(){
      this._renderCalibOut();
      if(this.el.calibChartFull&&this.el.calibChartFull.checked!==(this.state.calibChart!=='quick'))
        this.el.calibChartFull.checked=this.state.calibChart!=='quick';
      if(this.el.calibChartQuick&&this.el.calibChartQuick.checked!==(this.state.calibChart==='quick'))
        this.el.calibChartQuick.checked=this.state.calibChart==='quick';
      if(this.el.calibChartInfo){
        try{
          const n=ctx().RGB.length;
          const inner=Math.max(3,Math.ceil(Math.sqrt(n)));
          const qi=Math.max(3,Math.min(6,Math.floor(Math.sqrt(n))));
          this.el.calibChartInfo.textContent=inner<=24
            ?`全色图 ${inner+2}×${inner+2}（${(inner+2)*(inner+2)} 颗，逐色实测） · 快速图 ${qi+2}×${qi+2}（${(qi+2)*(qi+2)} 颗，仅仿射）`
            :'当前色板过大，全色图不可用——请用快速标定';
        }catch(e){this.el.calibChartInfo.textContent=''}
      }
    },

    // ---- VIS: the CSF observer panel (round 31) -------------------------------
    // The eye side, made a first-class citizen: critical distances for the
    // CURRENT bead pitch (where adjacent-bead chromatic blending actually
    // kicks in) + this pattern's CSF-weighted error per opponent channel at
    // the selected viewing distance. Judged via _advPal — the same space the
    // advisor uses (effective when phys is on, catalog when off); display
    // layer only, sparse-el tolerant, a failure hides lines instead of the app.
    _renderVis(){
      const box=this.el.visBox,out=this.el.visOut;
      if(box)box.hidden=!this.state.phys;
      if(!out)return;
      try{
        const pitch=+this.state.visPitch||5,dist=+this.state.visDist||1000;
        if(this.el.visDist&&this.el.visDist.value!=String(dist))this.el.visDist.value=String(dist);
        if(this.el.visPitch&&+this.el.visPitch.value!==pitch)this.el.visPitch.value=String(pitch);
        const m=v=>(v/1000).toFixed(2)+' m';
        const dRg10=OB.criticalDistance(pitch,'rg',0.1,0.5);
        const dRg50=OB.criticalDistance(pitch,'rg',0.5,0.5);
        const dBy10=OB.criticalDistance(pitch,'by',0.1,0.5);
        const fBead=OB.beadFreqDeg(pitch,dist);
        const gAlt={rg:OB.gainRG(fBead*0.5),by:OB.gainBY(fBead*0.5),lum:OB.gainLum(fBead*0.5)};
        let html=`<div class="co-line">混色临界（相邻豆交替 · 存活 &lt;10%）：<b>红绿 ${m(dRg10)}</b> · 蓝黄 ${m(dBy10)} · 亮度颗粒 ${m(OB.criticalDistance(pitch,'lum',0.1,0.5))}（几乎不可及）</div>`+
          `<div class="co-line">本距离 ${m(dist)}：豆频 ${fBead.toFixed(2)} 周/度 · 交替分量存活 红绿 <b>${(gAlt.rg*100).toFixed(0)}%</b> / 蓝黄 ${(gAlt.by*100).toFixed(0)}% / 亮度 ${(gAlt.lum*100).toFixed(0)}%</div>`;
        // this pattern's CSF-weighted error (needs the source grid + result)
        const res=this.state.result,src=this._srcGrid;
        if(res&&src&&src.length===res.length*4){
          try{
            const err=OB.errorFieldOf(res,this._advPal().LIN,src,this.state.gridW,this.state.gridH);
            const v=OB.visibility(err,this.state.gridW,this.state.gridH,{pitch,dist});
            html+=`<div class="co-line">本图加权误差（×10⁻³ 线性）：红绿 <b>${(v.rg.vrms*1e3).toFixed(1)}</b>（存活 ${(v.rg.ratio*100).toFixed(0)}%） · 蓝黄 ${(v.by.vrms*1e3).toFixed(1)}（${(v.by.ratio*100).toFixed(0)}%） · 亮度 ${(v.lum.vrms*1e3).toFixed(1)}（${(v.lum.ratio*100).toFixed(0)}%）</div>`;
            // round 32: if THIS grid was VDS-refined (at any distance), report
            // the refine — the energy above is already the post-refine number
            const vd=this._lastVds;
            if(vd&&typeof vd.swaps==='number'&&vd.swaps>0&&vd.before>0)
              html+=`<div class="co-line co-good">观视距离精修已生效：${vd.swaps} 次换珠，观视者能量 −${(100*(1-vd.after/vd.before)).toFixed(1)}%</div>`;
            if(dist<dRg50)
              html+=`<div class="co-line co-note">距离 &lt; 红绿半混色（${m(dRg50)}）：抖动混色仍大半可见——近距离展示建议降低抖动强度或减少用色</div>`;
            else if(dist<dRg10)
              html+=`<div class="co-line co-note">介于半混色与混色临界之间（${m(dRg50)}–${m(dRg10)}）：色度混融部分生效，亮度颗粒在此距离反而最显</div>`;
            else
              html+=`<div class="co-line co-good">已越过红绿混色临界（${m(dRg10)}）：相邻豆色度混融基本生效</div>`;
          }catch(e){/* oversized grid or stale palette — the geometry lines stay */}
        }
        out.hidden=false;
        out.innerHTML=html;
      }catch(e){
        out.hidden=true;out.innerHTML='';
      }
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
      this.syncStockFit?.();
      this.pushHeat();
    },
    // cached per-result color counts (updatePills/updatePalette/export/share
    // all read this; invalidated whenever the grid mutates)
    invalidateCounts(){this._countsCache=null;this._countsTok=null;this._deviation=null;this._devStats=null;this._physicalSingletons=null},

    // ---- quality intelligence: per-cell ΔE deviation + fidelity score ----
    // deviation[i] = CIEDE2000(source pixel i, chosen bead i) against the
    // ORIGINAL image at grid resolution. Cached with the counts; recomputed
    // lazily after any mutation (edits keep scoring against the original).
    // The math lives in advisor.js (shared with the worker + Pareto scan):
    // perCell feeds the heatmap; the block-mean (2×2, linear-light average)
    // feeds the score — it measures what the eye actually integrates.
    getDevStats(){
      const src=this._srcGrid,res=this.state.result;
      if(this.photoResultIsOld()||!src||!res||src.length!==res.length*4){this._deviation=null;this._devStats=null;return null}
      if(this._devStats)return this._devStats;
      const f=Advisor.workbenchFidelity(res,src,this._advPal(),
        this.state.gridW,this.state.gridH);
      if(!f.perCell){this._deviation=null;this._devStats={mean:0,p95:0,none:true};return this._devStats}
      this._deviation=f.perCell;
      this._devStats={mean:f.blockMean,p95:f.blockP95,cellMean:f.mean,bad:f.bad||0,singleton:f.singleton||0,singletons:f.singletons||0};
      return this._devStats;
    },
    // score = 100 - 7·meanΔE (clamped) — delegate to the shared advisor
    // mapping (Advisor is a namespace import, always truthy; the old ternary
    // fallback was dead code)
    qualityScore(mean){
      return Advisor.scoreOf(mean);
    },
    updateQuality(){
      if(this.el.statSingles)this.el.statSingles.textContent=this.state.result&&!this._resultStale()?String(this._comparePhysicalSingles()):'—';
      this.el.qualityHint.classList?.remove?.('quality-warning');
      const st=this.state.result?this.getDevStats():null;
      if(!st||st.none){this.el.statScore.textContent='—';this.el.statScore.classList.remove('warn','hot');this.el.qualityHint.hidden=true;return}
      if(st.bad){
        // sync-path twin of the worker's palette-token gate: cells whose
        // index doesn't address the current palette (undo/restore realigned
        // it without a regen) used to score as PERFECT deviation — a score
        // over corrupted state that read better than the truth
        this.el.statScore.textContent='—';this.el.statScore.classList.remove('warn','hot');
        this.el.qualityHint.textContent='色板已切换，统计数据暂不可用，请重新生成';
        this.el.qualityHint.classList?.add?.('quality-warning');
        this.el.qualityHint.hidden=false;
        return;
      }
      const score=this.qualityScore(st.mean);
      this.el.statScore.textContent=score;
      this.el.statScore.classList.toggle('warn',score<75&&score>=55);
      this.el.statScore.classList.toggle('hot',score<55);
      const tips=[];
      if(score<75&&this.state.beadSize<96)tips.push('增大列数可提升细节还原');
      if(score<75&&this.state.mode!=='perfect')tips.push('「精细复现」模式配合抖动可提升渐变还原');
      const c=this.getColorCounts();
      if(c.length>40&&this.state.maxColors===0)tips.push('开启限色可减少购豆种类（当前 '+c.length+' 色）');
      if(!this.state.clean&&st.singleton>0.02)tips.push('孤立单珠 '+((st.singleton*100).toFixed(1))+'%，可开启「清理孤立单珠」便于拼制');
      if(st.singleton>0.02&&!this.state.pel&&!this.state.repair)tips.push('感知求解器 PEL/DPP 可在 Worker 内迭代压制孤立单珠并降低远观误差');
      this.el.qualityHint.textContent=`区域平均色差 ΔE ${st.mean.toFixed(1)} · P95 ${st.p95.toFixed(1)} · 单珠 ${(st.singleton*100).toFixed(1)}%`+(tips.length?' · '+tips[0]:'');
      this.el.qualityHint.hidden=false;
    },
    toggleHeatmap(){
      if(this.photoResultIsOld()){this.toast('照片已调整，请重新生成后再看色差');return}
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
      this.stopAdvisorRaster?.();
      this._scanSeq=(this._scanSeq||0)+1;
      this._clearScanWatchdog(); // a fresh scan starts with a clean deadline
      this._scanPhoto={source:this.state.src,revision:this._photoRevision,palette:this._palTok};
      this._scanRec=null;this._scanResults=null;
      if(this.el.scanDetails){this.el.scanDetails.hidden=true;this.el.scanDetails.open=false}
      if(this.el.scanRows)this.el.scanRows.textContent='';
      if(this.el.scanAnnounce)this.el.scanAnnounce.textContent='正在比较图纸尺寸。';
      this.el.scanApply.disabled=true;
      this.el.scanApply.textContent='应用推荐尺寸';
      this.el.scanRec.hidden=true;
      this.el.scanLegend.innerHTML='';
      this.el.scanProgress.textContent='正在准备扫描…';
      const cv=this.el.scanChart;const c=cv.getContext('2d');c.fillStyle='#141110';c.fillRect(0,0,cv.width,cv.height);
      this.el.scanOverlay.hidden=false;
      this._runScan(this._scanSeq);
    },
    closeScan(){
      this.stopAdvisorRaster?.();
      this._scanPhoto=null;this._scanRec=null;this._scanResults=null;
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
    // Cold large photos can move the same working raster and exact sampling
    // into a cancellable helper. The warm, small or fallback path retains one
    // column per macrotask. The scan token guards both preparation paths.
    async _buildScanJobs(seq){
      const source=this.state.src,w=source.width,h=source.height,revision=this._photoRevision;
      const targets=[29,48,64,96,128].map(c=>[c,gridDimensions(w,h,c).gridH]).filter(([qw,qh])=>fitsChart(qw,qh));
      let samples=null;
      const current=()=>{
        if(seq!==this._scanSeq)return false;
        if(this.state.src===source&&this._photoRevision===revision)return true;
        this.el.scanProgress.textContent='照片已更新，请重新比较。';
        return false;
      };
      if(this.canSampleAdvisorRaster?.(source,targets)){
        this.el.scanProgress.textContent='正在从原图比较多个尺寸…';
        await new Promise(r=>setTimeout(r,0)); // first paint and an Escape opportunity
        if(!current())return null;
        samples=await this.sampleAdvisorRaster(seq,source,targets);
        if(!current())return null;
      }
      const jobs=[];
      for(let i=0;i<targets.length;i++){
        if(!current())return null;
        if(!samples){
          this.el.scanProgress.textContent=`正在准备扫描 ${i+1}/${targets.length}…`;
          await new Promise(r=>setTimeout(r,0)); // legacy warm/small/cutout/fallback
          if(!current())return null;
        }
        const [cols,gh]=targets[i];
        const data=samples?.[i]??this._gridPixels(cols,gh);
        for(const mode of ['perfect','medium','basic'])
          jobs.push({src:new ImageData(new Uint8ClampedArray(data),cols,gh),gridW:cols,gridH:gh,mode,maxColors:this.state.maxColors,metric:this.state.metric,dither:this.state.dither,clean:this._cleanupMode(),pel:this.state.pel,repair:this.state.repair,feas:this.state.feas,jps:this.state.jps,hull:this.state.hull});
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
      if(!jobs.length){this.el.scanProgress.textContent='照片比例过长。请裁剪后再用顾问（纸图最高 '+CHART_LIMITS.h+' 格）。';return}
      this.el.scanProgress.textContent=`正在扫描 0/${jobs.length} 种配置…`;
      if(this.worker){
        // seq rides along: every scan reply carries it back so stale scans
        // (closed panel, superseded scan) can be dropped on arrival
        this.worker.postMessage({type:'scan',jobs,seq,phys:this._physOpt()},jobs.map(j=>j.src.data.buffer));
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
      Advisor.scanChunked(jobs,this._advPal(),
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
      if(!this.el.scanDetails||this.el.scanDetails.open)this.renderScanChart(results);
      const MC={perfect:'#f5a623',medium:'#5eb887',basic:'#6b9fd6'};
      const MN=MODE_NAMES;
      this.el.scanLegend.innerHTML=Object.keys(MN).map(m=>`<span class="lg"><span class="dot" style="background:${MC[m]}"></span>${MN[m]}</span>`).join('');
      const adv=Advisor.advise(results);
      if(!adv){this.el.scanProgress.textContent='扫描完成（无可推荐配置）';return}
      this._scanRec=adv.best;
      const r=this.el.scanRec,bs=this.renderer?.BOARD_SIZE||29;
      const qty=n=>Number(n).toLocaleString('zh-CN');
      const dims=x=>boardPlan(Number(x.gridW),Number(x.gridH),bs);
      const fmt=x=>{
        const p=dims(x),mode=MN[x.mode]||'配色';
        return p.gridW+' × '+p.gridH+' 格 · '+p.boards+' 板（'+p.across+' × '+p.down+'）· '+mode+' · '+qty(x.beads)+' 颗';
      };
      const alts=[];
      if(adv.leaner!==adv.best&&adv.leaner)alts.push('用豆更少：'+fmt(adv.leaner));
      if(adv.finer!==adv.best&&adv.finer)alts.push('还原度估算较高：'+fmt(adv.finer));
      const best=dims(adv.best),estimate=Number(adv.best.refMean??adv.best.mean).toFixed(1);
      const current=this.state.src?gridDimensions(this.state.src.width,this.state.src.height,this.state.beadSize):null;
      const before=current&&fitsChart(current.gridW,current.gridH)?dims(current).boards:null;
      const difference=before!==null?best.boards-before:0;
      const change=difference?'当前 '+before+' 板；建议'+(difference>0?'多 ':'少 ')+Math.abs(difference)+' 板。':'';
      r.innerHTML='<div class="scan-rec-main"><b>'+best.gridW+' × '+best.gridH+' 格 · '+best.boards+
        ' 板</b>铺板 '+best.across+' × '+best.down+' · '+(MN[adv.best.mode]||'配色')+' · '+qty(adv.best.beads)+
        ' 颗 · '+qty(adv.best.colors)+' 色<br>按 '+bs+' × '+bs+' 格/板计算 · 参考尺度 ΔE '+estimate+'（估算）</div>'+
        (change?'<div class="scan-size-change">'+change+'</div>':'')+
        alts.map(x=>'<div class="scan-alt">'+x+'</div>').join('');
      r.hidden=false;
      const rows=this.el.scanRows;
      if(rows){
        rows.textContent='';
        for(const x of results.filter(x=>x.beads>0)){
          const p=dims(x),line=document.createElement('tr');
          for(const name of [p.gridW+'×'+p.gridH+' · '+(MN[x.mode]||'配色'),qty(p.boards),qty(x.beads),qty(x.score)]){
            const item=document.createElement('td');item.textContent=name;line.append(item);
          }
          rows.append(line);
        }
      }
      if(this.el.scanDetails)this.el.scanDetails.hidden=false;
      if(this.el.scanAnnounce)this.el.scanAnnounce.textContent='推荐 '+best.gridW+' × '+best.gridH+' 格，'+best.boards+' 张拼板。按 '+bs+' × '+bs+' 格/板计算。';
      this.el.scanApply.textContent='生成 '+best.boards+' 板图纸';
      this.el.scanApply.disabled=false;
      this.el.scanProgress.textContent='扫描完成';
    },
    renderScanChart(results){
      const cv=this.el.scanChart,dpr=Math.min(3,window.devicePixelRatio||1);
      const W=Math.max(215,Math.round(cv.parentElement?.clientWidth-12||560)),H=156;
      cv.width=W*dpr;cv.height=H*dpr;cv.style.width='100%';cv.style.height='auto';
      const ctx=cv.getContext('2d');ctx.setTransform(dpr,0,0,dpr,0,0);
      ctx.fillStyle='#141110';ctx.fillRect(0,0,W,H);
      const padL=29,padR=13,padT=12,padB=30;
      const valid=results.filter(r=>r.beads>0),max=Math.max(100,Math.ceil(Math.max(0,...valid.map(r=>r.beads))/100)*100);
      const X=b=>padL+(W-padL-padR)*b/max;
      const Y=s=>padT+(H-padT-padB)*(1-Math.max(0,Math.min(100,s))/100);
      ctx.font='11px sans-serif';
      for(let score=0;score<=100;score+=25){
        ctx.strokeStyle='rgba(255,255,255,.13)';ctx.lineWidth=1;
        ctx.beginPath();ctx.moveTo(padL,Y(score));ctx.lineTo(W-padR,Y(score));ctx.stroke();
        ctx.fillStyle='#c7b9aa';ctx.textAlign='right';ctx.fillText(score,padL-5,Y(score)+3);
      }
      ctx.fillStyle='#c7b9aa';
      for(const [f,align] of [[0,'left'],[.5,'center'],[1,'right']]){
        ctx.textAlign=align;ctx.fillText(Math.round(max*f).toLocaleString('zh-CN')+(f===1?' 颗':''),X(max*f),H-8);
      }
      const MC={perfect:'#f5a623',medium:'#7cc89d',basic:'#8eafe2'};
      for(const mode of ['perfect','medium','basic']){
        const points=valid.filter(r=>r.mode===mode).sort((a,b)=>a.beads-b.beads||a.cols-b.cols);
        if(!points.length)continue;
        ctx.strokeStyle=MC[mode];ctx.lineWidth=1.5;ctx.beginPath();
        points.forEach((p,i)=>i?ctx.lineTo(X(p.beads),Y(p.score)):ctx.moveTo(X(p.beads),Y(p.score)));
        ctx.stroke();ctx.fillStyle=MC[mode];
        for(const point of points){ctx.beginPath();ctx.arc(X(point.beads),Y(point.score),3,0,Math.PI*2);ctx.fill()}
      }
    },
    applyScanRec(){
      const rec=this._scanRec,bind=this._scanPhoto;
      if(!rec||!bind||this.el.scanApply.disabled)return;
      if(bind.source!==this.state.src||bind.revision!==this._photoRevision||bind.palette!==this._palTok){
        this.el.scanApply.disabled=true;this.el.scanProgress.textContent='照片或色板已调整，请重新比较。';return;
      }
      this.closeScan();
      this.setManualColumns(rec.cols);
      this.saveSettings();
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
          convHtml=`<span class="pi-conv${near?' exact':''}" title="对照 ${this.esc(convBrand.name)}：${this.esc(r.entry.code)} ${this.esc(r.entry.hex)}${r.strict?' · 严格色号对照（同源色号/官方对应）':' · 近似对照 ΔE≈'+r.dE.toFixed(1)}">
            <span class="pic-swatch" style="background:${this.esc(r.entry.hex)}"></span>
            <span class="pic-brand">${this.esc(convBrand.name)}</span>
            <span class="pic-code">${this.esc(r.entry.code)}</span>
            <span class="pic-de">${r.strict?'严格':near?'同色':'ΔE '+r.dE.toFixed(0)}</span>
          </span>`;
        }
        const row=document.createElement('div');row.className='palette-item';row.dataset.idx=idx;
        const pinned=idx===this.pinnedColor,code=this.esc((b.brandName?b.brandName+' ':'')+b.code);
        row.classList.toggle('pinned',pinned);
        row.innerHTML=`<button class="pi-pin" type="button" aria-pressed="${pinned}" aria-label="高亮 ${code}，${cnt} 颗">
          <span class="pi-swatch" style="background:${this.esc(b.hex)}"></span>
          <span class="pi-info"><span class="pi-name">${this.esc(b.name)}</span><span class="pi-code">${b.brandName?`<span class="pi-brand-tag">${this.esc(b.brandName)}</span>`:''}${this.esc(b.code)} · ${this.esc(b.hex)}</span>
            ${convHtml}
            <span class="pi-bar"><span style="width:${pct}%"></span></span></span>
          <span class="pi-count">${cnt}</span></button>
          <button type="button" class="pi-replace" title="替换此色" aria-label="替换 ${code}" data-idx="${idx}">换</button>`;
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
  Object.assign(App,cloudMixin,stockMixin,shoppingMixin,assemblyMixin,assemblySupplyMixin,editorMixin,cutoutMixin,silhouetteMixin,guardedBeadsMixin,photoPrepMixin,advisorSamplingMixin,exportMixin,portableMixin,cellEditMixin);

  document.addEventListener('DOMContentLoaded',()=>App.init());
  registerSW();
  loadWebFonts(); // decorative web fonts AFTER the shell paints (cold start)
  window.BeadifyApp=App; // console debugging hook (BeadifyApp.state, …)
