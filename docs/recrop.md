# Refine a photo without losing the chart

After converting, choose 对照原图 → 调整裁剪. Canceling (or applying an unchanged crop) returns to the comparison with the same chart. An actual crop or rotation changes the source for the next generation only. The previous chart and its PDF remain usable, explicitly labeled as the previous chart, while photo comparison and live color scoring wait for regeneration. Choose the new photo in the crop sheet again by using the same toolbar location.

A selected physical board budget survives the edit until the maker explicitly selects a column count: the next size is recomputed within the same cap; cropping to a shape that cannot fit the cap leaves the source and chart unchanged. Undo and redo recall the two chart versions and their own progress without undoing the source crop. Undo does not silently compare an old chart with a new photo.

Local Playwright test: node test/recrop.browser.js. It covers a real NASA crop at 320×568, initial focus/cancel, no-op, rejected narrow crop under a one-board budget, a 29×20 landscape to 20×29 portrait rotation, and byte-identical PDF round trips for both undo and redo.
