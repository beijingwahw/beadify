# 第八轮：P3 全数突破（世界级修复 + 回归钉死 + 9 代理并行）

> 日期：2026-11-07。**输入**：20 号报告 §3 的 P3×约 165 条（第五轮全量重遍历产出，第六/七
> 轮已清 P1×9 与 P2×34，本轮为该审计的最后一档）。**方式**：9 个并行代理按**互斥文件所有权**
> 分组（热点文件单一写者；跨组契约零个——本轮无跨文件挂点需求），每条按「先核实是否已被
> 前轮/先前尝试顺带修复 → 根治性结构修复或文档化取舍 → 回归测试钉死 → 变异验证（破坏→红
> →恢复）」四段式处置；主线负责整合、第三处 rawRequest 副本收编、全量门禁与逐条审计。
>
> **过程事件（如实记录）**：首波 9 代理中 A1/A4 完整交付后，其余 7 组在「5 小时使用上限」处
> 被杀，工作树留下半途编辑（语法全过、全量 46 绿/7 红，其中 5 红定位到具体半成品、2 红为
> 预期的版本未 bump）。限额重置后 7 组以「恢复感知」prompt 原样复派（先 `git diff` 判定
> 已完成/半途/未动 → 先修已知红 → 续做剩余），全部收敛。
>
> **门禁（主线亲测）**：`npm test` → **All tests passed（53 套件 + smoke，bump 后两次全量；
> 中途预检一次 51 绿 + 恰好 version/preheat 两个「版本未 bump」自洽门红，bump 后归零）**；
> `npm run lint` → 0 错 0 警（修掉 3 处代理遗留的 lint 尾巴后复验）；`npm run version:bump`
> 已执行两次（pdfwriter lint 修复后二次 bump自洽）——app.js ?v=02ec7fb3、style.css
> ?v=31eb538b、sw CACHE beadify-d223db46，version/preheat/sw/assets 四门自洽通过。

## 1. 分组与交付总览

| 组 | 文件域 | 条目 | 交付 |
|---|---|---|---|
| A1 lib 异步 | redis/cluster/ogpool/ratelimit + 各测试 + mock-redis + 新 ratelimit.test.js | 11 | 全修（含 redis 五分支补覆盖、TLS 子进程两腿、离散事件时钟重写墙钟断言） |
| A2 lib 数据 | static/sqlite/localpg/ogimage/png/pattern-data + 六测试 | 15 | 全修（设备名/q 值 406/APFS 折叠/超时 0/解压炸弹/rows 池逐字节不变/padding 交叉校验+`==null` 根修） |
| A3 server+基建+deploy | server.js/db.js/run.js/helpers.js/server.test/ct-quota/golden-image/deploy/** | 20 | 17 修 + 3 文档化（v6 白名单注明/告警钩子位/OSS 知情标注）；golden 泄漏项核验为第七轮已修 |
| A4 app.js 核心 | app.js + ui-app/p3-ui/assembly-race | 11 | 全修（INTERACTIVE_SEL 全角色门+WCAG 2.1.4 焦点态方案、_resetResultState 统一出口、看门狗队列深度豁免、hoverTip 缓存、多槽 rAF mock） |
| A5 features 数据面 | app-stock/app-cloud/cloud/localdb/app-editor + 五测试 | 19 | 18 修 + 1 文档化（available() 探针路由取舍）；两只半途红全收敛 |
| A6 features 导出面 | export/shopping/assembly/brands/advisor/cardpaint/shoppingimage/pdfwriter/compareimage + 八测试 | 20 | 全修（esc 全覆盖、双 300ms 锁、混拼 PDF 口径、死 uid 重算、CONVERT_CACHE 全表驻留、inflate 回充对拍） |
| A7 pipeline 渲染算法 | pipeline/renderer/worker/colormath/colorscience/resample/appearance + 十二测试 | 19 | 18 修 + 1 文档化（perfect+stock pow×3 逐位一致约束下知情保留；golden 基线只读评估=不可达） |
| A8 SW+HTML/CSS | sw/sw-register/index.html/style.css/fonts.css/manifest + sw/assets/fonts 测试 | 13 | 12 修 + 1 文档化（unicode-range 上游继承注记；maskable 构造性满足注记） |
| A9 tools 工具链 | bump-version/fetch-fonts/gen-icons/migrate-supabase/preheat-urls/gen_reference.py + 三测试 | 17 | 16 修 + 1 核实注记（version.test 双源镜像边界）；gen_reference.py 断言静态审查（本机无 colour-science） |

**合计 165 条：修复/补覆盖 149，文档化取舍 6，核验为前轮已修 2，另 8 条子项归并计入各组**
（分组清单以 20 号报告 §3 各段逐字拆解为准，覆盖核对见 §3 矩阵）。**变异验证 100+ 次**
（各组记录：A1×12、A2×7、A3×6、A4×13、A5×16、A6×17、A7×9、A8×20、A9×16，全部
破坏→红→恢复，`grep MUTATION` 全仓零残留）。

## 2. 主题级亮点（代替逐条流水，逐条证据见各组交付与 §3 矩阵）

- **协议/健壮性主线**：RESP 整数安全界、批命令上界、握手失败全类日志去重（注入时钟）；
  readBody 三分类（超时/断连/坏 JSON）+ 一行日志；GET/DELETE 廉价 id 校验前置到限流前；
  intEnv 空白值不再当 0；pickEnc q 值协商 + `identity;q=0`→406；Windows 设备名/尾点空格拒。
- **前端正确性主线**：快捷键全交互角色门（radio/checkbox 方向键与 Space 双触发族灭）+
  WCAG 2.1.4 焦点态最小合规；同步扫描补 catch + PAL_TOK 门（与 worker 路径同谓词同文案）；
  `_resetResultState()` 统一出口顺带修 loadFile 的 statColors/_genQuiet 历史漂移；看门狗按
  队列深度豁免（借扫描 12s 预算，真死 worker 仍有界自愈）；SW 跨代壳守卫（revalidate 结果
  不再原地覆写当前缓存）+ skipWaiting 询问通道（hasUnsavedWork 挂起 + pagehide 放行）。
- **数据安全主线**：本地画廊元数据化 + getPattern 懒加载（载荷不再全量物化）；删除失败墓碑
  回滚；restoreFromRecord 解码先行（半失败零状态变更）；IndexedDB 配额失败可见化；1e999
  收敛在输入边界（读侧形状不破坏）；pdfwriter inflate 回充对拍显式拒错。
- **算法主线**：抖动 rich 分母剔透明格（口径对齐，夹具钉公式 0.4854167）；availMemo 24bit
  单键 + stockRev epoch（>4096 色碰撞回归）；evalSet LRU churn 消除（ΔE 列预取，输出逐位
  不变由 B14 摘要钉住）；rotateGrid 响亮维度校验；ogimage rows 池逐字节不变复用。
- **测试有效性主线**：redis 五分支（TLS/SELECT3/AUTH 三参/ER_FULL/拨号超时）+ 离散事件
  时钟（cluster 四场景退避时长成为直接断言值）；runner 层 env 剥离 + TEST_KEEP_ENV 逃生口
  + 单套件参数；三处 rawRequest/rawGet 副本收编 helpers（sqlite.test 一处为主线收尾）；
  ogpool 活性断言确定性化；mock-redis 补惰性过期与忠实 SELECT。
- **工具链主线**：bump-version 注释感知 import 扫描（迷你 stripComments）；tmp 文件三件套
  （唯一名+启动清扫+失败自清）；migrate CLI 显式校验/错误细节保留/清单逐页追加；preheat
  有限重试 + 8MiB 体上限；oracle 生成器版本断言。

## 3. 覆盖核对矩阵（20 号报告 §3 逐段 → 处置）

| 报告段落 | 条数 | 全部处置证据 |
|---|---|---|
| lib/（16） | 16/16 | A1：redis×3（:336-352/:130-172/:69-79）、ratelimit（:114-121）、cluster×2（:76-86/:51-124）、ogpool（:54-63,:145-162）；A2：static×2（resolvePublic 设备名段/pickEnc+406）、sqlite（:49 平台集）、localpg（:21-26）、ogimage×3（:68/:25/:98-109）、png（:35-40）、pattern-data（:33 `==null`+padding 律） |
| server.js/db.js（3） | 3/3 | A3：readBody（server.js:153-205,:637-648）、id 前置（:717/:766/:915）、intEnv（db.js:29）——各配变异 |
| app.js（7） | 7/7 | A4：INTERACTIVE_SEL（:37-42,:842-853）、_runScan catch+token 门（:1848-1902）、_genQuiet/_resetResultState（:1221,:1208-1240）、看门狗豁免（:1354-1367）、hoverTip 缓存（:612-641） |
| pipeline/renderer（8） | 8/8 | A7：rich 分母（pipeline.js:777-785+钉子）、availMemo（:509-523）、evalSet churn（interchangeRefine+B14 钉）、perfect+stock【取舍记录 :796-807】、inStock 自防御、_drawHeat 钳制、图例同源（renderer.js exportCanvas filter）、_unbindHover（:69,:388-397） |
| features（26） | 26/26 | A5 14 条（app-stock :28/:204-215/:318-339、app-cloud :366-374/:45/:298-308/:438/:469-477、cloud.js :60-90、localdb :205-231/:332-346、app-editor :165/:222-271/:338）+ A6 12 条（app-export :112-117/:12-18/:365-371、app-shopping :98-121、app-assembly :188-201、brands :152/:266/:190-205、advisor :181-187、cardpaint :29-42、shoppingimage :46-57、pdfwriter :97-101/:188-195） |
| sw/sw-register（2） | 2/2 | A8：sw.js:244-265 跨代守卫、:172-185+sw-register.js:12-54 询问通道 |
| HTML/CSS/manifest（11） | 11/11 | A8 十条（index.html:25/:120-123/:146-151、style.css:46/:580/:307/:348-354、fonts.css 相对链路+头注、manifest :22-30 screenshots）+ A4 一条（WCAG 2.1.4 焦点态门，app.js:842-853 注释含取舍） |
| tools（11） | 11/11 | A9：bump-version :137-195/:269-278、fetch-fonts :91-136、gen-icons :18-27,:97-104、migrate :290-314/:102-108（ids-file 逐页追加为六/七轮成果+本轮双向钉）、preheat-urls :63-93/:181-189、gen_reference.py :41-72 |
| deploy（11） | 11/11 | A3：nginx.conf:84/:97/:40-44、esa-ip 头注+DEPLOY 交叉引用（注明式）、beadify.service:29-38、healthcheck:32-37 线上实取、DEPLOY「主动通知钩子位」小节+三 unit 指针、acme-renew:15-21、node-update-check:22-26、dns.md 第 6 步、DEPLOY OSS「未实施」显式标注、PERF-BASELINE 复测口径专条 |
| tests（~70） | ~70/~70 | 逐条归组：run.js/PORTS/HEAD-og/rawRequest×3/ct-quota/golden（A3）；sqlite/dbapi×2/localpg×2/static×2/og/p3-backend×2（A2）；redis 五分支/cluster×2/ogpool/mock-redis（A1）；ui-app/p3-ui×2/assembly-race×2（A4）；stock-ui×2/localdb/cloud/galhint/gallery-race×2（A5）；export-scale/compare-shopping×2/print-wait/mix/brands×2/advisor×2/xref/pdf-inflate（A6）；pipeline×2/corebench×2/colormath×2/resample/appearance/worker×3/p3-core×2/p3-render/rotate（A7）；sw base/assets×2（A8）；migrate×3/preheat×2/version（A9） |

**主线独立核验**：~30 处 file:line 锚点 grep 复核（pattern-data `==null`、INTERACTIVE_SEL、
_resetResultState、summaryOf、CONVERT_CACHE 容量、rotateGrid 校验、fonts.css 相对链路、
migrate CLI 校验、deploy 四文件 LF=0 等）+ sqlite.test rawGet 收编亲改亲测 + 三次全量
npm test + lint 复验。

## 4. 文档化取舍（6 条，理由均落在代码注释/文档注记）

1. **perfect+stock pow×3 保留**（pipeline.js:796-807）：REM 档直入 linearToLab 实测 youken
   408 色 2.55% 扩散态选珠不同，不满足「逐位一致才替换」约束；!REM 侧已直入。知情保留。
2. **localdb available() 探针与 per-op 路由**（localdb.js:328-331）：路由改吃探针结论会把
   一次瞬时失败永久锁进降级；现行「探针只决定宣称、操作照常尝试」。
3. **fonts.css unicode-range 重叠**（fonts.css:10-14）：上游字形数据原样，加注不改数据。
4. **manifest maskable 复用**（assets.test 注记）：gen-icons 内容收敛于中心圆，maskable
   安全区构造性满足，不臆造二进制。
5. **CONVERT_CACHE 选扩容**（brands.js:152/:266）：审计点名注释「repeat renders instant」
   失实——按表长+128 扩容使注释成真（LRU 行为测试改为容量无关验证）。
6. **deploy v6 白名单/告警/OSS 三条**：以「注明+钩子位」处置（官方清单归档完整性、单机
   单维护者知情、bucket 未建）——服务器侧实际接入需运维动作，仓库侧已备齐。

## 5. 残留与知情项

1. **gen_reference.py 版本断言未运行时验证**：本机 Python 3.14 有、colour-science/numpy
   无——`py_compile` 过 + 解析逻辑静态审查；下次锁定环境重生成 oracle 时首跑即验。
2. **golden-image**：本地无 playwright 按设计自跳（CI golden job 第七轮已修为真跑）；
   A7 只读评估结论：本轮全部行为改动对 golden 三用例不可达，基线无需重生。
3. **server.js 限流 TypeError 包装**（A1 交接）：hit() 对配置 bug fail-loud，RATE_LIMITS 全
   为合法常量不影响正常路径；如需统一转 500 应在路由包装层接住——留作后续决策。
4. **run.js 单套件参数**（A3 新增能力）：`node test/run.js <file>` 可用，CI 未接入（主线
   决策项）。
5. 20 号报告三档（P0 于第一~四轮、P1×9 第六轮、P2×34 第七轮、P3×165 本轮）**全部清零**；
   审计闭账。
6. 工作区仍未提交（累计 43 文件 +10672/−1822 + 大批未跟踪新文件，共 131 个状态条目）——
   建议尽快分主题提交固化。

— 第八轮修复主线，2026-11-07
