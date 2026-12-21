# P1 全量突破 · 修复完成矩阵（33 P1 + 1 P0）

- 日期：2026-11-05
- 输入：`.audit/01`–`12` 分组报告中的 **P0×1 + P1×33**（见 [00-SUMMARY.md](00-SUMMARY.md) 必修清单）
- 方式：9 个并行修复代理（按「每文件唯一写者」分区）+ 主线集成；最小侵入修复
- 门禁：**`npm run lint` 0 错误；`npm test` 全量 42 套件 + smoke 全绿（exit 0）**；版本哈希已 bump（CACHE `beadify-e0fd5948`，version.test.js 通过）

## 逐条矩阵

| # | 来源 | 修复位置 | 动作 | 证据/验证 |
|---|---|---|---|---|
| P0 | 11-tests P0-1 | test/corebench.test.js:131,161-163 | ramp 夹具 `src[i*4+3]`→`src[i+3]`（真全不透明渐变）；重实测 ratio 0.9295→**0.9415**，ramp 阈值 0.98→0.99（≥5% 余量），注释改写为新事实 | 两次连跑 PASS；如实记录「v4 优势变薄但仍胜 median-cut」 |
| 1 | 09 P1-1（安全） | server.js:178-199,529；schema.sql:9-21,37；README:235(+31/71/83)；.env.example | **del_token 落库改 `sha256:<hex>`**：POST 哈希入库（明文仅响应一次）、DELETE 哈希后 timingSafeEqual；存量明文行常量时间明文比对（删即消亡，无需迁移）；schema/README/.env 措辞同步 | dbapi.test.js：库内值必为 sha256 形、**用库内哈希重放 DELETE→403**（威胁模型端到端成立）、存量明文仍可删；sqlite 带外 SELECT 同断言 |
| 2 | 01 P1-1 | server.js:806 | serveShellWithOG 兜底 catch 补 `console.error('shell error:', stack)` | server.test.js 过 |
| 3 | 01 P1-2 | server.js:315-353,436 | 压缩变体经 `entry.variantBytes` 计入 patCacheBytes（逐出/删除按 `entryBytes` 扣减）；预算注释改"raw + memoized variants"；health 暴露 `cache.variants` | sqlite/dbapi/server 三套件 health 断言同步过；sqlite.test.js 加 variants>0 ⊆ bytes |
| 4 | 01 P1-3 | server.js:357-366,533,604 | DELETE 记 tombstone（TTL 60s 有界 Map），patCacheSet/ogCacheSet 前核对，POST 清同 id；注释如实补「删除≠撤回」（CDN/兄弟 worker 为已文档化权衡） | dbapi.test.js:228 确定性回归：GET 挂起中 DELETE→后续 GET 必 404 不回缓存；临时摘除守卫→测试红（有效性实证） |
| 5 | 02 P1-1 | lib/redis.js:70 | RESP bulk 长度 `Number.isInteger(len)&&len>=-1` 校验，坏帧走既有 destroy 路径（修 NaN 同步死循环/整进程 DoS） | redis.test.js：`$abc`/`$-2`/`$1.5` 单元级 throws + mock `sendRaw()` 线上级注入断 2s 内断连 |
| 6 | 02 P1-2 | lib/localpg.js:153-154,174-224 | poolConfig 加 `keepAlive:true,initialDelay:10000`；查询改 `pool.connect()` 三路归还，超时 `client.release(TimeoutError)`（pg 语义的强制销毁：drop+Client.end 杀 socket） | localpg.test.js：keepAlive 纯断言 + 子进程 fake-pool 四场景（成功/错/挂死/迟到 acquire）exit 0；超时错误名不变（504 映射不受影响） |
| 7 | 03 P1-1 | app.js:644 | 字母/缩放分支前 `if(e.ctrlKey\|\|e.metaKey\|\|e.altKey)return`，命中键补 preventDefault（Ctrl+T/R/G/B/= 等不再双重动作） | p3-ui.test.js 过；既有输入框守卫未动 |
| 8 | 03 P1-2 | app.js:1343-1389 | Pareto 扫描 5 次全分辨率重采样改分片异步：逐列数 `setTimeout(0)` 让出主线程 + 「正在准备扫描 i/5」进度；计算逐位不变仅改调度；`_scanSeq` 令牌防重入、Escape 可中断 | p3-ui/worker/worker-supervise 过 |
| 9 | 04 P1-1 | worker.js:43,54 | startScan 入口快照 `const tok=PAL_TOK`，scanDone 回传快照（与 process 路径一致），陈旧调色板分数不再被新 token 放行 | worker.test.js 新增 mid-scan init 回归 |
| 10 | 04 P1-2 | renderer.js:68 | setZoom 垂直锚点改 `fy=(this._vh/2-ruler+panY)/cellz`，与水平半宽对称（每次缩放不再纵向跳变半视口） | p3-render 过（旧断言本就钉在角落未覆盖锚点，无需改） |
| 11 | 04 P1-3 | renderer.js:342,393 | 导出图例测量/绘制两循环加 `const bead=PAL[pi];if(!bead)continue/return`（与珠子循环同款） | legend.test.js 新增越界 counts 用例：跳过不抛 TypeError |
| 12 | 05 P1-1 | app-editor.js:209 | applySimplify 改 `this.pushPattern()`（旋转视图下底图+热图不再错位） | p3-ui B2 过 |
| 13 | 05 P1-2 | cloud.js:50-74 | AbortSignal.timeout 不可用时 AbortController+setTimeout 兜底，abort 带 `TimeoutError` DOMException，finally clearTimeout——signal 恒非空 | cloud.test.js 断言改锁新契约「fallback arms a live signal」过 |
| 14 | 05 P1-3 | app-stock.js:423-452 | storage 事件重建前保存 activeElement 的 code/value/光标，重建后回填+恢复焦点（.stk-input 限定，被过滤时优雅降级） | p3-ui 过；建议真浏览器多标签冒烟一次 |
| 15 | 06 P1-1 | app-export.js:143-147 | 打印 CSS `*{-webkit-print-color-adjust:exact;print-color-adjust:exact}` + th 底边框兜底 | 目视复查生成 HTML 仅增两条声明 |
| 16 | 06 P1-2 | app-export.js:58-72,116-123 | exportPng/exportPrint 忙禁用+finally 恢复（对照 boardsPdf 纪律；printBtn 含 SVG 用 innerHTML stash） | print-wait.test.js 过（revoke 契约 10s/1s 未动） |
| 17 | 06 P1-3 | app.js:1223 | compare 弹窗可见且「图纸用色」页签时 undo/redo 改调 `renderCompare()` 重建（不再留陈旧/截断用量表） | p3-ui A11 过（非 used 页签维持原令牌路径） |
| 18 | 07 P1-1 | brands.js:216-226 | convert 身份守卫改业务键 `t.brand!==entry.brand\|\|t.code!==entry.code`；**附带修复** CONVERT_CACHE 键碰撞（manman-P1/coco-M01 同 uid+hex 不同转换，键扩为 uid\|hex:brand/code——回归测试首跑抓到） | xref.test.js 新增回归：768 uid 全扫，strict 命中不得同品牌同色号；brands/mix 过 |
| 19 | 07 P1-2 | sw.js:124-146,194-201 | install：壳资产（index.html+js/app.js）缺失即 throw 不 skipWaiting（旧 SW 继续服务）；activate：新缓存无壳则不删旧缓存；navigate：双失败合成 503 离线提示页，不再 resolve undefined | node --check + 注释语义改写；CACHE 行形状保留（bump-version 兼容，bump 后 version.test 过） |
| 20 | 08 P1-1 | style.css:11 | `--text-mute:#6b5e54`→`#9c897b`（原通道比例 ×1.46，气质不变） | 实测 **4.99/4.58/5.37:1**（elev/card/body 三背景全 ≥4.5；审计建议值 #948577 实测仅 4.29 不采用） |
| 21 | 08 P1-2 | style.css:126 | `input[type=range]:focus-visible` outline (0,2,1) 压过 (0,1,1) 的 outline:none | grep 复查无裸 outline:none |
| 22 | 08 P1-3 | index.html:76,289 | logo div→`<h1>`、canvas 区 section→`<main>`（全文档恰 1 h1/1 main） | 改前 grep 证无标签限定选择器；p3-ui 过 |
| 23 | 08 P1-4 | style.css:590-600 | 抽屉关闭态 `visibility:hidden`+延迟 transition，打开态显式 visible（≤780px 块内） | 打开态选择器经 grep 确认为 app.js 实际切换的 `.shell.dw-*` |
| 24 | 08 P1-5 | style.css:41,169,227,252,506,604 | 六处补 `-webkit-backdrop-filter`（含审计未列的 .assembly-overlay `none`——不补则 iOS≤17 取消不掉上层毛玻璃） | grep 无遗留无前缀处 |
| 25 | 08 P1-6 | index.html:493 | field-label div→`<label for="stockImportText">`（span 保留） | 对照 :406 既有写法 |
| 26 | 08 P1-7 | style.css:473-478,276,222 | .stk-stepbtn 18→24px+`::after{inset:-5px}`（有效命中 34px）；.gal-del/.pi-replace 22→24px；.stk-input 56→44px 对冲单元格宽度预算（107px 恒等） | 宽度算术论证（320px 2 列网格放不下 2×32px 真按钮） |
| 27 | 11 P1-1 | test/p3-core.test.js:158-164 | 恒真断言改真覆盖：yield 回调 `yields++`，断言 `yields===3`（与 progress 一致） | 套件过 |
| 28 | 11 P1-2 | lib/pattern-data.js(新)+server.js:28-30+migrate.test.js:198-227 | validPatternData 抽为共享模块（require server.js 不再拉起服务）；对等测试用真谓词动态验证（schema 推导长度必须被接受且 ±1 拒绝），手抄公式删除 | 临时把模块 ceil→floor→测试红（能抓 server 侧漂移）；恢复绿 |
| 29 | 11 P1-3 | test/localdb.test.js:121-232 | 主体包 try/finally，断言失败也恢复 prevIDB/prevLS | 注入首断言失败→恢复生效实证 |
| 30 | 12 P1-1 | test/cloud/galhint/export-scale.test.js | 三套件 try/finally（cloud 的 hb interval 一并 finally 清理，防 ref 定时器挂死） | 注入失败→全局恢复实证；进程 67ms 排干 |
| 31 | 12 P1-2 | test/print-wait.test.js:35-154 | captured-timer 模式：10s 弹窗路径与 1s iframe 路径 fire 后断言 revoke 恰 1 次；25ms 墙钟断言改手动 fire；真实定时器不再泄漏 | 套件过，进程 116ms 退出 |
| 32 | 12 P1-3 | test/worker.test.js:137-186 | worker≡sync 对拍：3 fixture（maxColors/stock 替换/oklab metric）`done.result` 与 `Pipeline.process` 逐元素 deepStrictEqual + 标量比对 | 套件过（pipeline 固定种子，确定性成立） |
| 33 | 10 P1-1 | tools/oracle/_dbg_pipeline.mjs | **删除** 626 行零引用分叉调试副本（删除前全仓 grep 复核零引用） | lint/test 全绿 |

## 主线集成项

- `eslint.config.js`：BROWSER_GLOBALS 补 `AbortController/AbortSignal/DOMException`（随 cloud.js 新用法，沿 a020f99 先例）→ `npm run lint` 0 错误。
- `test/localpg.test.js:144`：health 期望补 `variants: 0`（CI postgres 腿才会跑到；字段名由本机通过的 sqlite.test.js variants 断言证实）。
- `README.md` ×3 + `.env.example`：del_token 措辞统一为「落库 `sha256:` 哈希、泄露非可用凭证；存量行可能仍明文」。
- `npm run version:bump`：app.js `?v=7eafa0ce`、style.css `6a23ec18`、worker.js `4d07010b`、CACHE `beadify-e0fd5948`（version.test.js 过）。
- 全量 `npm test`：**42 套件 + smoke 全部 ok，exit 0**（与修复前基线同样全绿——无回归）。

## 范围外与遗留（如实声明）

- **P2×206 未在本轮范围**（除与 P1 纠缠顺带修复的 CONVERT_CACHE 键碰撞）；见各分组报告。
- app-stock 多标签回填依赖真实浏览器行为，建议人工冒烟一次。
- sw.js activate 守卫路径（新缓存无壳）连 clients.claim 一起跳过——保守取舍，旧 SW 继续控制。
- 线上 Supabase 存量明文 del_token 无需迁移（按明文比对直至删除）；如需一次性收敛可另跑批量哈希脚本。
- 仓库另有大量先于本任务的未提交改动（用户既有状态）；本轮未做任何 commit。
