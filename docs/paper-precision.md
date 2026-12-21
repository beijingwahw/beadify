# 纸本精度：孔位、黑白图、实物孔距

彩色 PDF 保留单击下载。相邻的「纸本选项」可以单独选择黑白省墨版，或按实物孔距输出。纸本和引导拼搭使用相同的全图板号与每板本地坐标。黑白版每格只画细轮廓与数字，按该页或总图例仍能查到每个品牌色号和数量；选纸本样式不会改图纸。

## 检查手边拼板

按相邻孔中心而不是珠子直径计算孔距。量连续 11 个孔中心的首尾距离再除以 10，输入 2–6 毫米中的实测值，最多两位小数。可视 PDF 矢量在 [PDF 的默认用户坐标中为每英寸 72 单位](https://opensource.adobe.com/dc-acrobat-sdk-docs/library/interapp/IAC_API_CoordinateSystems.html)，图纸用同一换算画格距和两条垂直 50 mm 线。实际打印选 [实际大小 / 100%](https://helpx.adobe.com/uk/acrobat/desktop/print-documents/set-up-and-print-pdfs/page-size.html)，不要选适应纸张；先在首页量横竖两条 50 mm。只要一条不对，就先检查打印机/阅读器缩放，不要把它当作实物原寸。极小孔距的原寸版数字也小，可以另外下载易读的常规分板图。

## 实证

```sh
node test/run.js paper-precision.test.js
# 启动本地服务后，验证 320px 手机窗口中的文件下载和输入校验。
node test/workspace.browser.js --paper-only
```

真实 NASA 地球示例：48×48、4 块拼板，三种格式均为同样的 5 页 A4，所有实际珠格的序号顺序完全一致。单元测试从 PDF 内容的矢量坐标验证 2.6 / 5 / 6 mm 的模板比例、双向 50 mm 标尺和超范围拒绝；页面用 Poppler 渲染逐页检查。以 110 DPI 灰度栅格作为纸面暗度估计，同一张彩色与省墨图纸的四个板页，平均等效暗覆盖由 14.05% 降至 4.89%（约降 65%）。该数字不是打印机实测墨耗，物理出纸尚未校验。

## US Letter without changing the A4 default

The optional paper panel accepts North American Letter (8.5 × 11 in; 612 × 792 PDF points) as specified by [PWG 5101.1-2023](https://ftp.pwg.org/pub/pwg/candidates/cs-pwgmsn21-20230915-5101.1.pdf#page=20). Quick “分板 PDF” still emits the original A4. If you choose physical peg pitch, the panel shows the grid's approximate rectangular footprint at that center-to-center distance; this does not include frame/board edges, empty areas outside the grid, or heat deformation. Exact pitch remains independent of paper size. When a large board and its colors cannot share the page, the remaining legend continues on a later page instead of shrinking the beads.

The repeatable tests are `node test/run.js letter-paper.test.js` and `node test/letter-paper.browser.js` against a locally running checkout (Chromium, Poppler tools, output directory named in the browser script). Two uncompressed A4 checksums are pinned from the prior release, and the real default A4 download remains byte-identical after a Letter export. A dense 300-color fixture confirms the full legend survives continuation. In the real four-board NASA screenshot run, Letter / 6.00 mm / low ink produced six pages with exactly four board rulers. Independent 300 dpi Poppler raster measurement put each bar at 50.038 mm and 96 hole intervals at 6.001 mm on average. This does not verify a printer or driver; choose Actual size / 100% and measure the printed bar.
