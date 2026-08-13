'use strict';
/* Temporary build tool: split the monolith public/js/app.js into
   core (app.js) + feature modules (app-cloud/stock/shopping/assembly/editor/export.js).
   Line ranges below are 1-based, verified against the current file on disk. */
const fs = require('fs');
const path = require('path');
const SRC = path.join(__dirname, '..', 'public', 'js', 'app.js');
const OUTDIR = path.join(__dirname, '..', 'public', 'js');
const src = fs.readFileSync(SRC, 'utf8');
const L = src.split('\n');

const slice = (a, b) => L.slice(a - 1, b).join('\n'); // inclusive, 1-based

// absorb leading blank/comment lines into a block start
function block(a, b) {
  let s = a - 1;
  while (s > 0) {
    const t = L[s - 1];
    if (t.trim() === '' || /^\s*\/\//.test(t)) s--;
    else break;
  }
  return [s + 1, b];
}

// ---- module config: start line + stop-method name (exclusive) ----
const MODULES = {
  cloud: [[91, 'saveSettings'], [1436, 'computeDims']],
  stock: [[728, 'openShopping']],
  shopping: [[1006, 'openAssembly']],
  assembly: [[1085, 'loadFile']],
  editor: [[1322, 'clearImage'], [1683, 'pinColor'], [1736, 'exportPng']],
  export: [[1817, '__EOF__']]
};

// auto-detect the closing line of the method block starting at line `a`
function endOf(a) {
  for (let i = a; i <= L.length; i++) {
    const raw = L[i - 1];
    if (raw.startsWith('    ') && /},\s*$/.test(raw.trim())) return i;
  }
  throw new Error('cannot find end of block starting at line ' + a);
}

const METHOD_START = /^\s{4}(async\s+)?([A-Za-z_$][\w$]*)\s*\(/;

// swallow methods (+ preceding blanks/comments) from line a until the method
// named stop (exclusive), or the end of the App object
function scanModule(a, stop) {
  const blocks = [];
  let i = a;
  while (i <= L.length) {
    const raw = L[i - 1];
    if (/^\s{2}\};/.test(raw) || /^\s{2}document\.addEventListener/.test(raw)) break;
    const m = raw.match(METHOD_START);
    if (m && !/^\s{4}\/\//.test(raw)) {
      if (m[2] === stop) break;
      const e = endOf(i);
      blocks.push([i, e]);
      i = e + 1;
      continue;
    }
    blocks.push([i, i]); // blank or comment line
    i++;
  }
  return blocks;
}

// ---- bind() blocks: which original bind-body line ranges go to which binder ----
// original bind body: lines 294-471 (bind-body line n == file line 293+n)
const bindLine = n => 294 + (n - 1);
const BIND = {
  core: [[2, 31], [94, 116], [167, 176]],     // file 295-324, 387-409, 460-469 (294 is bind(){ itself)
  stock: [[32, 78]],                           // 325-371
  shopping: [[79, 84]],                        // 372-377
  export: [[85, 93], [117, 119]],              // 378-386, 410-412
  cloud: [[120, 131]],                         // 413-424
  editor: [[132, 152]],                        // 425-445
  assembly: [[154, 165]]                       // 447-458
};

const HEAD = (name, desc) =>
  `/* Beadify · ${name} (app-${name}.js) */\n'use strict';\n(function(){\n  const App=window.BeadifyApp;\n  Object.assign(App,{\n`;

const TAIL = '  });\n})();\n';

function bindBody(ranges) {
  return ranges.map(([a, b]) => slice(bindLine(a), bindLine(b))).join('\n');
}

function writeModule(name, desc, starts, bindRanges) {
  let body = HEAD(name, desc);
  starts.forEach(([a, stop]) => {
    scanModule(a, stop).forEach(([s, e]) => { body += slice(s, e) + '\n'; });
  });
  body += TAIL;
  if (bindRanges && bindRanges.length) {
    body = body.replace(TAIL, '  });\n  App.bind' + name[0].toUpperCase() + name.slice(1) + '=function(){\n'
      + bindBody(bindRanges) + '\n  };\n})();\n');
  }
  fs.writeFileSync(path.join(OUTDIR, 'app-' + name + '.js'), body, 'utf8');
  return body.split('\n').length;
}

const stats = {};
for (const name of Object.keys(MODULES)) {
  stats[name] = writeModule(name, name, MODULES[name], BIND[name]);
}

// ---- rebuild core app.js ----
const excluded = Object.values(MODULES).reduce((a, starts) => a.concat(starts), []);
const excl = [];
excluded.forEach(([a, stop]) => {
  scanModule(a, stop).forEach(([s, e]) => { for (let i = s; i <= e; i++) excl.push(i); });
});
const kept = [];
for (let i = 1; i <= 1956; i++) if (!excl.includes(i)) kept.push(i);

// core bind(): original core blocks + module binder calls
const newBind = '    bind(){\n'
  + BIND.core.map(([a, b]) => bindBody([[a, b]])).join('\n') + '\n'
  + '      // feature modules (mixed in from app-*.js)\n'
  + '      this.bindStock?.();\n      this.bindShopping?.();\n      this.bindExport?.();\n'
  + '      this.bindCloud?.();\n      this.bindEditor?.();\n      this.bindAssembly?.();\n'
  + '    },\n';

let core = '';
for (const k of kept) {
  if (k >= 294 && k <= 471) {
    if (!core.endsWith(newBind)) core += newBind;
    continue;
  }
  core += L[k - 1] + '\n';
}
// sanity: new bind must appear exactly once
if ((core.match(/bind\(\)\{/g) || []).length !== 1) throw new Error('core bind() reconstruction failed');
fs.writeFileSync(path.join(OUTDIR, 'app.js'), core, 'utf8');

console.log('module lines:', stats);
console.log('core lines:', core.split('\n').length);
console.log('core bind():', newBind.split('\n').length, 'lines');
