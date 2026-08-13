/* Beadify · assembly (app-assembly.js) */
'use strict';
(function(){
  const App=window.BeadifyApp;
  Object.assign(App,{
    openAssembly(){
      if(!this.state.result){this.toast('请先生成图纸');return}
      this.asmBoards=this.asmBuildBoards();
      this.asm={board:0,row:0};
      this.asmHighlightColor=null;
      this.asmRestore();
      this.el.asmShowGrid.checked=this.state.asmGrid;
      this.asmUpdateSortBtn();
      this.asmApplyFocus();
      this.el.assemblyOverlay.hidden=false;
      document.body.classList.add('asm-open'); // lock background scroll while assembling
      requestAnimationFrame(()=>this.asmRenderAll());
    },
    closeAssembly(){
      this.el.assemblyOverlay.hidden=true;
      document.body.classList.remove('asm-open');
    },
    asmToggleSort(){
      this.state.asmSort=this.state.asmSort==='count'?'order':'count';
      this.saveSettings();
      this.asmUpdateSortBtn();
      this.renderAsmColors();
    },
    asmUpdateSortBtn(){
      this.el.asmSortBtn.textContent=this.state.asmSort==='count'?'色卡：数量降序':'色卡：出现顺序';
      this.el.asmSortBtn.classList.toggle('on',this.state.asmSort==='count');
    },
    asmToggleFocus(){
      this.state.asmFocus=!this.state.asmFocus;
      this.saveSettings();
      this.asmApplyFocus();
      this.renderAssembly(); // canvas area changes -> re-fit
    },
    asmApplyFocus(){
      this.el.assemblyPanel.classList.toggle('asm-focus',this.state.asmFocus);
      this.el.asmFocusBtn.classList.toggle('on',this.state.asmFocus);
    },
    asmBuildBoards(){
      const B=29,gw=this.state.gridW,gh=this.state.gridH,boards=[];
      for(let br=0;br*B<gh;br++)for(let bc=0;bc*B<gw;bc++)
        boards.push({br,bc,rowStart:br*B,colStart:bc*B,rows:Math.min(B,gh-br*B),cols:Math.min(B,gw-bc*B)});
      return boards;
    },
    asmTotalRows(){return this.asmBoards.reduce((s,b)=>s+b.rows,0)},
    asmDoneRows(){
      let n=0;
      for(let i=0;i<this.asm.board;i++)n+=this.asmBoards[i].rows;
      return n+this.asm.row; // rows above current are placed; current row not yet
    },
    asmNext(){
      const b=this.asmBoards[this.asm.board];
      if(this.asm.board===this.asmBoards.length-1&&this.asm.row===b.rows-1){this.toast('已完成全部拼搭');return}
      if(this.asm.row<b.rows-1)this.asm.row++;else{this.asm.board++;this.asm.row=0}
      this.asmSyncHighlight();
      this.asmSave();this.asmRenderAll();
    },
    asmPrev(){
      if(this.asm.row>0)this.asm.row--;
      else if(this.asm.board>0){this.asm.board--;this.asm.row=this.asmBoards[this.asm.board].rows-1}
      this.asmSyncHighlight();
      this.asmSave();this.asmRenderAll();
    },
    asmNextBoard(){if(this.asm.board<this.asmBoards.length-1){this.asm.board++;this.asm.row=0;this.asmSyncHighlight();this.asmSave();this.asmRenderAll()}},
    asmPrevBoard(){if(this.asm.board>0){this.asm.board--;this.asm.row=0;this.asmSyncHighlight();this.asmSave();this.asmRenderAll()}},
    // per-color highlight within the current row
    asmCurrentRowHas(idx){
      const b=this.asmBoards[this.asm.board];
      const gr=b.rowStart+this.asm.row;
      const data=this.state.result,gridW=this.state.gridW;
      for(let lc=0;lc<b.cols;lc++){if(data[gr*gridW+(b.colStart+lc)]===idx)return true}
      return false;
    },
    // keep a followed color across rows while it still appears; drop it otherwise
    asmSyncHighlight(){
      if(this.asmHighlightColor!=null&&!this.asmCurrentRowHas(this.asmHighlightColor))this.asmHighlightColor=null;
    },
    asmToggleHighlight(idx){
      this.asmHighlightColor=(this.asmHighlightColor===idx)?null:idx;
      this.renderAsmColors();
      this.renderAssembly();
    },
    // progress persistence keyed by grid size (clamped on restore)
    asmKey(){return this.state.gridW+'x'+this.state.gridH},
    asmLoadAll(){try{return JSON.parse(localStorage.getItem('beadify:assembly:v1')||'{}')}catch(e){return{}}},
    asmSaveAll(o){try{localStorage.setItem('beadify:assembly:v1',JSON.stringify(o))}catch(e){}},
    asmSave(){const all=this.asmLoadAll();all[this.asmKey()]={board:this.asm.board,row:this.asm.row};this.asmSaveAll(all)},
    asmRestore(){
      const p=this.asmLoadAll()[this.asmKey()];
      if(p&&this.asmBoards.length){
        const bi=Math.max(0,Math.min(p.board|0,this.asmBoards.length-1));
        this.asm.board=bi;
        this.asm.row=Math.max(0,Math.min(p.row|0,this.asmBoards[bi].rows-1));
      }else{this.asm.board=0;this.asm.row=0}
    },
    asmResetProgress(){
      const all=this.asmLoadAll();delete all[this.asmKey()];this.asmSaveAll(all);
      this.asm.board=0;this.asm.row=0;
      this.asmRenderAll();
      this.toast('已重置拼搭进度');
    },
    asmRowColors(){
      const b=this.asmBoards[this.asm.board];
      const gr=b.rowStart+this.asm.row;
      const data=this.state.result,gridW=this.state.gridW;
      const order=[],cnt=new Map();
      for(let lc=0;lc<b.cols;lc++){
        const idx=data[gr*gridW+(b.colStart+lc)];
        if(idx<0)continue;
        if(!cnt.has(idx)){cnt.set(idx,0);order.push(idx)}
        cnt.set(idx,cnt.get(idx)+1);
      }
      return order.map(idx=>({idx,cnt:cnt.get(idx)}));
    },
    renderAsmColors(){
      const list=this.el.asmColors;list.innerHTML='';
      const PAL=this.pal();
      let cols=this.asmRowColors();
      if(this.state.asmSort==='count')cols=cols.slice().sort((a,b)=>b.cnt-a.cnt);
      if(!cols.length){list.innerHTML='<span class="asm-color-empty">这一行没有豆子（透明）</span>';return}
      cols.forEach(({idx,cnt})=>{
        const p=PAL[idx];if(!p)return;
        const chip=document.createElement('span');
        chip.className='asm-chip'+(this.asmHighlightColor===idx?' active':'');
        chip.title='点击高亮该色在本行的位置';
        chip.innerHTML=`<span class="asm-chip-sw" style="background:${p.hex}"></span><span class="asm-chip-code">${p.code}</span><span class="asm-chip-cnt">×${cnt}</span>`;
        chip.addEventListener('click',()=>this.asmToggleHighlight(idx));
        list.appendChild(chip);
      });
    },
    updateAsmLabels(){
      const b=this.asmBoards[this.asm.board];
      this.el.asmBoardLabel.textContent='板 '+(this.asm.board+1)+'/'+this.asmBoards.length;
      this.el.asmRowLabel.textContent='行 '+(this.asm.row+1)+'/'+b.rows;
      const done=this.asmDoneRows(),total=this.asmTotalRows();
      this.el.asmProgressFill.style.width=(total?done/total*100:0)+'%';
      this.el.asmHint.textContent='已拼 '+done+' / '+total+' 行 · 方向键换行 · 点色卡高亮该色位置';
    },
    asmRenderAll(){this.renderAssembly();this.renderAsmColors();this.updateAsmLabels()},
    renderAssembly(){
      const cv=this.el.asmCanvas,stage=this.el.asmStage;
      const W=stage.clientWidth,H=stage.clientHeight;
      if(!W||!H||!this.asmBoards)return;
      const dpr=window.devicePixelRatio||1;
      cv.width=Math.round(W*dpr);cv.height=Math.round(H*dpr);
      cv.style.width=W+'px';cv.style.height=H+'px';
      const ctx=cv.getContext('2d');
      ctx.setTransform(dpr,0,0,dpr,0,0);
      ctx.fillStyle='#0a0908';ctx.fillRect(0,0,W,H);
      const b=this.asmBoards[this.asm.board];
      const PAL=this.pal(),data=this.state.result,gridW=this.state.gridW;
      const padL=30; // room for row numbers
      const cell=Math.max(4,Math.min((W-padL-20)/b.cols,(H-20)/b.rows));
      const ox=padL+(W-padL-20-cell*b.cols)/2+10;
      const oy=10+(H-20-cell*b.rows)/2;
      // current-row highlight band
      ctx.fillStyle='rgba(245,166,35,.13)';
      ctx.fillRect(ox-3,oy+this.asm.row*cell-1,cell*b.cols+6,cell+2);
      const hl=this.asmHighlightColor;
      const hlActive=hl!=null&&this.asmCurrentRowHas(hl);
      for(let lr=0;lr<b.rows;lr++){
        const gr=b.rowStart+lr;
        const isCur=lr===this.asm.row,done=lr<this.asm.row;
        for(let lc=0;lc<b.cols;lc++){
          const idx=data[gr*gridW+(b.colStart+lc)];
          if(idx<0)continue;
          const p=PAL[idx];if(!p)continue;
          const cx=ox+lc*cell+cell/2,cy=oy+lr*cell+cell/2,r=cell*0.42;
          if(hlActive){
            if(isCur&&idx===hl){
              // target bead: full color + bright ring so it pops
              ctx.globalAlpha=1;
              ctx.fillStyle=p.hex;
              ctx.beginPath();ctx.arc(cx,cy,r,0,Math.PI*2);ctx.fill();
              ctx.strokeStyle='#ffffff';
              ctx.lineWidth=Math.max(1.5,cell*0.10);
              ctx.beginPath();ctx.arc(cx,cy,r+Math.max(1,cell*0.09),0,Math.PI*2);ctx.stroke();
              ctx.strokeStyle='rgba(245,166,35,.95)';
              ctx.lineWidth=Math.max(1,cell*0.06);
              ctx.beginPath();ctx.arc(cx,cy,r,0,Math.PI*2);ctx.stroke();
            }else{
              // everything else recedes
              ctx.globalAlpha=0.15;
              ctx.fillStyle=p.hex;
              ctx.beginPath();ctx.arc(cx,cy,r,0,Math.PI*2);ctx.fill();
            }
            ctx.globalAlpha=1;
          }else{
            ctx.globalAlpha=done?0.25:1;
            ctx.fillStyle=p.hex;
            ctx.beginPath();ctx.arc(cx,cy,r,0,Math.PI*2);ctx.fill();
            if(cell>8&&!done){ctx.fillStyle='rgba(255,255,255,.15)';ctx.beginPath();ctx.arc(cx-r*0.3,cy-r*0.3,r*0.32,0,Math.PI*2);ctx.fill()}
            ctx.globalAlpha=1;
            if(isCur){ctx.strokeStyle='rgba(245,166,35,.6)';ctx.lineWidth=Math.max(1,cell*0.06);ctx.beginPath();ctx.arc(cx,cy,r,0,Math.PI*2);ctx.stroke()}
          }
        }
        // row number (1-based within board)
        ctx.fillStyle=isCur?'#f5a623':'rgba(240,233,224,.35)';
        ctx.font='10px sans-serif';ctx.textAlign='right';ctx.textBaseline='middle';
        ctx.fillText(String(lr+1),padL-8,oy+lr*cell+cell/2);
      }
      if(this.state.asmGrid&&cell>=6){
        ctx.strokeStyle='rgba(255,255,255,.08)';ctx.lineWidth=1;
        for(let lc=0;lc<=b.cols;lc++){ctx.beginPath();ctx.moveTo(ox+lc*cell,oy);ctx.lineTo(ox+lc*cell,oy+b.rows*cell);ctx.stroke()}
        for(let lr=0;lr<=b.rows;lr++){ctx.beginPath();ctx.moveTo(ox,oy+lr*cell);ctx.lineTo(ox+b.cols*cell,oy+lr*cell);ctx.stroke()}
      }
    },

    // ---- image loading with size guard ----
  });
  App.bindAssembly=function(){
      // guided assembly
      this.el.assemblyBtn.addEventListener('click',()=>this.openAssembly());
      this.el.asmClose.addEventListener('click',()=>this.closeAssembly());
      this.el.assemblyOverlay.addEventListener('click',e=>{if(e.target===this.el.assemblyOverlay)this.closeAssembly()});
      this.el.asmPrev.addEventListener('click',()=>this.asmPrev());
      this.el.asmNext.addEventListener('click',()=>this.asmNext());
      this.el.asmPrevBoard.addEventListener('click',()=>this.asmPrevBoard());
      this.el.asmNextBoard.addEventListener('click',()=>this.asmNextBoard());
      this.el.asmReset.addEventListener('click',()=>this.asmResetProgress());
      this.el.asmSortBtn.addEventListener('click',()=>this.asmToggleSort());
      this.el.asmFocusBtn.addEventListener('click',()=>this.asmToggleFocus());
      this.el.asmShowGrid.addEventListener('change',()=>{this.state.asmGrid=this.el.asmShowGrid.checked;this.saveSettings();this.renderAssembly()});
  };
})();
