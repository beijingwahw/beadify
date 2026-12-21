# V2 轮廓重构：在原子事务里检查粗尺度

V1 的 2～4 珠事务精确保库存，却有两项实拍边轮廓退化：在原像素邻边上保极性，并不足以保住视觉整合后的同向轮廓。V2 不更改 V1 预注册结果，改用独立尺度约束，并把原有六张明确当开发集。

每个源/种子/候选在**完全不接触透明洞的邻域**中，先用可分离五点 [1,4,6,4,1]/16 算区域线性亮度，再用 CIE L* 进行 Sobel。取源图区域 L* 梯度幅值的85分位、至少1.5。只保护种子在这一格已经有、有足够量且与源对准45°以内的同极性证据：沿着源边方向的投影不低于种子的 80% 或阈值的 65% 二者较小，并保持 45° 锥内；保护的是已见证轮廓，允许并显示没有见证的情况。在没有近邻强源边的平坦区域，不让原子事务把梯度推过其种子值与阈值 1.20 倍的较大值。这是保守局部约束，不替代独立近/远色差、签名轮廓精度和召回。前台仅应展示真正达到联合指标的候选，原图纸可随时保留。

固定 V1 其余窗、算法和阈值，只比较有/无粗尺度，外加已冻结的 V1 两珠和现应用否决。对一次事务的 ΔY 只更新受影响的高斯支撑区和关联梯度，不重绘源图。保留遮罩、确认格、配额与三个拼搭计数；未满足给出拒绝，不偷偷换色。独立重新计算全部见证值，作为原子累积数值误差的门禁。真实实物色号和库存法沿用 V1，不草率用信心词。开发要求 V1 同一质量门禁；V2 可进入独立照片测试的额外前提：原有两项严重退化均消除、开发≥12/24、至少四类达标，且相比 V1 已通过的17项少不超过3项。独立确认必须在调参前冻结来源、预算和顺序，并做真实控件处理/撤销/导出门。

## 冻结确认集

[来源、原始字节哈希与顺序](../tools/coarse-motif-confirmation-photos.json)选6张没有在本优化器的6场景开发中出现的照片：阿波罗人物轮廓、阿耳忒弥斯地球边缘、苍鹭与波纹、积雪高度纹理、拱门国家公园星空和饱和花蜂。两张已用于大图导入计时、一张用于其它工作流，不借它们声称全项目从未见过。每张 1/4 板×12/24 色，固定品牌、seed、库存分布和阶段输入。确认门：≥12/24联合达标、≥4 张不同照片有达标设置、零严重近/远色差或边轮廓退化、零硬限制违规；不能只择优删掉未达标案例。在确认数据前冻结 V2 程序；不分享原照片和人物渲染。若通过，更进一步也只考虑用户明示的整理预览，应用后支持撤销，默认生成不变。

## 开发与冻结照片验收

| 新结构候选 | 正向结果／设置 | 不同场景 | 严重退化 | 孤珠绝对减少中位 | 横／纵连段减少中位 |
|---|---:|---:|---:|---:|---:|
| 开发集 | 21/24 | 6/6 | 0 | 59.5 | 41 / 35.5 |
| 冻结确认集 | 19/24 | 5/6 | 0 | 29 | 18 / 20 |

确认集中实测 1,188 次接受的原子板块事务，格点、每板色料配额、全局库存全部精确；横纵连段都未增加。开发失败的动物高尺寸案，带方向轮廓分数变化由 −0.04840 与 −0.04033 减到 −0.00855 与 −0.00456；确认集另一个旧核心反例，四板/12色苍鹭边缘变化由 −0.05305 到 +0.03837，孤珠仍少35颗。并非每个结果改善；例如固定色号最多24的另一张苍鹭安排未得到可提交事务，原局部算法更少孤珠的例子也保留。阈值不靠移除反例达成。候选部分中位 40.8 / 31.2 ms 是这台开发计算机里的单阶段时间，不是整站或手机等待。

开发 [完整结果](benchmarks/coarse-motif-development.json)，确认 [完整结果](benchmarks/coarse-motif-confirmation.json)。独立重算 24 个程序制作的掩模/轮廓夹具的 1,341 个带方向约束和 6,312 个平滑约束；另外 V1 的 48 个板内材料、透明、确认行和库存不足测试继续通过。这两类对照不等于实体拼搭。只有在真实网页控制、独立可行性关卡、明确人工采用和撤销路径均成立时才考虑可选候选；不开启自动默认。

```sh
node test/run.js coarse-signed-structure.test.js
BEADIFY_COARSE_MOTIFS=1 node tools/bench-board-motif-reconstruction.js FIXTURES OUTPUT
BEADIFY_COARSE_MOTIFS=1 node tools/bench-board-motif-reconstruction.js CONFIRMATION_FIXTURES OUTPUT tools/coarse-motif-confirmation-photos.json
```

### Cross-tab and temporarily unsaved making progress

On the same actual four-board Canid chart viewed in two same-origin tabs, the first tab's initial proposal would change board 2, row 1. Confirming that row through the other tab meant the first tab could no longer accept its stale proposal. Starting a fresh preview locked the changed scope, held both already confirmed rows fixed, and carried their progress into the independently keyed revised chart. Undo and local-save reload reproduced the exact original PDF and confirmed rows. This was checked in Chromium at 320 and 1366 CSS pixels.

The two-tab behavior was already correct. A separate controlled storage-limit case revealed a loophole in the same tab: a row that the maker just marked as placed could be offered for movement if the confirmation had not yet persisted. The optional feature now refuses to propose work for that chart while such a confirmation is awaiting save; it does not drop progress or modify the paper. When normal assembly navigation can retry the save, the next preview uses that row as a lock. This is a local storage-state test, not an assembly time claim.

Keyboard use exposed a smaller problem in the otherwise safe stale-preview path: the rejected Apply button lost its visible action but kept focus. It now moves focus to the visible recompute action without scrolling; pressing Enter checks the current two-row lock state in the same comparison. Chromium 320px and desktop replayed this with real tabs, with no change to the chart, stock or PDF safety checks.
