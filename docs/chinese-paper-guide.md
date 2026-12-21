# PDF 的中文拼搭指引

PDF 首页把中文指引与原有英文、分板地图和总色卡并排放置。每板把「在下方图例查找色号」放在本板色表旁，不和 100% 孔距提示、珠格或打印边线争位置。原寸版提示按实际尺寸打印并量两条 50 mm 标尺；更换版明确只配合最近一次完整图纸使用。中文图例续页也有导航标识。珠格里面仍是同一套数字，色表仍是实体品牌色号。没有新增选项或打印步骤。

完整原文件名（含中文及补充 Unicode 字符）用标准 Unicode PDF 标题元数据保存，不是图片水印。首页只印简短的 ASCII 名称或品牌名，不保证印出所有 Unicode 名称。仅为固定中文指引嵌入小量向量字形，不依赖读者系统字体，不把整页变成图片。PDF 可搜索这些中文指引。生成图纸时不会请求这份字体；导出时才用它，离线缓存安装必须已经拿到与本版匹配的字形。

字形依据 [Noto Sans CJK SC 2.004](https://github.com/notofonts/noto-cjk/tree/Sans2.004) 并按 [SIL OFL 1.1](../licenses/beadify-paper-guide-OFL.txt) 随附许可，PDF 内使用独立字体名。原始 OTF SHA-256 为 `2c76254f6fc379fddfce0a7e84fb5385bb135d3e399294f6eeb6680d0365b74b`，用 `python3 tools/build-paper-guide.py /path/to/NotoSansCJKsc-Regular.otf`（需 fontTools）再生本地精确字形。生产不依赖 Python，不上传字体或照片。PDF 的 Type 3 和 ToUnicode 机制见 [Adobe PDF 参考](https://opensource.adobe.com/dc-acrobat-sdk-docs/pdfstandards/pdfreference1.7old.pdf)。

## 可复跑

- `node test/run.js chinese-paper.test.js`：A4 / Letter、彩色 / 省墨、常规 / 原寸、完整及替换页。除标题及附加中文行，所有页命令与原输出一致，包括孔位置、编号、色号、计数及 50 mm 尺标。300 色验证续页。
- 运行本地服务后，`BEADIFY_PAPER_FIXTURE_OUT=/tmp/paper node test/chinese-paper.browser.js`：320px 浏览器断网、1366px 在线，从同一实际照片通过页面按钮下载 A4 及 Letter 原寸。用 Poppler 独立确认中文字能提取，有中文和 emoji 的标题元数据正确，页尺寸和实体标尺数量无误。
- `BEADIFY_ROLLOUT_ASSET=paper-guide-sc BEADIFY_ROLLOUT_KIND=missing node test/offline-update.browser.js`：整版本安装若缺必需的打印字形，保留原离线版本、图纸及 PDF。测试使用受控本地浏览器，不是实际打印机、人工拼搭或 PDF/UA 声明。
