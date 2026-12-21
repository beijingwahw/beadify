# One deliberate press confirms one physical row

Verify whether holding a confirm key can be mistaken for several deliberately laid rows. Where the browser already reports a trusted auto-repeat sequence, do not make a person tap faster or ask them to learn a new shortcut. Use the real diagram from the built-in photo, ordinary assembly modal and trusted browser-level Enter/Space presses and repeats. Benchmark native focused button and non-interactive stage separately; trace actual local confirmation masks, not just the current navigation row. One hold should confirm at most one occupied row; separately released presses should retain their existing ability to deliberately confirm individual rows. Arrow and page navigation must remain available and must never infer placement. Normal mouse and touch confirmation, the actual numerical guide/space-to-scroll equivalence, closing with Escape, panel landmarks and exact paper are preserved. Verify phone and desktop local view, at least Chromium Firefox and Linux WebKit for their respective native activation behaviors. This is a browser check, not particular keyboard hardware, access technology or observed human placement.

## 正常一按一行，图纸历史与实体拼搭分开

真实 NASA 地球 48×48 图纸，Chromium 在 320 像素宽时一次按住 Enter（聚焦确认按钮）或空格（点过板面后）分别产生 1 次开始和 4 次浏览器自动重复事件。原版把这两种操作都按 5 行实物已拼写入本机；不是一次按键必然多拼五行，而是浏览器真实报告重复时每个事件都被误当作新确认。现在两个入口分别只记 1 行；后续另一次真正释放再按、以及另外一次点击确认各记 1 行。长按方向键依然连续浏览，当前数字条也可以滚动；二者没有给实物行新增进度。确认无需添新操作。Chromium 320 和 1366、Firefox 320 与 Linux WebKit 320 均覆盖，实下载的整份纸本保持相同字节。

另发现拼搭中按 Ctrl+Z 会误撤销底层「修正一格」，导致手边正在看的整张图纸其实换成另一版本；已确认记录仍在其原本版本，但当前可见进度会跟着切走。将图纸撤销、重做限制在退出拼搭之后。拼搭里的「撤销本行」仍是独立操作。真实先改一格再拼第一行，保持拼搭层开启按 Ctrl/Cmd+Z / Ctrl+Y / Ctrl+Shift+Z 不再改变格点、用料和成功确认的行；退出后工作台原有快捷键仍准确复现两个版本的纸本。不同图纸的本机记录保持独立。

使用本地 Beadify 与 Playwright，运行 node test/assembly-key-repeat.browser.js 和 node test/assembly-history-scope.browser.js。两项按 Chrome 320 / 1366、Firefox 320 和 Linux WebKit 320 实际操作；不暗示实际键盘硬件速度、实体拼搭或辅助技术人测。
