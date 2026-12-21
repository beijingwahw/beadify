# beadify 图像/颜色科学审计 · 04 流水线组

只读逐行审计。范围：`public/js/` 下 pipeline / renderer / worker / colormath / colorscience / resample 六个文件。
被引用但不在本次范围内的依赖：`appearance.js`、`advisor.js`、`brands.js`、`app*.js`（结论中涉及处已标注"依赖侧未审计"）。

## 覆盖清单

| 文件 | 总行数 | 实际读取行范围 |
|---|---|---|
| public/js/pipeline.js | 697 | 1–697（全量，读到末行 `export {process,pickSubset,pickSubsetLegacy};`） |
| public/js/renderer.js | 412（wc -l 报 411：末行 `}` 无结尾换行） | 1–412（全量，读到真实末行） |
| public/js/worker.js | 120 | 1–120（全量） |
| public/js/colormath.js | 335 | 1–335（全量） |
| public/js/colorscience.js | 28 | 1–28（全量） |
| public/js/resample.js | 61 | 1–61（全量） |

审查维度：①算法正确性 ②数值稳定性 ③性能 ④Worker 通信 ⑤健壮性 ⑥升级机会。

---

## P0（严重：输出错误数据 / 崩溃）

无。核心色彩数学（sRGB↔Lab、CIEDE2000 按 Sharma 2005、box 重采样、Floyd–Steinberg 蛇形扩散核、两阶段匹配器的窗口代数）逐条核对均正确。

---

## P1（重要缺陷）

### P1-1 · worker.js:53 — scanDone 回传「实时」调色板 token，而非计算时快照，陈旧结果会被当作新调色板分数接受

- **位置**：`D:\beadify\public\js\worker.js:53`
- **问题**：`startScan` 在入口对调色板做了快照（第 42 行 `const pal=PAL_CTX;`，注释明确"an init arriving mid-scan must not mix palettes"），但完成消息回传的是**回传时刻**的 `PAL_TOK`。若扫描进行中一条 `init` 切换了调色板，则：结果是用**旧**调色板算的，token 却是**新**调色板的 —— 主线程的 token 门（worker.js:19-23 注释所述机制，`done` 路径在第 89 行 `const tok=PAL_TOK` 处快照，是正确写法）会**放行**这批陈旧分数，而不是按设计丢弃。恰好与 `done` 路径的正确做法相反，属于同一意图下的实现遗漏。
- **证据**：
  ```js
  const pal=PAL_CTX; // snapshot: an init arriving mid-scan must not mix palettes   (L42)
  ...
  if(i>=total){self.postMessage({type:'scanDone',results,seq,tok:PAL_TOK});return}  // (L53, 实时值)
  ```
- **修复**：在 `startScan` 入口同时快照 `const tok=PAL_TOK;`，`scanDone` 回传该快照（与第 89 行 `process` 路径一致）。

### P1-2 · renderer.js:68 — setZoom 垂直锚点用整高 `_vh-ruler`（底边），水平用半宽 `_vw/2`（中心）：每次按钮/按键缩放视图垂直跳变约半个视口

- **位置**：`D:\beadify\public\js\renderer.js:68`
- **问题**：注释称"anchor the viewport-center bead"。反解锚定屏幕点：水平 `fx` 求解自 `panX=ruler+fx*nc-_vw/2`，锚定珠子落在屏幕 x=`_vw/2`（中心，正确）；垂直 `fy` 求解自 `panY=ruler+fy*nc-_vh`，锚定珠子落在屏幕 y=`_vh`（**底边缘**）。两轴不对称，无任何合理解释（标尺在第 254-258 行绘制于**顶部** y=11，"避开底部标尺"不成立）。数值验证：vw=1000, vh=800, ruler=22, cellz=14, panX=panY=100, nz=2 → 缩放后锚定珠屏幕 y=800 而非 400。当内容高于视口（常见情形）时每次 `setZoom`（缩放按钮 / ± 键）纵向漂移约半个视口高度。
- **证据**：
  ```js
  const fx=(this._vw/2-ruler+this.panX)/cellz,fy=(this._vh-ruler+this.panY)/cellz;  // L68
  this.panX=ruler+fx*nc-this._vw/2;this.panY=ruler+fy*nc-this._vh;                  // L71
  ```
- **修复**：垂直改为对称写法 `fy=(this._vh/2-ruler+this.panY)/cellz`（或两轴统一用可用带中心 `(vw+ruler)/2 / (vh+ruler)/2`）。

### P1-3 · renderer.js:341-345（及 391-399）— exportCanvas 图例路径对陈旧索引零防护：`PAL[pi].name` 直接解引用可抛 TypeError，导出功能崩溃

- **位置**：`D:\beadify\public\js\renderer.js:341-345`（测量循环）、`renderer.js:391-399`（绘制循环）
- **问题**：同一函数的珠子绘制循环对陈旧索引有显式防护（`renderer.js:371` `const bead=PAL[idx];if(!bead)continue;`，且 `renderer.js:146` 注释承认该状态真实存在："stale index while a palette-switch regen is in flight"）。但图例测量循环与绘制循环都没有该防护：调色板切换重生成进行中导出时，`counts` 中越界索引使 `PAL[pi]` 为 `undefined`，`PAL[pi].name` 抛 TypeError，整个导出（含 `exportPngBlob` 的 Promise）失败。
- **证据**：
  ```js
  for(const[pi,cnt] of counts){
    e.font='11px sans-serif';
    textW=Math.max(textW,e.measureText(PAL[pi].name).width);   // L343, PAL[pi] 可为 undefined
  ```
- **修复**：两处循环均加 `const bead=PAL[pi]; if(!bead)continue;`（与 L371 同款防护），或导出前由调用方校验 counts 与当前调色板一致。

---

## P2（改进建议与升级机会）

### 算法正确性

**P2-1 · pipeline.js:677（配合 563-573）— perfect 档（无库存/无限色时）沿用 medium 档的 4-bit LUT 近似匹配，"最佳"档的匹配输入被量化到 ≤2/255/通道**
`else { // Tier 3 · best` 注释承诺 "+ CIEDE2000"，但 `let pi=REM?takeAt(r,g,b):(SUB?matchAt(r,g,b):nearestLUT(r,g,b))` 中无 REM、无 SUB 的常见路径走 `nearestLUT`，其 cell 索引 `(r>>2)<<12|...` 把匹配输入量化到 64³ 立方体中心（L566-571）。FS 误差按真实 buf 计算（L681）所以扩散不自败，但**选珠**输入带 ≤2/255 噪声，medium 与 perfect 的差别实际只剩 dither。建议 perfect 档直呼 `matchAt`（或把 LUT 精度做成档位参数）。

**P2-2 · pipeline.js:626-627 — 洪泛区域均值在 gamma 编码域求平均，与全项目的线性光策略不一致**
`const mr=(sumR/mc+0.5)|0,...;s2[p*4]=mr` 对 sRGB 编码字节求均值，L667 再经 `srgbToLinear` 转线性。这正是 resample.js 头注释（1-9 行）声明要避免的错误；因 FLAT_T=10 区域近乎平坦、误差小，但与项目自身的色彩学承诺矛盾。建议对线性值累积均值后经 `linearToSrgb255` 写回。

**P2-3 · colormath.js:229 / 281（配合 249、315-317）— 预筛"ΔE94"用查询色单侧 chroma 加权，且 4× 剪枝界是经验校准而非可证界**
`const wC=1/(1+0.045*C1),wH=1/(1+0.03*C1)` 只用查询色 C1；CIE94 的 SC/SH 定义在**两色均值** chroma 上。再叠加 ΔE2000 的 RT 交叉项可显著缩小总差，`ΔE94 ≤ 4·ΔE2000`（`thr=16*minD*minD`）只在 bead 色域上被 816k 采样对校准（L211-213 注释自认"calibrated bound"）。换色域/极端查询理论上可能漏掉真最近色。建议：把界放大到带安全系数、或改用均值 chroma 的真 ΔE94 以收紧可证性。

**P2-4 · renderer.js:268 — rotateGrid 非 90 倍数角度静默按 270° 分支处理**
`const n=(((rot||0)%360)+360)%360;` 后只判 `n===180`、`n===90`，`else` 兜底即 270 映射（L278）。rot=45 或 90.5 会得到一次 270° 旋转的"展示数据"。建议先校验/取整到最近 90 倍数，否则抛错。

**P2-5 · pipeline.js:301-314 — interchangeRefine 只做等量交换，chosen<K 时空预算位从不尝试纯增**
greedyRefill 以每 13 点抽样投票（L92）停止时 `chosen.length` 可小于 K，而精炼阶段每轮 `const trial=chosen.concat([cand])` 后必删一名（`if(m!==ev.drop)`），集合规模恒定。全样本 ΔE2000 目标与抽样投票不一致时，存在"加一珠降误差"却永远不会被探索。建议 `chosen.length<K` 时先评估纯增（无删）分支。

### 数值稳定性 / 健壮性

**P2-6 · pipeline.js:661 — gridW·gridH=0 的 perfect 档：`colSet.size/(total*0.15)`=0/0=NaN，最终返回 `dither:NaN`**
`const rich=Math.max(0,Math.min(1,colSet.size/(total*0.15)))` 在 total=0 时 NaN；`strength=Math.max(0.35,Math.min(1,1-0.65*flatPull*(1-rich)))`（L663）各级 Math.min/max 遇 NaN 全传染，L694 把 NaN 作为 `dither` 返回给调用方展示。建议 total===0 时早退或固定 strength=1。

**P2-7 · pipeline.js:165/197/424 — 非整数 maxColors 未被 process 归一：`Float64Array(K*3)` 截断造成中心错位与 NaN**
worker 侧有 `maxColors:msg.maxColors|0`（worker.js:98）防护，但 `process()` 自身不归一：`o.maxColors=10.5` 通过 `o.maxColors<palN` 检查进入 `pickSubset`，`new Float64Array(10.5*3=31.5)` 长度截断为 31（非抛错），第 10 号中心读到 `centers[31]/[32]` 越界 undefined → NaN 参与质心与快照，行为靠 greedyRefill 兜底"碰巧"恢复。建议 process 入口 `o.maxColors=Math.max(0,Math.floor(o.maxColors))`。

**P2-8 · pipeline.js:377-381 + resample.js:21-24 — 均不校验 `src.length >= gridW*gridH*4` 与尺寸整数性**
Uint8ClampedArray 越界读返回 undefined：`src[i*4+3]<128` 为 false（当不透明处理），后续 NaN 静默传播成黑珠/坏匹配；resample 同理经 `LIN[undefined]`→NaN→`linearToSrgb255(NaN)|0`→0 静默变黑。建议两处入口做一次长度断言（坏输入应响亮失败，项目在 hex 解析上已采用同一哲学，colormath.js:22-26）。

**P2-9 · pipeline.js:594 — 未知 mode 字符串静默落入最重的 perfect 分支**
`if(mode==='basic')...else if(mode==='medium')...else{...}`——拼写错误（如 `'prefect'`）以最慢路径执行而不报错。建议 else 分支前显式校验 `mode==='perfect'`，否则抛错或回退 medium。

**P2-10 · renderer.js:218 — 热图值含 NaN 时 `.toFixed(2)` 产出 "NaN"，非法 fillStyle 被静默忽略，沿用了上一格的填充色**
`const a=Math.min(0.72,(Math.max(0,d-1)/14)*0.72).toFixed(2)` → `rgba(255,58,44,NaN)` 为非法颜色串，Canvas 不报错、保留旧 fillStyle，该格以后所有格都可能用错色。建议循环内 `if(!(d>0)||!isFinite(d))continue;`。

### 性能

**P2-11 · pipeline.js:667/676 + colormath.js:15-20 — 每像素 6+ 次 `Math.pow` 的 sRGB↔线性转换，无 256 项 LUT（resample.js:13-14 已有现成范式）**
dither 档每像素：`linearToSrgb255`×3（L676，3 次 pow）+ `labOf→rgbToLabInto→srgbToLinear`×3（colormath.js:50，3 次 pow + 3 次 cbrt）。512×512 网格即约 160 万次 pow。resample.js 已示范 `LIN=new Float64Array(256)` 正向 LUT；逆向可同样建表（正向输入连续但 8 位输出前可先量化）。预期省下 dither 主循环 20-40% 时间。

**P2-12 · colormath.js:90 — `labToSrgb255` 中 `t*t*t` 在真分支被计算两次**
`const g=t=>t*t*t>EPS_T?t*t*t:(t-16/116)/KAPPA;` 条件与返回各算一次立方。改为 `const c=t*t*t;return c>EPS_T?c:(t-16/116)/KAPPA`。该函数位于 metric!=='de2000' + gamutMap 的每像素路径（pipeline.js:537）。

**P2-13 · colormath.js:269 — 每次 `createMatcher` 都做装箱 `Array.from(order).sort(...)`；单次 `process` 最多构建 4 个 matcher**
pipeline.js:417（labNearest）、455（availLab）、442（subNearest）、163/328（snapNearest）每次都重排序同一 FLAB 的 L 列。数百色时单次排序不贵，但同一 process 内 L 顺序对 labNearest/snapNearest/availLab 完全相同，可共享一次排序结果（或缓存于 pal ctx）。

**P2-14 · worker.js:97 — 入站像素缓冲走结构化克隆整块拷贝，未用 transferable**
出站已正确 transfer（L103 `[out.result.buffer]`），入站 `src:msg.imgData.data` 每次作业复制数 MB。若 app 侧发送后不再复用原图像缓冲（依赖侧未审计，需确认），可 `[imgData.data.buffer]` transfer 归零拷贝。

**P2-15 · pipeline.js:501/519 — `buildGamutEnvelope` 自动检测开启后被重复构建一次**
L501 为检测建 `G0`，L519 `gm` 为真时对同一 `pal.LAB` 再建一遍 `GAMUT`。O(palN) 很小，但一行 `const GAMUT=gm?(gm===true?G0:CM.buildGamutEnvelope(pal.LAB)):null` 式的复用即可（注意区分显式 `gamutMap:true` 与自动开启两种来源）。

### 通信 / 渲染一致性

**P2-16 · renderer.js:129-131 — backing 面积上限用 `round()`，可越过 MAX_BACK_PX 数千像素；export 路径已为此改为 `floor()`（358-361 注释明说 Safari 16.7M 上限）**
`if(bw*bh>MAX){const s=Math.sqrt(MAX/(bw*bh));bw=Math.round(bw*s);bh=Math.round(bh*s)}` —— 两维各自进位时乘积可超上限（4097²=16,785,409 > 4096²=16,777,216）。export 路径 L361 已用 `Math.floor` 并写明理由，backing 未同步修复。建议同样 floor。

**P2-17 · renderer.js:192-194 — 高亮重绘范围 `vx=Math.floor(this.panX/cellz)` 遗漏标尺条左侧仍可见的格：这些命中珠保持变暗**
格 x 的屏幕坐标为 `ruler-panX+x*cellz`，可见下界应为 `x >= (panX-ruler)/cellz`；代码用 `panX/cellz`，把屏幕 x∈[0,ruler) 的约 `22/cellz` 列命中珠排除在重绘之外（变暗层 L190 覆盖全网格，重绘却跳过它们；标尺区无实底填充，这些珠实际可见）。垂直方向 `vcy` 用 `_vh` 全高则只是多画、无害。建议 vx/vy 与 `_drawHeat`（L211 有 `Math.max(0,...)` 且不含此偏移）对齐并按 ruler 修正。

**P2-18 · renderer.js:323-345 / 369-377 — 导出按「当前调色板」给陈旧 in-range 索引着色，无任何 token 校验**
L371 的防护只挡"越界"索引；调色板切换重生成窗口内，长度不变时旧索引会以**新**调色板颜色导出（屏幕 backing 因 `_backDirty` 机制天然用旧调色板，反而正确；导出是每次现画的）。worker 侧已有 `tok` 机制（worker.js:18-23），renderer 层没有对应钩子。建议 app 导出前校验 result 的 palette token（依赖侧配合）。

---

## 已核对无误的关键点（负空间，供复核）

- **CIEDE2000（colormath.js:100-133）**：与 Sharma et al. 2005 逐项核对——G 项、a′、h′ 归一、dhp 三分支、`C1p*C2p===0 → hbp=h1p+h2p` 特例、T/Δθ/RC/RT、SL/SC/SH、`RT·c·h` 交叉项，均正确；`pow7` 用乘法链，C≤~133 时 C⁷≈7.5e14 无溢出。
- **sRGB↔Lab（colormath.js:15-57）**：矩阵、D65 归一、`EPS_T=216/24389`、`KAPPA·EPS_T+16/116` 与 `cbrt` 在断点连续（0.206928 vs 0.206930，标准浮点差）；`labToSrgb255` 的逆变换与白点缩放正确（含注释所述 0-100 修正）。
- **createMatcher（colormath.js:262-331）**：pass-1 双指针停止条件 `d≥dL²` 成立；pass-2 窗口 `|dL|≤4·d*` 经 SL 上界（≤1.747）验证安全；`Infinity>=Infinity` 终止条件处理了 allow 全滤空；`d94sq` 跨调用陈旧值因 stock 单调递减而不可达（createScanMatcher L231/249 组合分析）。
- **重采样（resample.js:21-59）**：box 权重 `min(f1,i+1)-max(f0,i)` 精确；wsum>0 恒成立无除零；预乘/反预乘正确；1:1 快路径字节精确。
- **蛇形 FS（pipeline.js:682-687）**：镜像核对正确（RTL：7/16→左，3/16→右下，5/16→下，1/16→左下）；透明邻居跳过（L21）符合掩码语义；误差对未钳位 buf 计算（L681）是标准 FS。
- **k-means++/Lloyd（pipeline.js:195-230）**：D² 增量更新、空簇以最差点重播、`j>=n→j=n-1` 兜底均正确；tot=0（全同色）退化安全。
- **greedyRefill/interchange 的 LRU 列缓存（pipeline.js:180-194）**：插入序 LRU 的 delete+set 刷新正确，逐出重算幂等。
- **rotateGrid 90/180/270（renderer.js:272-279）**：三映射逐一验证正确；`new data.constructor` 兼容 Int32Array/Float32Array。
- **Worker jobId/transfer/错误路径（worker.js:82-119）**：单调 jobId 跳过陈旧作业、ack 先行、done 的 buffer transfer、try/catch 全覆盖、未知消息类型回 error 带 correlation id——除 P1-1 外均健全。

---

## 统计

| 级别 | 数量 |
|---|---|
| **P0** | **0** |
| **P1** | **3**（worker.js:53 scanDone token 快照缺失；renderer.js:68 setZoom 垂直锚点；renderer.js:343 导出图例陈旧索引崩溃） |
| **P2** | **18**（算法正确性 5、数值/健壮性 5、性能 5、通信/渲染一致性 3、跨层 1） |
