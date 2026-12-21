# Layout experiment: let the board own the short landscape viewport

At 568×320 the existing working guide gives a full 39px row to a collapsed map although the map is little used while placing pegs. Try keeping the same native disclosure, child controls, order, and restoring focus without a duplicate, but place its collapsed affordance above the right-side material rail. The board can use the full working strip. Keep the map at least 44px high and fully usable when open; it may use its established transient popover rather than shrink the board. Do not cover the actual pegged square in focused mode while the disclosure is closed. The portrait and ordinary desktop layout are controls, not targets.

Measure actual CSS board height and per-peg area at 568×320 and 667×375, independently of device pixel density. Require at least 28 CSS px more board height (or 35% more visible peg square area), and no scroll or map/confirm/supply obstruction on those two viewports in either guide mode. Measure all materials rail height and total board area, not just a stylish screenshot. On a real multi-board, camera-derived chart and an unchanged NASA demo, repeat keyboard tab and disclosure activation, right/left peg-board jumps, physical confirmation + Undo, board numbering, actual PDF, and rotation while a closed or open disclosure is focused. At 460×280 and 320×568 preserve existing accessibility; we do not require the same geometry in these controls but no map/confirm collisions or missing controls. At 1366×900 and portrait a closed and open map remain exactly where they were. Use reduced motion and forced colors. If a max-width popover lets reflow bleed into the board, or if we cannot close/recover focus reliably, do not advance.

## Independent narrow-portrait issue found during comparison

On the existing release at 320×568 the closed map leaves roughly 94 CSS px for the real chart. The map's open content pushes the canvas container to **0 px** in both the incumbent and the short-landscape V2, even though a stale backing bitmap still exists. The primary board must remain visible when using the map. Preserve the exact closed layout, then test a vertically scrollable, upward-opening map over secondary header controls (never over the actual pegs, confirmation or supply). Put this new behavior only on narrow widths. At 320×568 require the same nonzero drawing area before/after opening, repeated rotation, visible map and confirm targets, and the same physical chart, materials, confirmation and actual PDF; add a 320×256 stress interaction rather than claiming it has the same fit.

## 结果：地图让开棋盘，不移动确认动作

| 浏览器视口 | 地图收起时棋盘绘制区高度 | 29×29 棋盘实际画面面积 |
|---|---:|---:|
| 568×320 | 131 → 170 CSS px | 98×98 → 137×137，约 1.95 倍 |
| 667×375 | 186 → 225 CSS px | 153×153 → 192×192，约 1.57 倍 |
| 460×280 | 115 → 130 CSS px | 82×82 → 97×97，约 1.40 倍 |

用同一份图纸的同一板量取实际绘制边界，不拿全部画布像素冒充棋盘面积。568×320 从一个不变的四板 NASA 案例及有透明边的 CC0 摄影图分别确认，三个浏览器与强制色验证均有同样收益。横屏地图放在颜色条上方；确实展开时会临时覆盖颜色区域的一部分，但 568/667 主情景不盖住实际放豆区、整块「确认本行」或「本板备料」。对应两种横屏中颜色轨高少 6 px，仍独立可滚动。专注模式的棋盘仍撑满宽度，关闭地图不占用画面或触摸区。

320×568 的地图关闭时与既有布局相同，展开时旧版可挤成零高度，新版保持约 94 CSS px 的绘制区。向上展开暂时占用原来的页头，而当前板在地图中的高亮、棋盘的当前行及确认动作仍可见。地图触发钮不复制，明示跳板不会记录已拼进度；窄屏展开后将焦点移出会关掉地图，避免焦点落在覆盖下面。Escape 在临时地图浮层模式先关地图，跳板后焦点回地图钮；桌面展开的原地地图仍可用一次 Escape 退出整个跟拼。缩窄或回转仍保留实际格、板、行与按需显示的编号，1366×900 的开放与关闭几何均不变。

[独立配对数据](benchmarks/short-assembly-map-shelf-results.json)：9 个浏览器/视口/图纸配对，另用 Firefox、Linux WebKit、Chromium 强制色核对 320×568；跑键盘开合、移焦、板 4 跳转、真正确认一行与撤销、正常 PDF；320×256 额外检查可滚动的地图与确认路径。现有表单门禁也取得真实 5.5mm A4 PDF。浏览器并不等于实体手机或实体打印测试；有透明手机照片及公开 NASA 对照，原始非 NASA 照片及截图没有进入项目归档。

复跑：用 tools/dark-peg-photo-fixtures.json 核对原始公开照片 SHA；为旧/新各启动独立本地服务，按矩阵设定 BEADIFY_MAP_WIDTH、BEADIFY_ENGINE、BEADIFY_MAP_FORCE 或 BEADIFY_MAP_IMAGE，再运行 tools/browser-short-assembly-map-shelf.js 与 tools/audit-short-assembly-map-shelf.py。极窄额外用 tools/browser-short-map-stress.js。
