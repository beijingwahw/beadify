/* Beadify · shopping (app-shopping.js) */
'use strict';
/* Beadify · shopping mixin (app-shopping.js) — merged into App by app.js. */
import * as BRANDS from './brands.js';
import {BeadifyUtil as U} from './shared.js';
import {buildShoppingImageCanvas} from './shoppingimage.js';

export const shoppingMixin={
    openShopping(){
      // the list reads state.result live — opening mid-generate would show
      // the PREVIOUS pattern's buy list right until the regen replaces it
      if(this._pendingJob){this.toast('正在生成图纸，请稍候…');return}
      if(!this.state.result){this.toast('请先生成图纸');return}
      // palette-token guard, same contract as the exports: shoppingRows maps
      // result indices through the LIVE palette, so after a brand/tier switch
      // the previous grid's indices resolve to DIFFERENT colors — the buy
      // list (and its CSV/image exports) would carry wrong cross-brand codes
      // until the regen lands. _pendingJob above is null inside generate's
      // double-rAF dispatch window; this check covers that window too.
      if(this._resultStale()){this.toast('调色板已切换，请重新生成后再查看采购清单');return}
      // REAL target validation: byId() never fails (falls back to MARD for
      // unknown ids and resolves/REGISTERS 'mix'), so the old
      // `!BRANDS.byId(this._shopBrand)` guard was dead code — a stale 'mix'
      // from a previous mixed-pattern session sailed through and correctness
      // hung on renderShopping's implicit fallback. Valid = a real LIST
      // brand, or 'mix' while the active pattern is actually mixed
      if(!(BRANDS.LIST.some(b=>b.id===this._shopBrand)||(this._shopBrand==='mix'&&this.brand()&&this.brand().mixed)))
        this._shopBrand=this.state.brand;
      this.renderShopping();
      this.el.shoppingOverlay.hidden=false;
    },
    // CSV cell: quoted with internal quotes doubled — the old bare
    // sources.join('+') broke the column structure the moment any source
    // field carried a '"'
    csvCell(v){return '"'+String(v).replace(/"/g,'""')+'"'},
    // aggregate pattern usage -> target-brand codes (merging multi-source into one code),
    // then diff against the recorded stock of that brand
    shoppingRows(){
      const T=BRANDS.byId(this._shopBrand);
      const active=this.brand();
      const counts=this.getColorCounts();
      const PAL=this.pal();
      const map=new Map();
      counts.forEach(([idx,cnt])=>{
        const e=PAL[idx];
        let te,dE=0,strict=T.id===active.id;
        if(T.id===active.id)te=e;
        else{const r=T.convert(e);te=r.entry;dE=r.strict?0:r.dE;strict=r.strict}
        // mixed palettes may hold the same code in several brands — key by brand|code
        const key=(te.brand||T.id)+'|'+te.code;
        if(!map.has(key))map.set(key,{entry:te,need:0,sources:[],dE:0,strict:true});
        const row=map.get(key);
        row.need+=cnt;
        row.sources.push(e.brandName?e.brandName+' '+e.code:e.code);
        if(dE>row.dE)row.dE=dE;
        if(!strict)row.strict=false;
      });
      const rows=[...map.values()].map(r=>{
        const stockMap=this.stockData[r.entry.brand||T.id]||{};
        const v=stockMap[r.entry.code];
        const unentered=(v===undefined||v===null||v==='');
        const owned=unentered?0:Math.max(0,Math.floor(+v)||0);
        return {entry:r.entry,need:r.need,sources:r.sources,dE:r.dE,strict:r.strict,owned,unentered,short:Math.max(0,r.need-owned)};
      });
      rows.sort((a,b)=>(b.short-a.short)||(b.need-a.need));
      return rows;
    },
    renderShopping(){
      const sel=this.el.shoppingBrand;
      sel.innerHTML='';
      // mixed target first when the pattern itself is mixed (default choice)
      if(this.brand().mixed){
        const o=document.createElement('option');o.value='mix';
        o.textContent='混拼（按图纸原色采购）';sel.appendChild(o);
      }
      BRANDS.LIST.forEach(b=>{
        const o=document.createElement('option');o.value=b.id;
        o.textContent=b.name+(b.id===this.state.brand?'（图纸品牌）':'');
        sel.appendChild(o);
      });
      sel.value=this._shopBrand;
      // stale target (e.g. 'mix' from a previous mixed pattern) -> fall back
      if(sel.value!==this._shopBrand){this._shopBrand=this.state.brand;sel.value=this._shopBrand}
      const rows=this.shoppingRows();
      const T=BRANDS.byId(this._shopBrand);
      const cross=this._shopBrand!==this.state.brand;
      const brandCol=T.mixed;
      const totalNeed=rows.reduce((s,r)=>s+r.need,0);
      const totalShort=rows.reduce((s,r)=>s+r.short,0);
      const buyKinds=rows.filter(r=>r.short>0).length;
      this.el.shoppingSummary.textContent=`共 ${rows.length} 种 · 需 ${totalNeed} 颗 · 还缺 ${totalShort} 颗（${buyKinds} 种需购买）`
        +(rows.some(r=>r.unentered)?' · * 未录入库存按 0 计':'');
      // every string interpolation goes through esc(): today's data is all
      // packed brand constants (zero output change), but stock codes/names
      // and mixed-palette labels flow through here — imported/cloud palette
      // data would turn any raw interpolation into XSS (same policy as the
      // compare table / print sheet sinks in app-export.js)
      const E=s=>this.esc(s);
      const body=rows.map(r=>`<tr>
        <td><span class="shp-sw" style="background:${E(r.entry.hex)}"></span></td>
        ${brandCol?`<td class="shp-brand">${E(r.entry.brandName||T.name)}</td>`:''}
        <td class="shp-code">${E(r.entry.code)}</td>
        ${cross?`<td class="shp-src" title="图纸原色号 · ${r.strict?'严格色号对照':'近似对照 ΔE≈'+r.dE.toFixed(1)}">${E(r.sources.join(' + '))}</td>`:''}
        <td class="shp-n">${r.need}</td>
        <td class="shp-n">${r.owned}${r.unentered?' *':''}</td>
        <td class="shp-n shp-short${r.short>0?' hot':''}">${r.short}</td>
      </tr>`).join('');
      this.el.shoppingTable.innerHTML=`<thead><tr><th></th>${brandCol?'<th>品牌</th>':''}<th>${brandCol?'色号':E(T.name)+' 色号'}</th>${cross?'<th>图纸原色号</th>':''}<th>需求</th><th>库存</th><th>需购</th></tr></thead><tbody>${body}</tbody>`;
    },
    exportShoppingCsv(){
      // symmetric with exportPng/exportPrint: these entries read
      // state.result live and used to rely on "the dialog open path ran
      // first" — any reuse (shortcut, direct call) exported the previous
      // pattern's list
      if(!this.state.result){this.toast('请先生成图纸');return}
      if(this._exportBlocked())return;
      // sync CSV export, same 300ms re-click lock as exportCsv: double-click
      // used to fire two CSV downloads and strand two 10s blob URLs
      const now=Date.now();
      if(this._shopCsvAt&&now-this._shopCsvAt<300)return;
      this._shopCsvAt=now;
      const rows=this.shoppingRows();
      if(!rows.length){this.toast('没有可导出的数据');return}
      const T=BRANDS.byId(this._shopBrand);
      const cross=this._shopBrand!==this.state.brand;
      const brandCol=T.mixed;
      let csv=(brandCol?'品牌,':'')+T.name+'色号,HEX,'+(cross?'图纸原色号,':'')+'需求,库存,需购\n';
      rows.forEach(r=>{
        csv+=(brandCol?this.csvCell(r.entry.brandName||T.name)+',':'')+this.csvCell(r.entry.code)+','+this.csvCell(r.entry.hex)+','+(cross?this.csvCell(r.sources.join('+'))+',':'')+r.need+','+r.owned+','+r.short+'\n';
      });
      const totalNeed=rows.reduce((s,r)=>s+r.need,0),totalShort=rows.reduce((s,r)=>s+r.short,0);
      csv+=this.csvCell('合计')+','+(brandCol?',':'')+',,'+(cross?',':'')+totalNeed+',,'+totalShort+'\n';
      U.downloadCsv(`beadify-shopping-${T.id}-${this.state.gridW}x${this.state.gridH}.csv`,csv,true);
      this.toast('采购清单 CSV 已导出');
    },
    // multi-column card PNG of the same rows the table shows (for chat sharing)
    async exportShoppingImage(){
      if(!this.state.result){this.toast('请先生成图纸');return}
      if(this._exportBlocked())return;
      const btn=this.el.shoppingExportImg;
      btn.disabled=true;
      // symmetric with the sibling exports (exportPng/PDF/print all catch):
      // a stale palette index (shoppingRows itself can throw) or a failed
      // canvas encode used to reject the click handler unhandled — a dead
      // button with no toast
      try{
        const rows=this.shoppingRows();
        if(!rows.length){this.toast('没有可导出的数据');return}
        const T=BRANDS.byId(this._shopBrand);
        const cross=this._shopBrand!==this.state.brand;
        const totalNeed=rows.reduce((s,r)=>s+r.need,0),totalShort=rows.reduce((s,r)=>s+r.short,0);
        const buyKinds=rows.filter(r=>r.short>0).length;
        const cv=buildShoppingImageCanvas({
          rows,brandName:T.name,cross,brandCol:T.mixed,
          summary:`共 ${rows.length} 种 · 需 ${totalNeed} 颗 · 还缺 ${totalShort} 颗（${buyKinds} 种需购买）`,
          unentered:rows.some(r=>r.unentered)
        });
        const blob=await new Promise((res,rej)=>cv.toBlob(b=>b?res(b):rej(new Error('PNG 编码失败')),'image/png'));
        U.downloadBlob(`beadify-shopping-${T.id}-${this.state.gridW}x${this.state.gridH}.png`,blob);
        this.toast('采购清单图片已导出');
      }catch(e){
        this.toast('图片导出失败：'+((e&&e.message)||e));
      }finally{
        btn.disabled=false;
      }
    },

    // ---- guided assembly (board-first, row-by-row) ----

    bindShopping(){
      // shopping list (reverse: pattern needs vs stock)
      this.el.shoppingBtn.addEventListener('click',()=>this.openShopping());
      this.el.shoppingClose.addEventListener('click',()=>this.el.shoppingOverlay.hidden=true);
      this.el.shoppingOverlay.addEventListener('click',e=>{if(e.target===this.el.shoppingOverlay)this.el.shoppingOverlay.hidden=true});
      this.el.shoppingBrand.addEventListener('change',()=>{this._shopBrand=this.el.shoppingBrand.value;this.renderShopping()});
      this.el.shoppingExport.addEventListener('click',()=>this.exportShoppingCsv());
      this.el.shoppingExportImg.addEventListener('click',()=>this.exportShoppingImage());
    }
  };
