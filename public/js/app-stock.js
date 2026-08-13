/* Beadify · stock (app-stock.js) */
'use strict';
(function(){
  const App=window.BeadifyApp;
  Object.assign(App,{
    loadStockData(){
      try{this.stockData=JSON.parse(localStorage.getItem('beadify:stock:v1')||'{}')}catch(e){this.stockData={}}
      if(!this.stockData||typeof this.stockData!=='object')this.stockData={};
    },
    saveStockData(){
      try{localStorage.setItem('beadify:stock:v1',JSON.stringify(this.stockData))}catch(e){}
    },
    // stock array parallel to the ACTIVE palette.
    // blank = unlimited(-1) by default; in STRICT mode blank = 0 (won't use a color
    // you never entered — safer, since an unentered color is one you likely don't own)
    stockArrayForPalette(){
      if(!this.state.useStock)return null;
      const map=this.stockData[this.state.brand]||{};
      const blank=this.state.stockStrict?0:-1;
      return this.pal().map(e=>{
        const v=map[e.code];
        if(v===undefined||v===null||v==='')return blank;
        const n=Math.floor(+v);
        return isNaN(n)?blank:Math.max(0,n);
      });
    },
    stockStats(){
      const map=this.stockData[this.state.brand]||{};
      let entries=0,total=0;
      this.brand().FULL.forEach(e=>{
        const v=map[e.code];
        if(v!==undefined&&v!==null&&v!==''){entries++;const n=Math.floor(+v);if(!isNaN(n))total+=Math.max(0,n)}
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
    renderStockStep(){
      this.el.stockStep.querySelectorAll('button[data-step]').forEach(b=>b.classList.toggle('active',+b.dataset.step===this.state.stockStep));
    },
    isStockEntered(v){return !(v===undefined||v===null||v==='')},
    stockQty(v){return this.isStockEntered(v)?Math.max(0,Math.floor(+v)||0):0},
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
    renderStockGrid(){
      const b=this.brand();
      if(!this.stockData[b.id])this.stockData[b.id]={};
      const map=this.stockData[b.id];
      this.el.stockBrandName.textContent=b.name+' · '+b.full+' 色';
      const q=(this.el.stockFilter.value||'').trim().toLowerCase();
      const onlyU=this.state.stockOnlyUnentered;
      if(!this._stockCollapsed)this._stockCollapsed=new Set();
      const seriesAllOf=this.seriesAllFor(b);
      // group by color series (FULL is already series-ordered), applying filters
      const groups=[];const gmap=new Map();
      b.FULL.forEach(e=>{
        if(q&&!e.code.toLowerCase().includes(q)&&!e.hex.toLowerCase().includes(q))return;
        if(onlyU&&this.isStockEntered(map[e.code]))return;
        if(!gmap.has(e.series)){gmap.set(e.series,[]);groups.push(e.series)}
        gmap.get(e.series).push(e);
      });
      const grid=this.el.stockGrid;grid.innerHTML='';
      const frag=document.createDocumentFragment();
      if(!groups.length){
        const d=document.createElement('div');d.className='stk-empty';
        d.textContent=onlyU?'所有色都已录入':'没有匹配的色';
        frag.appendChild(d);
      }
      const ph=this.state.stockStrict?'0':'不限';
      groups.forEach(series=>{
        const entries=gmap.get(series);
        const seriesAll=seriesAllOf.get(series)||[];
        const enteredN=seriesAll.filter(e=>this.isStockEntered(map[e.code])).length;
        const seriesSum=this.stockSeriesSum(seriesAll,map);
        const collapsed=this._stockCollapsed.has(series)&&!q; // never collapse mid-search
        const head=document.createElement('div');
        head.className='stk-group-head'+(collapsed?' collapsed':'');head.dataset.series=series;
        head.innerHTML=`<span class="stk-caret" aria-hidden="true"></span><span class="stk-gname">${series}</span>
          <span class="stk-gmeta"><span class="stk-gcount">${enteredN}/${seriesAll.length}</span><span class="stk-gsum">${seriesSum} 颗</span></span>`;
        frag.appendChild(head);
        if(collapsed)return;
        const wrap=document.createElement('div');wrap.className='stk-group';
        entries.forEach(e=>{
          const v=map[e.code];
          const val=this.isStockEntered(v)?v:'';
          const cell=document.createElement('div');cell.className='stock-cell';
          cell.innerHTML=`<span class="stk-sw" style="background:${e.hex}"></span>
            <span class="stk-code" title="${e.code} · ${e.hex}">${e.code}</span>
            <button type="button" class="stk-stepbtn" data-dir="down" data-code="${e.code}" aria-label="减少${e.code}" tabindex="-1">−</button>
            <input class="stk-input" type="number" min="0" step="1" placeholder="${ph}" data-code="${e.code}" value="${this.esc(String(val))}">
            <button type="button" class="stk-stepbtn" data-dir="up" data-code="${e.code}" aria-label="增加${e.code}" tabindex="-1">＋</button>`;
          wrap.appendChild(cell);
        });
        frag.appendChild(wrap);
      });
      grid.appendChild(frag);
      this.updateStockSummary();
    },
    toggleStockGroup(series){
      if(!this._stockCollapsed)this._stockCollapsed=new Set();
      if(this._stockCollapsed.has(series))this._stockCollapsed.delete(series);else this._stockCollapsed.add(series);
      this.renderStockGrid();
    },
    // step a color's qty by the current increment; targeted DOM update preserves scroll
    bumpStock(code,dir){
      const map=this.stockData[this.state.brand]||(this.stockData[this.state.brand]={});
      const cur=map[code];
      const base=this.isStockEntered(cur)?Math.max(0,Math.floor(+cur)||0):0;
      const next=Math.max(0,base+dir*this.state.stockStep);
      map[code]=next;
      this.saveStockData();
      if(this.state.stockOnlyUnentered){this.renderStockGrid();return} // visibility changed
      const inp=this.el.stockGrid.querySelector('.stk-input[data-code="'+code+'"]');
      if(inp)inp.value=next;
      this.updateGroupCount(code);
      this.updateStockSummary();
      this.updateStockHint();
    },
    updateGroupCount(code){
      const b=this.brand();const map=this.stockData[b.id]||{};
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
      const b=this.brand();
      const label=v===''?'全部设为「不限」':'全部设为 '+v+' 颗';
      if(!confirm('将「'+b.name+'」'+label+'，会覆盖该品牌已录入的库存，继续？'))return;
      const map=this.stockData[b.id]||(this.stockData[b.id]={});
      b.FULL.forEach(e=>{map[e.code]=v});
      this.saveStockData();
      this.renderStockGrid();
      this.updateStockHint();
      this.toast(v===''?'已全部设为不限':'已全部设为 '+v+' 颗');
    },
    // export entered stock as importable text (backup / spreadsheet round-trip)
    exportStock(){
      const b=this.brand();
      const map=this.stockData[b.id]||{};
      // CSV with a header row so it round-trips with the importer (and opens
      // in spreadsheets); export and import share the code,qty format
      const lines=['code,qty'];
      b.FULL.forEach(e=>{
        if(this.isStockEntered(map[e.code]))lines.push(e.code+','+this.stockQty(map[e.code]));
      });
      if(lines.length===1){this.toast('当前品牌还没有录入任何库存');return}
      const blob=new Blob([lines.join('\n')+'\n'],{type:'text/csv;charset=utf-8'});
      const a=document.createElement('a');
      a.href=URL.createObjectURL(blob);a.download='beadify-stock-'+b.id+'.csv';a.click();
      setTimeout(()=>URL.revokeObjectURL(a.href),1000);
      this.toast('已导出 '+lines.length+' 色库存（CSV，可再导入）');
    },

    // ---- stock import (paste text/CSV, one entry per line) ----
    openStockImport(){
      this.el.stockImportBrand.textContent=this.brand().name;
      this.el.stockImportText.value='';
      this.el.stockImportResult.hidden=true;
      this.el.stockImportOverlay.hidden=false;
      setTimeout(()=>this.el.stockImportText.focus(),0);
    },
    closeStockImport(){this.el.stockImportOverlay.hidden=true},
    parseStockImport(text){
      const codes=new Set(this.brand().FULL.map(e=>e.code.toUpperCase()));
      const applied=[];const skipped=[];
      String(text).split(/\r?\n/).forEach(line=>{
        const t=line.trim();if(!t)return;
        if(/^code\s*[,，]/i.test(t))return; // header row (export round-trip)
        // code + separator(: ： = , ， space/tab) + qty; one entry per line
        const m=t.match(/^([A-Za-z]{1,3}\d{1,4})\s*[:：=,，\s]\s*(\d+)\s*$/);
        if(!m){skipped.push(t);return}
        const code=m[1].toUpperCase();
        if(!codes.has(code)){skipped.push(t);return}
        applied.push({code,qty:Math.max(0,Math.floor(+m[2]))});
      });
      return {applied,skipped};
    },
    applyStockImport(){
      const {applied,skipped}=this.parseStockImport(this.el.stockImportText.value);
      if(!applied.length&&!skipped.length){this.showImportResult('没有可导入的内容',false);return}
      const map=this.stockData[this.state.brand]||(this.stockData[this.state.brand]={});
      applied.forEach(({code,qty})=>{map[code]=qty});
      this.saveStockData();
      this.renderStockGrid();
      this.updateStockHint();
      this.showImportResult('已导入 '+applied.length+' 色'+(skipped.length?' · 跳过 '+skipped.length+' 条（色号不存在或格式不符）':''),true);
    },
    showImportResult(msg,ok){
      const r=this.el.stockImportResult;
      r.hidden=false;r.textContent=msg;
      r.classList.toggle('ok',!!ok);r.classList.toggle('err',!ok);
    },

    // ---- stock profiles (named snapshots of ALL brands' stock) ----
    stockProfilesLoad(){try{return JSON.parse(localStorage.getItem('beadify:stockProfiles:v1')||'{}')}catch(e){return{}}},
    stockProfilesSave(p){try{localStorage.setItem('beadify:stockProfiles:v1',JSON.stringify(p))}catch(e){}},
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
      this.stockProfilesSave(profs);
      this.renderStockProfiles();
      this.el.stockProfileSel.value=name;
      this.toast('已保存档案：'+name);
    },
    loadStockProfile(name){
      if(!name)return;
      const profs=this.stockProfilesLoad();
      if(!profs[name]){this.el.stockProfileSel.value='';return}
      if(!confirm('载入档案「'+name+'」将覆盖当前库存，继续？')){this.el.stockProfileSel.value='';return}
      this.stockData=JSON.parse(JSON.stringify(profs[name]));
      this.saveStockData();
      this.renderStockGrid();
      this.updateStockHint();
      this.toast('已载入档案：'+name);
    },
    deleteStockProfile(){
      const name=this.el.stockProfileSel.value;
      if(!name){this.toast('请先选择要删除的档案');return}
      if(!confirm('删除档案「'+name+'」？'))return;
      const profs=this.stockProfilesLoad();
      delete profs[name];
      this.stockProfilesSave(profs);
      this.renderStockProfiles();
      this.toast('已删除档案：'+name);
    },

    // ---- shopping list (buy what the pattern still needs) ----
  });
  App.bindStock=function(){
      // bead stock
      this.el.stockToggleRow.addEventListener('click',()=>this.toggleUseStock());
      this.el.stockToggleRow.addEventListener('keydown',e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();this.toggleUseStock()}});
      this.el.stockOpenBtn.addEventListener('click',()=>this.openStock());
      this.el.stockClose.addEventListener('click',()=>{this.el.stockOverlay.hidden=true;this.updateStockHint()});
      this.el.stockDone.addEventListener('click',()=>{this.el.stockOverlay.hidden=true;this.updateStockHint();if(this.state.src&&this.state.useStock)this.generate()});
      this.el.stockOverlay.addEventListener('click',e=>{if(e.target===this.el.stockOverlay){this.el.stockOverlay.hidden=true;this.updateStockHint()}});
      this.el.stockFilter.addEventListener('input',()=>{clearTimeout(this._stockFilterT);this._stockFilterT=setTimeout(()=>this.renderStockGrid(),120)});
      this.el.stockGrid.addEventListener('change',e=>{
        const inp=e.target.closest('.stk-input');if(!inp)return;
        const map=this.stockData[this.state.brand]||(this.stockData[this.state.brand]={});
        const raw=inp.value.trim();
        const n=raw===''?'':Math.max(0,Math.floor(+raw)||0);
        map[inp.dataset.code]=n;
        this.saveStockData();
        if(this.state.stockOnlyUnentered&&n!==''){this.renderStockGrid();return} // now entered -> hide
        this.updateGroupCount(inp.dataset.code);
        this.updateStockSummary();
        this.updateStockHint();
      });
      // input micro-UX: select-all on focus, Enter commits (blur)
      this.el.stockGrid.addEventListener('focusin',e=>{const inp=e.target.closest('.stk-input');if(inp)inp.select()});
      this.el.stockGrid.addEventListener('keydown',e=>{if(e.key==='Enter'){const inp=e.target.closest('.stk-input');if(inp)inp.blur()}});
      // stepper (+/−) and series-group collapse
      this.el.stockGrid.addEventListener('click',e=>{
        const sb=e.target.closest('.stk-stepbtn');
        if(sb){this.bumpStock(sb.dataset.code,sb.dataset.dir==='up'?1:-1);return}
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
  };
})();
