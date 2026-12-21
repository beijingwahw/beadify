/* Per-board sorting tray/checklist. Does not query or edit inventory. */
import {boardSupply} from './assembly-supply.js';
import {labelInk} from './pattern-color-keys.js';
import {BeadifyUtil as U} from './shared.js';

const csv=v=>'"'+String(v).replace(/"/g,'""')+'"';

export const assemblySupplyMixin={
  bindAsmSupply(){
    const e=this.el;
    e.asmSupplyBtn?.addEventListener('click',()=>this.openAsmSupply());
    e.asmSupplyClose?.addEventListener('click',()=>this.closeAsmSupply());
    e.asmSupplyOverlay?.addEventListener('click',ev=>{if(ev.target===e.asmSupplyOverlay)this.closeAsmSupply()});
    e.asmSupplyQuery?.addEventListener('input',()=>this.renderAsmSupply());
    e.asmSupplyCopy?.addEventListener('click',()=>this.copyAsmSupply());
    e.asmSupplyDownload?.addEventListener('click',()=>this.downloadAsmSupply());
  },
  openAsmSupply(){
    if(!this.state.result||!this.asmBoards||!this.asm||this._exportBlocked())return;
    this._asmSupplyEpoch=(this._asmSupplyEpoch||0)+1;
    this.el.asmSupplyQuery.value='';
    this.el.asmSupplyFallback.hidden=true;this.el.asmSupplyNotice.textContent='';
    this.el.asmSupplyOverlay.hidden=false;
    this.renderAsmSupply();
  },
  closeAsmSupply(){
    this._asmSupplyEpoch=(this._asmSupplyEpoch||0)+1;
    const wasOpen=this.el.asmSupplyOverlay&&!this.el.asmSupplyOverlay.hidden;
    if(this.el.asmSupplyOverlay)this.el.asmSupplyOverlay.hidden=true;
    if(this.el.asmSupplyFallback)this.el.asmSupplyFallback.hidden=true;
    if(wasOpen&&!this.el.assemblyOverlay.hidden)this.el.asmSupplyBtn?.focus();
  },
  _asmCurrentSupply(){
    const index=this.asm?.board,board=this.asmBoards?.[index];
    if(!board||!this.state.result||!this._asmKeys)return null;
    return {index,boardCount:this.asmBoards.length,
      ...boardSupply(this.state.result,this.state.gridW,board,this.asm.done?.[index]||0,this._asmKeys)};
  },
  _supplyLabels(supply){
    const pal=this.pal();
    return supply.colors.map(({idx,count,key})=>{
      const p=pal[idx];
      return {key,count,hex:p.hex,label:p.brandName?p.brandName+' '+p.code:p.code};
    });
  },
  renderAsmSupply(){
    const {asmSupplyOverlay,asmSupplyQuery,asmSupplyMeta,asmSupplyList,asmSupplyCopy,asmSupplyDownload}=this.el;
    if(!asmSupplyOverlay||asmSupplyOverlay.hidden)return;
    const supply=this._asmCurrentSupply();
    if(!supply||this._resultStale()){this.closeAsmSupply();return}
    asmSupplyMeta.textContent=`第 ${supply.index+1} / ${supply.boardCount} 板 · 待用 ${supply.total} 颗 · ${supply.colors.length} 色 · ${supply.rows} 个待拼行`;
    asmSupplyCopy.disabled=!supply.total;asmSupplyDownload.disabled=!supply.total;
    const word=asmSupplyQuery.value.trim().toLowerCase();
    const list=this._supplyLabels(supply).filter(row=>!word||row.label.toLowerCase().includes(word)||String(row.key)===word);
    if(!list.length){
      const li=document.createElement('li');
      li.className='asm-supply-empty';
      li.textContent=word?'没有匹配项。复制或保存仍会使用完整清单。':
        supply.planned?'本板有豆的行都已确认。':'本板全部留空，不用备料。';
      asmSupplyList.replaceChildren(li);return;
    }
    asmSupplyList.replaceChildren(...list.map(row=>{
      const li=document.createElement('li');li.className='asm-supply-row';
      const tag=document.createElement('strong');tag.className='asm-supply-number';tag.textContent=String(row.key);
      tag.style.backgroundColor=row.hex;tag.style.color=labelInk(row.hex);
      const label=document.createElement('span');label.className='asm-supply-code';label.textContent=row.label;
      const qty=document.createElement('strong');qty.className='asm-supply-qty';qty.textContent=row.count+' 颗';
      li.append(tag,label,qty);
      li.setAttribute('aria-label',`图例编号 ${row.key}，${row.label}，${row.count} 颗`);
      return li;
    }));
  },
  _asmSupplyText(supply){
    return [`Beadify · 第 ${supply.index+1} / ${supply.boardCount} 板 · 待用 ${supply.total} 颗`,
      ...this._supplyLabels(supply).map(row=>`${row.key}  ${row.label}  ×${row.count}`)].join('\n');
  },
  async copyAsmSupply(){
    if(this._exportBlocked())return;
    const supply=this._asmCurrentSupply();
    if(!supply?.total)return;
    const text=this._asmSupplyText(supply),epoch=this._asmSupplyEpoch;
    this.el.asmSupplyFallback.hidden=true;
    try{
      await navigator.clipboard.writeText(text);
      if(epoch===this._asmSupplyEpoch&&!this.el.asmSupplyOverlay.hidden)this.el.asmSupplyNotice.textContent='第 '+(supply.index+1)+' 板完整清单已复制。';
    }catch(e){
      if(epoch!==this._asmSupplyEpoch||this.el.asmSupplyOverlay.hidden)return;
      const field=this.el.asmSupplyFallback;
      field.hidden=false;field.value=text;field.focus();field.select();
      this.el.asmSupplyNotice.textContent='不能直接写入剪贴板，已选中文字，可手动复制。';
    }
  },
  downloadAsmSupply(){
    if(this._exportBlocked())return;
    const supply=this._asmCurrentSupply();
    if(!supply?.total)return;
    const text='\ufeff图例编号,品牌色号,待用颗数\r\n'+
      this._supplyLabels(supply).map(row=>[row.key,csv(row.label),row.count].join(',')).join('\r\n');
    U.downloadBlob(`Beadify-board-${supply.index+1}-remaining.csv`,new Blob([text],{type:'text/csv;charset=utf-8'}));
    this.el.asmSupplyNotice.textContent='本板完整清单已保存。';
  },
};
