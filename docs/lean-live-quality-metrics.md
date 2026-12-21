# Do not compute hidden advisor outputs while drawing a finished chart

The workbench needs exact per-cell heat colors, regional mean/P95, the old cell mean, and singleton diagnostics. The advanced size/mode advisor also needs a sorted individual-cell percentile and a full linear-light multiscale pyramid; the ordinary result screen never reads those two results. They must remain unchanged when the advanced advisor requests them.

Acceptance: exact all used scalar fields and every heatmap byte on deterministic small/large/odd/tall, transparent, invalid-palette and wholly empty grids. Preserve the full advisor's old public shape and decision metrics. Exercise a real photo, final chart, one peg edit and exact Undo through the actual browser; chart metrics, indexed pegs, comparison and PDF must agree against the incumbent. On a controlled same-machine A/B, the median time spent calculating the uncached ordinary report should fall by at least 20% or the proposed runtime split will not advance. Report isolated stage time, not a claim about whole conversion or physical phones.

The results passed on both source images with three alternating runs per implementation. Measured median of the three uncached slices (first chart, one edit, Undo) from each repeat at 390×844 in Chromium 158, 4× CPU emulation:

| Actual photo and grid | Previous full report median | New workbench report median | Same chart, heatmap, metrics and paper |
|---|---:|---:|---|
| NASA Apollo 17 Earth, 87×87 | 86.3 ms | 32.1 ms | exact |
| USDA honeybee/zinnia, 87×58 | 79.6 ms | 48.1 ms | exact |

Prior/source credits and SHA-256 are in `tools/browser-live-quality.js`. The full indexed chart, every heatmap Float32 byte, actual comparison strings, edit outcome, Undo and downloaded A4 PDF agree across revisions. Independent unit tests also compare 40 seeded grids with the larger advisor, including odd/near-cap grids, holes, invalid color indices and all-empty cases. The full advisor retains per-cell P95, region P95, singleton/isolated counts and multi-scale scores; the beginner summary did not use all of those outputs. This is time inside a quality-report call, not total generation time, a representative device estimate, or a hardware-print check. Full raw values include local scheduling variation in [the A/B data](benchmarks/lean-live-quality.jsonl).

```sh
BEADIFY_BASE_URL=http://127.0.0.1:3000/ BEADIFY_URL=http://127.0.0.1:3001/ \
BEADIFY_ZINNIA_PHOTO=/path/to/D4114-1.jpg node tools/browser-live-quality.js
```
