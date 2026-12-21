# Before changing download: can a paper backup rescue unsaved building progress?

Assembly correctly keeps the last click in the active tab when browser storage is full. Its disaster-recovery path should not silently write only the previously persisted confirmation mask. Check using the true local photo -> one physical board -> assemble -> download controls. Fill the remaining storage **only by injecting the assembly-key quota error**; no grid, forge of confirmed rows, network service or saved project is involved.

Primary gate: give one confirmed row to local storage; make the next accepted explicit confirmation fail that write; close the assembly guide and use ordinary portable download. The former build is expected to silently omit row 2. A fix may put both confirmed rows in the portable file, without a storage retry, resulting-palette change, photo or filename. A new origin profile should be able to reopen the case while offline from a cached shell and show both confirmed rows with the exact physical PDF commands. With a separate same-origin tab saving a different confirmation before download, the newer stored set wins and the download should explicitly say the tab-local change was not included. When the save did not fail, same chart and progress should produce identical documents to the baseline, without a new procedure, switch or extra alert. Recheck the local undo/unconfirm case, storage behavior and the standard cross-engine portable handoff. No file recovery is automatic and no physical assembly is measured.

## 实测：电子备份能够带走刚拼好的那一行

用自带 NASA 实拍制成单板图纸后，先真实确认第一行，再注入浏览器存储容量错误，仅拒绝对拼搭进度项目的写入。原版在「逐行拼搭」继续显示确认了两行，但下载仍是先前那份只含一行的同一份 2,317 字节文件，提示没有说少了一行。现在同一普通下载入口能保留两行；它不重试储存、不拷贝照片或文件名，也不改库存。正常无故障下载与原版文件字节相同。独立接收端重新打开文件后显示该板有两行已确认，并回到第三行，真实导出的物理格和图例未变。

在另一个同源标签正常确认第三行后，先前未成功写入的本地第二行不会写回，也不会偷带入备份。本次下载保留最后实际保存的第一和第三行，并明确区分新本机状态。真实撤销第三行、写入仍失败的场景，随后仍可以另存这次撤销。新增说明只在存储故障时出现，不增加选项、格式或自动同步。不是并发写入的跨标签事务保证。

运行 node test/portable-quota.browser.js 可复查。实测 320 和 1366 CSS 像素 Chromium、320 Firefox 与 Linux WebKit；前两种在断网模式重载，WebKit 用经验证真实返回 503 的回环源，保留自身真实 Service Worker 和本地文件读取。该桌面 WebKit 的自动化断网模式会连合成的本地 File API 一起拒绝，不能当作 Safari 或手机无法打开文件的结论。所有引擎发送端的原 PDF 完全不变、接收端的物理绘图命令完全一致（显式略过不同文件标题），未测真实设备或打印机。
