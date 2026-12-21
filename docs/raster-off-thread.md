# 大图采样移出界面线程：传输实验

目标不是追求理论算力，而是避免相机原片在第一轮转换时把绘图界面和取消操作一起卡住。先在 Chromium、手机视口和 4× 模拟 CPU 减速条件下，把同一张原照片工作 Canvas 的完整 RGBA 字节与 29 格产物都逐位校验。

```sh
# 先启动本地服务器，在本地用合法的大照片运行。
BEADIFY_BIG_PHOTO=/path/to/AS17-148-22727.JPG node tools/browser-raster-lab.js
```

| 输入 | 转移 Canvas 读出的 RGBA | 默认 ImageBitmap | 禁用预乘／颜色转换的 ImageBitmap |
| --- | --- | --- | --- |
| NASA Apollo 17 原照工作图 3918×4096 | RGBA / 采样一致 | RGBA / 采样一致 | RGBA / 采样一致 |
| 2320×3072 半透明渐变与孔洞 | RGBA / 采样一致 | RGBA / 采样一致 | RGBA / 采样一致 |

单轮原照测试，转移已读取的 TypedArray 主界面端约 148 ms，默认 ImageBitmap 创建约 1 ms；合成图约 84 ms 对约 2 ms。禁用预乘的路径反而较慢。这里只是伴随其它测试运行的实例，不可当成实测设备平均值，也不保证不同浏览器色彩管理一致。完整 RGBA 转移对浏览器两端的色管没有要求，是更保守的首次接入选择；后续若采用 ImageBitmap，还应先验证当前浏览器的半透明边缘一致性。实验 Worker 只由本地测试拦截注入，不进入网站的运行或离线资产。

## 已接入：大图后台制备与取消

超过 2048 像素长边的照片，第一次生成需要先取得原 Canvas RGBA，随后把同一个缓冲区转给独立 Worker。后台只做尺寸上限和已选择的透明遮罩，返回精确缓存；后续分页和实体配色仍走原管线。短边几百像素的小图不创建该 Worker。后台制备时界面显示「取消这次生成」，按 Esc 也可以取消；取消保留原照和原图纸，迟到结果不能覆盖新照片或重来的一轮。Worker 不可用时回原来的兼容路径。离线条件从缓存取得同一 Worker，没有把照片交给服务端。

使用同一张 [NASA Apollo 17 原片](https://eol.jsc.nasa.gov/SearchPhotos/photo.pl?frame=22727&mission=AS17&roll=148)、28×29、390×844 手机视口、页面 CPU 模拟减速 4 倍；紧邻的上一优化版与本版各跑三次交替：

| 生成过程中位数 | 原本在界面上缩图 | 这轮改为后台 |
| --- | ---: | ---: |
| 最长的重采样期间主线程任务 | 1819 ms | 244 ms |
| 从生成请求到重采样结束 | 1841 ms | 869 ms |
| 从生成请求到图纸可见 | 4327 ms | 3236 ms |

前后六次实际图纸的画布像素逐字节相同。纯读取 Canvas 仍可能产生长任务；这不是实体手机测评。离线生成、人工阻断 Worker 回退、取消后重试都在 Chromium 从真实文件选择器走过。复现：设置 `BEADIFY_BIG_PHOTO` 后运行 `node test/workspace.browser.js --photo-prep-only`；两版生成时序可用 `node tools/browser-exact-resample.js` 交叉对照。
