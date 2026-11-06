#!/usr/bin/env node
'use strict';
/* Beadify · 严格色号对照表生成器 (strict cross-brand code crosswalk)
   派生 brands.js 内嵌的 MANMAN_UID / COCO_UID（漫漫/COCO 色号 → MARD-291 规范色号 uid）。

   数据链（全部公开来源，可在无网络环境复算）：
   1. abearxiong/get-colors-from-beans · get-colors.json —— 单源多品牌色卡数据集。
      同一 hex 在该数据集内即为同一颗源色样（品牌各自重新编号），因此
      「漫漫/COCO 色 hex == Mard-291 色 hex」给出严格的色号对应。
      下载：https://git.xiongxiao.me/abearxiong/get-colors-from-beans/raw/branch/main/get-colors.json
   2. 本仓库 brands.js 的 GROUPS（来自 HansBug/pindou-color-data 校正版色卡，
      与源数据集逐 hex 一致，仅修正过 5 个漫漫误标色号）。
   3. 优肯 M 系（MA1↔A1 … MM15↔M15）是官方合并色卡的固定前缀规则
      （artkal-c197-m221-418-official），无需生成数据 —— 在 brands.js 内按规则推导。

   歧义处理（宁缺毋滥，缺号回落近似对照）：
   - 品牌内重复 hex（漫漫 S8/S9、COCO 内部 2 对）→ 不入表；
   - Mard-291 内重复 hex（实测 0 个）→ 不入表；
   - 无同 hex 对应（漫漫 9 色 / COCO 核心体系）→ 不入表。

   Usage:
     node tools/gen-xref.js --src=/path/to/get-colors.json   # 打印生成的 JS 数据块
     node tools/gen-xref.js --check --src=…                  # 校验 brands.js 内嵌表与派生结果一致
   （--src 缺省时尝试 ./get-colors.json）*/
const fs = require('node:fs');
const path = require('node:path');

const args = Object.fromEntries(process.argv.slice(2).filter(a => a.startsWith('--')).map(a => {
  const i = a.indexOf('='); return [i > 0 ? a.slice(2, i) : a.slice(2), i > 0 ? a.slice(i + 1) : true];
}));
const CHECK = !!args.check;
const SRC = args.src || path.join(__dirname, 'get-colors.json');

if (!fs.existsSync(SRC)) {
  console.error(`gen-xref: missing source dataset ${SRC}\n  download get-colors.json from\n  https://git.xiongxiao.me/abearxiong/get-colors-from-beans/raw/branch/main/get-colors.json\n  and pass --src=<path>`);
  process.exit(1);
}

const raw = (() => {
  try {
    return JSON.parse(fs.readFileSync(SRC, 'utf8'));
  } catch (e) {
    console.error(`gen-xref: 数据集格式不符（${e.message}）——见文件头部下载说明（${SRC}）`);
    process.exit(1);
  }
})();
if (!raw || !Array.isArray(raw['Mard-291'])) {
  console.error('gen-xref: 数据集格式不符——顶层缺少 "Mard-291" 数组（上游 schema 变更？），见文件头部下载说明');
  process.exit(1);
}
const B = require('../public/js/brands.js');

// Mard-291 hex -> [codes]; drop any hex carried by more than one code
const h291 = new Map();
for (const c of raw['Mard-291']) {
  if (!c || typeof c.color !== 'string' || typeof c['color-name'] !== 'string') {
    console.error(`gen-xref: 数据集格式不符——"Mard-291" 条目缺 color / color-name 字段：${JSON.stringify(c).slice(0, 120)}`);
    process.exit(1);
  }
  // 上游数据直接内插进生成 JS 的单引号串：一个被污染的 color-name（引号/
  // 反斜杠/任意字符）就是 brands.js 代码注入。白名单（含 toUpperCase 后）
  // 之外一律退出，绝不带病生成；hex 同理做形状校验（它参与匹配键）
  const name = c['color-name'].toUpperCase();
  if (!/^[A-Z0-9-]+$/.test(name)) {
    console.error(`gen-xref: 数据集 "color-name" 超出白名单 [A-Z0-9-]：${JSON.stringify(c['color-name'])}`);
    process.exit(1);
  }
  if (!/^[0-9A-F]{6}$/.test(c.color)) {
    console.error(`gen-xref: 数据集 "color" 非 6 位十六进制：${JSON.stringify(c.color)}`);
    process.exit(1);
  }
  const h = c.color.toUpperCase();
  if (!h291.has(h)) h291.set(h, []);
  h291.get(h).push(name);
}
for (const [h, l] of h291) if (l.length > 1) h291.delete(h);

const appCodes = id => new Map(B.byId(id).FULL.map(e => [e.code.toUpperCase(), e.hex.toUpperCase()]));

function derive(id) {
  const codes = appCodes(id);
  const byHex = new Map(); // brand-internal duplicate detection
  for (const [c, h] of codes) { if (!byHex.has(h)) byHex.set(h, []); byHex.get(h).push(c); }
  const out = {};
  for (const [c, h] of codes) {
    if (byHex.get(h).length > 1) continue;
    const t = h291.get(h);
    if (t) out[c] = t[0];
  }
  return out;
}

const mm = derive('manman'), cc = derive('coco');
// 固定 'en' + numeric：默认 locale 影响比较结果，跨机器生成的键序会漂出无意义 diff
const fmt = o => '{' + Object.keys(o).sort((a, b) => a.replace(/\d+/g, ' $&').localeCompare(b.replace(/\d+/g, ' $&'), 'en', { numeric: true })).map(k => `${k}:'${o[k]}'`).join(',') + '}';

if (CHECK) {
  // compare derived tables against the uid tags embedded in brands.js entries
  let bad = 0;
  for (const [id, table] of [['manman', mm], ['coco', cc]]) {
    for (const e of B.byId(id).FULL) {
      const want = table[e.code.toUpperCase()] || null;
      if ((e.uid || null) !== want) { console.error(`gen-xref: ${id} ${e.code} embedded uid=${e.uid} != derived ${want}`); bad++; }
    }
  }
  if (bad) process.exit(1);
  console.log(`gen-xref: ok — manman ${Object.keys(mm).length}, coco ${Object.keys(cc).length} strict pairs match brands.js`);
} else {
  console.log(`  const MANMAN_UID=${fmt(mm)};`);
  console.log(`  const COCO_UID=${fmt(cc)};`);
  console.error(`manman: ${Object.keys(mm).length} strict pairs · coco: ${Object.keys(cc).length} strict pairs`);
}
