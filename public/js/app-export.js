/* Beadify · export (app-export.js) */
'use strict';
(function(){
  const App=window.BeadifyApp;
  Object.assign(App,{
    exportPng(){
      const counts=this.getColorCounts();
      const url=this.renderer.exportPng({counts});
      const a=document.createElement('a');a.href=url;
      a.download=`beadify-${this.state.gridW}x${this.state.gridH}-${this.state.mode}.png`;a.click();
      this.toast('PNG 已导出');
    },
    exportCsv(){
      const counts=this.getColorCounts();const total=counts.reduce((s,[,c])=>s+c,0);
      const PAL=this.pal();
      const active=this.brand();
      const others=window.BRANDS.LIST.filter(b=>b.id!==active.id);
      let csv='\ufeff颜色名称,编号('+active.name+'),十六进制色值,用量,占比'+others.map(b=>','+b.name+'色号').join('')+'\n';
      counts.forEach(([idx,cnt])=>{
        const b=PAL[idx];
        const convs=others.map(ob=>ob.nearestHex(b.hex).entry.code);
        csv+=`${b.name},${b.code},${b.hex},${cnt},${(cnt/total*100).toFixed(1)}%,${convs.join(',')}\n`;
      });
      csv+=`\n总计,,,${total},100%${others.map(()=>'').join(',')}\n图纸尺寸,,,"${this.state.gridW} 列 × ${this.state.gridH} 行",\n质量模式,,,"${this.state.mode}",\n当前品牌,,,"${active.name} ${active.sub}",\n拼豆板数,,,"${this.renderer.boardCount()}",\n说明,,,"其他品牌色号为 CIELAB 最近色近似对照（ΔE 最小），采购请以实物色卡为准",\n`;
      const blob=new Blob([csv],{type:'text/csv;charset=utf-8'});const a=document.createElement('a');
      a.href=URL.createObjectURL(blob);a.download=`beadify-colors-${active.id}-${this.state.gridW}x${this.state.gridH}.csv`;a.click();
      setTimeout(()=>URL.revokeObjectURL(a.href),1000);
      this.toast('色卡 CSV 已导出（含各品牌对照色号）');
    },
    exportPrint(){
      // open a print-optimized A4 layout in a new window: bead grid image + color list
      const counts=this.getColorCounts();const total=counts.reduce((s,[,c])=>s+c,0);
      const PAL=this.pal();
      const active=this.brand();
      const convBrand=this.state.conv?window.BRANDS.byId(this.state.conv):null;
      const img=this.renderer.exportPng({counts:[]}); // bead-only, no legend (we render our own)
      const rows=counts.map(([idx,cnt])=>{
        const b=PAL[idx];
        const convTd=convBrand?(()=>{const r=convBrand.nearestHex(b.hex);return `<td><span class="sw" style="display:inline-block"><span style="background:${r.entry.hex}"></span></span> ${r.entry.code}${r.dE<1.5?' *':''}</td>`})():'';
        return `<tr><td class="sw"><span style="background:${b.hex}"></span></td><td>${b.name}</td><td>${b.code}</td><td>${b.hex}</td>${convTd}<td class="n">${cnt}</td><td class="pct">${(cnt/total*100).toFixed(1)}%</td></tr>`;
      }).join('');
      const convTh=convBrand?`<th>→ ${convBrand.name}</th>`:'';
      const w=window.open('','_blank');
      const css=`*{box-sizing:border-box;margin:0;padding:0}body{font-family:'Spline Sans',system-ui,sans-serif;color:#1a1614;padding:18px}
        h1{font-size:18px;margin-bottom:4px}h2{font-size:14px;margin:16px 0 6px;border-bottom:2px solid #1a1614;padding-bottom:3px}
        .meta{font-size:11px;color:#666;margin-bottom:10px}
        img{max-width:100%;border:1px solid #ccc;display:block;margin:0 auto}
        table{width:100%;border-collapse:collapse;font-size:11px;margin-top:6px}th{background:#1a1614;color:#fff;text-align:left;padding:4px 6px}
        td{padding:3px 6px;border-bottom:1px solid #ddd}td.n,td.pct{text-align:right;font-variant-numeric:tabular-nums}
        .sw span{display:inline-block;width:14px;height:14px;border-radius:50%;border:1px solid #999;vertical-align:middle}
        @page{size:A4;margin:12mm}.pg{page-break-after:always}.pg:last-child{page-break-after:auto}`;
      const convCols=convBrand?1:0;
      const html=`<!DOCTYPE html><html><head><meta charset="utf-8"><title>拼豆图纸</title><style>${css}</style></head><body>
        <div class="pg"><h1>拼豆图纸</h1><div class="meta">尺寸 ${this.state.gridW}×${this.state.gridH} · 共 ${counts.length} 色 · ${total} 豆 · ${this.renderer.boardCount()} 块拼豆板 · 模式 ${this.state.mode} · 品牌 ${active.name}</div><img src="${img}"></div>
        <div class="pg"><h2>色卡清单（${active.name}）</h2><table><thead><tr><th></th><th>颜色</th><th>编号</th><th>色值</th>${convTh}<th>用量</th><th>占比</th></tr></thead><tbody>${rows}</tbody><tfoot><tr><td colspan="${4+convCols}">总计</td><td class="n">${total}</td><td class="pct">100%</td></tr></tfoot></table>${convBrand?'<div class="meta" style="margin-top:6px">* 基本同色（通用色号或 ΔE&lt;1.5）；其余为 CIELAB 最近色近似对照，采购请以实物色卡为准。</div>':''}</div>
        </body></html>`;
      if(w){w.document.write(html);w.document.close();w.focus();setTimeout(()=>{w.print()},400);this.toast('打印版已生成')}
      else{
        // popup blocked: fall back to a hidden iframe print
        const f=document.createElement('iframe');f.style.cssText='position:fixed;right:0;bottom:0;width:0;height:0;border:0';document.body.appendChild(f);
        const d=f.contentWindow.document;d.open();d.write(html);d.close();
        setTimeout(()=>{try{f.contentWindow.focus();f.contentWindow.print()}catch(e){}setTimeout(()=>f.remove(),1000)},400);
        this.toast('弹窗被拦截，改用内联打印');
      }
    },

    // ---- cross-brand color-code comparison table ----
    openCompare(){
      this._compareTab=this._compareTab||'used';
      this.el.compareTabs.querySelectorAll('.ctab').forEach(x=>x.classList.toggle('active',x.dataset.tab===this._compareTab));
      this.buildCompareBrandOptions();
      this.renderCompare();
      this.el.compareOverlay.hidden=false;
    },
    buildCompareBrandOptions(){
      const sel=this.el.compareBrand;
      if(!this._compareBrand||!window.BRANDS.byId(this._compareBrand))this._compareBrand=this.state.brand;
      sel.innerHTML='';
      window.BRANDS.LIST.forEach(b=>{
        const o=document.createElement('option');o.value=b.id;
        o.textContent=`对照源：${b.name} · ${b.full} 色${b.compat?'（通用色号）':''}`;
        sel.appendChild(o);
      });
      sel.value=this._compareBrand;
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
      const usedTab=this._compareTab==='used';
      const src=usedTab?this.brand():window.BRANDS.byId(this._compareBrand||this.state.brand);
      // the "used" tab always reflects the active brand's pattern
      this.el.compareBrand.disabled=usedTab;
      if(usedTab){this._compareBrand=this.state.brand;this.el.compareBrand.value=this.state.brand}
      const others=window.BRANDS.LIST.filter(b=>b.id!==src.id);
      if(usedTab&&!this.state.result){wrap.innerHTML='<div class="palette-empty">请先生成图纸，此页签显示图纸用色的跨品牌对照</div>';return}
      const rows=this._compareRows(src,usedTab);
      if(!rows.length){wrap.innerHTML='<div class="palette-empty">没有匹配的色号</div>';return}
      const head=`<tr><th class="cmp-src">${src.name}${usedTab?'（当前图纸）':'（对照源）'}</th>${usedTab?'<th>用量</th>':''}${others.map(b=>`<th>${b.name}${b.compat?' *':''}</th>`).join('')}</tr>`;
      const body=rows.map(({entry,cnt})=>{
        const cells=others.map(ob=>{
          const r=ob.nearestHex(entry.hex);
          const near=r.dE<1.5;
          const title=`${ob.name} ${r.entry.code} ${r.entry.hex} · ΔE≈${r.dE.toFixed(1)}${near?'（基本同色）':''}`;
          return `<td title="${title}"><span class="cmp-sw" style="background:${r.entry.hex}"></span><span class="cmp-code${near?' exact':''}">${r.entry.code}</span>${near?'':`<span class="cmp-de">${r.dE.toFixed(1)}</span>`}</td>`;
        }).join('');
        return `<tr><td class="cmp-srccell"><span class="cmp-sw" style="background:${entry.hex}"></span><span class="cmp-code">${entry.code}</span><span class="cmp-hex">${entry.hex}</span></td>${usedTab?`<td class="cmp-n">${cnt}</td>`:''}${cells}</tr>`;
      }).join('');
      wrap.innerHTML=`<table class="cmp-table"><thead>${head}</thead><tbody>${body}</tbody></table>
        <div class="cmp-note">* 色号与 MARD 通用 · 对照采用 CIELAB 最近色匹配（悬停查看 ΔE），ΔE&lt;1.5 视为基本同色（绿色，不另标 ΔE）。HEX 为屏幕参考值，采购请以实物色卡为准。</div>`;
    },
    exportCompareCsv(){
      const usedTab=this._compareTab==='used';
      const src=usedTab?this.brand():window.BRANDS.byId(this._compareBrand||this.state.brand);
      const others=window.BRANDS.LIST.filter(b=>b.id!==src.id);
      const rows=this._compareRows(src,usedTab);
      if(!rows||!rows.length){this.toast('没有可导出的色号');return}
      let csv='\ufeff'+src.name+'色号,HEX,系列'+(usedTab?',用量':'')+others.map(b=>','+b.name+'色号,'+b.name+'ΔE').join('')+'\n';
      rows.forEach(({entry,cnt})=>{
        const convs=others.map(ob=>{const r=ob.nearestHex(entry.hex);return ','+r.entry.code+','+r.dE.toFixed(1)}).join('');
        csv+=`${entry.code},${entry.hex},${entry.series}${usedTab?','+cnt:''}${convs}\n`;
      });
      const blob=new Blob([csv],{type:'text/csv;charset=utf-8'});
      const a=document.createElement('a');
      a.href=URL.createObjectURL(blob);
      a.download=`beadify-crossref-${src.id}${usedTab?'-used':'-full'}.csv`;
      a.click();
      setTimeout(()=>URL.revokeObjectURL(a.href),1000);
      this.toast(`对照表 CSV 已导出：${src.name} → ${others.length} 个品牌`);
    },
  });
  App.bindExport=function(){
      // cross-brand color-code conversion
      this.el.convSelect.addEventListener('change',()=>{this.state.conv=this.el.convSelect.value;this.saveSettings();this.updatePalette()});
      this.el.convTableBtn.addEventListener('click',()=>this.openCompare());
      this.el.compareClose.addEventListener('click',()=>this.el.compareOverlay.hidden=true);
      this.el.compareOverlay.addEventListener('click',e=>{if(e.target===this.el.compareOverlay)this.el.compareOverlay.hidden=true});
      this.el.compareTabs.addEventListener('click',e=>{const t=e.target.closest('.ctab');if(!t)return;this._compareTab=t.dataset.tab;this.el.compareTabs.querySelectorAll('.ctab').forEach(x=>x.classList.toggle('active',x===t));this.renderCompare()});
      this.el.compareBrand.addEventListener('change',()=>{this._compareBrand=this.el.compareBrand.value;this.renderCompare()});
      this.el.compareFilter.addEventListener('input',()=>{this._compareFilter=this.el.compareFilter.value.trim().toLowerCase();this.renderCompare()});
      this.el.compareExport.addEventListener('click',()=>this.exportCompareCsv());
      this.el.exportPngBtn.addEventListener('click',()=>this.exportPng());
      this.el.exportCsvBtn.addEventListener('click',()=>this.exportCsv());
      this.el.printBtn.addEventListener('click',()=>this.exportPrint());
  };
})();
