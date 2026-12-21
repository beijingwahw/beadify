# Beadify 审计报告 07 · 数据层 / Service Worker / PDF 写出

审计日期:2026-11-05 · 模式:只读逐行审计(未修改任何项目文件、未运行测试/构建)

## 覆盖清单

| 文件 | 总行数 | 实际读取范围 |
|---|---|---|
| public/js/brands.js | 269 | 1–269(全文件,含行尾) |
| public/js/localdb.js | 215 | 1–215(全文件) |
| public/js/pdfwriter.js | 218 | 1–218(全文件) |
| public/sw.js | 173 | 1–173(全文件) |
| public/js/shared.js | 44 | 1–44(全文件) |
| public/js/sw-register.js | 42 | 1–42(全文件) |
| public/js/package.json | 1 | 1–1(全文件) |

---

## P1 · 重要缺陷

### P1-1 混拼 convert() 的"自己不算自己的对照"身份守卫对 ORDER 来源条目永不生效
`brands.js:216-221`(根因 `brands.js:183-190`)

问题:makeMixedBrand 里 ORDER 与 FULL 是两批**互不相同的包装对象**(183-185 行分别 `ORDER.push({...})`、`FULL.push({...})` 创建新对象);STRICT 表的值来自 FULL(190 行 `FULL.forEach(e=>{...STRICT.set(e.uid,e)})`);而 UI 实际拿到的调色板条目来自 `buildPalette()` 即 ORDER 切片(197-200 行 `const src=exclude?ORDER_CLEAN:ORDER; ... return src.slice(0,n)`)。于是 221 行的守卫:

```js
if(entry.uid!=null){const t=STRICT.get(entry.uid);if(t&&t!==entry)r={entry:t,dE:0,strict:true}}
```

对 ORDER 来源的 entry,`t`(FULL 包装对象)`!==`(ORDER 包装对象)恒为真 —— 守卫是死代码,注释声明的"a brand's own bead is never reported as its own cross-brand counterpart"不成立:混拼对照表中 mard-A1 会把自己(同名同品牌珠)作为"严格跨品牌对照"返回,而不是按设计跳过严格命中、回落近似对照(本应命中 manman-E2 等真正对应珠)。附带不一致:单品牌 `convert()`(brands.js:143)完全没有同类守卫(`if(t)r={entry:t,...}`)。

修复建议:守卫改用稳定业务键比较(如 `t.brand===entry.brand&&t.code===entry.code`),或从根上消除 FULL/ORDER 双份包装 —— 让同一颗珠在 FULL 与 ORDER 中共享同一对象(单一事实来源),顺带减半条目内存。

### P1-2 SW 安装永不失败 + activate 无条件清空旧缓存:升级失败会毁掉可用的离线壳
`sw.js:119-132`(后果链 `sw.js:164-166`)

问题:install 设计为"任何资产抓取失败都跳过"(注释:"install must never hard-fail: every asset is fetched independently and a single failure ... is skipped"),且无条件 `skipWaiting()`:

```js
await installPrecache(cache);
await self.skipWaiting();
```

activate 又无条件删除所有非当前版本缓存:

```js
caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
```

组合后果:更新部署期间网络中断/服务器 5xx/个别资产 404 时,新 CACHE 可能是**空的或不完整的**,但旧 CACHE(上一个完全可用版本)仍被立即删除。此后离线状态下 navigate 分支:

```js
const cachedShell = await caches.match(req) || await caches.match('./index.html');
const net = fetch(req).then(cachePut).catch(() => cachedShell);
return cachedShell || net;
```

`net` 兑现为 `undefined`,`respondWith` 收到非 Response → 浏览器硬网络错误页,连离线提示都没有。对一个 offline-first PWA(且目标用户网络不稳定),这是核心能力的回归窗口;BASE_ASSETS 列表与磁盘文件若有一处不同步(404),同样触发。

修复建议:installPrecache 返回成功缓存计数,install 在 shell+入口(至少 `./index.html`、`js/app.js?v=…`)缺失时不调用 skipWaiting 而是抛错使 install 失败(SW 保留旧版本继续服务);或 activate 在删除旧缓存前校验新 CACHE 已包含 index.html。navigate 分支对"缓存与网络双失败"显式兜底(`Response.error()` 或离线提示页),避免 resolve undefined。

---

## P2 · 改进建议与升级机会

### P2-1 localStorage 回退模式返回共享引用,调用方原地修改会静默污染存储
`localdb.js:132,152-153`

`listPatterns` 回退路径 `return fbState().patterns.slice().sort(...)`(slice 浅拷贝,记录对象仍是 fbCache 里的原对象);`getPattern` 回退路径 `return rec?Object.assign({undo:[],redo:[]},rec):null`(浅合并,`data` 等嵌套数组仍共享)。调用方若原地修改恢复出的图案网格,fbCache 内存态被污染,下次 `fbFlush()` 把损坏记录写回 localStorage。IndexedDB 路径经结构化克隆无此问题,但头注释声称两模式"identical surface"。修复:回退路径返回 `structuredClone(rec)`(或 JSON 深拷贝)。

### P2-2 available() 只探测 indexedDB 标识符,不验证 open() 能否成功
`localdb.js:21,206-212`

`function available(){return hasIDB()||lsUsable()}` —— 在"indexedDB 存在但 open() 抛错"的环境(部分隐私模式的历史行为),available() 返回 true、库功能被启用,而每个操作都 reject,且永远不会降级到 localStorage 回退。修复:available() 内做一次带超时的试验性 open,失败则视为不可用。

### P2-3 未处理 db.onclose:连接异常关闭后 dbp 永久指向死连接
`localdb.js:42-47`

只处理了 `onversionchange`(`d.onversionchange=()=>{try{d.close()}catch(e){}dbp=null}`)。若连接被浏览器异常关闭(IDB 损坏、强制回收,触发 `close` 事件而非 versionchange),`dbp` 保持为已 resolve 的死句柄,后续所有操作持续 InvalidStateError 直到刷新页面。修复:补 `d.onclose=()=>{dbp=null}`。

### P2-4 migrateLegacy 多标签页竞态:旧记录无 ts 时产生重复 legacy 条目
`localdb.js:66`

`light.id='legacy:'+(rec.ts||newId())` —— 两个标签页同时首次以 v2 打开同一 v1 库、且旧记录没有 ts 字段时,各自 `newId()` 得到不同 id,库中出现两条重复的 legacy 图案(其余路径幂等:有 ts 时两标签页算出同一 id)。修复:改用确定性 id(固定 `'legacy:current'`),彻底消除竞态。

### P2-5 listPatterns 全表 getAll():每次列库都把所有 thumb data URL 一起反序列化
`localdb.js:129`

`await reqDone(db.transaction(LIB,'readonly').objectStore(LIB).getAll())` —— light 记录虽不含 undo/redo,但含 `thumb?`(PNG data URL,每条数十 KB)。库积累数百条后,每次打开图库视图都是全量载入+JS 排序。修复:thumb 拆独立 store(按 pid 取),或维护 ts 索引 + 游标分页,列表页仅投影摘要字段。

### P2-6 v1 'patterns' object store 永久残留
`localdb.js:34-36,71`

迁移只删记录(`tx.objectStore(LEGACY).delete(LEGACY_KEY)`),空 store 本体留存在所有已升级数据库中(`deleteObjectStore` 只能在 upgradeneeded 里调)。修复:下次 DBV 升到 3 时补 `deleteObjectStore(LEGACY)`。

### P2-7 SWR 按完整 URL(含查询串)缓存导航响应且从不清理,缓存单调膨胀
`sw.js:152-160,164-166`

```js
if (resp && resp.status === 200) { ... caches.open(CACHE).then(c => c.put(req, copy)) ... }
```

所有同源 200 GET(包括带查询参数的导航,如分享/OG 链接 `/?p=…` 的每个变体)各缓存一份 HTML;CACHE 内条目只在版本切换时整体丢弃,无逐条清理。长期使用缓存无界增长,配额压力下浏览器可能整源驱逐(PWA 全部离线能力一起没)。修复:导航响应只缓存规范化后的 shell URL(去掉 query 再 put),或激活时清理不属于 BASE_ASSETS/版本引用的键。

### P2-8 安装期发现逻辑用默认 fetch(走 HTTP 缓存)抓 index.html/app.js
`sw.js:67,99`

`const r = await fetch(url)`(cache mode 默认 'default')。注释只保证"server sends no-cache for unversioned js/css",未提 index.html;若 index.html 被中间层缓存,`textOnce('./index.html')` 解析到旧版本引用,会把旧哈希资产写进新 CACHE(靠内容哈希不撞才不出错),"any module edit rolls the entire cache ATOMICALLY"的保证被削弱。修复:发现用的两个抓取加 `{cache:'reload'}`。

### P2-9 worker URL 依靠正则从 app.js 源文本里挖,重构即静默断链
`sw.js:108-113`

```js
const w = src && src.match(/new Worker\((['"])(js\/[^'"]+\.js(?:\?v=?[A-Za-z0-9]+)?)\1/);
```

app.js 里 `new Worker(...)` 一旦改成模板串/常量/参数顺序变化,匹配静默失败,worker 不进预缓存,离线时相关功能降级且无任何报错。修复:由 tools/bump-version.js 在打版本时直接注入资产清单(如生成 `self.__PRECACHE__` 列表),移除对源码文本形状的耦合。

### P2-10 每次缓存写都重新 caches.open()
`sw.js:158`

`caches.open(CACHE).then(c => c.put(req, copy)).catch(() => {})` 在每个 SWR 响应上执行;Cache 对象可模块级缓存一次(`const cacheP = caches.open(CACHE)`)复用,减少每请求的 promise 链开销。

### P2-11 CONVERT_CACHE 无上限
`brands.js:137-147,215-225`

以 `(uid|hex)` 为键的 Map 无容量上限。当前输入域限于色板条目(有限),但 `convert→nearestHex` 接受任意 hex;一旦被用于图像取色等外部输入场景将无界增长。修复:仿照 MIX_CACHE(`MIX_CACHE_MAX=8`)加 LRU 上限。

### P2-12 PDF 头部缺二进制标记注释
`pdfwriter.js:143-144`

只有 `pushStr('%PDF-1.4\n')`。FlateDecode 流是二进制内容,规范建议 header 后紧跟含 ≥4 个 >127 字节的注释行,供老式通道/嗅探器识别二进制;缺失时个别严格传输环境可能按 ASCII 处理损坏文件。修复:header 后 `push(new Uint8Array([0x25,0xE2,0xE3,0xCF,0xD3,0x0A]))`(`%`+4 个高位字节+换行),现有偏移累计逻辑天然兼容。

### P2-13 package.json 的 "//" 非标准键且随 public/ 一起部署上线
`public/js/package.json:1`

`{ "type": "module", "//": "..." }` —— `"//"` 不在任何规范内,个别工具链会告警;且该文件位于 public/ 会被原样静态服务(内容无敏感信息,仅为噪音)。修复:保留 `"type"` 即可,说明文字移到注释不到位的 README/构建脚本里,或将该文件移出公开目录(Node 解析向上查找亦可命中仓库根)。

---

## 正面确认(逐行核对无问题的关键点)

- **PDF 字节格式**(pdfwriter.js):xref 每条目恰 20 字节、`/Size` = total+1、对象号 1..3+2N 连续无洞、`/Length` 等于实际 stream 字节数(前导 `stream\n` 与后缀 `\nendstream` 均不计入)、`CompressionStream('deflate')` 产出 zlib(RFC1950)包装正好匹配 PDF FlateDecode 语义(而非 'deflate-raw')、`hexRgb01` 对畸形 hex 兜底为黑色避免 `NaN rg`、`esc()` 过滤非可打印 ASCII 并转义 `\()`。Bézier 圆系数 0.5523 正确。
- **IndexedDB 事务模式**(localdb.js:139-150):getPattern 在同步段内对 LIB/HIST 一次性发出两个 get,正确规避事务自动提交竞态(注释所述陷阱真实且规避正确);readonly 下 success 即取值亦正确。
- **多标签页版本升级**(localdb.js:41-47):onblocked 放行 + onversionchange 关闭自身并重置 dbp,方向正确。
- **SW 安装并行 + 单飞**(sw.js:61-116):每 URL 一次 fetch、clone 先于 body 读取,注释与实现一致。
- **sw-register**(sw-register.js:15-22):controllerchange 重载仅在"加载时已有 controller"时武装,首装 claim 不会触发刷新循环;`refreshing` 防二次重载。正确。
- **色表数据量核对**(brands.js):MARD 26+32+29+26+24+25+21+23+15=221、漫漫 278、优肯 157+17+7+7+26+32+29+26+24+25+21+22+15=408、COCO 291,与品牌副标题声明一致;S8/S9 重复 hex 有上游核对注释保护。

---

## 统计

| 级别 | 数量 |
|---|---|
| P0(严重) | 0 |
| P1(重要缺陷) | 2 |
| P2(改进建议/升级机会) | 13 |

P1 清单:P1-1 brands.js:216-221(混拼 convert 身份守卫失效)· P1-2 sw.js:119-132(安装失败仍激活并清空旧缓存)。
