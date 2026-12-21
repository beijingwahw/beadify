# Large physical paper exports without freezing the maker's controls

[Previous paper measurements](pdf-geometry-performance.md) recorded an 815 ms longest observed Chromium page-thread task from one 256×256 case even after exact shape caching, under fourfold simulation. Reuse the exact writer, not a simplified paper format. Test only ordinary full paper exports with 12,288 or more chart cells. A local dedicated module worker gets one immutable copy of indices, palette, board size and exact existing paper options, not a photo. Return the same validated binary and close the worker. All standard controls, current edited state and retained previous paper for replacement pages remain distinct; the maker can move focus and use existing controls rather than wait for vector drawing. Small charts and the separate replacement-pages path are unchanged. No upload or extra action.

[WHATWG dedicated workers](https://html.spec.whatwg.org/multipage/workers.html#dedicated-workers-and-the-worker-interface) provide typed buffer transfer, not a guarantee every platform runs the compression back end identically. [Compression Streams](https://compression.spec.whatwg.org/) allow available deflate implementations; we require the full PDF bytes to match within each actual browser, not treating a matching header as proof of printable identity. Unavailable creation/transport/decode and a bounded missed reply fall back once to the old writer; no standard features become dependent on the fast branch. Treat any missing or stale required worker module as an incomplete cache update, using the same offline verification policy as the advisor without adding a required first-paint JS module.

Pre-registered functional and performance comparisons: reconstruct the already frozen 256×256 NASA Earth (usual A4) and a reproducible USDA zinnia landscape at 192×128 (Letter mono, 5.5mm). Use real editable chart file import and the actual PDF button; same chart, printed file name, PDF bytes and companion state. At 320×568 Chromium with 4× CPU simulated, three alternating pairs each. Both large photos should reduce the median maximum main-thread task by ≥50% and 100ms, without >12% and >120ms total elapsed regression for either. Browser timing has the same receipt/click milestones, not elapsed conversion time of an actual phone. A source with 48×48 cells never starts this new worker; no small-image speed claim. In Firefox and Linux WebKit prove exact old/new output within engine, and add an actual network-stalled or deliberately unavailable worker test plus installed-offline full export. If it passes, when browser can keep working before completion demonstrate a genuine user action is not lost, then prove a real chart edit while export waits cannot change output bytes or the prior-paper comparison. No hardware printing, disk monitoring or cloud job. Do not release on a diagnostic timing improvement alone.

## Verified: make the same PDF while the rest of the workbench stays available

Real 320 CSS-pixel Chromium downloads, three pairs alternating the prior and new implementation with 4× CPU simulation:

| Actual photo-derived chart | Median click → PDF download | Longest observed main-thread task (median of each run’s maximum) |
|---|---:|---:|
| NASA Earth 256×256, A4 | 8.10 → 2.45 s | 1,676 ms → none at or above 50 ms |
| USDA Zinnia 192×128, Letter / low ink / 5.5 mm | 3.48 → 0.94 s | 474 → 75 ms |

Larger documents deliberately get a copy of the actual at-most-1 MiB physical index array. Normal settings and chart limits are unchanged, no new download control, no source photo or remote transfer. These numbers use Chromium’s simulation and the [Long Tasks duration threshold](https://w3c.github.io/longtasks/), not an assertion of zero page work, device timings, lower memory, or physical print quality.

Both large format PDFs plus the original 48×48 example produced the same name, chart and PDF bytes between versions **within each** of Chromium 158, Firefox 153 and Linux WebKit 26.5. The older and new renderer with small charts never starts this worker. An actual blocked request and a different deliberately stalled request both fell back to exactly one local PDF. An installed offline Chromium workbench also sent its real PDF Worker request from cache and finished with every PDF byte unchanged. A deliberately incomplete new release missing only the worker left an older good app and paper usable offline; the complete release later installed the exact worker despite a missing optional decorative image.

A genuine one-peg edit at cell (82,11) after the Worker request was held did not change the original PDF. The app kept the earlier paper snapshot and later correctly exported only board 3 as the local replacement. A newly opened sheet with A4 and 2.6 mm was no longer dismissed when the previous Letter / 5.5 mm paper arrived. When moving into real guided assembly before completion, that same successful download is announced in the guide's existing status line without covering the pegboard; actual errors remain as before.

[Independent original traces and same-engine exact outputs](benchmarks/off-thread-paper-results.json). NASA's example source is the existing media attribution; the broader [USDA Zinnia and honey bee original](https://www.ars.usda.gov/oc/images/photos/featuredphoto/jun21/honeybee/) was sampled linearly to 192×128 at medium-quality conversion and standard MARD-96. Both tracked fixture **fingerprints**, not photos or the portable files, are in tools/browser-off-thread-paper.js. Related proof tools: tools/browser-off-thread-paper-snapshot.js, tools/browser-off-thread-paper-panel.js and test/offline-update.browser.js (paper-export-worker).

## Opening a different chart before a large PDF finishes

A requested whole-paper export keeps its own original filename, dimensions, material legend, and vector content, even if the workbench moves to another chart. Its completion may only update the “last full PDF” reference when the exact same chart is still active with a valid palette. Editing individual cells in that same chart still retains the exact pre-edit downloaded reference for a replacement; reopening a different chart does not create a paper reference for it.

A deterministic Chromium test paused the actual Worker for a 192×128 MARD chart derived from the credited USDA zinnia source, then opened a 51×50 synthetic two-brand MANMAN/YOUKEN portable chart through the real file dialog. Previously the old A download was byte-exact, but it replaced the stored B paper reference even though B was active; the existing identity check prevented B from exporting an incorrect replacement directly. The fix keeps both original whole PDFs byte-exact, retains B's previous reference metadata, and leaves B editable. After a fresh B full PDF, removing one peg creates exactly the revised board 1 plus its own legend; three old retained boards are still byte-exact. The pinned test input is the same zinnia chart used by the optional original browser checks. No fixture file is bundled.

```sh
BEADIFY_PAPER_SWITCH_A=/path/to/zinnia-192x128.beadify node test/paper-chart-switch.browser.js
```

## Original chart metadata for PNG and the browser print view

The asynchronous PNG canvas was always drawn from the requested chart, but its filename used the workbench dimensions and mode when encoding finished. The browser print view had the same split: its actual image and original color table stayed correct, while its header could read the newly opened chart's width, height, mode and board count. The export now takes those few labels from the same original chart as the body. It does not redraw, resize, recolor, change density, re-encode the PDF or delay the maker from opening another chart.

A deterministic local browser control holds the native encoder callback while opening the same 51×50 synthetic mixed-brand chart, now in Basic mode. The original 192×128 MARD Medium PNG was known byte-for-byte but initially downloaded as the 51×50 Basic PNG. After this change at both 320 and 1366 CSS pixels, the actual A PNG is named 192×128 Medium and the print document says 192×128, 35 boards, Medium. The original A and next B PNGs, the print raster and every legend row are byte-identical to their same-chart baseline. The real inline print document is checked before the last system print call, which is intentionally stubbed. No actual pages are printed.

```sh
BEADIFY_PAPER_SWITCH_A=/path/to/zinnia-192x128.beadify node test/raster-chart-switch.browser.js
```
