# A short digital workbench needs one clear physical row number

A horizontal phone exposes the real board at 568×320 but its pegs are small. Can adjacent canvas labels for the current row and 5-cell landmarks overlap in a real drawing? Check with the bundled original photo, actual board and real keyboard to browse a row just before or after a 5-step guide. Measure each canvas label’s own glyph extent from the renderer, not only the DOM canvas size. Validate common portrait 320×568, desktop 1366×900 and landscape, optionally numbered guide. A useful correction keeps the active row number legible at short heights, gives desktop numbers enough weight, and draws only other numbered landmarks that can fit without covering the active one. Current row should remain the only highlighted coordinate; pegs, highlight, grid, actual board split, row confirmations and PDF remain unchanged. No new button, automatic navigation, offscreen hint or tactile claim. Use screenshots before and after and measure actual overlaps + typography contrast/size, not a universally best-looking claim. Exercise high contrast and reduced motion if this changes the actual visual layout.

## 实测：先看清当前行，不增加按钮

Chromium 以相同 NASA 实拍及 48×48 图纸，经真实纸本下载、打开拼搭，在第 1 块板浏览到第 6 行。原版横屏 568×320 的两个读数第 5 行和第 6 行挤在一起，字形实测有 0.62 CSS 像素高的重叠；选中行只有 6 像素字号。现在先放从现有导航来到的行号，再放不会相碰的参考行，横屏选中行提为 11px。在 320×568 更拥挤的竖屏中，开或关图例编号时过去都没画板旁当前行；现在两种状态都画 11px。1366×900 的实拍由 10px 到 15px。当前位置仍有清楚的小片暖色，材料珠子与坐标没有被装饰盖住。

五个真实配置的中心画布 RGBA、格点、掌握中的板、行号、未确认的实际状态和下载 PDF 逐字节相同；包括横屏强制色板、均设置减少动效。刚完成的 PDF 下载收条留在上一个工作台，不再压住当前实物板；真正选了一份破损照片导致的读取错误仍随手可见。当前行仍然可在原有「引导拼搭」导航中查看，无新增操作。现场测试使用 Chromium 158；没有声称实体手机、打印机、辅助技术人测或硬件兼容。

运行 tools/browser-assembly-coordinate-framing.js，指定本地回环服务器与可选截图目录。两个阶段的绝对几何、各字体边界与像素摘要见 [逐视口实测](benchmarks/assembly-coordinate-results.json)。截图仅验证视觉，数据和素材的许可不改变。
