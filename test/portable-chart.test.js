const assert=require('node:assert/strict');

(async()=>{
const BRANDS=await import('../public/js/brands.js');
const {Cloud}=await import('../public/js/cloud.js');
const {makePortableChart,readPortableChart,PORTABLE_MAX_BYTES}=await import('../public/js/portable-chart.js');

const brand='mix:mard+manman+youken+coco';
const b=BRANDS.byId(brand),tier=b.tiers(false).at(-1),nospec=false;
const token={brand,tier,nospec},palette=b.buildPalette(tier,nospec);
const indices=new Int32Array(31*30).fill(-1);
indices[0]=5;indices[29]=253;indices[31]=275;indices[929]=390;
const progress={board:3,row:0,done:[2,0,0,1]};
const raw=makePortableChart({indices,w:31,h:30,mode:'perfect',token,palette,progress});
const obj=JSON.parse(raw),p=readPortableChart(raw);
assert.deepEqual(Object.keys(obj).sort(),['brand','colors','data','format','h','mode','nospec','progress','tier','v','w']);
assert.deepEqual(p.indices,indices);assert.deepEqual(p.token,token);assert.deepEqual(p.progress,progress);
assert.equal(p.colors,4);assert.equal(p.rowsDone,2);assert.equal(p.beads,4);
assert.ok(obj.data.startsWith('v2:'));assert.ok(obj.colors.some(a=>a[1]!=='mard'));
assert.ok(raw.length<3500);
function alter(fn,why){const clone=JSON.parse(raw);fn(clone);assert.throws(()=>readPortableChart(JSON.stringify(clone)),why)}
alter(o=>{o.v=2},/版本/);
alter(o=>{o.brand='constructor'},/品牌/);
alter(o=>{o.brand='mix:mard+constructor'},/品牌/);
alter(o=>{o.tier=1},/色板版本/);
alter(o=>{o.w=100000},/尺寸/);
alter(o=>{o.colors[0][3]='#123456'},/色卡版本/);
alter(o=>{[o.colors[0],o.colors[1]]=[o.colors[1],o.colors[0]]},/色号表/);
alter(o=>{o.colors[1][0]=o.colors[0][0]},/色号表/);
alter(o=>{o.colors.pop()},/未登记/);
alter(o=>{o.data=Cloud.encode(new Int32Array([0]))},/不完整/);
alter(o=>{o.progress.done[1]=4},/记录无效/);
alter(o=>{o.progress.row=29},/位置无效/);
assert.throws(()=>readPortableChart(' '.repeat(PORTABLE_MAX_BYTES+1)),/1 MB/);
assert.throws(()=>readPortableChart('{"format":'),/完整/);
assert.throws(()=>readPortableChart('{"kitten":1}'),/Beadify/);

// A default single-bank color carries its member explicitly, and no v2 data
// is forced on an eight-bit chart. Remapping allows unused holes but cannot
// silently change the relative order of labeled colors.
const single={brand:'mard',tier:96,nospec:true};
const sp=BRANDS.byId('mard').buildPalette(96,true);
const s=JSON.parse(makePortableChart({indices:Int32Array.from([-1,2,8]),w:3,h:1,mode:'basic',token:single,palette:sp}));
const [r0,r1]=s.colors;s.colors=[[12,...r0.slice(1)],[16,...r1.slice(1)]];
s.data=Cloud.encode(Int32Array.from([-1,12,16]));
assert.deepEqual(readPortableChart(JSON.stringify(s)).indices,Int32Array.from([-1,2,8]));
s.colors=[[12,...r1.slice(1)],[16,...r0.slice(1)]];
assert.throws(()=>readPortableChart(JSON.stringify(s)),/图例/);
// Every supported individual brand and both one-/multi-member mixed kits
// round-trip the complete largest palette, not just indices in one photo.
for(const id of [...BRANDS.LIST.map(b=>b.id),'mix:mard',brand])for(const nospec of [false,true]){
  const b=BRANDS.byId(id),tier=b.tiers(nospec).at(-1),palette=b.buildPalette(tier,nospec);
  const indices=Int32Array.from({length:1600},(_,i)=>i<palette.length?i:-1);
  const archive=makePortableChart({indices,w:40,h:40,mode:'perfect',token:{brand:id,tier,nospec},palette});
  assert.deepEqual(readPortableChart(archive).indices,indices);
}
console.log('portable chart: exact mixed brand and >253 indices, transparent pegs, progress; small file; bounds and no implicit recolor');

})().catch(e=>{console.error(e);process.exitCode=1});
