'use strict';
/* Verify the module split: every method defined in the original app.js must
   exist in exactly one generated file, and every this.<method>( call must
   resolve to a defined method. */
const fs = require('fs');
const path = require('path');

if (!process.argv[2]) {
  console.error('usage: node tools/verify-split.js <original-app.js>');
  process.exit(2);
}
const original = fs.readFileSync(process.argv[2], 'utf8');
const dir = path.join(__dirname, '..', 'public', 'js');
const files = ['app.js', 'app-cloud.js', 'app-stock.js', 'app-shopping.js', 'app-assembly.js', 'app-editor.js', 'app-export.js'];

const METHOD = /^\s{4}(?:async\s+)?([A-Za-z_$][\w$]*)\s*\([^)]*\)\s*\{.*$/gm;
const SINGLE = /^\s{4}(?:async\s+)?([A-Za-z_$][\w$]*)\s*\([^)]*\)\s*\{[^}]*\},.*$/gm;

function methodsOf(text) {
  const set = new Set();
  for (const m of text.matchAll(METHOD)) set.add(m[1]);
  for (const m of text.matchAll(SINGLE)) set.add(m[1]);
  return set;
}

const orig = methodsOf(original);
const perFile = {};
const all = new Set();
for (const f of files) {
  const s = methodsOf(fs.readFileSync(path.join(dir, f), 'utf8'));
  perFile[f] = s;
  for (const m of s) all.add(m);
}

const missing = [...orig].filter(m => !all.has(m));
const extra = [...all].filter(m => !orig.has(m));

// methods that may exist in more than one file (binders share the App object)
const dupes = {};
for (const f of files) for (const m of perFile[f]) dupes[m] = (dupes[m] || 0) + 1;
const multi = Object.entries(dupes).filter(([m, n]) => n > 1).map(([m, n]) => `${m}(${n})`);

// this.<name>( call resolution (ignore property access)
const PROP = new Set(['el', 'renderer', 'worker', 'state', 'state2', 'stockData', 'undoStack', 'redoStack',
  'asm', 'asmBoards', 'pinnedColor', '_countsCache', '_shopBrand', '_compareTab', '_compareBrand', '_compareFilter',
  '_cropSquare', '_cropRect', 'jobId', '_pendingJob', '_genTimer', '_tt', '_saved', '_shopBrand', 'pal', 'brand']);
const CALL = /this\.([A-Za-z_$][\w$]*)\s*\(/g;
const refs = new Set();
let m;
while ((m = CALL.exec(original))) if (!PROP.has(m[1])) refs.add(m[1]);
const unresolved = [...refs].filter(r => !all.has(r));

console.log('original methods:', orig.size);
console.log('generated methods:', all.size);
console.log('missing in generated:', missing.length ? missing : 'none');
console.log('extra in generated (not in original):', extra.length ? extra : 'none');
console.log('methods defined in >1 file:', multi.length ? multi : 'none');
console.log('this.* calls unresolved:', unresolved.length ? unresolved : 'none');
console.log(perFile);

// missing/unresolved methods are hard failures (a split that drops code must
// fail CI, not print a report). Extra methods are allowed: the split modules
// may legitimately add new ones (e.g. gallery pagination helpers).
const failed = missing.length > 0 || unresolved.length > 0;
if (failed) {
  console.error('VERIFY FAILED: ' + missing.length + ' missing, ' + unresolved.length + ' unresolved');
  process.exit(1);
}
