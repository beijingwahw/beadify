/* Beadify · stock (app-stock.js) */
'use strict';
/* Beadify · stock mixin (app-stock.js) — merged into App by app.js. */
import * as BRANDS from './brands.js';
import {BeadifyUtil as U} from './shared.js';

export const stockMixin={
    loadStockData(){
      // NOTE: loading must NOT rewrite the stored shape — read paths
      // (stockMapFor / renderStockGrid / exportStock) return stored entries
      // verbatim, and a load-time sweep used to zero foreign string values.
      // Corrupt quantities (a hand-edited 1e999 → JSON.parse yields literal
      // Infinity) are defused where they can do harm instead: every ENTRY
      // path converges through stockQty (finite integer), and every read
      // path (stockArrayForPalette / stockStats) already treats non-finite
      // as blank/0 — Infinity never survives into a save it entered by.
      this.stockData=U.safeGetJSON('beadify:stock:v1')||{};
      if(typeof this.stockData!=='object'||Array.isArray(this.stockData))this.stockData={};
      this._stockDirtyBrands=new Set();
      this._stockDataRev=(this._stockDataRev||0)+1; // invalidates the grid filter fast path
    },
    // localStorage write that REPORTS failure instead of swallowing it: the
    // shared U.safeSetJSON funnel is right for best-effort reads, but the
    // stock save paths used to flow through it too, so a full quota (or a
    // private-mode storage ban) silently discarded the edit while the UI
    // toasted success — the failure must be visible. Returns null on
    // success, the caught error otherwise (callers shape their toasts)
    _stockWrite(key,val){
      try{localStorage.setItem(key,JSON.stringify(val));return null}
      catch(e){console.warn('beadify: 写入 '+key+' 失败：',e);return e}
    },
    saveStockData(){
      // multi-tab: brand-level merge instead of whole-object last-write-wins.
      // Re-read the LATEST stored copy and overlay exactly the brands this
      // session touched (stockMapEdit marks them dirty): two tabs editing
      // different brands both survive. Empty dirty set = an intentional FULL
      // replace (loadStockProfile) — write everything.
      const dirty=this._stockDirtyBrands;
      if(dirty&&dirty.size){
        const latest=U.safeGetJSON('beadify:stock:v1');
        // null = absent OR corrupt; a non-object is equally unmergeable. The
        // old `|| {}` coercion turned a corrupt store into an empty "latest",
        // and the merge then dropped every non-dirty brand from memory right
        // before the full overwrite — one ordinary edit permanently wiped the
        // other brands' stock. When the stored copy can't be read, keep this
        // session's data and write it in full instead.
        if(latest===null||typeof latest!=='object'||Array.isArray(latest)){
          let hasRaw=false;
          try{hasRaw=localStorage.getItem('beadify:stock:v1')!==null}catch(e){}
          if(hasRaw)console.warn('beadify:stock:v1 is unreadable — saving this session\'s stock in full (the stored value cannot be merged)');
        }else{
          dirty.forEach(id=>{if(this.stockData[id]!==undefined)latest[id]=this.stockData[id]});
          this.stockData=latest;
        }
      }
      const err=this._stockWrite('beadify:stock:v1',this.stockData);
      this._stockDirtyBrands=new Set();
      this._stockDataRev=(this._stockDataRev||0)+1; // any data edit invalidates the grid filter fast path
      return err; // null = persisted; the caught storage error otherwise
    },
    // READ-side brand map: never mutates stockData shape and never marks the
    // brand dirty — renderStockGrid/exportStock only look, and the old
    // mark-on-read made the dirty set non-empty on ANY overlay open, so
    // loadStockProfile's "empty dirty = full replace" premise could never
    // hold (a profile load after merely VIEWING the grid silently kept the
    // other brands' old values instead of the snapshot's)
    stockMapFor(b){
      const id=b?b.id:this.state.brand;
      return this.stockData[id]||{};
    },
    // WRITE-side brand map: create-or-get AND mark dirty so the next save
    // merges exactly this brand (the mutating half stockMapFor used to be)
    stockMapEdit(b){
      const id=b?b.id:this.state.brand;
      if(!this._stockDirtyBrands)this._stockDirtyBrands=new Set();
      this._stockDirtyBrands.add(id);
      if(!this.stockData[id])this.stockData[id]={};
      return this.stockData[id];
    },
    // the brand whose stock the overlay is currently editing. In 混拼 mode the
    // palette spans several brands, so entries route per-brand and the grid
    // edits ONE member brand at a time (chips switch the context)
    _stockBrand(){
      if(this.state.brand!=='mix')return this.brand();
      const ids=BRANDS.MIX.ids;
      const cur=this._stockMixBrand;
      return BRANDS.byId(cur&&ids.includes(cur)?cur:ids[0]);
    },
    // stock array parallel to the ACTIVE palette (mixed entries carry .brand)
    // blank = unlimited(-1) by default; in STRICT mode blank = 0 (won't use a color
    // you never entered — safer, since an unentered color is one you likely don't own)
    stockArrayForPalette(){
      if(!this.state.useStock)return null;
      const active=this.state.brand;
      const blank=this.state.stockStrict?0:-1;
      return this.pal().map(e=>{
        const map=this.stockData[e.brand||active]||{};
        const v=map[e.code];
        if(v===undefined||v===null||v==='')return blank;
        const n=Math.floor(+v);
        // NaN AND Infinity (a corrupt store's 1e999) both fall back to blank —
        // neither is a quantity anyone entered
        return Number.isFinite(n)?Math.max(0,n):blank;
      });
    },
    stockStats(){
      if(this.state.brand==='mix'){ // aggregate over member brands
        let entries=0,total=0;
        BRANDS.MIX.ids.forEach(id=>{
          const map=this.stockData[id]||{};
          BRANDS.byId(id).FULL.forEach(e=>{
            const v=map[e.code];
            if(v!==undefined&&v!==null&&v!==''){entries++;const n=Math.floor(+v);if(Number.isFinite(n))total+=Math.max(0,n)} // non-finite (corrupt 1e999) contributes 0, never an Infinity total
          });
        });
        return {entries,total};
      }
      const map=this.stockData[this.state.brand]||{};
      let entries=0,total=0;
      this.brand().FULL.forEach(e=>{
        const v=map[e.code];
        if(v!==undefined&&v!==null&&v!==''){entries++;const n=Math.floor(+v);if(Number.isFinite(n))total+=Math.max(0,n)} // non-finite (corrupt 1e999) contributes 0, never an Infinity total
      });
      return {entries,total};
    },
    updateStockHint(){
      const s=this.stockStats();
      this.el.toggleUseStock.classList.toggle('on',this.state.useStock);
      this.el.stockToggleRow.setAttribute('aria-pressed',this.state.useStock?'true':'false');
      this.el.stockHint.textContent=this.state.useStock
        ? (s.entries?('已录入 '+s.entries+' 色 · 共 '+s.total+' 颗'+(this.state.stockStrict?' · 未录入按 0 计':'')):'开关已开但未录入库存（'+(this.state.stockStrict?'未录入按 0 计，将无法配出任何色':'全部按不限处理')+'）')
        : '录入各品牌豆子持有量，按库存生成';
    },
    toggleStockStrict(){
      this.state.stockStrict=!this.state.stockStrict;
      this.saveSettings();
      this.renderStockStrictBtn();
      this.renderStockGrid();
      this.updateStockHint();
      if(this.state.src&&this.state.useStock)this.generate();
      this.toast(this.state.stockStrict?'严格模式：未录入的色按 0 颗处理（不会配出没录入的色）':'常规模式：未录入的色按不限处理');
    },
    renderStockStrictBtn(){
      const b=this.el.stockStrictBtn;
      b.classList.toggle('on',this.state.stockStrict);
      b.textContent=this.state.stockStrict?'未录入按 0 计 ✓':'未录入按不限计';
    },
    toggleUseStock(){
      this.state.useStock=!this.state.useStock;
      this.updateStockHint();
      this.saveSettings();
      if(this.state.src)this.generate();
      this.toast(this.state.useStock?'已开启库存匹配':'已关闭库存匹配');
    },
    openStock(){
      this.el.stockFilter.value='';
      this.el.stockOnlyUnentered.checked=this.state.stockOnlyUnentered;
      this.renderStockStrictBtn();
      this.renderStockStep();
      this.renderStockProfiles();
      this.renderStockGrid();
      this.el.stockOverlay.hidden=false;
    },
    // ALL four close paths (完成 / X / backdrop / Esc) share this follow-through.
    // Edits persist on every commit, but the pattern on screen was generated
    // under the OLD stock — the app's own convention (toggleStockStrict /
    // toggleUseStock regenerate immediately) demands the regen here too; only
    // 完成 used to do it, leaving X/Esc-closed sessions staring at a stale grid
    closeStock(){
      this.el.stockOverlay.hidden=true;
      this.updateStockHint();
      if(this.state.src&&this.state.useStock){
        // a job is already in flight (e.g. strict mode flipped INSIDE the
        // overlay fired generate() against the OLD stock): regenerating now
        // would snapshot the same stale data, and silently skipping it left
        // the in-flight job's old-stock result on screen with no notice and
        // no later regen — entered colors were configured as 0. Defer to the
        // next result adoption instead (stockResultRefresh below).
        if(this._pendingJob)this._stockRegenAfterJob=true;
        else this.generate();
      }
    },
    // called after every result adoption (app.js _refreshResultOverlays ->
    // this.stockResultRefresh?.()): if closeStock deferred the regen behind a
    // pending job, the job has now landed — regenerate against the FRESH
    // stock. Idempotent: no flag set (or preconditions gone) -> no-op, so any
    // adoption path is safe to call it unconditionally. The flag clears
    // BEFORE generate() so the regen's own adoption cannot re-arm a loop.
    stockResultRefresh(){
      if(this._stockRegenAfterJob&&this.state.src&&this.state.useStock&&!this._pendingJob){
        this._stockRegenAfterJob=false;
        this.generate();
      }
    },
    renderStockStep(){
      this.el.stockStep.querySelectorAll('button[data-step]').forEach(b=>b.classList.toggle('active',+b.dataset.step===this.state.stockStep));
    },
    isStockEntered(v){return !(v===undefined||v===null||v==='')},
    // canonical quantity convergence: non-negative INTEGER, and FINITE —
    // 1e999 types/parses to Infinity, which survives every in-memory path
    // only for JSON.stringify to serialize as null (the record then reads
    // back as 未录入). Non-finite input converges to 0 like the existing
    // NaN policy (neither is a quantity anyone owns)
    stockQty(v){
      if(!this.isStockEntered(v))return 0;
      const n=Math.floor(+v);
      return Number.isFinite(n)?Math.max(0,n):0;
    },
    // series index per brand (FULL is series-ordered; built once, reused by
    // the grid renderer and the targeted group-count updates)
    seriesAllFor(b){
      if(!this._stockSeriesIdx||this._stockSeriesIdx.brand!==b.id){
        const si=new Map();
        b.FULL.forEach(e=>{const l=si.get(e.series)||[];l.push(e);si.set(e.series,l)});
        this._stockSeriesIdx={brand:b.id,map:si};
      }
      return this._stockSeriesIdx.map;
    },
    stockSeriesSum(seriesAll,map){
      return seriesAll.reduce((s,e)=>s+this.stockQty(map[e.code]),0);
    },
    // one cell's visibility under the current filters (code/hex substring +
    // 只看未录入). Shared by the full build below (sets hidden on fresh
    // nodes) and the filter fast path (flips hidden on live nodes).
    _stockCellVisible(code,hex,q,onlyU,map){
      if(q&&!code.toLowerCase().includes(q)&&!hex.toLowerCase().includes(q))return false;
      if(onlyU&&this.isStockEntered(map[code]))return false;
      return true;
    },
    // filter fast path: toggle `hidden` on the cells / group heads / group
    // wraps the live DOM already holds instead of rebuilding them. Returns
    // false when the DOM isn't walkable (sparse hosts / test stubs) so the
    // caller falls back to the full rebuild.
    _applyStockFilter(q,onlyU,map){
      const grid=this.el.stockGrid;
      if(!grid||typeof grid.querySelectorAll!=='function')return false;
      const b=this._stockBrand();
      let any=false;
      grid.querySelectorAll('.stock-cell').forEach(cell=>{
        const vis=this._stockCellVisible(cell.dataset.code,cell.dataset.hex,q,onlyU,map);
        cell.hidden=!vis;
        if(vis)any=true;
      });
      grid.querySelectorAll('.stk-group').forEach(wrap=>{
        if(typeof wrap.querySelectorAll!=='function')return;
        let hasVis=false;
        wrap.querySelectorAll('.stock-cell').forEach(c=>{if(!c.hidden)hasVis=true});
        const collapsed=this._stockCollapsed.has(b.id+'|'+wrap.dataset.series)&&!q; // never collapse mid-search
        wrap.hidden=!hasVis||collapsed;
        const head=grid.querySelector('.stk-group-head[data-series="'+wrap.dataset.series+'"]');
        if(head){head.hidden=!hasVis;head.classList.toggle('collapsed',collapsed)}
      });
      const empty=grid.querySelector('.stk-empty');
      if(empty){empty.textContent=onlyU?'所有色都已录入':'没有匹配的色';empty.hidden=any}
      return true;
    },
    renderStockGrid(){
      const mixed=this.state.brand==='mix';
      const b=this._stockBrand();
      const map=this.stockMapFor(b);
      this.el.stockBrandName.textContent=(mixed?'混拼 · 编辑 ':'')+b.name+' · '+b.full+' 色';
      const q=(this.el.stockFilter.value||'').trim().toLowerCase();
      const onlyU=this.state.stockOnlyUnentered;
      if(!this._stockCollapsed)this._stockCollapsed=new Set();
      // FILTER FAST PATH — behavior boundary: a PURE filter change (typing in
      // the filter box / flipping 只看未录入) only flips visibility of cells
      // and groups the DOM already holds, so the grid is NOT rebuilt (the
      // 120ms debounce in bindStock still paces the events). Rebuilding ~400
      // inputs per keystroke (优肯 408 色) dropped focus and wasted a full
      // layout pass. Valid only when the live DOM was built for the SAME
      // brand, the SAME data revision (_stockDataRev — bumped by every
      // save/load, so data edits and cross-tab storage events fall through)
      // and the SAME strict placeholder. Brand switch (chips), data changes,
      // collapse toggles and re-open all take the full rebuild below.
      const ctx=this._stockGridCtx;
      if(ctx&&ctx.brand===b.id&&ctx.rev===this._stockDataRev&&ctx.strict===this.state.stockStrict
        &&this._applyStockFilter(q,onlyU,map)){
        this.updateStockSummary();
        return;
      }
      const grid=this.el.stockGrid;grid.innerHTML='';
      const frag=document.createDocumentFragment();
      // mixed mode: member-brand chips switch the editing context
      if(mixed){
        const chips=document.createElement('div');chips.className='stk-brand-chips';
        BRANDS.MIX.ids.forEach(id=>{
          const mb=BRANDS.byId(id);
          const c=document.createElement('button');c.type='button';
          c.className='stk-brand-chip'+(mb.id===b.id?' active':'');c.dataset.brand=mb.id;
          c.textContent=mb.name;
          chips.appendChild(c);
        });
        frag.appendChild(chips);
      }
      // always present (hidden while anything matches) so the fast path can
      // flip it without a rebuild
      const empty=document.createElement('div');empty.className='stk-empty';empty.hidden=true;
      frag.appendChild(empty);
      let anyVis=false;
      const ph=this.state.stockStrict?'0':'不限';
      this.seriesAllFor(b).forEach((seriesAll,series)=>{
        const enteredN=seriesAll.filter(e=>this.isStockEntered(map[e.code])).length;
        const seriesSum=this.stockSeriesSum(seriesAll,map);
        // collapse keys are brand-scoped (series names like “A系” repeat across brands)
        const collapsed=this._stockCollapsed.has(b.id+'|'+series)&&!q; // never collapse mid-search
        const head=document.createElement('div');
        head.className='stk-group-head'+(collapsed?' collapsed':'');head.dataset.series=series;
        // every text/attr interpolation goes through this.esc() (app.js hardening
        // policy): series names/codes/hexes come from brand data today, but a
        // future custom palette must not turn the grid into an injection surface
        head.innerHTML=`<span class="stk-caret" aria-hidden="true"></span><span class="stk-gname">${this.esc(series)}</span>
          <span class="stk-gmeta"><span class="stk-gcount">${enteredN}/${seriesAll.length}</span><span class="stk-gsum">${seriesSum} 颗</span></span>`;
        // groups are ALWAYS built with every cell (hidden when filtered out
        // or collapsed) — the fast path above can only toggle what exists
        const wrap=document.createElement('div');wrap.className='stk-group';wrap.dataset.series=series;
        let groupVis=false;
        seriesAll.forEach(e=>{
          const vis=this._stockCellVisible(e.code,e.hex,q,onlyU,map);
          if(vis)groupVis=true;
          const v=map[e.code];
          const val=this.isStockEntered(v)?v:'';
          const cell=document.createElement('div');cell.className='stock-cell';
          cell.dataset.code=e.code;cell.dataset.hex=e.hex;cell.hidden=!vis;
          // esc() everywhere, INCLUDING attribute positions (data-code/title/
          // aria-label/style): the real DOM decodes the entities back, so
          // dataset.code still round-trips the raw code for the selector
          // lookups — the escaping only closes the injection surface
          cell.innerHTML=`<span class="stk-sw" style="background:${this.esc(e.hex)}"></span>
            <span class="stk-code" title="${this.esc(e.code)} · ${this.esc(e.hex)}">${this.esc(e.code)}</span>
            <button type="button" class="stk-stepbtn" data-dir="down" data-code="${this.esc(e.code)}" aria-label="减少${this.esc(e.code)}">−</button>
            <input class="stk-input" type="number" min="0" step="1" placeholder="${this.esc(ph)}" data-code="${this.esc(e.code)}" value="${this.esc(String(val))}">
            <button type="button" class="stk-stepbtn" data-dir="up" data-code="${this.esc(e.code)}" aria-label="增加${this.esc(e.code)}">＋</button>`;
          wrap.appendChild(cell);
        });
        head.hidden=!groupVis;
        wrap.hidden=!groupVis||collapsed;
        frag.appendChild(head);
        frag.appendChild(wrap);
        if(groupVis)anyVis=true;
      });
      empty.textContent=onlyU?'所有色都已录入':'没有匹配的色';
      empty.hidden=anyVis;
      grid.appendChild(frag);
      this._stockGridCtx={brand:b.id,rev:this._stockDataRev,strict:this.state.stockStrict};
      this.updateStockSummary();
    },
    toggleStockGroup(series){
      if(!this._stockCollapsed)this._stockCollapsed=new Set();
      const key=this._stockBrand().id+'|'+series;
      if(this._stockCollapsed.has(key))this._stockCollapsed.delete(key);else this._stockCollapsed.add(key);
      this._stockGridCtx=null; // collapse changes structure, not just visibility -> full rebuild
      this.renderStockGrid();
    },
    // an input counts as shown only when nothing up its chain (cell / group
    // wrap) carries the hidden flag — filtered-out and collapsed cells must
    // not receive focus
    _stockInputShown(inp){
      for(let n=inp;n;n=n.parentElement){
        if(n.hidden)return false;
        if(n===this.el.stockGrid)return true;
      }
      return true;
    },
    // 只看未录入 just re-rendered and hid the row the user committed — hand
    // focus to the nearest SURVIVING input in the same series group (data-code
    // order in the DOM: next first, then previous) so a keyboard entry run
    // continues uninterrupted; without this the focus fell back to <body>.
    // No survivor in the group -> the grid container (best-effort target).
    _focusNearbyStockInput(code){
      const grid=this.el.stockGrid;
      if(!grid||typeof grid.querySelectorAll!=='function')return;
      const cell=grid.querySelector('.stock-cell[data-code="'+code+'"]');
      if(!cell||typeof cell.closest!=='function')return;
      const wrap=cell.closest('.stk-group');
      if(!wrap||typeof wrap.querySelectorAll!=='function')return;
      const all=Array.prototype.slice.call(wrap.querySelectorAll('.stk-input'));
      const idx=all.findIndex(inp=>inp.dataset&&inp.dataset.code===code);
      if(idx<0)return;
      for(let j=idx+1;j<all.length;j++){
        if(this._stockInputShown(all[j])){try{all[j].focus()}catch(e){}return}
      }
      for(let j=idx-1;j>=0;j--){
        if(this._stockInputShown(all[j])){try{all[j].focus()}catch(e){}return}
      }
      try{grid.focus()}catch(e){} // whole group entered -> park on the container
    },
    // step a color's qty by the current increment; targeted DOM update preserves scroll
    bumpStock(code,dir){
      const map=this.stockMapEdit(this._stockBrand());
      const cur=map[code];
      const base=this.stockQty(cur); // finite-integer convergence (a corrupt 1e999 steps from 0, not Infinity)
      const next=Math.max(0,base+dir*this.state.stockStep);
      map[code]=next;
      const err=this.saveStockData();
      // a failed persist leaves the edit alive in this session's memory — the
      // DOM stays consistent with it, but the failure must be VISIBLE (the
      // old path toasted nothing while the edit silently died with the tab)
      if(err)this.toast('库存保存失败：'+((err&&err.name)||err));
      if(this.state.stockOnlyUnentered){this.renderStockGrid();this._focusNearbyStockInput(code);return} // visibility changed
      const inp=this.el.stockGrid.querySelector('.stk-input[data-code="'+code+'"]');
      if(inp)inp.value=next;
      this.updateGroupCount(code);
      this.updateStockSummary();
      this.updateStockHint();
    },
    updateGroupCount(code){
      const b=this._stockBrand();const map=this.stockData[b.id]||{};
      const e=b.FULL.find(x=>x.code===code);if(!e)return;
      const head=this.el.stockGrid.querySelector('.stk-group-head[data-series="'+e.series+'"]');
      if(!head)return;
      const seriesAll=this.seriesAllFor(b).get(e.series)||[];
      const enteredN=seriesAll.filter(x=>this.isStockEntered(map[x.code])).length;
      const gc=head.querySelector('.stk-gcount');if(gc)gc.textContent=enteredN+'/'+seriesAll.length;
      const gs=head.querySelector('.stk-gsum');if(gs)gs.textContent=this.stockSeriesSum(seriesAll,map)+' 颗';
    },
    updateStockSummary(){
      const s=this.stockStats();
      const blankNote=this.state.stockStrict?'未录入 = 0 颗（严格）':'空白 = 不限';
      this.el.stockSummary.textContent=s.entries
        ?('已录入 '+s.entries+' 种 · 合计 '+s.total+' 颗 · '+blankNote+' · 确实没有的色填 0')
        :('尚未录入 · 建议先点「全部 0」再只填你有的色（'+blankNote+'）');
    },
    stockBulkSet(v){
      const b=this._stockBrand();
      const label=v===''?'全部设为「不限」':'全部设为 '+v+' 颗';
      if(!confirm('将「'+b.name+'」'+label+'，会覆盖该品牌已录入的库存，继续？'))return;
      const map=this.stockMapEdit(b);
      // converge the bulk value too (a hostile/odd data-v must not plant
      // Infinity in every entry at once); '' keeps its 不限 meaning
      const q=v===''?'':this.stockQty(v);
      b.FULL.forEach(e=>{map[e.code]=q});
      const err=this.saveStockData();
      this.renderStockGrid();
      this.updateStockHint();
      if(err)this.toast('库存保存失败：'+((err&&err.name)||err));
      else this.toast(v===''?'已全部设为不限':'已全部设为 '+v+' 颗');
    },
    // export entered stock as importable text (backup / spreadsheet round-trip)
    exportStock(){
      const b=this._stockBrand();
      const map=this.stockMapFor(b);
      // CSV with a header row so it round-trips with the importer (and opens
      // in spreadsheets); export and import share the code,qty format
      const lines=['code,qty'];
      b.FULL.forEach(e=>{
        if(this.isStockEntered(map[e.code]))lines.push(e.code+','+this.stockQty(map[e.code]));
      });
      if(lines.length===1){this.toast('当前品牌还没有录入任何库存');return}
      U.downloadCsv('beadify-stock-'+b.id+'.csv',lines.join('\n')+'\n');
      this.toast('已导出 '+(lines.length-1)+' 色库存（CSV，可再导入）'); // -1: lines[0] is the CSV header
    },

    // ---- stock import (paste text/CSV, one entry per line) ----
    openStockImport(){
      this.el.stockImportBrand.textContent=this._stockBrand().name;
      this.el.stockImportText.value='';
      this.el.stockImportResult.hidden=true;
      this.el.stockImportOverlay.hidden=false;
      setTimeout(()=>this.el.stockImportText.focus(),0);
    },
    closeStockImport(){this.el.stockImportOverlay.hidden=true},
    parseStockImport(text){
      const codes=new Set(this._stockBrand().FULL.map(e=>e.code.toUpperCase()));
      const applied=[];const skipped=[];
      String(text).split(/\r?\n/).forEach(line=>{
        const t=line.trim();if(!t)return;
        if(/^code\s*[,，]/i.test(t))return; // header row (export round-trip)
        // code + separator(: ： = , ， space/tab) + qty; one entry per line
        const m=t.match(/^([A-Za-z]{1,3}\d{1,4})\s*[:：=,，\s]\s*(\d+)\s*$/);
        if(!m){skipped.push(t);return}
        const code=m[1].toUpperCase();
        if(!codes.has(code)){skipped.push(t);return}
        applied.push({code,qty:this.stockQty(m[2])}); // finite-integer convergence (400 nines parses to Infinity)
      });
      return {applied,skipped};
    },
    applyStockImport(){
      const {applied,skipped}=this.parseStockImport(this.el.stockImportText.value);
      if(!applied.length&&!skipped.length){this.showImportResult('没有可导入的内容',false);return}
      const map=this.stockMapEdit(this._stockBrand());
      applied.forEach(({code,qty})=>{map[code]=qty});
      const err=this.saveStockData();
      this.renderStockGrid();
      this.updateStockHint();
      // a failed persist demotes the green success box to an honest error:
      // the parse worked, but nothing landed in storage
      if(err){this.showImportResult('已解析 '+applied.length+' 色，但写入本地存储失败（'+((err&&err.name)||err)+'）',false);return}
      // an all-skipped paste (wrong format / foreign codes) is NOT a success:
      // the green .ok styling used to read as one, and the visibly unchanged
      // grid generated a second confused attempt
      this.showImportResult(applied.length
        ?('已导入 '+applied.length+' 色'+(skipped.length?' · 跳过 '+skipped.length+' 条（色号不存在或格式不符）':''))
        :('没有导入任何色号 · 跳过 '+skipped.length+' 条（色号不存在或格式不符）'),
        applied.length>0);
    },
    showImportResult(msg,ok){
      const r=this.el.stockImportResult;
      r.hidden=false;r.textContent=msg;
      r.classList.toggle('ok',!!ok);r.classList.toggle('err',!ok);
    },

    // ---- stock profiles (named snapshots of ALL brands' stock) ----
    // same U.safeGetJSON/safeSetJSON funnel as every other localStorage
    // record (private mode / quota throws are swallowed there, not here)
    stockProfilesLoad(){const p=U.safeGetJSON('beadify:stockProfiles:v1');return (p&&typeof p==='object'&&!Array.isArray(p))?p:{}},
    // same visible-failure contract as saveStockData (quota/private-mode must
    // not pass silently): returns null on success, the storage error otherwise
    stockProfilesSave(p){return this._stockWrite('beadify:stockProfiles:v1',p)},
    renderStockProfiles(){
      const sel=this.el.stockProfileSel;
      const names=Object.keys(this.stockProfilesLoad());
      sel.innerHTML='';
      const ph=document.createElement('option');ph.value='';
      ph.textContent=names.length?'— 档案 —':'（无档案）';
      sel.appendChild(ph);
      names.forEach(n=>{const o=document.createElement('option');o.value=n;o.textContent=n;sel.appendChild(o)});
      sel.value='';
    },
    saveStockProfile(){
      const name=(prompt('把这个库存档案命名为：')||'').trim();
      if(!name)return;
      const profs=this.stockProfilesLoad();
      if(profs[name]&&!confirm('档案「'+name+'」已存在，覆盖？'))return;
      profs[name]=JSON.parse(JSON.stringify(this.stockData));
      const err=this.stockProfilesSave(profs);
      // a failed persist must not list the name: storage still holds the old
      // set, and a selectable-but-unsaved profile is a silent-loss trap
      if(err){this.toast('档案保存失败：'+((err&&err.name)||err));return}
      this.renderStockProfiles();
      this.el.stockProfileSel.value=name;
      this.toast('已保存档案：'+name);
    },
    loadStockProfile(name){
      if(!name)return;
      const profs=this.stockProfilesLoad();
      if(!profs[name]){this.el.stockProfileSel.value='';return}
      // shape-check the snapshot BEFORE overwriting live stock (and before
      // the confirm prompt): a legacy/hand-edited value that is a string or
      // array would round-trip cleanly into beadify:stock:v1 (saveStockData
      // with an empty dirty set is a full replace) and silently corrupt it
      const snap=profs[name];
      if(typeof snap!=='object'||!snap||Array.isArray(snap)){this.toast('档案数据损坏，已忽略');this.el.stockProfileSel.value='';return}
      if(!confirm('载入档案「'+name+'」将覆盖当前库存，继续？')){this.el.stockProfileSel.value='';return}
      this.stockData=JSON.parse(JSON.stringify(snap));
      // the confirmed promise is a FULL replace of every brand — clear the
      // dirty set explicitly: brands edited earlier this session would
      // otherwise route saveStockData into the merge branch and keep the
      // OTHER brands' pre-profile values (stockMapFor no longer marks dirty
      // on read, but a genuine edit before the load still can)
      this._stockDirtyBrands=new Set();
      const err=this.saveStockData();
      this.renderStockGrid();
      this.updateStockHint();
      // the profile IS applied in memory; only the persisted copy is at risk
      this.toast(err?('已载入档案，但写入本地存储失败：'+((err&&err.name)||err)):('已载入档案：'+name));
    },
    deleteStockProfile(){
      const name=this.el.stockProfileSel.value;
      if(!name){this.toast('请先选择要删除的档案');return}
      if(!confirm('删除档案「'+name+'」？'))return;
      const profs=this.stockProfilesLoad();
      delete profs[name];
      const err=this.stockProfilesSave(profs);
      // a failed delete leaves the profile IN storage — keep the list showing
      // what is actually stored instead of a name the next reload resurrects
      if(err){this.toast('档案删除失败：'+((err&&err.name)||err));return}
      this.renderStockProfiles();
      this.toast('已删除档案：'+name);
    },

    // ---- shopping list (buy what the pattern still needs) ----

    bindStock(){
      // bead stock
      this.el.stockToggleRow.addEventListener('click',()=>this.toggleUseStock());
      this.el.stockToggleRow.addEventListener('keydown',e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();this.toggleUseStock()}});
      this.el.stockOpenBtn.addEventListener('click',()=>this.openStock());
      this.el.stockClose.addEventListener('click',()=>this.closeStock());
      this.el.stockDone.addEventListener('click',()=>this.closeStock());
      this.el.stockOverlay.addEventListener('click',e=>{if(e.target===this.el.stockOverlay)this.closeStock()});
      this.el.stockFilter.addEventListener('input',()=>{clearTimeout(this._stockFilterT);this._stockFilterT=setTimeout(()=>this.renderStockGrid(),120)});
      this.el.stockGrid.addEventListener('change',e=>{
        const inp=e.target.closest('.stk-input');if(!inp)return;
        const map=this.stockMapEdit(this._stockBrand());
        const raw=inp.value.trim();
        // stockQty converges to a FINITE integer: 1e999 (→Infinity) used to
        // pass straight into the map and serialize as null on save
        const n=raw===''?'':this.stockQty(raw);
        map[inp.dataset.code]=n;
        const err=this.saveStockData();
        if(err)this.toast('库存保存失败：'+((err&&err.name)||err)); // quota/private-mode: visible, not silent
        if(this.state.stockOnlyUnentered&&n!==''){this.renderStockGrid();this._focusNearbyStockInput(inp.dataset.code);return} // now entered -> hide
        this.updateGroupCount(inp.dataset.code);
        this.updateStockSummary();
        this.updateStockHint();
      });
      // input micro-UX: select-all on focus, Enter commits (blur)
      this.el.stockGrid.addEventListener('focusin',e=>{const inp=e.target.closest('.stk-input');if(inp)inp.select()});
      this.el.stockGrid.addEventListener('keydown',e=>{if(e.key==='Enter'){const inp=e.target.closest('.stk-input');if(inp)inp.blur()}});
      // stepper (+/−), brand chips (mixed mode) and series-group collapse
      this.el.stockGrid.addEventListener('click',e=>{
        const sb=e.target.closest('.stk-stepbtn');
        if(sb){this.bumpStock(sb.dataset.code,sb.dataset.dir==='up'?1:-1);return}
        const chip=e.target.closest('.stk-brand-chip');
        if(chip){this._stockMixBrand=chip.dataset.brand;this.renderStockGrid();return}
        const gh=e.target.closest('.stk-group-head');
        if(gh){this.toggleStockGroup(gh.dataset.series)}
      });
      this.el.stockOverlay.addEventListener('click',e=>{
        const b=e.target.closest('.stock-bulk');if(b)this.stockBulkSet(b.dataset.v==='all'?'':b.dataset.v);
      });
      this.el.stockStrictBtn.addEventListener('click',()=>this.toggleStockStrict());
      this.el.stockOnlyUnentered.addEventListener('change',()=>{this.state.stockOnlyUnentered=this.el.stockOnlyUnentered.checked;this.saveSettings();this.renderStockGrid()});
      this.el.stockStep.addEventListener('click',e=>{const b=e.target.closest('button[data-step]');if(!b)return;this.state.stockStep=+b.dataset.step;this.saveSettings();this.renderStockStep()});
      // stock import / export (paste text/CSV)
      this.el.stockImportBtn.addEventListener('click',()=>this.openStockImport());
      this.el.stockExportBtn.addEventListener('click',()=>this.exportStock());
      this.el.stockImportClose.addEventListener('click',()=>this.closeStockImport());
      this.el.stockImportCancel.addEventListener('click',()=>this.closeStockImport());
      this.el.stockImportOverlay.addEventListener('click',e=>{if(e.target===this.el.stockImportOverlay)this.closeStockImport()});
      this.el.stockImportApply.addEventListener('click',()=>this.applyStockImport());
      // stock profiles (named snapshots of all brands)
      this.el.stockProfileSave.addEventListener('click',()=>this.saveStockProfile());
      this.el.stockProfileDel.addEventListener('click',()=>this.deleteStockProfile());
      this.el.stockProfileSel.addEventListener('change',()=>this.loadStockProfile(this.el.stockProfileSel.value));
      // another tab saved stock: refresh this tab's snapshot so a later edit
      // here merges instead of clobbering (pairs with the per-brand merge in
      // saveStockData). Edits commit on every change (change fires on blur),
      // so a not-yet-blurred edit lives ONLY in the DOM — capture the focused
      // cell before the rebuild and restore it after, or the re-render would
      // silently swallow the keystrokes and the focus.
      window.addEventListener('storage',e=>{
        // the PROFILE list lives under its own key: another tab deleting a
        // profile used to leave this tab's list stale, and a click on the
        // vanished entry silently reset to defaults. Refresh the list without
        // touching the stock grid (no focus/caret interplay on that path).
        if(e&&e.key==='beadify:stockProfiles:v1'){this.renderStockProfiles();return}
        if(!e||e.key!=='beadify:stock:v1')return;
        let keep=null;
        const a=document.activeElement;
        if(a&&a.classList&&a.classList.contains('stk-input')
          &&this.el.stockGrid&&this.el.stockGrid.contains&&this.el.stockGrid.contains(a)){
          // selectionStart/End are null on some input types (number in some
          // browsers) — restore the caret only when both are readable
          keep={code:a.dataset.code,val:a.value,ss:a.selectionStart,se:a.selectionEnd};
        }
        this.loadStockData();
        this.updateStockHint();
        if(this.el.stockOverlay&&!this.el.stockOverlay.hidden)this.renderStockGrid();
        if(keep){
          const inp=this.el.stockGrid.querySelector('.stk-input[data-code="'+keep.code+'"]');
          if(inp){ // same code may be filtered out (只看未录入) — then simply drop focus
            inp.value=keep.val;
            if(typeof keep.ss==='number'&&typeof keep.se==='number'){try{inp.setSelectionRange(keep.ss,keep.se)}catch(er){}}
            try{inp.focus()}catch(er){}
          }
        }
      });
    }
  };
