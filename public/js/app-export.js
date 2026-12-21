/* Beadify · export (app-export.js) */
'use strict';
/* Beadify · export mixin (app-export.js) — merged into App by app.js. */
import * as BRANDS from './brands.js';
import {buildPatternPDF,singlePhysicalSheetAvailable} from './pdfwriter.js';
import {replacementBoards} from './cell-edit.js';
import {countOccupiedBoards} from './board-plan.js';
import {buildCompareImageCanvas} from './compareimage.js';
import {BeadifyUtil as U} from './shared.js';

// mixed-palette entries carry their member brand — label codes with it so
// identical codes from different brands stay distinguishable everywhere
const labelOf=e=>e.brandName?e.brandName+' '+e.code:e.code;
// PDF twin of labelOf: the same 「品牌 + 空格 + 色号」口径, but with the ASCII
// brand id uppercased — the PDF writer's base-14 Helvetica cannot render CJK
// brandNames (漫漫/优肯) and its esc() strips them to nothing, which would
// de-prefix mixed codes back to a bare, ambiguous "A1". "MARD A1"/"MANMAN A1"
// keeps the UI/CSV/print 口径 while staying printable. (The old id:code form
// "mard:A1" was a third labeling scheme used nowhere else in the app.)
export const pdfCodeOf=e=>e.brand?e.brand.toUpperCase()+' '+e.code:e.code;
const paperEdition=({format,mono,pitch})=>(format==='letter'?'-letter':'')+(mono?'-mono':'')+(pitch===null?'':'-'+pitch+'mm');
const samePaperPalette=(a,b)=>a.length===b.length&&a.every((e,i)=>e.code===b[i].code&&e.hex===b[i].hex);
const FULL_PAPER_WORKER_MIN=12288;
const FULL_PAPER_WORKER_TIMEOUT=45000;
const paperHeader=[37,80,68,70,45],paperEnd=[37,37,69,79,70,10];

// Temporary preparation is separate from chart availability. Keep the
// initiating button focused and prevent duplicate activation explicitly;
// only the workbench owns the native disabled state (new chart/reset/job).
const pendingOutputActions=new WeakSet();
function clearOldRasterNotice(toast,previous){
  // Keep other app receipts and actionable notices. When repeating this
  // output, its earlier success or error must not read as the new result.
  if(!toast||toast.firstElementChild||!previous.test(toast.textContent))return;
  toast.classList.remove('show');
  toast.textContent='';
}
function beginOutputAction(button,label,progressName=label){
  if(!button||button.disabled||pendingOutputActions.has(button))return null;
  const overlay=button.hasAttribute?.('data-output-label-overlay');
  const original=overlay?null:button.innerHTML,explicitName=button.getAttribute?.('aria-label');
  pendingOutputActions.add(button);
  button.setAttribute('aria-disabled','true');
  button.setAttribute('aria-busy','true');
  if(explicitName!=null)button.setAttribute('aria-label',progressName);
  if(!overlay)button.textContent=label;
  return ()=>{
    pendingOutputActions.delete(button);
    button.removeAttribute('aria-disabled');
    button.removeAttribute('aria-busy');
    if(explicitName!=null)button.setAttribute('aria-label',explicitName);
    if(!overlay)button.innerHTML=original; // trusted existing button content, including the print icon
  };
}

function tryFullPaperWorker(payload){
  return new Promise(resolve=>{
    let worker,timer,settled=false;
    const finish=value=>{
      if(settled)return;
      settled=true;clearTimeout(timer);
      if(worker){worker.onmessage=worker.onerror=worker.onmessageerror=null;worker.terminate()}
      resolve(value);
    };
    try{
      worker=new Worker(new URL('./paper-export-worker.js',import.meta.url),{type:'module'});
      worker.onmessage=({data})=>{
        const bytes=data?.bytes;
        const complete=data?.type==='paper'&&bytes instanceof Uint8Array&&bytes.length>16&&
          paperHeader.every((v,i)=>bytes[i]===v)&&paperEnd.every((v,i)=>bytes[bytes.length-paperEnd.length+i]===v);
        finish(complete?bytes:null);
      };
      worker.onerror=event=>{event.preventDefault();finish(null)};
      worker.onmessageerror=()=>finish(null);
      const data=payload.data.slice(); // retain the original previous-paper snapshot
      timer=setTimeout(()=>finish(null),FULL_PAPER_WORKER_TIMEOUT);
      worker.postMessage({...payload,data},[data.buffer]);
    }catch(_){finish(null)}
  });
}

async function buildFullPaper(payload){
  if(payload.data.length>=FULL_PAPER_WORKER_MIN&&typeof Worker==='function'){
    const bytes=await tryFullPaperWorker(payload);
    if(bytes)return bytes;
  }
  return buildPatternPDF(payload);
}

export const exportMixin={
    // a REAL (single) brand: 'mix' / 'mix:a+b' are union pseudo-brands. byId()
    // resolves — and even REGISTERS — those under BYID, so membership must be
    // judged against LIST, which never contains them
    _realBrand(id){return BRANDS.LIST.find(b=>b.id===id)||null},
    // exports encode state.result — mid-generate that is still the PREVIOUS
    // grid (the loader covers only the canvas area; sidebar buttons stay
    // clickable). Guard every result-derived export entry.
    _exportBlocked(){
      if(this._pendingJob||this._sourcePrep){this.toast('正在生成图纸，请稍候…');return true}
      // palette-token guard (was inline in exportPng/exportPrint only): every
      // result-derived export interprets state.result indices through the
      // LIVE palette — a palette switch since the result was adopted recolors
      // them all, and CSV/PDF/compare/shopping PERSIST those wrong codes to
      // disk. Sunk here so all eight export entries share one gate instead of
      // re-discovering this per path. _resultStale() treats missing tokens as
      // "no contract yet" and never blocks (defensive for older call sites).
      if(this._resultStale()){this.toast('调色板已切换，请重新生成后再导出');return true}
      return false;
    },
    // board-sheet PDF: vector bead circles + per-board color legend, built by
    // the zero-dependency writer in pdfwriter.js (ASCII codes, localized guide)
    openPaperOptions(){
      if(!this.state.result||this._exportBlocked())return;
      if(this.el.paperSkipBlank)this.el.paperSkipBlank.checked=false;
      if(this.el.paperSingle)this.el.paperSingle.checked=false;
      this.syncPaperOptions();
      if(this.el.paperReceipt){this.el.paperReceipt.hidden=true;this.el.paperReceipt.textContent='';}
      this.el.toast?.classList.remove('show');
      this._paperOverlaySeq=(this._paperOverlaySeq||0)+1;
      this.el.paperOverlay.hidden=false;
    },
    closePaperOptions(){if(this.el.paperOverlay)this.el.paperOverlay.hidden=true},
    syncPaperOptions(){
      if(!this.el.paperPitchPanel)return;
      const {paperBlankOption,paperSkipBlank,paperBlankLabel}=this.el;
      if(paperBlankOption){
        const {result,gridW,gridH}=this.state;
        const count=result&&!this._resultStale()?countOccupiedBoards(result,gridW,gridH,this.renderer.BOARD_SIZE,this.pal().length):null;
        const canSkip=!!(count?.occupied&&count.empty);
        paperBlankOption.hidden=!canSkip;
        if(canSkip)paperBlankLabel.textContent='跳过 '+count.empty+' 张空板页';
        else paperSkipBlank.checked=false;
      }
      this.el.paperPitchPanel.hidden=!this.el.paperScale.checked;
      if(this.el.paperFixedHint)this.el.paperFixedHint.hidden=!this.el.paperScale.checked;
      if(!this.el.paperScale.checked)this.el.paperPitch.setCustomValidity('');
      const hint=this.el.paperFootprint,pitch=this._paperPitchValue(this.el.paperPitch.value);
      if(hint){
        hint.hidden=!this.el.paperScale.checked||pitch===null;
        if(!hint.hidden){
          const cm=n=>Number((n*pitch/10).toFixed(3));
          hint.textContent='图案网格约 '+cm(this.state.gridW)+' × '+cm(this.state.gridH)+' 厘米（不含板边）。';
        }
      }
      const e=this.el,s=this.state,skip=!!e.paperSkipBlank?.checked&&!e.paperBlankOption?.hidden;
      if(e.paperSingleOption){
        const bs=this.renderer.BOARD_SIZE;
        const allowed=e.paperScale.checked&&pitch!==null&&!skip&&s.result&&s.gridW<=bs&&s.gridH<=bs&&!this._resultStale()&&
          singlePhysicalSheetAvailable({name:s.srcName,gridW:s.gridW,gridH:s.gridH,data:s.result,boardSize:bs,
            palette:this.pal().map(p=>({code:pdfCodeOf(p)})),paperPitchMm:pitch,
            paperInk:e.paperMono.checked?'mono':'color',paperFormat:e.paperFormat?.value||'a4'});
        e.paperSingleOption.hidden=!allowed;
        if(!allowed)e.paperSingle.checked=false;
        if(e.paperFixedHint)e.paperFixedHint.textContent=e.paperSingle.checked?
          '按 100% 打印，横竖标尺均应为 50 毫米。':
          '打印选「实际大小 100%」。首页可校验横竖比例，单独打印板页也有 50 毫米标尺。';
      }
    },
    _paperPitchValue(value){
      const pitch=Number(value);
      return value&&Number.isFinite(pitch)&&pitch>=2&&pitch<=6&&Math.abs(pitch*100-Math.round(pitch*100))<=1e-8?pitch:null;
    },
    _paperOptionStamp(){
      const e=this.el;
      return [
        e.paperFormat?.value||'a4',e.paperMono?.checked?'mono':'color',
        e.paperScale?.checked?(this._paperPitchValue(e.paperPitch?.value)??'invalid'):'fit',
        !!e.paperSkipBlank?.checked&&!e.paperBlankOption?.hidden,
        !!e.paperSingle?.checked&&!e.paperSingleOption?.hidden
      ].join('|');
    },
    downloadPaperOptions(){
      const exact=this.el.paperScale.checked,field=this.el.paperPitch;
      const pitch=exact?this._paperPitchValue(field.value):null;
      if(exact&&pitch===null){
        field.setCustomValidity('请输入 2 至 6 毫米的实物孔距，最多两位小数');field.reportValidity();return;
      }
      field.setCustomValidity('');
      this.syncPaperOptions();
      const omitEmpty=!!this.el.paperSkipBlank?.checked&&!this.el.paperBlankOption?.hidden;
      const singleSheet=!!this.el.paperSingle?.checked&&!this.el.paperSingleOption?.hidden;
      this.exportBoardsPdf({mono:this.el.paperMono.checked,pitch,format:this.el.paperFormat?.value||'a4',options:true,omitEmpty,singleSheet});
    },
    async exportBoardsPdf({mono=false,pitch=null,format='a4',options=false,omitEmpty=false,comparison=false,singleSheet=false}={}){
      if(!this.state.result){this.toast('请先生成图纸');return}
      if(this._exportBlocked()||this._paperFileBusy)return;
      const btn=comparison?this.el.sourceCompareDownload:options?this.el.paperDownload:this.el.boardsPdfBtn;
      const feedback=message=>{
        if(message==='分板 PDF 已导出'&&this.el.assemblyOverlay&&!this.el.assemblyOverlay.hidden&&this.el.asmHint){
          // The maker may already be looking at the physical board. Keep
          // the receipt in its existing live hint, not over its pegs.
          if(!this.el.asmHint.textContent.includes(message))this.el.asmHint.textContent+=' · '+message;
          return;
        }
        if(comparison&&this.el.sourceCompareOverlay&&!this.el.sourceCompareOverlay.hidden&&this.el.sourceCompareFeedback)
          this.el.sourceCompareFeedback.textContent=message;
        else this.toast(message);
      };
      const finish=beginOutputAction(btn,'生成中…');
      if(!finish)return;
      const optionsSeq=options?this._paperOverlaySeq:null,requested=options?this._paperOptionStamp():null;
      if(options&&this.el.paperReceipt){this.el.paperReceipt.hidden=true;this.el.paperReceipt.textContent='';}
      const {gridW,gridH,result:pattern,srcName}=this.state;
      this._paperFileBusy=true;
      try{
        // This copy is also the known before-image for same-session paper
        // replacements. Edits made while a PDF is assembling cannot move
        // that before-image to a version the person never downloaded.
        const data=pattern.slice(),palette=this.pal().map(e=>({code:pdfCodeOf(e),hex:e.hex}));
        const boardSize=this.renderer.BOARD_SIZE,edition={format,mono,pitch};
        const payload={name:srcName||'beadify',gridW,gridH,data,palette,boardSize,
          paperInk:mono?'mono':'color',paperPitchMm:pitch,paperFormat:format,paperLanguage:'zh-CN',omitEmptyBoards:omitEmpty};
        const compact=singleSheet&&singlePhysicalSheetAvailable(payload);
        const bytes=await buildFullPaper({...payload,singlePhysicalSheet:compact});
        U.downloadBlob(`beadify-boards-${gridW}x${gridH}${paperEdition(edition)}${omitEmpty?'-no-empty':''}${compact?'-single-page':''}.pdf`,new Blob([bytes],{type:'application/pdf'}));
        // A late full PDF still belongs to the snapshot the maker asked for.
        // Only that chart may become the next reference for replacement pages;
        // opening another chart must not let an old worker overwrite its record.
        // In-place peg edits keep the same pattern object, so they still get
        // the exact before-image that was printed during the edit.
        if(!omitEmpty&&this.state.result===pattern&&this.state.gridW===gridW&&this.state.gridH===gridH&&!this._resultStale()){
          this._lastFullPaper={ref:pattern,data,palette,gridW,gridH,boardSize,edition};
        }
        // The previous PDF still downloads as requested. Do not dismiss
        // options the maker changed meanwhile, even on the same open sheet.
        if(options&&optionsSeq===this._paperOverlaySeq&&!this.el.paperOverlay?.hidden){
          if(this.state.result===pattern&&requested===this._paperOptionStamp())this.closePaperOptions();
          else if(this.el.paperReceipt){
            this.el.paperReceipt.hidden=false;
            this.el.paperReceipt.textContent='已下载先前选项的 PDF。当前选项还未下载。';
            return;
          }
        }
        feedback('分板 PDF 已导出');
      }catch(e){
        const message='PDF 导出失败：'+(e.message||e),receipt=this.el.paperReceipt;
        if(options&&optionsSeq===this._paperOverlaySeq&&!this.el.paperOverlay?.hidden&&receipt){
          receipt.hidden=false;receipt.textContent=message;
        }else feedback(message);
      }finally{this._paperFileBusy=false;finish()}
    },
    paperReplacement(){
      const base=this._lastFullPaper,{result,gridW,gridH}=this.state;
      const boardSize=this.renderer.BOARD_SIZE;
      if(!base||base.ref!==result||base.gridW!==gridW||base.gridH!==gridH||base.boardSize!==boardSize)return null;
      const palette=this.pal().map(e=>({code:pdfCodeOf(e),hex:e.hex}));
      if(!samePaperPalette(base.palette,palette))return null;
      const boards=replacementBoards(base.data,result,gridW,gridH,boardSize,palette.length);
      const total=Math.ceil(gridW/boardSize)*Math.ceil(gridH/boardSize);
      // A complete reprint, no change, a different chart, or an unknown
      // prior PDF doesn't benefit from a replacement-pack control.
      return boards.length&&boards.length<total?{base,palette,boards}:null;
    },
    async exportPaperReplacement(){
      if(!this.cellActive()||this._exportBlocked()||this._paperFileBusy)return;
      const replacement=this.paperReplacement();
      if(!replacement){this.syncCellPaperReplacement();return}
      const {base,palette,boards}=replacement,{gridW,gridH,boardSize,edition}=base;
      const {format,mono,pitch}=edition,pattern=this.state.result,data=pattern.slice(),name=this.state.srcName||'beadify';
      const finish=beginOutputAction(this.el.cellEditReplacementBtn,'正在生成替换页…');
      if(!finish)return;
      this._paperFileBusy=true;
      try{
        const bytes=await buildPatternPDF({name,gridW,gridH,boardSize,data,palette,boardSubset:boards,
          paperInk:mono?'mono':'color',paperPitchMm:pitch,paperFormat:format,paperLanguage:'zh-CN'});
        const current=this.state.result;
        if(this._lastFullPaper!==base||current!==pattern||this._resultStale()||data.some((cell,i)=>cell!==current[i])){
          this.toast('图纸已变更，未下载旧替换页。');return;
        }
        U.downloadBlob(`beadify-boards-${gridW}x${gridH}${paperEdition(edition)}-replacement.pdf`,new Blob([bytes],{type:'application/pdf'}));
        if(!this.el.cellEditOverlay.hidden)this.el.cellEditNotice.textContent='已下载新版色卡和替换板页。';
        else this.toast('替换页 PDF 已导出');
      }catch(e){this.toast('替换页导出失败：'+(e.message||e))}
      finally{this._paperFileBusy=false;finish();this.syncCellPaperReplacement()}
    },
    async exportPng(){
      if(!this.state.result){this.toast('请先生成图纸');return}
      // palette-token guard now lives in _exportBlocked() (shared by all
      // eight result-derived export entries — see its comment)
      if(this._exportBlocked())return;
      const finish=beginOutputAction(this.el.exportPngBtn,'导出中','正在导出 PNG');
      if(!finish)return;
      clearOldRasterNotice(this.el.toast,/^PNG (?:已导出$|导出失败：)/);
      try{
        const counts=this.getColorCounts();
        // Always export the true orientation and keep click-time metadata
        // even if a different chart is open when the encoder finishes.
        const {result:data,gridW:w,gridH:h,mode}=this.state;
        const blob=await this.renderer.exportPngBlob({counts},{data,w,h});
        U.downloadBlob(`beadify-${w}x${h}-${mode}.png`,blob);
        this.toast('PNG 已导出');
      }catch(e){this.toast('PNG 导出失败：'+(e.message||e))}
      finally{finish()}
    },
    exportCsv(){
      if(!this.state.result){this.toast('请先生成图纸');return}
      if(this._exportBlocked())return;
      // the sibling exports are async and busy-disable their buttons; CSV is
      // synchronous, so disable/finally can't span a double-click — a 300ms
      // re-click lock is the equivalent discipline (a double-click used to
      // fire two CSV downloads and strand two 10s blob URLs)
      const now=Date.now();
      if(this._csvAt&&now-this._csvAt<300)return;
      this._csvAt=now;
      const counts=this.getColorCounts();const total=counts.reduce((s,[,c])=>s+c,0);
      const PAL=this.pal();
      const active=this.brand();
      const others=BRANDS.LIST.filter(b=>b.id!==active.id);
      let csv='颜色名称,编号('+active.name+'),十六进制色值,用量,占比'+others.map(b=>','+b.name+'色号').join('')+'\n';
      counts.forEach(([idx,cnt])=>{
        const b=PAL[idx];
        const convs=others.map(ob=>{const r=ob.convert(b);return r.entry.code+(r.strict?' =':' *')});
        csv+=`${b.name},${labelOf(b)},${b.hex},${cnt},${(cnt/total*100).toFixed(1)}%,${convs.join(',')}\n`;
      });
      // 脚注行补齐到主表列数（表头 5 固定列 + others.length 个对照列）：
      // 脚注少列时 Excel/Numbers 会把尾列错位并入，总计/说明行的内容漂进
      // 对照列。总计行自带 5 格，其余脚注行自带 4 格（值在第 4 列、占比列空），
      // 分别补 N / N+1 个空列与数据行对齐。
      const footPad=','.repeat(others.length);
      csv+=`\n总计,,,${total},100%${footPad}\n图纸尺寸,,,"${this.state.gridW} 列 × ${this.state.gridH} 行"${footPad},\n质量模式,,,"${this.state.mode}"${footPad},\n当前品牌,,,"${active.name} ${active.sub}"${footPad},\n拼豆板数,,,"${this.renderer.boardCount()}"${footPad},\n说明,,,"对照色号：= 严格色号对照（通用色号/官方对应/同源色样），* 为 CIELAB 最近色近似对照（ΔE 最小），采购请以实物色卡为准"${footPad},\n`;
      // shared downloader (utf8Bom=true re-adds the BOM downloadBlob used to
      // inline here with a hand-rolled anchor + 1s revoke — two download
      // paths with two blob lifetimes; the shared one defers revoke to 10s)
      U.downloadCsv(`beadify-colors-${active.id}-${this.state.gridW}x${this.state.gridH}.csv`,csv,true);
      this.toast('色卡 CSV 已导出（含各品牌对照色号）');
    },
    // print only after the pattern image has actually DECODED. A fixed 400ms
    // guess used to fire w.print() while a multi-megapixel blob-URL PNG was
    // still decoding on phones — the dialog captured a half-painted (or
    // imageless) sheet, then reported 打印版已生成. Waits for the img load
    // event; a hard timeout keeps a broken URL from hanging the flow (the
    // table still prints) and the blob is still revoked either way.
    _printWhenReady(win,timeoutMs){
      return new Promise(res=>{
        // some engines THROW on .document access of an already-closed popup —
        // a rejected executor never resolves, which used to strand BOTH the
        // print call and the blob-URL revoke. Any throw resolves instead.
        try{
          const q=win&&win.document&&win.document.querySelector;
          const img=q?win.document.querySelector('img'):null;
          if(!img)return res();
          if(img.complete&&img.naturalWidth>0)return res();
          let settled=false;
          const fin=()=>{if(settled)return;settled=true;img.removeEventListener('load',fin);img.removeEventListener('error',fin);clearTimeout(t);res()};
          img.addEventListener('load',fin);
          img.addEventListener('error',fin);
          const t=setTimeout(fin,timeoutMs==null?8000:timeoutMs);
        }catch(e){res()}
      });
    },
    async exportPrint(){
      // open a print-optimized A4 layout in a new window: bead grid image + color list
      if(!this.state.result){this.toast('请先生成图纸');return}
      // palette-token guard now lives in _exportBlocked() (this is the other
      // renderer.exportPngBlob call path: stale indices would print with the
      // NEW palette's colors)
      if(this._exportBlocked())return;
      const finish=beginOutputAction(this.el.printBtn,'正在排版…');
      if(!finish)return;
      clearOldRasterNotice(this.el.toast,/^(?:打印版已生成$|打印版生成失败：|弹窗被拦截，改用内联打印$)/);
      try{
        const counts=this.getColorCounts();const total=counts.reduce((s,[,c])=>s+c,0);
        const PAL=this.pal();
        const active=this.brand();
        const convBrand=this.state.conv?BRANDS.byId(this.state.conv):null;
        const {result:data,gridW:cols,gridH:rowsCount,mode}=this.state;
        const boardCount=this.renderer.boardCount();
        let imgUrl;
        try{imgUrl=URL.createObjectURL(await this.renderer.exportPngBlob({counts:[]},{data,w:cols,h:rowsCount}))} // bead-only, no legend (we render our own); TRUE pattern, not the rotated view
        catch(e){this.toast('打印版生成失败：'+(e.message||e));return}
        // every path after createObjectURL must revoke exactly once: a throw
        // in row building, window.open or document.write used to strand the
        // blob URL for the rest of the page's life (the success branches'
        // setTimeouts were the only revokers)
        let revoked=false;
        const revokeUrl=()=>{if(!revoked){revoked=true;try{URL.revokeObjectURL(imgUrl)}catch(e){/* window already tore it down */}}};
        try{
        const rows=counts.map(([idx,cnt])=>{
          const b=PAL[idx];
          // every string interpolation goes through esc(): today's data is
          // all packed brand constants (zero output change), but this is the
          // library's highest-risk sink — imported/cloud palette data would
          // turn any raw interpolation into XSS
          const E=s=>this.esc(s);
          const convTd=convBrand?(()=>{const r=convBrand.convert(b);return `<td><span class="sw" style="display:inline-block"><span style="background:${E(r.entry.hex)}"></span></span> ${E(r.entry.code)}${r.strict?' =':r.dE<1.5?' ~':''}</td>`})():'';
          return `<tr><td class="sw"><span style="background:${E(b.hex)}"></span></td><td>${E(b.name)}</td><td>${E(labelOf(b))}</td><td>${E(b.hex)}</td>${convTd}<td class="n">${cnt}</td><td class="pct">${(cnt/total*100).toFixed(1)}%</td></tr>`;
        }).join('');
        const convTh=convBrand?`<th>→ ${this.esc(convBrand.name)}</th>`:'';
        const w=window.open('','_blank');
        // print dialogs default to "no background graphics": the dark th used
        // to print white-on-white and the swatch fills came out blank. Force
        // exact colors on everything, and give th a solid bottom border so
        // the header survives even where a UA strips backgrounds anyway
        const css=`*{box-sizing:border-box;margin:0;padding:0;-webkit-print-color-adjust:exact;print-color-adjust:exact}body{font-family:'Spline Sans',system-ui,sans-serif;color:#1a1614;padding:18px}
        h1{font-size:18px;margin-bottom:4px}h2{font-size:14px;margin:16px 0 6px;border-bottom:2px solid #1a1614;padding-bottom:3px}
        .meta{font-size:11px;color:#666;margin-bottom:10px}
        img{max-width:100%;border:1px solid #ccc;display:block;margin:0 auto}
        table{width:100%;border-collapse:collapse;font-size:11px;margin-top:6px}th{background:#1a1614;color:#fff;text-align:left;padding:4px 6px;border-bottom:2px solid #1a1614}
        td{padding:3px 6px;border-bottom:1px solid #ddd}td.n,td.pct{text-align:right;font-variant-numeric:tabular-nums}
        .sw span{display:inline-block;width:14px;height:14px;border-radius:50%;border:1px solid #999;vertical-align:middle}
        @page{size:A4;margin:12mm}.pg{page-break-after:always}.pg:last-child{page-break-after:auto}`;
        const convCols=convBrand?1:0;
        const html=`<!DOCTYPE html><html><head><meta charset="utf-8"><title>拼豆图纸</title><style>${css}</style></head><body>
        <div class="pg"><h1>拼豆图纸</h1><div class="meta">尺寸 ${cols}×${rowsCount} · 共 ${counts.length} 色 · ${total} 豆 · ${boardCount} 块拼豆板 · 模式 ${mode} · 品牌 ${this.esc(active.name)}</div><img src="${imgUrl}"></div>
        <div class="pg"><h2>色卡清单（${this.esc(active.name)}）</h2><table><thead><tr><th></th><th>颜色</th><th>编号</th><th>色值</th>${convTh}<th>用量</th><th>占比</th></tr></thead><tbody>${rows}</tbody><tfoot><tr><td colspan="${4+convCols}">总计</td><td class="n">${total}</td><td class="pct">100%</td></tr></tfoot></table>${convBrand?'<div class="meta" style="margin-top:6px">= 严格色号对照（通用色号/官方对应/同源色样）；~ 基本同色（ΔE&lt;1.5）；无标记为 CIELAB 最近色近似对照，采购请以实物色卡为准。</div>':''}</div>
        </body></html>`;
        if(w){
          w.document.write(html);w.document.close();w.focus();
          this._printWhenReady(w).then(()=>{
            try{w.print()}catch(e){} // user may have closed the popup meanwhile
            setTimeout(revokeUrl,10000);
          });
          this.toast('打印版已生成');
        }
        else{
          // popup blocked: fall back to a hidden iframe print
          const f=document.createElement('iframe');f.style.cssText='position:fixed;right:0;bottom:0;width:0;height:0;border:0';document.body.appendChild(f);
          const d=f.contentWindow.document;d.open();d.write(html);d.close();
          this._printWhenReady(f.contentWindow).then(()=>{
            try{f.contentWindow.focus();f.contentWindow.print()}catch(e){}
            setTimeout(()=>{f.remove();revokeUrl()},1000);
          });
          this.toast('弹窗被拦截，改用内联打印');
        }
        }catch(e){
          revokeUrl();
          this.toast('打印版生成失败：'+(e.message||e));
        }
      }finally{finish()}
    },

    // ---- cross-brand color-code comparison table ----
    openCompare(){
      this._compareTab=this._compareTab||'used';
      // the 图纸用色 tab renders FROM state.result (via getColorCounts —
      // indices through the LIVE palette): same entry discipline as
      // openShopping/openAssembly. Block during a generate flight (counts
      // still describe the PREVIOUS grid — _pendingJob is null inside
      // generate's double-rAF dispatch window, but _resultStale covers the
      // palette-switch leg and the pending check covers the flight) and
      // after a palette switch (old indices × new palette = wrong codes in
      // the buy-decision table). The 全色卡 tab reads only the brand table
      // and stays openable either way.
      if(this._compareTab!=='full'){
        if(this._pendingJob||this._sourcePrep){this.toast('正在生成图纸，请稍候…');return}
        if(this._resultStale()){this.toast('调色板已切换，请重新生成后再查看');return}
      }
      this.el.compareTabs.querySelectorAll('.ctab').forEach(x=>x.classList.toggle('active',x.dataset.tab===this._compareTab));
      this.buildCompareBrandOptions();
      // show the dialog BEFORE building the table — the full-card tab converts
      // ~400 rows × every other brand and used to block the tap for hundreds
      // of ms on phones, so the button felt dead until the popup snapped in
      this.el.compareWrap.innerHTML='<div class="palette-empty">加载中…</div>';
      this.el.compareOverlay.hidden=false;
      // start the render on the NEXT task so the un-hidden dialog gets a paint
      // first — setTimeout (not rAF) keeps it moving even when the compositor
      // throttles rAF (occluded webview / background tab). Clear any previous
      // timer: double-clicking the compare button used to queue two renders —
      // the first streamed the header + first chunk only to be token-killed
      // by the second (a whole table build wasted)
      clearTimeout(this._cmpOpenT);
      this._cmpOpenT=setTimeout(()=>this.renderCompare());
    },
    // close = cancel: bump the render token so an in-flight chunked fill dies
    // (it kept streaming rows into the hidden dialog for the whole table —
    // each full-tab row costs ~6 convert() calls) and clear the deferred open
    // timer (close-within-the-open-window used to start a full hidden render)
    closeCompare(){
      this._cmpRenderT=(this._cmpRenderT||0)+1;
      clearTimeout(this._cmpOpenT);
      this.el.compareOverlay.hidden=true;
    },
    buildCompareBrandOptions(){
      const sel=this.el.compareBrand;
      // REAL brands only: byId() falls back to MARD for any unknown id (and
      // resolves/registers 'mix'), so 'mix' sailed through the old guard and
      // painted a blank select (selectedIndex -1) in mix mode
      if(!this._realBrand(this._compareBrand))
        this._compareBrand=this._realBrand(this.state.brand)?this.state.brand:BRANDS.LIST[0].id;
      sel.innerHTML='';
      BRANDS.LIST.forEach(b=>{
        const o=document.createElement('option');o.value=b.id;
        o.textContent=`对照源：${b.name} · ${b.full} 色${b.compat?'（通用色号）':b.strictCount?` · ${b.strictCount} 色严格对照`:''}`;
        sel.appendChild(o);
      });
      sel.value=this._compareBrand;
      if(sel.value!==this._compareBrand)sel.selectedIndex=0; // blank-proof fallback
    },
    // rows shown in the table (shared by render + CSV export)
    _compareRows(src,usedTab){
      let rows=[];
      if(usedTab){
        if(!this.state.result)return null;
        rows=this.getColorCounts().map(([idx,cnt])=>({entry:this.pal()[idx],cnt}));
      }else{
        rows=src.FULL.map(e=>({entry:e}));
      }
      const q=this._compareFilter||'';
      if(q)rows=rows.filter(({entry})=>entry.code.toLowerCase().includes(q)||entry.hex.toLowerCase().includes(q));
      return rows;
    },
    renderCompare(){
      const wrap=this.el.compareWrap;
      // per-render token: a newer render (tab/brand/filter/open/CLOSE) cancels
      // any chunked fill still streaming from a previous one
      const token=this._cmpRenderT=(this._cmpRenderT||0)+1;
      const usedTab=this._compareTab==='used';
      // full tab resolves through LIST membership (real brands only): byId()
      // never fails, so a 'mix' default used to resolve the ~1200-entry union
      // palette and build a 1198-row × 6-brand conversion table (~7k ΔE2000
      // searches)
      const src=usedTab?this.brand():(this._realBrand(this._compareBrand)||BRANDS.LIST[0]);
      // the "used" tab always reflects the active brand's pattern; the select
      // stays disabled but KEEPS the last real brand in mix mode (forcing
      // 'mix' into it painted a blank select — 'mix' matches no option)
      this.el.compareBrand.disabled=usedTab;
      if(usedTab)this.el.compareBrand.value=this._compareBrand;
      const others=BRANDS.LIST.filter(b=>b.id!==src.id);
      if(usedTab&&!this.state.result){wrap.innerHTML='<div class="palette-empty">请先生成图纸，此页签显示图纸用色的跨品牌对照</div>';return}
      // belt under the openCompare gate: a tab click / overlay refresh can
      // reach here with a switched palette (getColorCounts answers [] then —
      // honest, but "没有匹配的色号" would mislead; name the actual cause)
      if(usedTab&&this._resultStale()){wrap.innerHTML='<div class="palette-empty">调色板已切换，请重新生成后再查看图纸用色</div>';return}
      const rows=this._compareRows(src,usedTab);
      if(!rows.length){wrap.innerHTML='<div class="palette-empty">没有匹配的色号</div>';return}
      const head=`<tr><th class="cmp-src">${this.esc(src.name)}${usedTab?'（当前图纸）':'（对照源）'}</th>${usedTab?'<th>用量</th>':''}${others.map(b=>`<th>${this.esc(b.name)}${b.compat?' *':''}</th>`).join('')}</tr>`;
      const rowHtml=({entry,cnt})=>{
        // every string interpolation goes through esc(): today's data is all
        // packed brand constants (zero output change), but imported/cloud
        // palette data would turn any raw interpolation into XSS
        const E=s=>this.esc(s);
        const cells=others.map(ob=>{
          const r=ob.convert(entry);
          const near=r.dE<1.5;
          const title=`${E(ob.name)} ${E(r.entry.code)} ${E(r.entry.hex)} · ${r.strict?'严格色号对照（同源色号/官方对应）':'近似对照 ΔE≈'+r.dE.toFixed(1)+(near?'（基本同色）':'')}`;
          return `<td title="${title}"><span class="cmp-sw" style="background:${E(r.entry.hex)}"></span><span class="cmp-code${r.strict||near?' exact':''}">${E(r.entry.code)}</span>${r.strict?'':`<span class="cmp-de">${r.dE.toFixed(1)}</span>`}</td>`;
        }).join('');
        return `<tr><td class="cmp-srccell"><span class="cmp-sw" style="background:${E(entry.hex)}"></span><span class="cmp-code">${E(labelOf(entry))}</span><span class="cmp-hex">${E(entry.hex)}</span></td>${usedTab?`<td class="cmp-n">${cnt}</td>`:''}${cells}</tr>`;
      };
      wrap.innerHTML=`<table class="cmp-table"><thead>${head}</thead><tbody></tbody></table>
        <div class="cmp-note">* 色号与 MARD 通用 · 绿色不带 ΔE = 严格色号对照（官方对应/同源色样，优肯 M 系、漫漫 212 色等）；带 ΔE = CIELAB 最近色近似对照，ΔE&lt;1.5 视为基本同色。HEX 为屏幕参考值，采购请以实物色卡为准。</div>`;
      // one row = one convert() per other brand; the full tab is ~400×5 cells,
      // so append in setTimeout-batched chunks — the dialog opens instantly and
      // the table streams in while the main thread stays responsive to input
      // (timers fire even under compositor throttling, rAF does not)
      const tbody=wrap.querySelector('tbody');
      const CHUNK=60;
      let i=0;
      const step=()=>{
        if(token!==this._cmpRenderT)return;
        const end=Math.min(i+CHUNK,rows.length);
        let html='';
        for(;i<end;i++)html+=rowHtml(rows[i]);
        tbody.insertAdjacentHTML('beforeend',html);
        if(i<rows.length)setTimeout(step);
      };
      step();
    },
    exportCompareCsv(){
      const usedTab=this._compareTab==='used';
      if(usedTab&&this._exportBlocked())return;
      // sync CSV export, same 300ms re-click lock as exportCsv: the compare
      // dialog's export button sits next to a table the user just waited on
      // (the full tab streams for seconds) — an impatient double-click used
      // to fire two CSV downloads and strand two blob URLs
      const now=Date.now();
      if(this._cmpCsvAt&&now-this._cmpCsvAt<300)return;
      this._cmpCsvAt=now;
      const src=usedTab?this.brand():(this._realBrand(this._compareBrand)||BRANDS.LIST[0]);
      const others=BRANDS.LIST.filter(b=>b.id!==src.id);
      const rows=this._compareRows(src,usedTab);
      if(!rows||!rows.length){this.toast('没有可导出的色号');return}
      let csv=src.name+'色号,HEX,系列'+(usedTab?',用量':'')+others.map(b=>','+b.name+'色号,'+b.name+'对照').join('')+'\n';
      rows.forEach(({entry,cnt})=>{
        const convs=others.map(ob=>{const r=ob.convert(entry);return ','+r.entry.code+','+(r.strict?'严格':'ΔE '+r.dE.toFixed(1))}).join('');
        csv+=`${labelOf(entry)},${entry.hex},${entry.series}${usedTab?','+cnt:''}${convs}\n`;
      });
      // shared downloader, same BOM/type as the old inline blob (utf8Bom=true)
      U.downloadCsv(`beadify-crossref-${src.id}${usedTab?'-used':'-full'}.csv`,csv,true);
      this.toast(`对照表 CSV 已导出：${src.name} → ${others.length} 个品牌`);
    },
    // multi-column card PNG of the same rows the table shows (for chat sharing)
    async exportCompareImage(){
      const usedTab=this._compareTab==='used';
      if(usedTab&&this._exportBlocked())return;
      const btn=this.el.compareExportImg;
      btn.disabled=true;
      // symmetric with exportPng/exportBoardsPdf: a stale palette index
      // (_compareRows itself can throw) or a failed encode used to reject the
      // click unhandled — dead button, no toast
      try{
        const src=usedTab?this.brand():(this._realBrand(this._compareBrand)||BRANDS.LIST[0]);
        const others=BRANDS.LIST.filter(b=>b.id!==src.id);
        const rows=this._compareRows(src,usedTab);
        if(!rows||!rows.length){this.toast('没有可导出的色号');return}
        // the summary filter word comes from the SAME debounced key the row
        // set was built with (_compareFilter) — reading the live input box
        // used to print "筛选 X" over the OLD (pre-debounce) rows when the
        // user typed and immediately clicked export
        const q=this._compareFilter||'';
        const cv=buildCompareImageCanvas({
          rows:rows.map(({entry,cnt})=>({label:labelOf(entry),hex:entry.hex,cnt,
            convs:others.map(ob=>{const r=ob.convert(entry);return{code:r.entry.code,hex:r.entry.hex,dE:r.dE,strict:r.strict}})})),
          srcName:src.name,usedTab,others:others.map(b=>b.name),
          summary:`共 ${rows.length} 色 · ${usedTab?'图纸用色':'全色卡'}${q?` · 筛选“${q}”`:''}`
        });
        const blob=await new Promise((res,rej)=>cv.toBlob(b=>b?res(b):rej(new Error('PNG 编码失败')),'image/png'));
        U.downloadBlob(`beadify-crossref-${src.id}${usedTab?'-used':'-full'}.png`,blob);
        this.toast(`对照表图片已导出：${src.name} → ${others.length} 个品牌`);
      }catch(e){
        this.toast('图片导出失败：'+((e&&e.message)||e));
      }finally{
        btn.disabled=false;
      }
    },
    bindExport(){
      // cross-brand color-code conversion — custom sheet (native select popup is unstyled on mobile)
      this.el.convSelect.addEventListener('click',()=>this.openConvSheet());
      this.el.convClose.addEventListener('click',()=>this.closeConvSheet());
      this.el.convOverlay.addEventListener('click',e=>{if(e.target===this.el.convOverlay)this.closeConvSheet()});
      this.el.convList.addEventListener('click',e=>{const r=e.target.closest('.conv-opt');if(r)this.pickConv(r.dataset.conv)});
      this.el.convTableBtn.addEventListener('click',()=>this.openCompare());
      this.el.compareClose.addEventListener('click',()=>this.closeCompare());
      this.el.compareOverlay.addEventListener('click',e=>{if(e.target===this.el.compareOverlay)this.closeCompare()});
      this.el.compareTabs.addEventListener('click',e=>{const t=e.target.closest('.ctab');if(!t)return;this._compareTab=t.dataset.tab;this.el.compareTabs.querySelectorAll('.ctab').forEach(x=>x.classList.toggle('active',x===t));this.renderCompare()});
      this.el.compareBrand.addEventListener('change',()=>{this._compareBrand=this.el.compareBrand.value;this.renderCompare()});
      // debounce: every keystroke re-rendered the full table with a nearest-color
    // match per row × per other brand (~400 rows × 5 brands on the full tab)
    this.el.compareFilter.addEventListener('input',()=>{clearTimeout(this._cmpFilterT);this._cmpFilterT=setTimeout(()=>{this._compareFilter=this.el.compareFilter.value.trim().toLowerCase();this.renderCompare()},120)});
      this.el.compareExport.addEventListener('click',()=>this.exportCompareCsv());
      this.el.compareExportImg.addEventListener('click',()=>this.exportCompareImage());
      this.el.exportPngBtn.addEventListener('click',()=>this.exportPng());
      this.el.exportCsvBtn.addEventListener('click',()=>this.exportCsv());
      this.el.printBtn.addEventListener('click',()=>this.exportPrint());
      this.el.boardsPdfBtn.addEventListener('click',()=>this.exportBoardsPdf());
      this.el.paperOptionsBtn?.addEventListener('click',()=>this.openPaperOptions());
      this.el.paperClose?.addEventListener('click',()=>this.closePaperOptions());
      this.el.paperOverlay?.addEventListener('click',e=>{if(e.target===this.el.paperOverlay)this.closePaperOptions()});
      this.el.paperScale?.addEventListener('change',()=>{
        this.syncPaperOptions();
        if(this.el.paperScale.checked){
          const field=this.el.paperPitch,area=field.closest('.modal-body');
          if(area){
            const input=field.getBoundingClientRect(),body=area.getBoundingClientRect();
            if(input.bottom>body.bottom-7)area.scrollTop+=input.bottom-body.bottom+7;
          }
        }
      });
      this.el.paperPitch?.addEventListener('input',()=>{this.el.paperPitch.setCustomValidity('');this.syncPaperOptions()});
      for(const field of ['paperFormat','paperColor','paperMono','paperSkipBlank'])this.el[field]?.addEventListener('change',()=>this.syncPaperOptions());
      this.el.paperSingle?.addEventListener('change',()=>{
        this.syncPaperOptions();
        const choice=this.el.paperSingleOption,body=choice?.closest('.modal-body');
        if(!body||choice.hidden)return;
        const frame=body.getBoundingClientRect(),control=choice.getBoundingClientRect();
        const gap=Math.max(0,Math.min(7,(frame.height-control.height)/2));
        if(control.bottom>frame.bottom-gap)body.scrollTop+=control.bottom-frame.bottom+gap;
        else if(control.top<frame.top+gap)body.scrollTop-=frame.top-control.top+gap;
      });
      this.el.paperDownload?.addEventListener('click',()=>this.downloadPaperOptions());
    }
  };
