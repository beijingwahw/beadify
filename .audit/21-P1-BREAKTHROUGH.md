# 第六轮：9 条 P1 全数突破（世界级修复 + 回归钉死）

> 日期：2026-11-07。**输入**：20 号报告的 P1×9。**方式**：每条 P1 均按「根治性结构修复
> （非补丁）+ 回归测试钉死 + 门禁验证」三段式落地；P2-10（六导出路径令牌守卫缺失）与
> P1-1 同根，随统一守卫一并根治。**门禁（主线亲测）**：`npm test` 48 套件 + smoke 全绿；
> `npm run lint` 0 错 0 警；`npm run version:bump` 已执行（app.js ?v=dd3c114a /
> CACHE beadify-f70dd5a6，version.test 自洽）。P1-9 门禁另做了变异测试（注入 varchar 列
> → 显式失败），P1-1 做了真实品牌（MARD 221 → 优肯 408）端到端冒烟。

## 1. 修复清单（9 P1 + 1 同根 P2）

### P1-1 + P2-10 · 调色板令牌统一守卫（根治「旧索引×新调色板」整族缺陷）

**核心思想**：把「结果属于哪张调色板」从散落各处的 `v>=palLen` 长度检查，升级为
**单一谓词 + 三层防线**：

1. **谓词下沉 app.js 核心** —— 新增 `_resultStale()`（app.js `_paletteToken` 之后）：
   `_resultPalTok!==undefined && _palTok!==undefined && 两者不等`。未建立契约（引导期/
   旧调用点）永不拦截（沿用导出门一贯的防御默认）。
2. **数据层根治** —— `getColorCounts()`（app.js）三重防护：
   - 陈旧令牌 → 直接返回 `[]`（旧 `v>=palLen` 只在新调色板**更短**时有效；MARD→优肯
     408 色后旧索引全部在界内——这正是 20 号报告点名的攻击面，本轮已用真实品牌冒烟验证
     拒绝路径）；
   - **缓存按令牌盖章**：命中条件从「有缓存」升级为 `_countsCache && _countsTok===_palTok`
     （`applyPalette` 不调 invalidateCounts 的缺口由盖章兜住；`invalidateCounts()` 同步清
     `_countsTok`）；
   - 界内越界 belt 保留（更短新调色板情形）。
3. **入口层统一** —— 令牌校验从 exportPng/exportPrint 两处内联**下沉进 `_exportBlocked()**
   （app-export.js），八个 result 派生导出路径（PNG/CSV/打印/分板 PDF/对照 CSV/对照图片/
   采购 CSV/采购图片）共享一道门；`openCompare()`（used 页签，此前**零守卫**）、
   `openShopping()`、`openAssembly()`、`openSaveModal()`、`saveLocal()` 各补
   `_resultStale()` 拒绝（后两者防的是**持久化损坏**：新品牌名 × 旧品牌索引的存档/分享
   在未来每次恢复时都错色）。双 rAF 派发窗口（`_pendingJob` 尚为 null）由令牌谓词覆盖。

**时序配套修正**（令牌盖章引入的必要重排，否则恢复路径会自我拒绝）：
- `restoreState`（app-cloud.js）：`_resultPalTok` 盖章从 `_applyView()` 之后**提前到
  `state.result` 赋值后**（`_applyView` 内 updatePalette/updatePills 读 counts）；
- `_applySnapshot`（app-editor.js，undo/redo）：同样提前到 updatePalette 之前。

**belt**：`renderCompare()` used 页签在陈旧态显示「调色板已切换，请重新生成后再查看图纸用色」
（替代误导性的「没有匹配的色号」）。

**回归钉死**：
- ui-app.test.js：counts 拒绝/恢复、缓存跨令牌不命中（无 invalidateCounts 时仍重算）、
  `_exportBlocked` 陈旧臂+放行臂、openShopping/openCompare(used) 拒绝、full 页签照常打开；
- assembly-race.test.js §1b：openAssembly/openShopping 陈旧臂（含双 rAF 窗口语义）；
- 真实品牌冒烟（本轮新增验证）：优肯 408 色调色板 + MARD 索引 → counts=[]、
  `_exportBlocked()=true`、重盖章后恢复计数。

### P1-2 · applyResult 恢复完整按钮集（setResultEnabled 回归修复）

`applyResult`（app.js）的 7 按钮手工清单（漏 generateBtn → 首次成功生成后主按钮永久禁用，
移动端 mbGenerate 经 MutationObserver 同步死）整体替换为 **`this.setResultEnabled(true)`**
——与 `generate()` 的 `setResultEnabled(false)` 严格对称的唯一出口，且天然sparse-el 容忍
（原手工属性写入在稀疏 el 上会抛错）。回归：ui-app.test.js 断言 8/8 按钮全部恢复
（含 generateBtn）。

### P1-3 · LIST_CACHE 字节预算幽灵记账（整表失效路径）

- server.js 新增 `listCacheClear(){LIST_CACHE.clear();listCacheBytes=0;}`，POST(:674)/
  DELETE(:716) 两处改调——「爬虫填满 16MB → 一次写操作 → 之后每次缓存被逐条删到剩 1 条
  永不自愈」的幽灵预算根除；
- `/api/health` 新增 `list:{entries,bytes}`（运维可观测：写后非零 bytes 即幽灵签名）。
- 回归：sqlite.test.js 新块——列表缓存焐热（entries≥3, bytes>0）→ POST →
  `deepStrictEqual({entries:0,bytes:0})` → 重填 → `x-list-cache:hit`（证明预算重置后
  缓存仍工作）；四套件（server/dbapi/sqlite/localpg）health 深比较同步加 `list` 字段。

### P1-4 · created_at 防伪补「未来」方向

schema.sql 插入策略补 `AND created_at <= now() + interval '1 minute'`，注释同步改写
（原注释自述 past/future 双向目标、实现却只有下界——泄露 anon key 者插
`created_at=2999` 恰好实现注释点名的「永久置顶画廊+扭曲游标」攻击）。local/sqlite 方言
无 RLS、插入只经应用层（row 不含 created_at，走 DEFAULT now()），确认无需对等修改
（本轮 grep 核实）。回归：schema-parity.test.js 新增 3b 节，正则钉死**双向**界
（任一侧消失即红）。

### P1-5 · DISABLE_HSTS 严格解析

server.js `hstsAllowed`：`if (process.env.DISABLE_HSTS)` → `=== '1'`（模板实值
`DISABLE_HSTS=0` 原被裸 truthiness 读为「禁用」——照抄模板的 TLS 部署静默丢失 HSTS）。
.env.example 注释同步（「仅当值严格等于 1 时禁用」）。回归：server.test.js 新块——
TRUST_PROXY=1 + `x-forwarded-proto:https` 下，`DISABLE_HSTS=0`（模板原值）**仍下发**
HSTS、`=1` 才是唯一 kill switch（两台专用子进程服务器实证）。

### P1-6 · acme-renew 沙箱 EROFS 修复

`deploy/acme-renew.service` ReadWritePaths 增加 **`/var/log/nginx`**，注释完整记载因果链
（nginx CLI 发 reload 信号前必须打开配置声明的 error_log → 本仓库 nginx.conf 未设全局
error_log 走 Ubuntu 默认 /var/log/nginx/error.log → strict 只读挂载下 open=EROFS →
exit 1 → 续期后 nginx 持旧证书、而 healthcheck 证书哨兵读磁盘新日期被蒙蔽）。
**部署侧验证步骤**（Windows 无法起 systemd，如实声明）：`systemctl start acme-renew.service`
须 exit 0 且 `journalctl -u acme-renew` 无 EROFS；建议随 2027-01 续期窗口前演练一次。

### P1-7 · basic 档 + 库存整条路径测试

pipeline.test.js 新块（此前全部 `mode:'basic'` 命中均无 stock）：
- (a) 单珠耗尽：首像素取唯一在库红珠，其余全部换到次近在库珠——**stockRev 版本推进失效的
  话，同色 memo 会继续返回已耗尽索引**（陈旧 memo = 错珠）；
- (b) 双重耗尽：红(1)→近红(2) 依次耗尽，第二次 1→0 推进后 O(n) 回退扫描落到远蓝——
  一张纯色图三种珠，两波版本推进都被钉死；
- (c) 全耗尽：回退无约束最近色 + `out=N`（采购清单依赖 out>0 语义）；
- (d) 调用方 stock 数组不被改动（REM 是拷贝）；
- (e) 跨档一部法律：basic(RGB 度量) 与 medium(Lab 度量) 对同一夹具都遵守账本
  （每限 Inventory 珠用量 ≤ 库存数、无限珠兜底、零溢出）。

### P1-8 · 五对 Into/boxed 孪生位一致性测试

- colormath.test.js：`rgbToLabInto≡rgbToLab`、`linearToLabInto≡linearToLab`——475 网格点
  （6³ RGB 立方 + 17 级灰阶[跨 cbrt/线性分支界 EPS_T≈0.008856] + 角点 + 超界线性值），
  逐分量**严格 ===**；
- appearance.test.js：`rgbToOklabInto≡rgbToOklab`、`rgbToIctcpInto≡rgbToIctcp`、
  `rgbToHellwigJabInto≡rgbToHellwigJab`——68 oracle 色 × OKLab/ICtCp/Hellwig×4 观察条件
  （默认 + dim/dark/average buildHellwigCond，钉死 cond 参数双路一致）= 408 组对比。
  此前 test/ 对 `*Into` 零引用：oracle 打 boxed、管线用 Into、worker≡sync 两侧同用
  Into——任一侧公式编辑三道防线全部失明（本项目 flat-LAB 重构史上真实发生过）。

### P1-9 · schema-parity 未知列类型显式失败

test/schema-parity.test.js 列集对比重写：先按 `^  ([a-z_][a-z0-9_]*)\s+([A-Za-z_]\w*)`
匹配**所有**列定义行（小写名起始 + 两空格缩进——注释/CONSTRAINT/DEFAULT 续行形态天然
排除），类型（大小写不敏感）不在 `KNOWN_TYPES` 即**显式 assert.ok 失败并指名修复路径**，
再进 deepStrictEqual。原正则把类型枚举内联，未知类型列静默不进比较集——单方言加列
（varchar/json/real）恰是这门禁存在的全部意义。**变异测试实证**：向 sqlite 方言注入
`del_token varchar(64)` → 门禁报 `del_token:varchar`（当前三方言 14 列全过、零未知）。

## 2. 验证矩阵

| 项 | 修复证据（file:line 摘） | 回归测试 | 附加实证 |
|---|---|---|---|
| P1-1/P2-10 | app.js `_resultStale`/`getColorCounts`；app-export.js `_exportBlocked`/`openCompare`；app-shopping/assembly/cloud 守卫；restoreState/_applySnapshot 重排 | ui-app 新 §、assembly-race §1b | 真实品牌 MARD→优肯冒烟：窗口内拒绝、重盖章后恢复 |
| P1-2 | app.js applyResult → `setResultEnabled(true)` | ui-app 8/8 按钮断言 | — |
| P1-3 | server.js `listCacheClear()` ×2 + health `list` | sqlite.test 新块（焐热→POST→{0,0}→重填→hit） | 四套件 health 深比较同步 |
| P1-4 | schema.sql 双向 interval | schema-parity §3b | local/sqlite 无 RLS 核实 |
| P1-5 | server.js `=== '1'`；.env.example 注释 | server.test 双服务器臂 | — |
| P1-6 | acme-renew.service ReadWritePaths | （部署侧演练步骤已写入单元注释与本报告） | Windows 无法 systemd，如实声明 |
| P1-7 | —（测试即交付） | pipeline.test basic+stock 五断言组 | — |
| P1-8 | —（测试即交付） | colormath 475 点 / appearance 408 组 | — |
| P1-9 | —（测试即交付） | schema-parity KNOWN_TYPES 门 | 变异测试：varchar 注入 → 显式失败 |

**门禁**：`npm test` → **All tests passed**（48 套件 + smoke）；`npm run lint` → 0 错
0 警；`npm run version:bump` → app.js ?v=dd3c114a、sw CACHE beadify-f70dd5a6
（version.test 自洽通过）。

## 3. 残留与知情项

1. **P1-6 部署演练**：systemd 单元改动无法在本机验证，须在目标机 `systemctl start
   acme-renew` 实测 exit 0（步骤已写入报告与单元注释）；
2. galhint.test.js 基座补了 `_resultStale(){return false;}`——该套件用裸对象而非合并 App，
   属测试基座对合并契约的对齐，非生产行为变化；
3. 20 号报告的 P2×34/P3×165 未在本轮范围内（除与 P1-1 同根的 P2-10 随根治一并落地）；
4. 全部改动仍未提交（延续 19 号报告的提交建议——当前工作区累计 ~9300 行插入，建议尽快
   分主题提交固化）。

— 第六轮修复主线，2026-11-07
