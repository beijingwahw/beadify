#!/usr/bin/env python3
"""Verify photographic paper, glyph centers, dark cores and preserved counters."""
import io
import json
import math
import re
import statistics
import subprocess
import sys
from collections import deque
from pathlib import Path

import fitz
import numpy as np
from PIL import Image

WIDTHS=re.compile(rb'0\.3 0\.28 0\.26 RG 1\.2 w ([\d.]+) ([\d.]+) ([\d.]+) ([\d.]+) re S')
BOARD=re.compile(rb'BOARD (\d+)/\d+ - cols (\d+)-(\d+) x rows (\d+)-(\d+)')
NUM=re.compile(rb'(?m)^(q 0 G ([\d.]+) w 1 j 0 J\n)?(0 0 0 rg BT /F1 ([\d.]+) Tf)( 2 Tr)?\n'
               rb'((?:1 0 0 1 [\d.]+ [\d.]+ Tm \(\d+\) Tj\n)+)ET( Q)?\n')
BEAD=re.compile(rb'1 0 0 1 ([\d.]+) ([\d.]+) Tm \((\d+)\) Tj')
MM=72/25.4


def decoded(page):
    return b'\n'.join(page.parent.xref_stream(x) for x in page.get_contents())


def vector(page,pitch):
    raw=decoded(page)
    pattern=BOARD.search(raw)
    if not pattern:
        return None
    _,xs,xe,ys,ye=map(int,pattern.groups())
    cols,rows=xe-xs+1,ye-ys+1
    cell=pitch*MM
    x0,y0,w,h=map(float,WIDTHS.search(raw).groups())
    assert abs(w-cols*cell)<.006 and abs(h-rows*cell)<.006
    y0=page.rect.height-y0-h
    cells={}
    for m in NUM.finditer(raw):
        assert bool(m[1])==bool(m[5])==bool(m[7]),'local graphics/text state is paired'
        font=float(m[4]);stroke=float(m[2] or 0)
        for g in BEAD.finditer(m[6]):
            x,y,key=float(g[1]),page.rect.height-float(g[2]),g[3].decode('ascii')
            i,j=math.floor((x-x0)/cell),math.floor((y-y0)/cell)
            assert 0<=i<cols and 0<=j<rows and (i,j) not in cells
            cells[i,j]=(key,x,y,font,stroke)
    assert cells
    normal=NUM.sub(lambda m:m[3]+b'\n'+m[6]+b'ET\n',raw)
    return (normal,cells,x0,y0,cell,cols,rows)


def raster(page,file,dpi,engine):
    if engine=="mupdf":
        scale=dpi/72
        pix=page.get_pixmap(matrix=fitz.Matrix(scale,scale),colorspace=fitz.csGRAY,alpha=False)
        return np.frombuffer(pix.samples,dtype=np.uint8).reshape(pix.height,pix.width)
    data=subprocess.check_output(['pdftoppm','-f',str(page.number+1),'-l',str(page.number+1),'-r',str(dpi),
                                  '-gray','-singlefile',file])
    return np.asarray(Image.open(io.BytesIO(data)))


def counter_pixels(plane):
    """Explicit 4-connected white cavities, excluding the external white field."""
    white=plane>=200
    h,w=white.shape
    seen=np.zeros((h,w),dtype=np.bool_)
    for yy,xx in zip(*np.where(white)):
        if seen[yy,xx]:continue
        todo=deque([(yy,xx)])
        seen[yy,xx]=True
        group=[]
        open_edge=False
        while todo:
            y,x=todo.popleft();group.append((y,x))
            if y in (0,h-1) or x in (0,w-1):open_edge=True
            for a,b in ((y-1,x),(y+1,x),(y,x-1),(y,x+1)):
                if 0<=a<h and 0<=b<w and white[a,b] and not seen[a,b]:
                    seen[a,b]=True
                    todo.append((a,b))
        if not open_edge and len(group)>=2:yield group


def audit(one,two,pitch):
    totals={}
    comp={}
    clearance=1.0
    with fitz.open(one) as a,fitz.open(two) as b:
        assert len(a)==len(b)
        for p0,p1 in zip(a,b):
            old=vector(p0,pitch);new=vector(p1,pitch)
            if old is None:
                assert new is None and decoded(p0)==decoded(p1)
                continue
            nor0,base,x0,y0,cell,cols,rows=old
            nor1,next0,x1,y1,c1,cols1,rows1=new
            assert nor0==nor1 and (x0,y0,cell,cols,rows)==(x1,y1,c1,cols1,rows1)
            assert base.keys()==next0.keys() and p0.get_text()==p1.get_text(),'entire searchable text exact'
            altered={}
            for pt,x in base.items():
                y=next0[pt]
                assert x[:4]==y[:4] and x[4]==0
                n=len(y[0]);bucket=totals.setdefault(str(n),dict(unchanged=0,changed=0))
                if y[4]:
                    assert y[4]==.170
                    # Audit independently per encoded glyph bounding rectangle
                    # rather than using the conservative production shorthand.
                    k,l=pt;cx=x0+(k+.5)*cell;cy=y0+(l+.5)*cell
                    label,tx,ty,em,stroke=y
                    far=max(math.hypot(g-cx,h-cy) for g in (tx,tx+len(label)*.556*em)
                            for h in (ty-.730*em,ty+.025*em))
                    clean=(cell*.42-.58/2-far-stroke/2)/MM
                    assert clean>=.10-1e-6,(one.name,pt,label,clean)
                    clearance=min(clearance,clean);altered[pt]=y
                    bucket['changed']+=1
                else:
                    bucket['unchanged']+=1
            for dpi in (300,600):
                for eng in ('mupdf','poppler'):
                    scale=dpi/72
                    i0=raster(p0,str(one),dpi,eng);i1=raster(p1,str(two),dpi,eng)
                    assert i0.shape==i1.shape
                    yy,xx=np.nonzero(i0!=i1)
                    gx=(xx+.5)/scale-x0;gy=(yy+.5)/scale-y0
                    assert (gx>=0).all() and (gx<cols*cell).all() and (gy>=0).all() and (gy<rows*cell).all()
                    assert all((i,j) in altered for i,j in set(zip((gx//cell).astype(int),(gy//cell).astype(int)))),one.name
                    radius=np.hypot(gx%cell-cell*.5,gy%cell-cell*.5)
                    assert not len(radius) or radius.max()<=cell*.42+.80/scale,(one.name,eng,dpi)
                    k=f'{eng}-{dpi}'
                    c=comp.setdefault(k,dict(changedRasterPixels=0,byDigits={},counterSeen=0,counterLost=0,emptied=0))
                    c['changedRasterPixels']+=len(radius)
                    for (i,j),(key,x,y,font,_) in altered.items():
                        cx=(x0+(i+.5)*cell)*scale;cy=(y0+(j+.5)*cell)*scale
                        rad=cell*.42*scale
                        u=slice(math.floor(cx-rad),math.ceil(cx+rad));v=slice(math.floor(cy-rad),math.ceil(cy+rad))
                        before=int((i0[v,u]<48).sum());after=int((i1[v,u]<48).sum())
                        c['byDigits'].setdefault(str(len(key)),[]).append((before,after))
                        if before>0 and after==0:c['emptied']+=1
                        if dpi in (300,600):
                            for q,ch in enumerate(key):
                                if ch not in '0689':continue
                                start=x+q*.556*font
                                xs=slice(math.floor(start*scale)-1,math.ceil((start+.556*font)*scale)+1)
                                ys=slice(math.floor((y-.730*font)*scale)-1,math.ceil((y+.025*font)*scale)+1)
                                patch=i1[ys,xs]
                                for members in counter_pixels(i0[ys,xs]):
                                    c['counterSeen']+=1
                                    if not any(patch[g,h]>=200 for g,h in members):c['counterLost']+=1
    for item in comp.values():
        def summary(data):
            before=statistics.median(x for x,_ in data);after=statistics.median(y for _,y in data)
            return dict(cells=len(data),medianBefore=before,medianAfter=after,relative=(after-before)/max(1,before))
        item['byDigits']={k:summary(x) for k,x in item['byDigits'].items()}
    return dict(file=one.name,pitch=pitch,minimumRingClearanceMm=clearance,analytic=totals,rendering=comp)


def main():
    baseline,candidate,output=map(Path,sys.argv[1:])
    one={p.name for p in baseline.glob('*.pdf')};two={p.name for p in candidate.glob('*.pdf')}
    assert one==two and len(one)==28
    reports=[];same=[]
    for name in sorted(one):
        a,b=baseline/name,candidate/name
        label=name.removesuffix('.pdf').rsplit('-',1)[-1]
        if 'mono' not in name or label in ('fit','2','2.5','3.01','5','6'):
            assert a.read_bytes()==b.read_bytes()
            same.append(name);continue
        f=audit(a,b,float(label));reports.append(f)
        print(f'{name}: {f["analytic"]}',flush=True)
    wanted=[r for r in reports if r['pitch']==2.6 and not r['file'].startswith('synthetic')]
    assert len(wanted)==4
    gates=[]
    for r in wanted:
        for eng,row in r['rendering'].items():
            q=row['byDigits'].get('2',{})
            gates.append(dict(file=r['file'],engine=eng,gain=q.get('relative'),passGain=q.get('relative',0)>=.10))
    hard=all(not (a['counterLost'] or a['emptied']) for r in reports for a in r['rendering'].values())
    summary=dict(gates=gates,allCountersAndGlyphsKept=hard,passOptical=hard and all(g['passGain'] for g in gates))
    output.write_text(json.dumps(dict(report=reports,unchanged=same,summary=summary),indent=2)+'\n')
    print(json.dumps(summary),flush=True)


if __name__=='__main__':
    main()
