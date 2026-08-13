'use strict';
const fs=require('fs');
const dir='public/js/';
const names=['esc','_cropRotate','asmPrevBoard','asmNextBoard','stockProfilesLoad','stockProfilesSave','asmSave','asmLoadAll','asmSaveAll'];
const files=['app.js','app-cloud.js','app-stock.js','app-shopping.js','app-assembly.js','app-editor.js','app-export.js'];
for(const n of names){
  const found=[];
  for(const f of files){
    const t=fs.readFileSync(dir+f,'utf8');
    const re=new RegExp('^\\s{4}(?:async\\s+)?'+n+'\\s*\\(','m');
    if(re.test(t))found.push(f);
  }
  console.log(n+': '+(found.join(',')||'MISSING'));
}