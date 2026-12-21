'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),{createHash}=require('node:crypto');
const {rotate,canonical,centreSquare,synthetic}=require('./quarter-turn-chart.js');
const {loadPhoto}=require('./bench-craft.js');
const {prepare,pal,eff}=require('./bench-board-motif-reconstruction.js');
const {measure}=require('./photo-bench-metrics.js');
const {physicalSingles}=require('./pair-contrast.js');
const {stockForUnchangedMaterials}=require('../public/js/guarded-beads-proof.js');
const {process:convert}=require('../public/js/pipeline.js');
const scenes=require('./symmetric-assembly-photos.json');
const hash=b=>createHash('sha256').update(b).digest('hex');
const q=x=>+x.toFixed(6),rng=x=>Math.max(...x)-Math.min(...x),mean=x=>x.reduce((a,b)=>a+b,0)/x.length;
const differences=(a,b)=>a.reduce((v,x,i)=>v+Number(x!==b[i]),0);
function assess(values,choose,ties){
  const cases=values.map(v=>v.metrics),a=cases[0],b=cases[choose],far=cases.map(s=>s.farDE);
  const bounds={nearDE:.12,farDE:.15,edgeF1:.025,singles:Math.max(3,.07*a.physicalSingles)};
  const losses={near:q(b.nearDE-a.nearDE),far:q(b.farDE-a.farDE),edges:q(a.edgeF1-b.edgeF1),isolated:b.physicalSingles-a.physicalSingles};
  const span={near:q(rng(cases.map(v=>v.nearDE))),far:q(rng(far)),edges:q(rng(cases.map(v=>v.edgeF1))),
    singletons:rng(cases.map(v=>v.physicalSingles))};
  const worstGain=q(Math.max(...far)-b.farDE),averageGain=q(mean(far)-b.farDE);
  const severe=losses.near>.30||losses.far>.30||losses.edges>.04;
  const safe=losses.near<=bounds.nearDE&&losses.far<=bounds.farDE&&losses.edges<=bounds.edgeF1&&losses.isolated<=bounds.singles;
  return {span,meaningful:span.far>=.20||span.edges>=.035,losses,bounds,worstGain,averageGain,severe,safe,
    qualify:ties===1&&safe&&worstGain>=.15&&averageGain>=-.02};
}
function main(){
  const controls=synthetic(),[dir,out]=process.argv.slice(2);
  if(!dir&&!out){console.log(JSON.stringify(controls));return;}
  assert.ok(dir&&out,'usage: node tools/bench-quarter-turn-chart.js FIXTURES OUTPUT');
  const rows=[];
  for(const s of scenes){
    const file=path.join(dir,s.file);
    assert.equal(hash(fs.readFileSync(file)),s.sha256,s.id);
    const photo=centreSquare(loadPhoto(s.id,file));
    for(const n of [29,58])for(const cap of [12,24]){
      const {before,ref,src,materials,stock}=prepare(photo,n,n,cap);
      const opt={gridW:n,gridH:n,pal,phys:true,maxColors:cap,mode:'perfect',metric:'hellwig',crown:true,adaptive:true,
        dither:'fs',clean:false,lutKey:'physical-motifs:mard-96'};
      const solve=src=>{
        const input=src.slice(),limits=Array.from(stock);
        const output=convert({...opt,src:input,stock:limits},materials).result;
        assert.deepEqual(input,src,'the solver did not modify the frozen sampled photo');
        assert.deepEqual(limits,Array.from(stock),'the solver did not consume the shared inventory guard');
        return output;
      };
      const stable=canonical(src,n),unrotate=[],arms=[];
      for(let k=0;k<4;k++){
        const input=rotate(src,n,k,4),actualCanon=canonical(input,n);
        assert.deepEqual(actualCanon.best,stable.best);
        const output=solve(input),grid=rotate(output,n,-k);
        if(k===0)assert.deepEqual(grid,before,'same zero direction stock-limited baseline');
        assert.ok(grid.every(v=>v>=0&&materials.includes(v)));
        assert.ok(stockForUnchangedMaterials(grid,stock,pal.LAB.length/3));
        unrotate.push(grid);
        const metrics={...measure(ref,grid,eff,cap),...physicalSingles(grid,n,n)};
        arms.push({turn:k,metrics,changed:differences(grid,unrotate[0])});
      }
      if(stable.ties===1){
        const canonicalOutput=solve(stable.best);
        assert.deepEqual(rotate(canonicalOutput,n,-stable.turn),unrotate[stable.turn],'one solve reproduces the selected physical variant');
        for(let k=0;k<4;k++){
          const common=canonical(rotate(src,n,k,4),n);
          assert.deepEqual(rotate(rotate(canonicalOutput,n,-common.turn),n,-k),unrotate[stable.turn],'all exact output rotations are consistent');
        }
      }
      const evaluation=assess(arms,stable.ties===1?stable.turn:0,stable.ties);
      rows.push({id:s.id,n,boards:(n/29)**2,cap,materials,stock:Array.from(stock),canonical:stable.ties===1?stable.turn:null,
        ties:stable.ties,arms,evaluation});
      console.log([s.id,n,cap,stable.turn,evaluation.span.far,evaluation.span.edges,+evaluation.meaningful,+evaluation.qualify,+evaluation.severe].join('\t'));
    }
  }
  const winners=rows.filter(r=>r.evaluation.qualify),affected=rows.filter(r=>r.evaluation.meaningful),severe=rows.filter(r=>r.evaluation.severe);
  const distinct=a=>[...new Set(a.map(r=>r.id))];
  const summary={settings:rows.length,sensitive:affected.length,sensitivePhotos:distinct(affected),qualified:winners.length,
    qualifiedPhotos:distinct(winners),severe:severe.length};
  summary.investigate=summary.qualified>=4&&summary.qualifiedPhotos.length>=3&&!summary.severe;
  fs.mkdirSync(out,{recursive:true});
  fs.writeFileSync(path.join(out,'quarter-turn-chart.json'),JSON.stringify({controls,summary,scenes:scenes.map(({id,sha256})=>({id,sha256})),rows},null,2)+'\n');
  console.log(JSON.stringify(summary));
}
if(require.main===module)main();
