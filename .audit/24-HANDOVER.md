# 第九轮：悬而未决全数闭环 + 分主题固化 + 交接建议

> 日期：2026-11-07。**输入**：23 号报告 §5 的全部悬决项 + 「131 条未提交工作区」固化建议。
> **方式**：主线单线处置（无并行代理需求——四项悬决均为决策/验证/文档类，非修复面）。
> **门禁（处置完成后亲测）**：`npm test` → **All tests passed（54 套件 + smoke，oracle 套件入列）**；
> `npm run lint` → 0 错 0 警；MUTATION 残留 0；`.tmp` 残留 0；版本四门自洽（public/ 未动，
> 无需再 bump：app.js ?v=02ec7fb3 / style.css ?v=31eb538b / CACHE beadify-d223db46 维持）。

## 1. 悬决项逐项闭环（23 号报告 §5 → 处置与证据）

| # | 悬决项 | 处置 | 证据 |
|---|---|---|---|
| 1 | gen_reference.py 版本断言未运行时验证 | **真跑闭环**：新增 `test/oracle.test.js`，桩 `colour`/`numpy` 包（版本可注入、含 appearance/difference 子模块覆盖顶层 import）以 `python -I` harness 按 importlib 加载**生成器真身**执行 `assert_pinned_versions()`，三场景全真跑：A 匹配放行 / B colour 9.9.9≠0.4.7 拒绝（报错点名双版本）/ C requirements.txt 缺包拒绝。锁定值从 requirements.txt 现读，换版本套件自跟随。**变异验证×2**（`ver!=want`→False 必红、`want is None`→False 必红，恢复后绿，`grep "if False"`=0） | 套件输出 + 本轮亲测；python 缺席环境按 golden 先例显式跳过 |
| 2 | golden-image 首次真跑 | **首跑即满分**：本机装 playwright 1.65（`npm i --no-save`，零依赖哲学不破）+ chromium，`npm run test:golden` → **3/3 逐位一致（maxΔ=0，off-ratio 0.000%）**。同时实证：八轮全部画家邻接改动确实未触及三个画家输出（A7 只读评估的正确性得到运行时确认）、基线与同机字体栈逐位吻合 | 运行输出三行 ok；无 .actual.png 产出 |
| 3 | server.js 限流 TypeError 包装决策 | **决议：保持 fail-loud，无需新包装**——分发链 `.catch`（server.js:1155-1166，本轮加注锚）本就把任意路由层抛出（含 hit() 的 TypeError）以「记栈 + 500 + 兜底 end」落地，进程不崩、限流不会静默失效；首跳 TypeError 八条路径已由 test/ratelimit.test.js:17-24 钉死。原悬决的「如需统一转 500 应在路由包装层接住」实为既有结构，无需动作 | 注释锚 server.js `.catch`；单元钉 ratelimit.test.js |
| 4 | run.js 单套件参数 CI 采纳 | **采纳为开发者入口而非 CI 拆分**：CI 的 coverage 步骤本就以 `node test/run.js` 为退出码源（全量单进程语义正确）；拆单套件进 CI 反而丢矩阵整体性。落地：`npm run test:one -- test/xxx.test.js`（package.json 脚本）+ README 命令表一行；本轮 oracle 套件已用该通道实跑验证 | package.json scripts + README:18 |
| 5 | 20 号审计三档清零 | 前轮已闭，无动作（P0×10 一~四轮 / P1×9 六轮 / P2×34 七轮 / P3×165 八轮） | 23 号报告 §3 矩阵 |
| 6 | 131→132 条工作区未提交 | **分主题七连提交固化**（见 §2），工作区仅余本报告所属 `.audit/`（最后一笔 docs 提交收编） | `git log --oneline -7` |

## 2. 提交固化（七连，主题互斥、总量 132 条状态）

| 提交 | 主题 | 范围 |
|---|---|---|
| 29c4b2e | fix: 后端健壮性硬化 | server.js/db.js/dev-server.js/lib×13/schema×3/.env.example |
| bc1c2a2 | fix: 前端正确性与可用性 | public/**（js/css/html/manifest/sw/fonts/assets） |
| 455630b | fix: 工具链硬化 | tools/**（含 oracle/、移除 resolve-check/verify-split） |
| b43754b | test: 回归钉死扩至 54 套件 | test/**（含 golden 基线三张、mock-redis、helpers） |
| 22e6f7e | ops: 部署资产固化 | deploy/** |
| 9e154b4 | chore: 元数据 | package*.json/README/eslint.config.js/.github//.gitignore/.gitattributes |
| （本笔） | docs: 审计全档归档 | .audit/00-24 |

**如实说明**：七/八两轮对同一文件的改动在工作树已不可按轮次拆分，故按**子系统主题**切分而非按轮次；
中间提交不保证逐笔可 bisect 绿（如 C1 含新 server.js 而 C4 才带其测试），**HEAD 为唯一门禁态**（已全量验证）。
`.audit/` 首次入库：审计链是交接核心材料，随码走；若不想入库，`git rm -r --cached .audit && echo .audit/ >> .gitignore` 一笔可退。

## 3. 交接建议（按优先级）

1. **建远端并首推**：仓库当前**无 git remote**（CI 含 golden job 从未在任何地方真跑过——本机首跑见 §1.2 只是本地闭环）。推到 GitHub 后 CI 将自动执行：双 Node 矩阵 + postgres 18 服务 + `npm audit --omit=dev` 门 + coverage 即测试 + lint + dispatch 式 preheat/golden job（ci.yml 全部就绪）。**push 属外发动作，须你本人执行/确认**。
2. **oracle 锁定环境重生成流程**（何时换 colour-science/numpy 版本时）：`pip install -r tools/oracle/requirements.txt` → `python tools/oracle/gen_reference.py`（版本断言首跳把关，本套件已三场景真跑钉死）→ 重测 test/appearance.test.js 容差 → 三步一起提交。`.venv-oracle/` 空壳可删可续用（已 gitignore）。
3. **线上 PERF-BASELINE 复测**：deploy/PERF-BASELINE.md 已写复测口径专条；服务器侧部署后按条复测一次，把「口径」变成「数据」。
4. **运维三待办**（deploy 侧已备齐钩子位/注明）：ESA v6 白名单官方清单、单机告警通道接入、OSS bucket（DEPLOY 手册「未实施」显式标注处）。
5. **playwright 本机留存说明**：`npm i --no-save playwright` 不改 package.json/lock；chromium 装在用户缓存。将来跑 `npm run test:golden` 直接可用；`npm ci` 不会清掉它（node_modules 重装才会，届时一条命令重装）。
6. **下一轮审计建议**：20 号全量重遍历已闭账（三档全零）。若继续，建议开 **P4/全新全量重遍历**（以 24 号报告为基线），或转入「性能/安全专项」（PERF 复测 + npm audit + OG 渲染池线上观测）。
7. **版本纪律提醒**：任何 public/ 文件改动后跑 `npm run version:bump`，否则 version/preheat 门自红（八轮两次撞上，均为自洽门拦截，机制有效）。

## 4. 本轮门禁与残留

- 门禁：npm test 54/54 + smoke 全绿、lint 0/0、golden 3/3（maxΔ=0）、oracle 三场景真跑、变异残留 0、.tmp 残留 0。
- 残留：**代码与流程侧无**。仅 §3.1（远端首推须本人执行）与 §3.3/3.4（服务器侧运维动作）为仓库外待办，已在交接建议中留位。

— 第九轮收尾主线，2026-11-07
