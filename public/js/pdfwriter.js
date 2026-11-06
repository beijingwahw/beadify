/* Beadify · zero-dependency PDF writer (browser + node)
   Board-sheet export: one cover page (full color legend) plus one A4 page per
   29×29 bead board — vector bead circles (Bézier), 5-step bold grid, per-board
   legend with swatches and counts.

   Design constraints that keep it dependency-free:
   - Text uses the base-14 Helvetica only (never embedded): every string is
     ASCII (color codes, digits, English labels). CJK pattern names are
     sanitized to their ASCII subset — codes are what crafters read anyway.
   - Content streams are FlateDecode-compressed via CompressionStream when
     available (all modern browsers + node >= 17) and VERIFIED by inflating
     them back (a corrupt stream would parse as a valid PDF whose pages
     inflate to nothing — content missing, silently); without the API they
     are emitted uncompressed, which is still a perfectly valid PDF.
   ES module (browser + node). */

  // PDF strings: strip non-printable-ASCII, escape the three special chars
  function esc(s){
    return String(s).replace(/[^\x20-\x7E]/g,'')
      .replace(/\\/g,'\\\\').replace(/\(/g,'\\(').replace(/\)/g,'\\)');
  }
  function hexRgb01(hex){
    let h=String(hex).replace('#','');
    if(h.length===3)h=h[0]+h[0]+h[1]+h[1]+h[2]+h[2];
    // malformed input must degrade to ONE black swatch, never `NaN rg`:
    // NaN propagates into the content stream and strict validators reject
    // the WHOLE file over a single bad palette entry
    if(!/^[0-9a-f]{6}$/i.test(h))return '0 0 0';
    const n=parseInt(h,16);
    return [((n>>16)&255)/255,((n>>8)&255)/255,(n&255)/255].map(v=>(+v.toFixed(3)).toString()).join(' ');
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

  // ---- page content builders (A4 595x842 pt, origin bottom-left) ----
  const W=595,H=842,PAD=40;

  // bead circle as 4 Bézier arcs (k = 4/3·tan(π/8))
  function circle(x,y,r){
    const k=0.5523*r;
    return `${(x-r).toFixed(2)} ${y.toFixed(2)} m `
      +`${(x-r).toFixed(2)} ${(y+k).toFixed(2)} ${(x-k).toFixed(2)} ${(y+r).toFixed(2)} ${x.toFixed(2)} ${(y+r).toFixed(2)} c `
      +`${(x+k).toFixed(2)} ${(y+r).toFixed(2)} ${(x+r).toFixed(2)} ${(y+k).toFixed(2)} ${(x+r).toFixed(2)} ${y.toFixed(2)} c `
      +`${(x+r).toFixed(2)} ${(y-k).toFixed(2)} ${(x+k).toFixed(2)} ${(y-r).toFixed(2)} ${x.toFixed(2)} ${(y-r).toFixed(2)} c `
      +`${(x-k).toFixed(2)} ${(y-r).toFixed(2)} ${(x-r).toFixed(2)} ${(y-k).toFixed(2)} ${(x-r).toFixed(2)} ${y.toFixed(2)} c h `;
  }

  // shared legend renderer: entries [{code,hex,count}] in `cols` columns,
  // growing downwards from yTop but never past yBottom. Entries that don't
  // fit are returned as `rest` so the caller can emit continuation pages —
  // before this, >64 colors on a board (default tier is 96) were silently
  // clipped off the bottom of the page.
  function legendOps(entries,yTop,x,cols,yBottom){
    const ops=[];const colW=(W-PAD*2)/cols;const rowH=15;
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
      ops.push(`q ${hexRgb01(e.hex)} rg ${ex.toFixed(1)} ${(ey-3).toFixed(1)} 10 10 re f 0.75 0.75 0.75 RG 0.5 w ${ex.toFixed(1)} ${(ey-3).toFixed(1)} 10 10 re S Q`);
      ops.push(`0.15 0.15 0.15 rg BT /F1 8.5 Tf ${(ex+14).toFixed(1)} ${ey.toFixed(1)} Td (${esc(e.code)} x ${e.count}) Tj ET`);
    }
    // (no `rows`/`height` fields: every caller places the next element off its own
    // geometry — the fixed rows*15+8 number was written by no one and read
    // by no one)
    return {ops:ops.join('\n'),rest:entries.slice(fit)};
  }

  function coverPage(o,counts,totalBeads,boardSize){
    const ops=[];
    ops.push('BT /F1 15 Tf '+PAD+' 805 Td (Beadify - '+esc(o.name)+') Tj ET');
    ops.push(`BT /F1 9 Tf ${PAD} 790 Td (${o.gridW} x ${o.gridH} cells - ${counts.length} colors - ${totalBeads} beads - boards ${boardSize} x ${boardSize}) Tj ET`);
    const lg=legendOps(counts,760,PAD,4,PAD);
    ops.push(lg.ops);
    return {content:ops.join('\n'),legendRest:lg.rest};
  }

  // continuation page for a legend that overflowed its host page
  function legendContinuePage(entries,label){
    const ops=[];
    ops.push(`0.15 0.15 0.15 rg BT /F1 9 Tf ${PAD} 805 Td (${esc(label)}) Tj ET`);
    const lg=legendOps(entries,785,PAD,4,PAD);
    ops.push(lg.ops);
    return {content:ops.join('\n'),legendRest:lg.rest};
  }

  function boardPage(b,boardSize,o){
    const ops=[];
    const title=`BOARD ${b.index+1}/${b.total} - cols ${b.colStart+1}-${b.colStart+b.cols} x rows ${b.rowStart+1}-${b.rowStart+b.rows}`;
    ops.push('0.15 0.15 0.15 rg BT /F1 11 Tf '+PAD+' 812 Td ('+esc(title)+') Tj ET');
    const availW=W-PAD*2;
    const cell=Math.min(17.7,availW/b.cols,(H-330)/b.rows);
    const gw=b.cols*cell,gh=b.rows*cell;
    const ox=PAD+(availW-gw)/2,oy=790-gh;
    // transparent cells: light cross; beads: grouped by color to minimize rg ops
    const byColor=new Map();
    for(let lr=0;lr<b.rows;lr++)for(let lc=0;lc<b.cols;lc++){
      const idx=o.data[(b.rowStart+lr)*o.gridW+(b.colStart+lc)];
      if(idx<0||idx>=o.palette.length)continue;
      if(!byColor.has(idx))byColor.set(idx,[]);
      byColor.get(idx).push([lc,lr]);
    }
    for(const[idx,cells]of byColor){
      ops.push(hexRgb01(o.palette[idx].hex)+' rg');
      const seg=[];
      for(const[lc,lr]of cells)
        seg.push(circle(ox+lc*cell+cell/2,oy+gh-lr*cell-cell/2,cell*0.42));
      ops.push(seg.join('')+'f');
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
    // per-board legend (only colors that appear on this board, by count desc);
    // colors that don't fit below the board flow to continuation pages
    const cnt=new Map();
    for(const[idx,cells]of byColor)cnt.set(idx,cells.length);
    const entries=[...cnt.entries()].sort((a,c)=>c[1]-a[1])
      .map(([idx,n])=>({code:o.palette[idx].code,hex:o.palette[idx].hex,count:n}));
    const yTop=oy-26;
    ops.push(`0.15 0.15 0.15 rg BT /F1 9 Tf ${PAD} ${yTop.toFixed(1)} Td (THIS BOARD: ${entries.length} colors) Tj ET`);
    const lg=legendOps(entries,yTop-16,PAD,4,PAD);
    ops.push(lg.ops);
    return {content:ops.join('\n'),legendRest:lg.rest};
  }

  // ---- object assembly (xref with real byte offsets) ----
  async function assemble(pageContents,deflate){
    const parts=[];let len=0;const offs=[];
    const push=u=>{parts.push(u);len+=u.length};
    const pushStr=s=>push(asciiBytes(s));
    pushStr('%PDF-1.4\n');
    // binary marker comment: '%' + four bytes >0x7F + '\n' (six bytes total)
    // directly after the header — the spec's recommended hint so old transport
    // channels / content sniffers treat the file as binary (FlateDecode
    // streams are). The offset ledger above (`push` accumulates `len`) absorbs
    // the marker automatically, so every xref offset stays exact.
    push(new Uint8Array([0x25,0xE2,0xE3,0xCF,0xD3,0x0A]));
    offs[1]=len;pushStr('1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n');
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
      pushStr(`${pageObj} 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /Font << /F1 3 0 R >> >> /Contents ${contObj} 0 R >> endobj\n`);
      offs[contObj]=len;
      pushStr(`${contObj} 0 obj << /Length ${stream.length}${filter} >>\nstream\n`);
      push(stream);
      pushStr('\nendstream\nendobj\n');
    }
    // xref count must equal the highest object id: catalog(1) + pages(2) +
    // font(3) + one page/contents pair per page. The old 4+N*2 was one too
    // many and emitted a trailing `0undefined … n` entry plus an inflated
    // /Size — lenient parsers repaired it silently, but strict validators and
    // print/PDF-A preflight rejected the file outright.
    const total=3+pageContents.length*2;
    const xrefOff=len;
    let x=`xref\n0 ${total+1}\n0000000000 65535 f \n`;
    for(let i=1;i<=total;i++)x+=String(offs[i]).padStart(10,'0')+' 00000 n \n';
    pushStr(x);
    pushStr(`trailer << /Size ${total+1} /Root 1 0 R >>\nstartxref\n${xrefOff}\n%%EOF\n`);
    const out=new Uint8Array(len);
    let p=0;for(const u of parts){out.set(u,p);p+=u.length}
    return out;
  }

  // o: {name, gridW, gridH, data:Int32Array, palette:[{code,hex}],
  //     boardSize?=29, deflate?: (Uint8Array)->Promise<Uint8Array>|null}
  async function buildPatternPDF(o){
    const BS=o.boardSize||29;
    const boards=[];
    for(let br=0;br*BS<o.gridH;br++)for(let bc=0;bc*BS<o.gridW;bc++)
      boards.push({colStart:bc*BS,rowStart:br*BS,cols:Math.min(BS,o.gridW-bc*BS),rows:Math.min(BS,o.gridH-br*BS)});
    boards.forEach((b,i)=>{b.index=i;b.total=boards.length});
    const cnt=new Map();let totalBeads=0;
    for(let i=0;i<o.data.length;i++){
      const v=o.data[i];
      if(v<0||v>=o.palette.length)continue;
      cnt.set(v,(cnt.get(v)||0)+1);totalBeads++;
    }
    const counts=[...cnt.entries()].sort((a,b)=>b[1]-a[1])
      .map(([idx,n])=>({code:o.palette[idx].code,hex:o.palette[idx].hex,count:n}));
    // assemble pages, appending continuation pages wherever a legend overflowed
    const pages=[];
    function pushLegendPages(rest,label){
      let remaining=rest,guard=0;
      while(remaining.length&&guard++<100){ // each page fits ~196 entries — pure defensive bound
        const p=legendContinuePage(remaining,label);
        pages.push(p.content);
        remaining=p.legendRest;
      }
    }
    const cov=coverPage(o,counts,totalBeads,BS);
    pages.push(cov.content);
    if(cov.legendRest.length)pushLegendPages(cov.legendRest,'COLOR LEGEND (continued)');
    for(const b of boards){
      const bp=boardPage(b,BS,o);
      pages.push(bp.content);
      if(bp.legendRest.length)pushLegendPages(bp.legendRest,`BOARD ${b.index+1}/${b.total} - LEGEND (continued)`);
    }
    const deflate=o.deflate===undefined?defaultDeflate:o.deflate;
    return assemble(pages,deflate);
  }

export {buildPatternPDF};
