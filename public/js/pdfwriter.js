/* Beadify · zero-dependency PDF writer (browser + node)
   Board-sheet export: one cover page (full color legend) plus one page per
   29×29 bead board — vector bead circles (Bézier), 5-step bold grid, per-board
   legend with swatches and counts. One numeric key per color is shared by
   every cell and legend, even across boards and brands.

   Design constraints that keep it dependency-free:
   - Numeric keys, material codes and the original labels use base-14
     Helvetica. The Chinese paper guide embeds only its own fixed, searchable
     vector glyphs; arbitrary names are stored in Unicode document metadata.
   - Content streams are FlateDecode-compressed via CompressionStream when
     available (all modern browsers + node >= 17) and VERIFIED by inflating
     them back (a corrupt stream would parse as a valid PDF whose pages
     inflate to nothing — content missing, silently); without the API they
     are emitted uncompressed, which is still a perfectly valid PDF.
   ES module (browser + node). */
import {boardPlan,boardTiles} from './board-plan.js';
import {patternColorKeys,labelInk} from './pattern-color-keys.js';

  // PDF strings: strip non-printable-ASCII, escape the three special chars
  function esc(s){
    return String(s).replace(/[^\x20-\x7E]/g,'')
      .replace(/\\/g,'\\\\').replace(/\(/g,'\\(').replace(/\)/g,'\\)');
  }
  const hex=(v,n)=>v.toString(16).toUpperCase().padStart(n,'0');
  function unicodePdfString(s){
    let out='FEFF';
    for(let i=0;i<s.length;i++)out+=hex(s.charCodeAt(i),4);
    return '<'+out+'>';
  }
  function chineseGuide({guideCopySc,guideGlyphsSc,guideCopyOmitSc,guideGlyphsOmitSc},name,omit=false){
    // Optional characters are appended only for the reduced edition.
    const copy=omit?{...guideCopySc,...guideCopyOmitSc}:guideCopySc;
    const glyphs=omit?guideGlyphsSc.concat(guideGlyphsOmitSc):guideGlyphsSc;
    const byChar=new Map(glyphs.map(([ch,w,ops],i)=>[ch,{w,ops,code:i+1}]));
    const cleaned=String(name||'').replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g,'').trim();
    const title=Array.from(cleaned).slice(0,96).join('')||'Beadify '+guideCopySc.title;
    function line(key,right,y,fs=9){
      const glyphs=Array.from(copy[key],ch=>byChar.get(ch));
      const width=glyphs.reduce((n,g)=>n+g.w,0)*fs/1000;
      const codes=glyphs.map(g=>hex(g.code,2)).join('');
      return `0.22 g BT /F2 ${fs} Tf ${(right-width).toFixed(2)} ${y.toFixed(2)} Td <${codes}> Tj ET`;
    }
    return {title,line,glyphs};
  }
  // Reserve the far right of the localized cover for its label, even with
  // unusually wide ASCII filenames. The full title lives in PDF metadata.
  function visualName(name){
    const ascii=String(name||'').replace(/\.(?:jpe?g|png|gif|webp|avif|hei[cf]|bmp|tiff?)$/i,'').replace(/[^\x20-\x7e]/g,'').trim();
    return ascii.length>25?esc(ascii.slice(0,25).trimEnd()+'...'):esc(ascii);
  }
  function beadPaint(hex){
    let h=String(hex).replace('#','');
    if(h.length===3)h=h[0]+h[0]+h[1]+h[1]+h[2]+h[2];
    // malformed input must degrade to ONE black swatch, never `NaN rg`:
    // NaN propagates into the content stream and strict validators reject
    // the WHOLE file over a single bad palette entry
    const n=/^[0-9a-f]{6}$/i.test(h)?parseInt(h,16):0;
    const rgb=[((n>>16)&255)/255,((n>>8)&255)/255,(n&255)/255];
    // The same high-contrast ink choice is used by guided assembly numbers.
    return {fill:rgb.map(v=>(+v.toFixed(3)).toString()).join(' '),text:labelInk('#'+n.toString(16).padStart(6,'0'))==='#000'?'0 0 0':'1 1 1'};
  }
  // ASCII-only text -> bytes (content streams are pure ASCII by construction)
  function asciiBytes(s){
    const u=new Uint8Array(s.length);
    for(let i=0;i<s.length;i++)u[i]=s.charCodeAt(i)&255;
    return u;
  }
  async function defaultDeflate(bytes){
    if(typeof CompressionStream==='undefined')return null;
    const stream=new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate'));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  }
  // round-trip verifier for the compressed streams: a corrupt deflate output
  // used to be written with /Filter /FlateDecode anyway — the PDF still
  // parsed, but every reader's inflate failed and the pages came out EMPTY
  // (a content-missing file, silently). Re-inflate the bytes and require the
  // original back; environments without DecompressionStream (i.e. without
  // CompressionStream either) skip the check, which leaves the documented
  // uncompressed fallback as the only degradation path.
  async function defaultInflate(bytes){
    if(typeof DecompressionStream==='undefined')return null;
    const stream=new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate'));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  }
  function sameBytes(a,b){
    if(a.length!==b.length)return false;
    for(let i=0;i<a.length;i++)if(a[i]!==b[i])return false;
    return true;
  }

  // Preserve the original A4 PDF dimensions for byte-for-byte default
  // exports. Letter is the 8.5 × 11 inch PWG media size, without scaling.
  // Reserve less legend height on Letter; overflow uses continuation pages.
  const PAGE=Object.freeze({a4:{w:595,h:842,reserve:330,label:'A4'},letter:{w:612,h:792,reserve:287,label:'US Letter'}});
  const PAD=40;
  const PT_PER_MM=72/25.4;
  const PITCH_MIN=2,PITCH_MAX=6;
  function paperOptions(o){
    const pitch=o.paperPitchMm??null;
    if(pitch!==null&&(!Number.isFinite(pitch)||pitch<PITCH_MIN||pitch>PITCH_MAX||Math.abs(pitch*100-Math.round(pitch*100))>1e-8))
      throw new RangeError('peg pitch must be in the supported 2–6 mm range to 0.01 mm');
    const format=o.paperFormat??'a4';
    if(!Object.hasOwn(PAGE,format))throw new RangeError('unsupported paper format');
    return {pitch,mono:o.paperInk==='mono',...PAGE[format]};
  }
  function boardAxes(ops,b,ox,oy,cell,gh){
    const limit=(i,n)=>i===1||i%5===0||i===n&&i%5>1;
    const fs=6.4;
    const label=(x,y,v)=>`0.25 g BT /F1 ${fs} Tf ${x.toFixed(2)} ${y.toFixed(2)} Td (${v}) Tj ET`;
    for(let i=1;i<=b.cols;i++)if(limit(i,b.cols)){
      const v=String(i),x=ox+(i-.5)*cell-v.length*fs*.556/2;
      ops.push(label(x,oy+gh+5,v));
    }
    for(let i=1;i<=b.rows;i++)if(limit(i,b.rows)){
      const v=String(i),x=ox-6-v.length*fs*.556;
      ops.push(label(x,oy+gh-(i-.5)*cell-fs*.34,v));
    }
  }
  function pitchProof(ops){
    const x=PAD+8,y=59,d=50*PT_PER_MM;
    ops.push(`0.20 G 0.80 w ${x} ${(y+d).toFixed(3)} m ${x} ${y} l ${(x+d).toFixed(3)} ${y} l S`);
    ops.push(`0.20 G 0.80 w ${x-3} ${(y+d).toFixed(3)} m ${x+3} ${(y+d).toFixed(3)} l ${(x+d).toFixed(3)} ${y-3} m ${(x+d).toFixed(3)} ${y+3} l S`);
    ops.push(`0.16 g BT /F1 9 Tf ${x+11} ${(y+d-3).toFixed(2)} Td (50 mm) Tj ET`);
    ops.push(`0.16 g BT /F1 9 Tf ${(x+d*.48).toFixed(2)} ${y+7} Td (50 mm) Tj ET`);
    ops.push(`0.16 g BT /F1 9 Tf ${x} 222 Td (Scale check: both bars must measure 50 mm on paper.) Tj ET`);
    ops.push(`0.25 g BT /F1 8.5 Tf ${x+11} 128 Td (Compare peg centers, not bead diameter.) Tj ET`);
  }

  // A board might be printed on its own. Keep a ruler in the otherwise
  // unused bottom margin so its scale can still be verified without page 1.
  function boardPitchProof(ops,paper){
    const y=36,x2=paper.w-PAD,x1=x2-50*PT_PER_MM;
    ops.push(`0.20 G 0.80 w ${x1.toFixed(3)} ${y} m ${x2} ${y} l S`);
    ops.push(`0.20 G 0.80 w ${x1.toFixed(3)} ${y-3} m ${x1.toFixed(3)} ${y+3} l ${x2} ${y-3} m ${x2} ${y+3} l S`);
    ops.push(`0.16 g BT /F1 8.5 Tf ${PAD} ${y-2.7} Td (Actual size / 100% - check this bar is 50 mm.) Tj ET`);
  }

  // Explicit edition for full single-board diagrams with spare footer room.
  function singlePhysicalSheet(o,boards,counts,total,paper){
    if(o.singlePhysicalSheet!==true||boards.length!==1||!counts.length||paper.pitch===null||
      o.boardSubset!==undefined||o.omitEmptyBoards||!total)return null;
    const label=String(o.name||'').trim().replace(/\.(?:jpe?g|png|gif|webp|avif|hei[cf]|bmp|tiff?)$/i,'');
    const advance=c=>c===' '? .29:/[0-9]/.test(c)? .57:/[A-Za-z]/.test(c)&&!'MWmw'.includes(c)? .81:1.02;
    const titleX=252,pitchX=paper.w-136;
    // The actual name stays in the Unicode PDF metadata; titles that do
    // not fit Helvetica never block an otherwise complete labeled sheet.
    const name=/^[A-Za-z0-9][A-Za-z0-9 .,_-]{0,29}$/.test(label)&&
      Array.from(label).reduce((n,c)=>n+advance(c),0)*9<=pitchX-titleX-10?label:'Single-board sheet';
    const base=paper.h-94-boards[0].rows*paper.pitch*PT_PER_MM;
    const cols=boardLegendColumns(counts,base,PAD,paper),rows=Math.ceil(counts.length/cols);
    // The whole legend and swatches stay in the original board coordinates.
    // Require a gap even from the top tick of the added vertical ruler.
    if(base-(rows-1)*LEGEND_ROW<36+50*PT_PER_MM+18)return null;
    const width=(paper.w-PAD*2)/cols-(paper.mono?0:14)-8.1;
    if(counts.some(e=>{
      if(typeof e.code!=='string'||!/^[\x20-\x7e]+$/.test(e.code))return true;
      return Array.from(`${e.key}  ${e.code} x ${e.count}`).reduce((n,c)=>n+advance(c),0)*LEGEND_FONT>width;
    }))return null;
    return {name,titleX,total};
  }
  function extraSingleBoardProof(ops,paper){
    const y=36,x=paper.w-PAD,d=50*PT_PER_MM,top=y+d;
    ops.push(`0.20 G 0.80 w ${x} ${y} m ${x} ${top.toFixed(3)} l S`);
    ops.push(`0.20 G 0.80 w ${x-6} ${top.toFixed(3)} m ${x} ${top.toFixed(3)} l S`);
    ops.push(`0.16 g BT /F1 8.5 Tf ${x-72} ${(top-2.7).toFixed(2)} Td (50 mm vertical) Tj ET`);
    ops.push(`0.16 g BT /F1 8.5 Tf ${(x-d*.55).toFixed(2)} ${y+7} Td (50 mm) Tj ET`);
    ops.push(`0.16 g BT /F1 9 Tf ${PAD} 138 Td (${paper.single.total} beads on this sheet) Tj ET`);
    ops.push(`0.16 g BT /F1 8.5 Tf ${PAD} 116 Td (Check both 50 mm axes on paper.) Tj ET`);
    ops.push(`0.25 g BT /F1 8.5 Tf ${PAD} 97 Td (Compare peg centers, not bead diameter.) Tj ET`);
    if(paper.guide){
      ops.push(paper.guide.line('scale',paper.w-PAD-170,116));
      ops.push(paper.guide.line('pitch',paper.w-PAD-170,97));
    }
  }

  // bead circle as 4 Bézier arcs (k = 4/3·tan(π/8))
  function circle(x,y,r){
    const k=0.5523*r;
    return `${(x-r).toFixed(2)} ${y.toFixed(2)} m `
      +`${(x-r).toFixed(2)} ${(y+k).toFixed(2)} ${(x-k).toFixed(2)} ${(y+r).toFixed(2)} ${x.toFixed(2)} ${(y+r).toFixed(2)} c `
      +`${(x+k).toFixed(2)} ${(y+r).toFixed(2)} ${(x+r).toFixed(2)} ${(y+k).toFixed(2)} ${(x+r).toFixed(2)} ${y.toFixed(2)} c `
      +`${(x+r).toFixed(2)} ${(y-k).toFixed(2)} ${(x+k).toFixed(2)} ${(y-r).toFixed(2)} ${x.toFixed(2)} ${(y-r).toFixed(2)} c `
      +`${(x-k).toFixed(2)} ${(y-r).toFixed(2)} ${(x-r).toFixed(2)} ${(y-k).toFixed(2)} ${(x-r).toFixed(2)} ${y.toFixed(2)} c h `;
  }

  const LEGEND_ROW=15,LEGEND_FONT=8.5;
  function boardLegendColumns(entries,yTop,yBottom,paper){
    if(!paper.mono||paper.pitch===null)return 4;
    const rows=Math.max(0,Math.floor((yTop-yBottom)/LEGEND_ROW));
    if(entries.length<=rows*4||entries.length>rows*5)return 4;
    // Up to 0.1 pt is lost when two neighboring PDF x positions round
    // in opposite directions; retain at least 8 pt after rounding.
    const width=(paper.w-PAD*2)/5-8.1;
    // Conservative upper bounds for the 95 printable ASCII Helvetica glyphs;
    // use the widest advance for punctuation and unusually wide letters.
    const advance=c=>c===' '? .29:/[0-9]/.test(c)? .57:/[A-Za-z]/.test(c)&&!'MWmw'.includes(c)? .81:1.02;
    const fits=e=>{
      const code=String(e.code).replace(/[^\x20-\x7e]/g,'');
      const label=`${e.key}  ${code} x ${e.count}`;
      let em=0;for(const c of label)em+=advance(c);
      return em*LEGEND_FONT<=width;
    };
    return entries.every(fits)?5:4;
  }

  // shared legend renderer: entries [{key,code,hex,count}] in `cols` columns,
  // growing downwards from yTop but never past yBottom. Entries that don't
  // fit are returned as `rest` so the caller can emit continuation pages —
  // before this, >64 colors on a board (default tier is 96) were silently
  // clipped off the bottom of the page.
  function legendOps(entries,yTop,x,cols,yBottom,paper){
    const {w,mono}=paper;
    const ops=[];const colW=(w-PAD*2)/cols;const rowH=LEGEND_ROW;
    const rowsAvail=Math.max(0,Math.floor((yTop-yBottom)/rowH));
    const fit=Math.min(entries.length,rowsAvail*cols);
    for(let i=0;i<fit;i++){
      const e=entries[i];
      const col=i%cols,row=Math.floor(i/cols);
      const ex=x+col*colW,ey=yTop-row*rowH;
      // q/Q isolate the swatch paint, and the text op resets the fill color
      // first: PDF glyphs draw with the CURRENT fill color, so the old
      // `rg ... re f` + bare `BT ... Tj ET` sequence rendered every
      // "code x count" in the BEAD's color — white/cream beads (the most
      // common base colors) were invisible on white paper, losing the usage
      // info entirely. The light stroke outlines the swatch itself for the
      // same reason (a white swatch on white paper had no edges either).
      if(!mono)ops.push(`q ${beadPaint(e.hex).fill} rg ${ex.toFixed(1)} ${(ey-3).toFixed(1)} 10 10 re f 0.75 0.75 0.75 RG 0.5 w ${ex.toFixed(1)} ${(ey-3).toFixed(1)} 10 10 re S Q`);
      ops.push(`0.15 0.15 0.15 rg BT /F1 8.5 Tf ${(ex+(mono?0:14)).toFixed(1)} ${ey.toFixed(1)} Td (${e.key}  ${esc(e.code)} x ${e.count}) Tj ET`);
    }
    // (no `rows`/`height` fields: every caller places the next element off its own
    // geometry — the fixed rows*15+8 number was written by no one and read
    // by no one)
    return {ops:ops.join('\n'),rest:entries.slice(fit)};
  }

  function coverPage(o,counts,totalBeads,boardSize,boards,perBoard,paper){
    const ops=[],{w,h,guide}=paper;
    const printableTitle=guide?visualName(o.name):esc(o.name).trim()||'Pattern';
    ops.push('BT /F1 15 Tf '+PAD+' '+(h-37)+' Td (Beadify'+(printableTitle?' - '+printableTitle:'')+') Tj ET');
    if(guide)ops.push(guide.line('title',w-PAD,h-37,13));
    ops.push(`BT /F1 9 Tf ${PAD} ${h-52} Td (${o.gridW} x ${o.gridH} cells - ${counts.length} colors - ${totalBeads} beads - boards ${boardSize} x ${boardSize}) Tj ET`);
    const coverLine=o.boardSubset?'REPLACEMENT PAGES ONLY - use with your most recent full PDF.'
      :paper.blankSkipped?paper.blankSkipped+' blank board page'+(paper.blankSkipped===1?'':'s')+' omitted; original board numbers retained.'
      :'Match each cell number to the color code in this legend.';
    ops.push('0.25 0.25 0.25 rg BT /F1 8.5 Tf '+PAD+' '+(h-67)+' Td ('+coverLine+') Tj ET');
    if(guide)ops.push(guide.line(o.boardSubset?'replacement':paper.blankSkipped?'omit':'lookup',w-PAD,h-67));
    const special=paper.pitch!==null||paper.mono,heading=h-(special?108:88);
    if(paper.pitch!==null){
      ops.push(`0.20 g BT /F1 8.5 Tf ${PAD} ${h-88} Td (Peg pitch: ${paper.pitch.toFixed(2)} mm; Actual size / 100%; do not fit.) Tj ET`);
      pitchProof(ops);
      if(guide){
        ops.push(guide.line('pitch',w-PAD,h-88));
        ops.push(guide.line('scale',w-PAD,222));
      }
    }
    if(paper.mono)ops.push(`0.25 g BT /F1 8 Tf ${paper.pitch===null?PAD:PAD+278} ${h-88} Td (Ink-saving - numbers identify colors.) Tj ET`);
    let legendTop=heading;
    if(boards.length>1){
      const {across,down}=boardPlan(o.gridW,o.gridH,boardSize);
      const tile=Math.min(24,(w-2*PAD)/across,120/down);
      if(tile>=10){
        ops.push(`0.18 g BT /F1 8.5 Tf ${PAD} ${heading} Td (BOARD MAP - left to right, then down) Tj ET`);
        if(guide)ops.push(guide.line('map',w-PAD,heading));
        const top=heading-10;
        for(const b of boards){
          const n=String(b.index+1),x=PAD+b.bc*tile,y=top-(b.br+1)*tile;
          const geometry=`${x.toFixed(2)} ${y.toFixed(2)} ${tile.toFixed(2)} ${tile.toFixed(2)}`;
          const active=perBoard[b.index]>0;
          const font=Math.min(9,(tile-2)/(n.length*.556));
          const tx=x+(tile-n.length*.556*font)/2,ty=y+(tile-font*.72)/2;
          ops.push(`${active?'0.89':'1'} g 0.42 G 0.65 w ${geometry} re B`);
          ops.push(`0.12 g BT /F1 ${font.toFixed(2)} Tf ${tx.toFixed(2)} ${ty.toFixed(2)} Td (${n}) Tj ET`);
        }
        legendTop=top-down*tile-24;
        ops.push(`0.25 g BT /F1 8 Tf ${PAD} ${(legendTop+8).toFixed(2)} Td (Unshaded positions have no beads.) Tj ET`);
      }else{
        ops.push(`0.18 g BT /F1 8.5 Tf ${PAD} ${heading} Td (BOARD LAYOUT: ${across} across x ${down} down. Follow board page ranges.) Tj ET`);
        legendTop=heading-22;
      }
    }
    const lg=legendOps(counts,legendTop,PAD,4,paper.pitch===null?PAD:236,paper);
    ops.push(lg.ops);
    return {content:ops.join('\n'),legendRest:lg.rest};
  }

  // continuation page for a legend that overflowed its host page
  function legendContinuePage(entries,label,paper){
    const ops=[];
    ops.push(`0.15 0.15 0.15 rg BT /F1 9 Tf ${PAD} ${paper.h-37} Td (${esc(label)}) Tj ET`);
    if(paper.guide)ops.push(paper.guide.line('continued',paper.w-PAD,paper.h-37));
    const lg=legendOps(entries,paper.h-57,PAD,4,PAD,paper);
    ops.push(lg.ops);
    return {content:ops.join('\n'),legendRest:lg.rest};
  }

  const NUMBER_STROKE_MM=.06;
  function numberCanUseOpticalStroke(key,font,cell,paper){
    if(!paper.mono||paper.pitch===null||paper.pitch<2.6||paper.pitch>3||key.length>3)return false;
    // Unchanged positioning/advance. Enclose the text run as a rectangle
    // plus print-time numeric rounding. The round-join radius adds half
    // of the new stroke, beyond the cap and descender box.
    const metric=Number(font.toFixed(2));
    const radius=Math.hypot(key.length*.278*metric+.018,.390*metric+.018)
      +NUMBER_STROKE_MM*PT_PER_MM/2;
    return cell*.42-.58/2-radius>=.10*PT_PER_MM;
  }

  const boardShape=b=>b.cols+'x'+b.rows;
  function boardPage(b,o,keys,paper){
    const ops=[],{w,h}=paper;
    const title=`BOARD ${b.index+1}/${b.total} - cols ${b.colStart+1}-${b.colStart+b.cols} x rows ${b.rowStart+1}-${b.rowStart+b.rows}`;
    ops.push('0.15 0.15 0.15 rg BT /F1 11 Tf '+PAD+' '+(h-30)+' Td ('+esc(title)+') Tj ET');
    if(paper.single)ops.push(`0.16 g BT /F1 9 Tf ${paper.single.titleX} ${h-30} Td (${esc(paper.single.name)}) Tj ET`);
    const availW=w-PAD*2;
    const maxCell=Math.min(availW/b.cols,(h-paper.reserve)/b.rows);
    const cell=paper.pitch===null?Math.min(17.7,maxCell):paper.pitch*PT_PER_MM;
    if(cell>maxCell)throw new RangeError('peg pitch will not fit this board on '+paper.label);
    if(paper.pitch!==null)ops.push(`0.20 g BT /F1 8.5 Tf ${w-136} ${h-30} Td (${paper.pitch.toFixed(2)} mm / 100%) Tj ET`);
    const gw=b.cols*cell,gh=b.rows*cell;
    const ox=PAD+(availW-gw)/2,oy=h-52-gh;
    const paths=paper.beadPaths?.get(boardShape(b));
    const circleAt=(lc,lr)=>circle(ox+lc*cell+cell/2,oy+gh-lr*cell-cell/2,cell*0.42);
    // Transparent cells stay blank. Filled cells are grouped by color.
    const byColor=new Map();
    for(let lr=0;lr<b.rows;lr++)for(let lc=0;lc<b.cols;lc++){
      const idx=o.data[(b.rowStart+lr)*o.gridW+(b.colStart+lc)];
      if(idx<0||idx>=o.palette.length)continue;
      if(!byColor.has(idx))byColor.set(idx,[]);
      byColor.get(idx).push([lc,lr]);
    }
    for(const[idx,cells]of byColor){
      ops.push(paper.mono?'0.26 G 0.58 w':beadPaint(o.palette[idx].hex).fill+' rg');
      const seg=[];
      for(const[lc,lr]of cells){
        const pos=lr*b.cols+lc;
        seg.push(paths?(paths[pos]??(paths[pos]=circleAt(lc,lr))):circleAt(lc,lr));
      }
      ops.push(seg.join('')+(paper.mono?'S':'f'));
    }
    // cell grid: light lines, every 5th bold, board border strongest
    for(let i=0;i<=b.cols;i++){
      const bold=i%5===0;
      ops.push(`${bold?'0.55 0.53 0.5 RG 0.7 w':'0.82 0.8 0.78 RG 0.3 w'} ${(ox+i*cell).toFixed(2)} ${oy.toFixed(2)} m ${(ox+i*cell).toFixed(2)} ${(oy+gh).toFixed(2)} l S`);
    }
    for(let i=0;i<=b.rows;i++){
      const bold=i%5===0;
      ops.push(`${bold?'0.55 0.53 0.5 RG 0.7 w':'0.82 0.8 0.78 RG 0.3 w'} ${ox.toFixed(2)} ${(oy+i*cell).toFixed(2)} m ${(ox+gw).toFixed(2)} ${(oy+i*cell).toFixed(2)} l S`);
    }
    ops.push(`0.3 0.28 0.26 RG 1.2 w ${ox.toFixed(2)} ${oy.toFixed(2)} ${gw.toFixed(2)} ${gh.toFixed(2)} re S`);
    boardAxes(ops,b,ox,oy,cell,gh);
    // A local number fits in a cell even when the full brand/code cannot.
    // Helvetica digits all have a 0.556em advance. Keep text inside the
    // bead circle, then group it by color/size instead of repeating BT/ET.
    for(const [idx,cells] of byColor){
      const key=String(keys.get(idx));
      const font=Math.min(8,cell*0.48,cell*0.62/(key.length*0.556));
      const half=key.length*font*0.556/2;
      const stroke=numberCanUseOpticalStroke(key,font,cell,paper);
      if(stroke)ops.push('q 0 G '+(NUMBER_STROKE_MM*PT_PER_MM).toFixed(3)+' w 1 j 0 J');
      ops.push((paper.mono?'0 0 0':beadPaint(o.palette[idx].hex).text)+' rg BT /F1 '+font.toFixed(2)+' Tf'+(stroke?' 2 Tr':''));
      for(const [lc,lr] of cells){
        const x=ox+lc*cell+cell/2-half;
        const y=oy+gh-lr*cell-cell/2-font*0.34;
        ops.push('1 0 0 1 '+x.toFixed(2)+' '+y.toFixed(2)+' Tm ('+key+') Tj');
      }
      ops.push(stroke?'ET Q':'ET');
    }
    // Read the per-board legend in key order; counts still describe this
    // board only. Full brand codes appear in the legend, not inside cells.
    const entries=[...byColor].map(([idx,cells])=>({key:keys.get(idx),code:o.palette[idx].code,hex:o.palette[idx].hex,count:cells.length}))
      .sort((a,b)=>a.key-b.key);
    const yTop=oy-26;
    ops.push(`0.15 0.15 0.15 rg BT /F1 9 Tf ${PAD} ${yTop.toFixed(1)} Td (THIS BOARD: ${entries.length} colors) Tj ET`);
    if(paper.guide)ops.push(paper.guide.line('board',w-PAD,yTop));
    const base=yTop-16,cols=boardLegendColumns(entries,base,PAD,paper);
    const lg=legendOps(entries,base,PAD,cols,PAD,paper);
    ops.push(lg.ops);
    if(paper.pitch!==null)boardPitchProof(ops,paper);
    if(paper.single)extraSingleBoardProof(ops,paper);
    return {content:ops.join('\n'),legendRest:lg.rest};
  }

  // ---- object assembly (xref with real byte offsets) ----
  async function assemble(pageContents,deflate,paper){
    const parts=[];let len=0;const offs=[];
    const push=u=>{parts.push(u);len+=u.length};
    const pushStr=s=>push(asciiBytes(s));
    const guide=paper.guide,baseCount=3+pageContents.length*2,fontId=baseCount+1;
    pushStr('%PDF-1.4\n');
    // binary marker comment: '%' + four bytes >0x7F + '\n' (six bytes total)
    // directly after the header — the spec's recommended hint so old transport
    // channels / content sniffers treat the file as binary (FlateDecode
    // streams are). The offset ledger above (`push` accumulates `len`) absorbs
    // the marker automatically, so every xref offset stays exact.
    push(new Uint8Array([0x25,0xE2,0xE3,0xCF,0xD3,0x0A]));
    offs[1]=len;pushStr('1 0 obj << /Type /Catalog /Pages 2 0 R'+(guide?' /Lang (zh-CN)':'')+' >> endobj\n');
    const kids=pageContents.map((_,i)=>`${4+i*2} 0 R`).join(' ');
    offs[2]=len;pushStr(`2 0 obj << /Type /Pages /Kids [${kids}] /Count ${pageContents.length} >> endobj\n`);
    offs[3]=len;pushStr('3 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >> endobj\n');
    for(let i=0;i<pageContents.length;i++){
      const pageObj=4+i*2,contObj=5+i*2;
      let stream=asciiBytes(pageContents[i]);
      let filter='';
      if(deflate){
        const z=await deflate(stream);
        if(z&&z.length){
          const back=await defaultInflate(z);
          if(back&&!sameBytes(back,stream))
            throw new Error('PDF 内容流压缩校验失败：deflate 输出无法还原（拒绝写入内容缺失的 PDF）');
          stream=z;filter=' /Filter /FlateDecode';
        }
      }
      offs[pageObj]=len;
      pushStr(`${pageObj} 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 ${paper.w} ${paper.h}] /Resources << /Font << /F1 3 0 R${guide?' /F2 '+fontId+' 0 R':''} >> >> /Contents ${contObj} 0 R >> endobj\n`);
      offs[contObj]=len;
      pushStr(`${contObj} 0 obj << /Length ${stream.length}${filter} >>\nstream\n`);
      push(stream);
      pushStr('\nendstream\nendobj\n');
    }
    let total=baseCount,info='';
    if(guide){
      // A tiny Type 3 font is independent of the OS print font. ToUnicode
      // keeps the same Chinese instructions searchable and copyable.
      const cmapId=fontId+1,glyphStart=fontId+2,n=guide.glyphs.length;
      const names=guide.glyphs.map((_,i)=>'/g'+(i+1));
      const charProcs=names.map((id,i)=>id+' '+(glyphStart+i)+' 0 R').join(' ');
      const widths=guide.glyphs.map(g=>g[1]).join(' ');
      const textObj=(id,body)=>{offs[id]=len;pushStr(`${id} 0 obj ${body} endobj\n`)};
      const streamObj=(id,body)=>{
        offs[id]=len;pushStr(`${id} 0 obj << /Length ${body.length} >>\nstream\n${body}\nendstream\nendobj\n`);
      };
      textObj(fontId,`<< /Type /Font /Subtype /Type3 /Name /BeadifyPaperGuide /FontBBox [-100 -350 1150 1250] /FontMatrix [0.001 0 0 0.001 0 0] /CharProcs << ${charProcs} >> /Encoding << /Type /Encoding /Differences [1 ${names.join(' ')}] >> /FirstChar 1 /LastChar ${n} /Widths [${widths}] /Resources << >> /ToUnicode ${cmapId} 0 R >>`);
      const map=guide.glyphs.map(([ch],i)=>'<'+hex(i+1,2)+'> <'+hex(ch.charCodeAt(0),4)+'>').join('\n');
      streamObj(cmapId,`/CIDInit /ProcSet findresource begin
12 dict begin
begincmap
/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def
/CMapName /BeadifyPaperGuide-UCS def
/CMapType 2 def
1 begincodespacerange
<00> <FF>
endcodespacerange
${n} beginbfchar
${map}
endbfchar
endcmap
CMapName currentdict /CMap defineresource pop
end
end`);
      guide.glyphs.forEach((g,i)=>streamObj(glyphStart+i,g[2]));
      total=glyphStart+n;
      textObj(total,`<< /Title ${unicodePdfString(guide.title)} /Creator (Beadify) >>`);
      info=' /Info '+total+' 0 R';
    }
    // xref count must equal the highest object id: catalog(1) + pages(2) +
    // font(3) + one page/contents pair per page. The old 4+N*2 was one too
    // many and emitted a trailing `0undefined … n` entry plus an inflated
    // /Size — lenient parsers repaired it silently, but strict validators and
    // print/PDF-A preflight rejected the file outright. Localized PDF also
    // counts its appended font, mappings, vector glyphs and document info.
    const xrefOff=len;
    let x=`xref\n0 ${total+1}\n0000000000 65535 f \n`;
    for(let i=1;i<=total;i++)x+=String(offs[i]).padStart(10,'0')+' 00000 n \n';
    pushStr(x);
    pushStr(`trailer << /Size ${total+1} /Root 1 0 R${info} >>\nstartxref\n${xrefOff}\n%%EOF\n`);
    const out=new Uint8Array(len);
    let p=0;for(const u of parts){out.set(u,p);p+=u.length}
    return out;
  }

  // o: {name, gridW, gridH, data:Int32Array, palette:[{code,hex}],
  //     boardSize?=29, boardSubset?: number[] (1-based original board labels),
  //     omitEmptyBoards?: true (separate edition; keeps the original map),
  //     deflate?: (Uint8Array)->Promise<Uint8Array>|null}
  function singlePhysicalSheetAvailable(o){
    if(!o||o.omitEmptyBoards||o.boardSubset!==undefined||o.paperPitchMm==null)return false;
    const {gridW,gridH,data,palette}=o,bs=o.boardSize||29;
    if(!Number.isInteger(gridW)||!Number.isInteger(gridH)||gridW<=0||gridH<=0||gridW>bs||gridH>bs||
      data?.length!==gridW*gridH||!Array.isArray(palette))return false;
    let paper;try{paper=paperOptions(o)}catch(_){return false}
    const all=boardTiles(gridW,gridH,bs),map=new Map();let total=0;
    for(const v of data){
      if(!Number.isInteger(v)||v<0||v>=palette.length||!palette[v])continue;
      map.set(v,(map.get(v)||0)+1);total++;
    }
    const keys=patternColorKeys(map.keys(),palette.length),counts=[...keys.keys()].map(i=>({key:keys.get(i),code:palette[i].code,count:map.get(i)}));
    return !!singlePhysicalSheet({...o,singlePhysicalSheet:true},all,counts,total,paper);
  }
  async function buildPatternPDF(o){
    const BS=o.boardSize||29,paper=paperOptions(o);
    if(o.omitEmptyBoards&&o.boardSubset!==undefined)throw new RangeError('choose replacement boards or omit empty boards, not both');
    const {across}=boardPlan(o.gridW,o.gridH,BS),boards=boardTiles(o.gridW,o.gridH,BS);
    let selected=boards;
    if(o.boardSubset!==undefined){
      if(!Array.isArray(o.boardSubset)||!o.boardSubset.length||o.boardSubset.some(i=>!Number.isInteger(i)||i<1||i>boards.length)||new Set(o.boardSubset).size!==o.boardSubset.length)
        throw new RangeError('invalid replacement board selection');
      const selection=new Set(o.boardSubset);
      selected=boards.filter(b=>selection.has(b.index+1));
    }
    const cnt=new Map(),perBoard=new Uint32Array(boards.length);let totalBeads=0;
    for(let i=0;i<o.data.length;i++){
      const v=o.data[i];
      if(v<0||v>=o.palette.length)continue;
      cnt.set(v,(cnt.get(v)||0)+1);totalBeads++;
      const row=Math.floor(i/o.gridW),col=i%o.gridW;
      perBoard[Math.floor(row/BS)*across+Math.floor(col/BS)]++;
    }
    if(o.omitEmptyBoards&&totalBeads>0){
      selected=boards.filter(b=>perBoard[b.index]>0);
      paper.blankSkipped=boards.length-selected.length;
    }
    if(o.paperLanguage==='zh-CN')paper.guide=chineseGuide(await import('./paper-guide-sc.js'),o.name,!!paper.blankSkipped);
    // Board-local paths depend on the page edition and shape, never on the
    // board's location, color or legend. Reuse the rounded Bézier strings
    // only within this one PDF and only if there is a matching page. Lazy
    // slots leave transparent cells alone; a rectangular plan has at most
    // four shapes (full, right edge, bottom edge, final corner).
    const seenShapes=new Set();
    for(const b of selected){
      const shape=boardShape(b);
      if(seenShapes.has(shape)){
        paper.beadPaths??=new Map();
        if(!paper.beadPaths.has(shape))paper.beadPaths.set(shape,new Array(b.cols*b.rows));
      }
      seenShapes.add(shape);
    }
    const keys=patternColorKeys(cnt.keys(),o.palette.length);
    const counts=[...keys.keys()].map(idx=>({key:keys.get(idx),code:o.palette[idx].code,hex:o.palette[idx].hex,count:cnt.get(idx)}));
    // assemble pages, appending continuation pages wherever a legend overflowed
    const pages=[];
    function pushLegendPages(rest,label){
      let remaining=rest,guard=0;
      while(remaining.length&&guard++<100){ // each page fits ~196 entries — pure defensive bound
        const p=legendContinuePage(remaining,label,paper);
        pages.push(p.content);
        remaining=p.legendRest;
      }
    }
    paper.single=singlePhysicalSheet(o,boards,counts,totalBeads,paper);
    if(!paper.single){
      const cov=coverPage(o,counts,totalBeads,BS,boards,perBoard,paper);
      pages.push(cov.content);
      if(cov.legendRest.length)pushLegendPages(cov.legendRest,'COLOR LEGEND (continued)');
    }
    for(const b of selected){
      const bp=boardPage(b,o,keys,paper);
      pages.push(bp.content);
      if(bp.legendRest.length)pushLegendPages(bp.legendRest,`BOARD ${b.index+1}/${b.total} - LEGEND (continued)`);
    }
    const deflate=o.deflate===undefined?defaultDeflate:o.deflate;
    return assemble(pages,deflate,paper);
  }

export {buildPatternPDF,singlePhysicalSheetAvailable};
