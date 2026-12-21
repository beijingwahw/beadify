'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {createHash}=require('node:crypto'),{performance}=require('node:perf_hooks');
const {gridToneTargets,toneCapacity}=require('./tone-capacity-proof.js');
const {certify,chooseMaterialReserve}=require('./capacity-aware-palette-core.js');
const {loadPhoto}=require('./bench-craft.js'),{referenceOf,measure}=require('./photo-bench-metrics.js');
const {physicalSingles}=require('./pair-contrast.js');
const {process:convert,pickSubset}=require('../public/js/pipeline.js');
const {buildPaletteCtx,createMatcher,deltaE2000,rgbToLab}=require('../public/js/colormath.js');
const {effectiveCtx,params}=require('../public/js/physical.js');
const {largestGridWithinBoards}=require('../public/js/board-plan.js');
const {byId}=require('../public/js/brands.js');
const {resampleLinear}=require('../public/js/resample.js');
const [folder,out,list='workshop-photos.json']=process.argv.slice(2);
assert.ok(folder&&out,'usage: node tools/bench-tone-capacity-proof.js PHOTO_DIR OUT_DIR [PHOTOS.json]');
const photoList=JSON.parse(fs.readFileSync(path.join(__dirname,list))),thresholds=[8,12,18];
const pal=buildPaletteCtx(byId('mard').buildPalette(96,true)),eff=effectiveCtx(pal,params({})),select=createMatcher(eff.LAB,eff.C);
const P=pal.RGB.length,cases=[],q=(v)=>+v.toFixed(6);
const rollup=Object.fromEntries(['original','top','ranked'].map(k=>[k,{quantityPass:0,tonePass:0,substantialBottleneck:0,contentionCases:0}]));
const evidence=[];
function generate(opt,stock,colors){
  const g=convert({...opt,stock},colors),counts=new Uint32Array(P),within=[0,0,0],allowed=new Set(colors);
  for(let i=0;i<g.result.length;i++){
    const c=g.result[i],s=i*4;
    assert.ok(allowed.has(c));counts[c]++;
    const d=deltaE2000(...rgbToLab(opt.src[s],opt.src[s+1],opt.src[s+2]),eff.LAB[3*c],eff.LAB[3*c+1],eff.LAB[3*c+2]);
    thresholds.forEach((t,j)=>{if(d<=t)within[j]++});
  }
  const missing=counts.reduce((n,m,i)=>n+Math.max(0,m-stock[i]),0);
  assert.equal(missing,g.out);
  return {g:g.result,within,missing};
}
for(const f of photoList){
  const file=f.repoFile?path.join(__dirname,'..',f.repoFile):path.join(folder,f.file);
  assert.equal(createHash('sha256').update(fs.readFileSync(file)).digest('hex'),f.sha256);
  const a=loadPhoto(f.id,file);
  for(const boardCap of [1,4])for(const k of [8,12]){
    const {gridW:w,gridH:h,boards}=largestGridWithinBoards(a.w,a.h,boardCap,12,128),src=resampleLinear(a.rgba,a.w,a.h,w,h),needed=w*h;
    const ref=referenceOf(src,w,h),score=g=>({...measure(ref,g,eff,k),...physicalSingles(g,w,h)});
    const opt={src,gridW:w,gridH:h,maxColors:k,pal,phys:true,metric:'hellwig',crown:true,adaptive:true,mode:'perfect',dither:'fs',lutKey:'physical-capacity-reserve:mard-96'};
    const unrestricted=Array.from(pickSubset(src,w,h,k,eff.LAB,select)),nominal=convert(opt,unrestricted),uses=new Uint32Array(P);
    for(const v of nominal.result){assert.ok(v>=0&&v<P);uses[v]++}
    const set=new Set(unrestricted),stock=Array.from(uses,v=>v?Math.max(1,Math.floor(v*.2)):0);
    let seed=907+boardCap*997+k*137+f.id.split('').reduce((n,c)=>n+c.charCodeAt(0),0);
    const order=Array.from(stock.keys()).filter(i=>!set.has(i)).map(i=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return {i,seed}});
    order.sort((a,b)=>a.seed-b.seed||a.i-b.i);
    for(const {i} of order.slice(0,k))stock[i]=Math.ceil(needed*1.10/k);
    const original=Array.from(pickSubset(src,w,h,k,eff.LAB,select,i=>stock[i]>0)),reserve=chooseMaterialReserve(src,eff.LAB,stock,k,original);
    assert.ok(['reserve-feasible','already-feasible'].includes(reserve.reason));
    const choice={original,top:reserve.initial??certify(needed,stock,k,original).reserve,ranked:reserve.colors??original};
    const start=performance.now(),samples=gridToneTargets(src,eff.LAB);
    const precomputeMs=q(performance.now()-start);
    const row={photo:f.id,cap:boardCap,k,w,h,boards,needed,precomputeMs,stock,choice,variants:{}};
    for(const [kind,colors] of Object.entries(choice)){
      assert.ok(colors.length<=k);
      const actual=generate(opt,stock,colors);
      let latest=0;
      const values=thresholds.map((t,j)=>{
        const before=performance.now(),x=toneCapacity(samples,colors,stock,t),ms=q(performance.now()-before);
        const wi=x.witness,groups=x.groups,sup=[...new Set(wi.groups.flatMap(i=>groups[i].colors))].sort((a,b)=>a-b);
        assert.deepEqual(wi.colors,sup);
        assert.equal(wi.demand,wi.groups.reduce((n,i)=>n+groups[i].count,0));
        assert.equal(wi.stock,sup.reduce((n,i)=>n+stock[colors[i]],0));
        assert.equal(wi.demand-wi.stock,x.missing);assert.equal(x.needed,needed);
        assert.ok(x.used.every((n,i)=>n<=stock[colors[i]]));assert.equal(x.used.reduce((m,n)=>m+n,0),x.covered);
        assert.ok(x.missing>=x.quantity&&x.missing>=x.direct&&x.covered>=latest);
        if(!actual.missing)assert.ok(x.covered>=actual.within[j]);
        latest=x.covered;
        return {t,ms,groupCount:groups.length,covered:x.covered,missing:x.missing,direct:x.direct,quantity:x.quantity,
          contention:x.contention,actualPixelClose:actual.within[j],demand:wi.demand,supply:wi.stock,colors:sup.map(i=>pal.codes?.[colors[i]]??colors[i])};
      });
      const m=values[1],r=rollup[kind];
      if(!m.quantity)r.quantityPass++;
      if(!m.missing)r.tonePass++;
      if(!m.quantity&&m.missing/needed>.05)r.substantialBottleneck++;
      if(m.contention>0)r.contentionCases++;
      row.variants[kind]={thresholds:values,actualShort:actual.missing,metrics:score(actual.g)};
    }
    const ro=['original','top','ranked'].map(n=>row.variants[n].thresholds[1]);
    if(ro[2].quantity===0&&ro[2].missing/needed>.05)evidence.push({photo:f.id,boardCap,k,missingFraction:q(ro[2].missing/needed),solelyCompetition:ro[2].contention});
    console.log([f.id,w+'x'+h,k,...ro.map(t=>`${t.quantity}/${t.direct}/${t.missing}`)].join('\t'));cases.push(row);
  }
}
fs.mkdirSync(out,{recursive:true});
const result={fixtures:photoList.map(({id,sha256})=>({id,sha256})),thresholds,rollup,evidence,cases};
fs.writeFileSync(path.join(out,'tone-capacity-'+list),JSON.stringify(result,null,2)+'\n');console.log(JSON.stringify(rollup));
