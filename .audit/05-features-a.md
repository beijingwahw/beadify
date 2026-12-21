# Beadify 前端审计报告 · 05-features-a

审计日期:2026-11-05 · 只读逐行审计,未修改任何项目文件、未运行测试/构建。

## 覆盖清单

| 文件 | 总行数 | 实际读取行范围 |
|---|---|---|
| public/js/app-stock.js | 435 | 1-435(完整) |
| public/js/app-cloud.js | 402 | 1-402(完整) |
| public/js/app-editor.js | 338 | 1-338(完整) |
| public/js/advisor.js | 133 | 1-133(完整) |
| public/js/cloud.js | 123 | 1-123(完整) |

辅助交叉验证(只读,用于取证,不在覆盖清单内):`public/js/shared.js`(1-44)、`public/js/app.js`(Esc/overlay 处理 575-619、pushPattern 1242-1266、getDevStats 1275-1304、esc 定义 657)、`public/js/brands.js`(byId 246-263、full 属性 148/229);另用 grep 验证全品牌色号均匹配 `[A-Za-z]{1,3}\d{1,4}`。

---

## P0(严重)

无。五个文件均未发现 XSS、数据破坏或主路径崩溃级缺陷。云端数据(p.name、p.thumb、p.created_at)渲染前均有 `esc()` + `data:image/` 前缀白名单(app-cloud.js:217-218、261-263);色号/系列名/十六进制值虽未逐个转义但来源为编译期静态品牌数据,不可注入。

---

## P1(重要缺陷)

### P1-1 · app-editor.js:209 — applySimplify 绕过视图旋转,旋转视图下底图与热图双重错位

`applySimplify()` 在合并近似色后直接把未旋转的网格塞给渲染器:

```js
this.renderer.setData(r,this.state.gridW,this.state.gridH);
```

而同文件的 `doReplace()`(274 行 `this.pushPattern(); // re-apply the view rotation to the swapped grid`)和 `_applySnapshot()`(256 行)都正确走 `pushPattern()`。app.js:1243-1248 中 `pushPattern()` 负责按 `_viewRot` 旋转(`BeadRenderer.rotateGrid(result,gridW,gridH,this._viewRot)`),且旋转功能真实存在(app.js:1229 旋转按钮循环 90°)。

后果:用户把视图旋转 90°/180°/270° 后点「一键合并」——底图瞬间变回未旋转方向;更糟的是 211 行 `this.updatePills()` 会触发 app.js:1262 `pushHeat()`,热图是按 `_viewRot` 旋转的 `_deviation`,叠加在未旋转底图上,画面完全错乱。数据本身(state.result)正确,但显示严重误导。

**修复**:`app-editor.js:209` 改为 `this.pushPattern();`。

### P1-2 · cloud.js:50-53 — AbortSignal.timeout 不可用时所有请求完全无超时,违背模块自身的 bounded-fetch 承诺

```js
const signal=o.signal
  ||(typeof AbortSignal!=='undefined'&&AbortSignal.timeout
    ?AbortSignal.timeout(o.timeoutMs||API_TIMEOUT_MS)
    :undefined);
```

47 行注释明确承诺「every call is bounded: a stalled network … must never leave the UI awaiting forever」,但当 `AbortSignal.timeout` 不存在(Safari < 16 等 2022 年前的浏览器)且调用方未传 `o.signal` 时,`signal=undefined`,fetch 无限等待。app-cloud.js 的 UI 依赖这个承诺:`doSave()` 的 `finally`(`this.el.saveConfirm.disabled=false`)只在 fetch 结算后执行——僵死网络 + 旧浏览器 = 保存按钮永久停在「保存中…」;且 app-cloud.js:87 专门处理的 `TimeoutError` 分支在此环境下永远不会触发。

**修复**:无原生 `AbortSignal.timeout` 时,用 `AbortController` + `setTimeout(abort, timeoutMs)` 手工兜底,保证 signal 恒非空。

### P1-3 · app-stock.js:428-433 — storage 事件触发整格重渲染,静默丢弃用户正在输入的未提交值

```js
window.addEventListener('storage',e=>{
  if(!e||e.key!=='beadify:stock:v1')return;
  this.loadStockData();
  this.updateStockHint();
  if(this.el.stockOverlay&&!this.el.stockOverlay.hidden)this.renderStockGrid();
});
```

库存编辑按「change 提交」约定(382-393 行,change 在 blur 时才触发),未 blur 的键入值只存在于 DOM。多标签场景:用户正在某数量输入框键入(尚未 blur),另一标签保存任意品牌的任意库存变更 → 本标签 `renderStockGrid()` 全量 `innerHTML` 重建(app-stock.js:165)→ 输入框销毁,正在输入的值与焦点静默丢失。`_stockDirtyBrands` 品牌级合并(14-28 行)保护的是已提交数据,保护不了这个 DOM 内的中间态。

**修复**:重渲染前记录 `document.activeElement` 的 `data-code`、当前值与光标位置,重建后回填并恢复焦点;或仅当 `document.activeElement` 不在 `stockGrid` 内时才重渲染,否则只刷新 `loadStockData()` + 组计数。

---

## P2(改进建议与升级机会)

### P2-1 · app-stock.js:276 — exportStock 成功提示 off-by-one(把 CSV 表头也计为一种色)

```js
this.toast('已导出 '+lines.length+' 色（CSV，可再导入）');
```

`lines` 初始为 `['code,qty']`(270 行),成功分支的计数含表头:只导出 1 色时提示「已导出 2 色」。274 行的空判断 `lines.length===1` 是对的,仅提示数字错。**修复**:toast 用 `lines.length-1`。

### P2-2 · app-stock.js:205-207 — 步进按钮 `tabindex="-1"`,键盘与 AT 用户不可达

`<button type="button" class="stk-stepbtn" … tabindex="-1">−</button>` 虽带 `aria-label`,但被移出 Tab 序;键盘用户只能直接输入数值,无法使用步进交互。输入框路径可用,故降为 P2 a11y 改进:去掉 `tabindex="-1"`,或为输入框增加 ↑/↓ 键步进作为等价路径。

### P2-3 · app-stock.js:229、389 — 「只看未录入」下首次录入触发整格重渲染,焦点丢到 body

`bumpStock` 229 行与 change 处理 389 行在 `stockOnlyUnentered` 模式下 `renderStockGrid();return`——刚录入的格子按过滤规则消失,整格重建后焦点回落到 `<body>`,键盘连续录入被打断。建议重渲染后将焦点移至同组相邻输入框。

### P2-4 · app-stock.js:326-327、354 — 档案存储未复用 safeGetJSON,且 loadStockProfile 不校验快照形状

```js
stockProfilesLoad(){try{return JSON.parse(localStorage.getItem('beadify:stockProfiles:v1')||'{}')}catch(e){return{}}}
```

自带 try/catch 尚可,但与 `U.safeGetJSON` 重复实现;更关键的是 354 行 `this.stockData=JSON.parse(JSON.stringify(profs[name]))` 不校验形状——若档案值是数组/字符串(历史版本或手改 localStorage),会被原样全量写入 `beadify:stock:v1`(saveStockData 空 dirty 集走全量替换),下次 `loadStockData`(10 行)又会静默重置为 `{}`,期间 `saveStockData` 的合并分支(22 行 `typeof latest==='object'&&!Array.isArray(latest)`)与它行为不一致。**修复**:载入档案后校验 `typeof profs[name]==='object'&&!Array.isArray()`;存储统一走 `U.safeGetJSON/safeSetJSON`。

### P2-5 · app-stock.js:148-212、381 — 每次过滤/折叠/步进后备路径都全量重建数百个输入框的 DOM

`renderStockGrid` 对 `stockGrid` 整体 `innerHTML=''` 后重建全部系列分组与输入单元格(优肯 408 色时约 400+ 输入框 + 800+ 按钮)。过滤已有 120ms 防抖(381 行),但每次防抖到期仍是一次全量重建。对当前规模可用,属优化机会:按系列分组做显隐(过滤时只切 `hidden`)而非重建,或仅重建受影响的组。

### P2-6 · app-cloud.js:160 — 剪贴板回退使用已废弃的 `document.execCommand('copy')`

```js
catch(e){this.el.shareLink.select();document.execCommand('copy');this.toast('链接已复制')}
```

`execCommand` 已弃用且未来版本可能移除;且回退分支无论 execCommand 返回真假都提示「已复制」(失败时是假成功提示)。**修复**:检查返回值,失败时 toast「请手动复制」并保持选区。

### P2-7 · app-cloud.js:70-71 — _resultAsSource 对越界索引仍会 `PAL[v].hex` 抛 TypeError,快照对不齐时报错晦涩

```js
const rgb=(rgbArr&&rgbArr[v])||CM.hexToRgb(PAL[v].hex);
```

注释说明此处修复了 `v*3` 越界,但另一半没有:`v >= PAL.length`(如分享/存档记录的 tier 在当前品牌数据中不被支持,`applyPalette` snap 到了不同容量的色板)时 `PAL[v]` 为 `undefined`,`.hex` 抛 TypeError,被外层 catch 吞成「加载失败:Cannot read properties of undefined」这类对用户无意义的消息。**修复**:`v<0||v>=PAL.length` 时按透明处理或直接抛出带上下文的「色板不匹配,请重新生成」。

### P2-8 · app-cloud.js:266 — 画廊卡片把 `p.id` 拼进 URL 未编码,与 Cloud.load 的 encodeURIComponent 不一致

```js
const load=()=>{this.el.galleryOverlay.hidden=true;this.loadShared(p.id);history.replaceState(null,'','?p='+p.id)};
```

id 由服务器生成时风险低,但同项目 `Cloud.load`(cloud.js:91)对 id 做了 `encodeURIComponent`,此处直拼;若 id 含 `&`/`#`/空格会静默截断查询串。统一 `encodeURIComponent(p.id)`。

### P2-9 · app-cloud.js:329 — saveLocal 失败提示吞掉全部错误细节

`catch(e){this.toast('本地保存失败')}` 与 `doSave` 的 `cloudErrMsg(e,'保存失败：')` 不对称;IndexedDB 配额/版本升级等具体原因无处可查(连 console 都没有),排障困难。**修复**:`this.toast('本地保存失败:'+(e&&e.message||e))` 或至少 `console.warn`。

### P2-10 · cloud.js:68-75 — saveToken 驱逐注释与实现不符(re-save 并不会刷新插入位置)

注释称「a re-save refreshes by delete+set」,代码是 `const s=tokenStore();s[id]=token;`——对已存在的 key 纯赋值不改变其插入顺序,LRU 语义是假的。当前 `save()` 每次返回新 id 使该场景不可达,但注释会误导后续维护者依赖这个不存在的行为。**修复**:按注释实现(`if(s[id]!==undefined)delete s[id]; s[id]=token`)或修正注释。

### P2-11 · advisor.js:33 — 无效索引格 `perCell[i]=0` 仍写入热图数据,无效格被画成「0 偏差(完美)」

```js
if(v<0||v>=palLen){perCell[i]=0;bad++;continue;}
```

16-18 行注释自称已修复「out-of-range cells used to score as PERFECT deviation (heatmap painted 0 exactly where the grid is invalid)」,实际只加了 `bad` 计数,`perCell` 仍为 0。调用方 app.js:1282 在 `bad>0` 时仍赋值 `this._deviation=f.perCell`,app.js:1262 `pushHeat()` 无条件渲染;app.js:1294 的 bad 门控只挡住了分数显示,没挡住热图——色板切换后的无效格在热图上仍显示为完美匹配色。**修复**:`bad>0` 时 perCell 填 `NaN`(渲染端跳过),或调用方在 bad>0 时跳过 pushHeat。

### P2-12 · app-editor.js:216-217 — 连续两行重复注释(死文本)

```js
// palette interaction (bound ONCE in bind() to avoid listener accumulation)
// palette interaction (bound ONCE in bind() to avoid listener accumulation)
```

无害,清理其一即可。

---

## 值得保留的亮点(审计佐证,非问题)

- `app-cloud.js:169-190` 画廊标签页切换用 `_galSeq` 代际号丢弃过期异步回复,竞态防护完整(191-209、236-249 均复查 seq)。
- `app-stock.js:13-29` 品牌级 localStorage 合并 + storage 事件联动,多标签已提交数据不互相覆盖。
- `app-cloud.js:281-299` 删除令牌双存储(localStorage + IndexedDB vault)兜底站点数据被清。
- `advisor.js:103-115` scanChunked 的协作式让步 + shouldStop + 单配置异常捕获,同步回退不再冻结页面。
- `cloud.js:27-41` 解码对 v1/v2 双格式做严格长度校验,损坏数据抛出可捕获错误而非静默错位。

---

## 统计

| 级别 | 数量 |
|---|---|
| P0 | 0 |
| P1 | 3 |
| P2 | 12 |
