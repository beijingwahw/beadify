/* Beadify · shopping (app-shopping.js) */
'use strict';
(function(){
  const App=window.BeadifyApp;
  Object.assign(App,{
    openShopping(){
      if(!this.state.result){this.toast('请先生成图纸');return}
      if(!this._shopBrand||!window.BRANDS.byId(this._shopBrand))this._shopBrand=this.state.brand;
      this.renderShopping();
      this.el.shoppingOverlay.hidden=false;
    },
    // aggregate pattern usage -> target-brand codes (merging multi-source into one code),
    // then diff against the recorded stock of that brand
    shoppingRows(){
      const T=window.BRANDS.byId(this._shopBrand);
      const active=this.brand();
      const counts=this.getColorCounts();
      const PAL=this.pal();
      const map=new Map();
      counts.forEach(([idx,cnt])=>{
        const e=PAL[idx];
        let te,dE=0;
        if(T.id===active.id)te=e;
        else{const r=T.nearestHex(e.hex);te=r.entry;dE=r.dE}
        if(!map.has(te.code))map.set(te.code,{entry:te,need:0,sources:[],dE:0});
        const row=map.get(te.code);
        row.need+=cnt;row.sources.push(e.code);if(dE>row.dE)row.dE=dE;
      });
      const stockMap=this.stockData[T.id]||{};
      const rows=[...map.values()].map(r=>{
        const v=stockMap[r.entry.code];
        const unentered=(v===undefined||v===null||v==='');
        const owned=unentered?0:Math.max(0,Math.floor(+v)||0);
        return {entry:r.entry,need:r.need,sources:r.sources,dE:r.dE,owned,unentered,short:Math.max(0,r.need-owned)};
      });
      rows.sort((a,b)=>(b.short-a.short)||(b.need-a.need));
      return rows;
    },
    renderShopping(){
      const sel=this.el.shoppingBrand;
      sel.innerHTML='';
      window.BRANDS.LIST.forEach(b=>{
        const o=document.createElement('option');o.value=b.id;
        o.textContent=b.name+(b.id===this.state.brand?'（图纸品牌）':'');
        sel.appendChild(o);
      });
      sel.value=this._shopBrand;
      const rows=this.shoppingRows();
      const T=window.BRANDS.byId(this._shopBrand);
      const cross=this._shopBrand!==this.state.brand;
      const totalNeed=rows.reduce((s,r)=>s+r.need,0);
      const totalShort=rows.reduce((s,r)=>s+r.short,0);
      const buyKinds=rows.filter(r=>r.short>0).length;
      this.el.shoppingSummary.textContent=`共 ${rows.length} 种 · 需 ${totalNeed} 颗 · 还缺 ${totalShort} 颗（${buyKinds} 种需购买）`
        +(rows.some(r=>r.unentered)?' · * 未录入库存按 0 计':'');
      const body=rows.map(r=>`<tr>
        <td><span class="shp-sw" style="background:${r.entry.hex}"></span></td>
        <td class="shp-code">${r.entry.code}</td>
        ${cross?`<td class="shp-src" title="图纸原色号 · 对照 ΔE≈${r.dE.toFixed(1)}">${r.sources.join(' + ')}</td>`:''}
        <td class="shp-n">${r.need}</td>
        <td class="shp-n">${r.owned}${r.unentered?' *':''}</td>
        <td class="shp-n shp-short${r.short>0?' hot':''}">${r.short}</td>
      </tr>`).join('');
      this.el.shoppingTable.innerHTML=`<thead><tr><th></th><th>${T.name} 色号</th>${cross?'<th>图纸原色号</th>':''}<th>需求</th><th>库存</th><th>需购</th></tr></thead><tbody>${body}</tbody>`;
    },
    exportShoppingCsv(){
      const rows=this.shoppingRows();
      if(!rows.length){this.toast('没有可导出的数据');return}
      const T=window.BRANDS.byId(this._shopBrand);
      const cross=this._shopBrand!==this.state.brand;
      let csv='\ufeff'+T.name+'色号,HEX,'+(cross?'图纸原色号,':'')+'需求,库存,需购\n';
      rows.forEach(r=>{
        csv+=r.entry.code+','+r.entry.hex+','+(cross?'"'+r.sources.join('+')+'",':'')+r.need+','+r.owned+','+r.short+'\n';
      });
      const totalNeed=rows.reduce((s,r)=>s+r.need,0),totalShort=rows.reduce((s,r)=>s+r.short,0);
      csv+='合计,,'+(cross?',':'')+totalNeed+',,'+totalShort+'\n';
      const blob=new Blob([csv],{type:'text/csv;charset=utf-8'});
      const a=document.createElement('a');
      a.href=URL.createObjectURL(blob);a.download=`beadify-shopping-${T.id}-${this.state.gridW}x${this.state.gridH}.csv`;a.click();
      setTimeout(()=>URL.revokeObjectURL(a.href),1000);
      this.toast('采购清单 CSV 已导出');
    },

    // ---- guided assembly (board-first, row-by-row) ----
  });
  App.bindShopping=function(){
      // shopping list (reverse: pattern needs vs stock)
      this.el.shoppingBtn.addEventListener('click',()=>this.openShopping());
      this.el.shoppingClose.addEventListener('click',()=>this.el.shoppingOverlay.hidden=true);
      this.el.shoppingOverlay.addEventListener('click',e=>{if(e.target===this.el.shoppingOverlay)this.el.shoppingOverlay.hidden=true});
      this.el.shoppingBrand.addEventListener('change',()=>{this._shopBrand=this.el.shoppingBrand.value;this.renderShopping()});
      this.el.shoppingExport.addEventListener('click',()=>this.exportShoppingCsv());
  };
})();
