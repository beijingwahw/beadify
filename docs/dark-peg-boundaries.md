# Dark material versus an actually empty peg in the guide

The digital pegboard uses a near-black work surface. Some very dark catalog colors may be visually indistinguishable from the empty pegs alongside them at short phone heights, even though the paper is unambiguous and the currently selected row gets its normal highlight. Measure first on at least two authored-real transparent photo inputs with actual dark materials in the final physical chart, at the phone 320 CSS width, short landscape and desktop. A positive opportunity requires a measurable darkness response on both photos, at least 6 real unconfirmed dark pegs locally four-adjacent to transparent cells and no existing distinct local contour at the same screen scale. Synthetic foreground/empty patterns calibrate the observation but do not count as a photo. The plain opaque NASA demo is the unaffected control.

One possible intervention: a thin neutral, inset edge on only an unconfirmed near-black actual material adjacent to a same-board transparent cell. Leave transparent pegs empty and keep the same RGB center of that material. Do not outline outside the acrylic board or across another board's seam; leave amber current-row highlighting, color-isolation emphasis, amount, stock and paper completely unchanged. A dark outline is a reading cue, not a simulated change of bead finish. Use [W3C’s non-text contrast guidance](https://www.w3.org/WAI/WCAG22/Understanding/non-text-contrast.html) as a reason to compare tested painted pixels as well as wording and nominal colors. It warns that thin anti-aliased marks can lose contrast; a CSS color ratio is not a product compliance claim. Measure whether the change is discernible for boundary but leaves centers and non-targets exact. Verify no new gesture, real confirmed rows, PDF bytes and default full photo chart remain unchanged. If substantive boundary cues cannot be measured on two native browser photos, document the limitation rather than adding a decoration.

## 首个原型与第二轮门槛

真机代码在 Chromium 568×320 发现手持设备与摄像机两个真实透明图纸分别有 45／81 颗非当前行的暗豆与空格混在黑色板面，基线边缘高值的中位对比约 1.06。原型的读数在两者上达到约 3.02／2.88 且中心逐像素不变，然而 Linux Firefox 该短屏上下文实际是 **1×** 设备像素密度，1px 宽的框和中心像素无法稳妥分离。色号视觉中心改变，有些行边缘的抗锯齿也采到相邻现役行。原型**不发布**，不能用多跑 Chrome 掩盖低密度条件。

下一次只改几何保障，不反馈微调颜色：整格四边在描边外部保留 1 个设备像素，如果扣掉最大线宽后深色内核半径不到 1.35 个设备像素，回到现有无框画法。与品牌、浏览器名、照片与相应代码无关。仍要求真实两照片至少 10 颗本来难分的暗珠出现高于 1.75 的本地边像素，而所有实测暗珠中心和当前行、专注某色时的画布逐字节相同。在精度不足而回退的整板图要逐字节不变，不把回退说成效果变好。加入标准 DPI 的桌面 Firefox 正常有足够格大小作为独立条件，以及高 DPI 短屏和手机竖屏。硬边界（实物色号、透明、PDF、本机确认和强制色外壳）继续逐项验证。这不是更改实体颜色或无障碍全面合规承诺。

## 通过的受限做法：保住豆子中心，把真实留空和极暗实物分开

同一工作台、同一实物材料和原作透明通道，旧图在 568×320 Chromium 的样照中没有能明显区分空格的暗边。增加了设备像素门槛的新版，在两张真实照片为 40 颗（手持设备）及 70 颗（摄像机）非当前行的暗豆找到可见边。320×568 的 Chromium 是 45 颗／81 颗，Linux WebKit 568×320 是 42 颗／73 颗。浏览器不同，不能把数字当作更多独立照片或硬件能见度。本测验判定「有可见边」为同一个物理豆附近某个采样像素的相对亮度对比达到 1.75；相较保守的邻边第 80 百分位中位值，Chromium 短屏两案从约 1.06 提高到 2.06 与 1.68。不说通过了 WCAG 对所有展示元素的全部对照。

Linux Firefox 真正短屏 1× 时不够像素，严格回退，整张工作画布与原版逐字节一致；同一个桌面 Firefox 1×、物理格较大时两案各有 45／81 颗能区分。强制色模式和减少动态效果的额外 Chromium 短屏也通过。所有实测暗豆中心、正在拼的本行、点名跟随的单色画布、实物色号、真确认行、全部纸本都精确不变。完全不透明的 NASA 示例在所有视口的整张画布也完全一致。只改变有足够实际像素的屏幕边缘指示，不影响实体烫印、要买的材料或 PDF。

[独立浏览器证据](benchmarks/dark-peg-boundaries-results.json)。实际数值包括两个真实透明蒙版的来源（并非自动抠图评估）、七组场景配对：Chromium 320×568、568×320、1366×900，短屏 Firefox 与 Linux WebKit，另涵盖桌面 Firefox 与强制色测试。复跑从 tools/dark-peg-photo-fixtures.json 找原始 SHA 与作者，tools/browser-dark-peg-boundaries.js 走各自真实文件和纸本按钮，然后用 python tools/audit-dark-peg-boundaries.py 把两版各个浏览器的数据对照。21 个浏览器／场景对中只有两张独立探测照片和一张不应变的公开 NASA 对照。照片、作者图像和手部样本没有进入发布包。
