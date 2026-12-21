/* A local, editable chart, not a project dump. Only physical colors, pegs,
   and optional confirmed rows travel; neither photo, inventory nor IDs do. */
import * as BRANDS from './brands.js';
import {Cloud} from './cloud.js';
import {assemblyBoards,countRows,validDone} from './assembly-progress.js';
import {fitsChart,CHART_LIMITS} from './board-plan.js';

const FORMAT='beadify-chart',VERSION=1;
export const PORTABLE_MAX_BYTES=1048576;
const MODES=['perfect','medium','basic'];
const HEX=/^#[0-9a-f]{6}$/i;
const BRAND=/^[a-z][a-z0-9_-]{0,23}$/;
const CODE=/^[a-z0-9][a-z0-9 /_.-]{0,29}$/i;
const ownBrand=id=>BRAND.test(id)&&Object.hasOwn(BRANDS.BYID,id)&&id!=='mix';
const fail=reason=>{throw new Error(reason)};
const identity=(p,id)=>[p.brand||id,p.code,p.hex.toLowerCase()];
const key=values=>values.join('\u0000');

function resolveToken({brand,tier,nospec}){
  if(typeof brand!=='string'||brand.length>127||typeof nospec!=='boolean'||!Number.isInteger(tier))fail('图纸的品牌或色板无效');
  if(brand.startsWith('mix:')){
    const ids=brand.slice(4).split('+');
    if(ids.length>6||new Set(ids).size!==ids.length||
      ids.some(id=>!ownBrand(id)||BRANDS.BYID[id].compat))fail('图纸的混拼品牌无效');
  }else if(!ownBrand(brand))fail('图纸使用了这个版本未识别的品牌');
  const b=BRANDS.byId(brand);
  if(!b.tiers(nospec).includes(tier))fail('图纸的色板版本不兼容');
  return b.buildPalette(tier,nospec);
}

function progressFor(indices,w,h,progress,strict=false){
  if(progress==null)return null;
  const boards=assemblyBoards(indices,w,h),{board,row,done}=progress;
  if(!Number.isInteger(board)||!boards[board]||!Number.isInteger(row)||row<0||row>=boards[board].rows){
    if(strict)fail('图纸的拼搭位置无效');
    return null;
  }
  const masks=validDone(boards,done);
  if(strict&&(!Array.isArray(done)||done.length!==masks.length||masks.some((v,i)=>v!==done[i])))fail('图纸的拼搭记录无效');
  return {board,row,done:masks};
}

export function makePortableChart({indices,w,h,mode,token,palette,progress}){
  if(!fitsChart(w,h)||indices.length!==w*h)fail('此图纸尺寸超出文件范围（宽 '+CHART_LIMITS.w+' 格、高 '+CHART_LIMITS.h+' 格、总计 '+CHART_LIMITS.cells+' 格）');
  const used=new Set();
  for(const i of indices){
    if(i===-1)continue;
    if(!Number.isInteger(i)||i<0||!palette[i])fail('图纸含无效色号，未保存');
    used.add(i);
  }
  const colors=[...used].sort((a,b)=>a-b).map(i=>[i,...identity(palette[i],token.brand)]);
  const obj={format:FORMAT,v:VERSION,w,h,mode:MODES.includes(mode)?mode:'perfect',
    brand:token.brand,tier:token.tier,nospec:token.nospec,colors,data:Cloud.encode(indices)};
  const p=progressFor(indices,w,h,progress);
  if(p)obj.progress=p;
  // This also rejects inconsistent palette identity / relative legend order
  // before creating a file that the current build could not reopen.
  const raw=JSON.stringify(obj);
  if(raw.length>PORTABLE_MAX_BYTES)fail('此图纸文件过大，未保存');
  readPortableChart(raw);
  return raw;
}

export function readPortableChart(raw){
  if(typeof raw!=='string'||raw.length>PORTABLE_MAX_BYTES)fail('图纸文件不能超过 1 MB');
  let obj;
  try{obj=JSON.parse(raw)}catch(e){fail('不是完整的 Beadify 图纸文件')}
  if(!obj||obj.format!==FORMAT)fail('请选择 Beadify 保存的 .beadify 文件');
  if(obj.v!==VERSION)fail('这个版本暂时不能打开该图纸格式');
  const {w,h,mode,brand,tier,nospec,colors,data,progress}=obj;
  if(!fitsChart(w,h)||!MODES.includes(mode))fail('图纸尺寸或模式无效');
  if(typeof data!=='string'||data.length>Math.ceil(w*h*2/3)*4+3)fail('图纸格子数据无效');
  const token={brand,tier,nospec},palette=resolveToken(token);
  if(!Array.isArray(colors)||colors.length>palette.length)fail('图纸色号表无效');
  const lookup=new Map();
  palette.forEach((p,i)=>{
    const id=key(identity(p,brand));
    lookup.set(id,lookup.has(id)?-1:i);
  });
  const remap=new Map();let prevOld=-1,prevNew=-1;
  for(const entry of colors){
    if(!Array.isArray(entry)||entry.length!==4)fail('图纸色号表无效');
    const [from,member,code,hex]=entry;
    if(!Number.isInteger(from)||from<=prevOld||from>65534||typeof member!=='string'||!ownBrand(member)||
      typeof code!=='string'||!CODE.test(code)||typeof hex!=='string'||!HEX.test(hex))fail('图纸色号表无效');
    const to=lookup.get(key([member,code,hex.toLowerCase()]));
    if(to==null||to<=prevNew)fail('色卡版本不匹配，未替换任何颜色或图例编号');
    remap.set(from,to);prevOld=from;prevNew=to;
  }
  let indices;
  try{indices=Cloud.decode(data,w*h)}catch(e){fail('图纸格子数据不完整')}
  const used=new Set();let beads=0;
  for(let i=0;i<indices.length;i++){
    const old=indices[i];
    if(old===-1)continue;
    if(!remap.has(old))fail('图纸有未登记的色号');
    used.add(old);indices[i]=remap.get(old);beads++;
  }
  if(used.size!==colors.length)fail('图纸色号表和格子不一致');
  const p=progressFor(indices,w,h,progress,true);
  return {w,h,mode,token,palette,indices,beads,colors:used.size,progress:p,
    rowsDone:p?.done.reduce((n,m)=>n+countRows(m),0)||0};
}
