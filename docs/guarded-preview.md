# Optional: reorder the same beads, with the same quantities

From the current photo-based result, open **对照原图 → 用量不变，整理孤珠**. The app calculates a local suggestion in a bounded background Worker. The default photo-to-chart conversion has not changed. The suggestion exchanges adjacent labels only inside their physical board, changes no color totals or empty cells, and freezes every physically confirmed row. No draft changes the working chart or its export until **应用整理** is chosen. Reopening, adjusting the photo, undoing the chart, changing progress in another workspace, or a failed Worker never silently adopts a stale draft.

The compare panel uses the same per-board definition of an isolated peg as the proposal. Actual colors are shown first; **标出移动** is a visual overlay only. Suggest nothing if the proposal fails independent main-thread checks or does not reduce isolated pegs by both at least three and at least 10%. The algorithm does not promise that every local detail is superior. Previously confirmed rows can be carried forward only because their physical positions and labels remain exact; an independently assembled result keeps its own progress.

Observed browser case: the public USDA ARS close-up, uploaded through the real file control, produced a 58×39 chart over four boards. The 320px offline preview reduced 692→499 isolated pegs with one confirmed row frozen. At 1366px the test simulates a second workspace marking another row after a preview, verifies the stale draft is rejected, then creates and applies a new preview (692→502, both confirmed rows kept). Every board's color totals and empty cells stayed identical, cancel left the original untouched, PDF re-export worked, and undo reproduced the original PDF byte for byte. A missing Worker left a complete usable chart. If an already-loaded app is offline and a browser cannot start the optional Worker, charts of at most 4,096 cells can use the same exact local search in interruptible slices; larger or incompatible attempts keep the chart unchanged. These are digital tests, not a verified physical build.

Linux headless Firefox also completed both viewport workflows. Linux WebKit can hit a native module-worker startup failure in an already-loaded offline page; the cooperative shared fallback uses no new network fetch. For the PDF part, the Linux WebKit test reconnects before triggering its headless Blob download. This is not an iPhone or hardware-offline PDF claim.

Algorithm and photo benchmarks: [frozen guarded holdout](physical-singleton-holdout.md). Browser output uses its actual selected settings; the lab fixed 12/24 MARD budgets, so numbers need not match.

```sh
node test/run.js guarded-beads.test.js
BEADIFY_URL=http://127.0.0.1:3000/ BEADIFY_GUARD_PHOTO=/path/to/ladybeetle.jpg node test/guarded-preview.browser.js
```
