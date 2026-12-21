# Verify a board when printing just that page

In actual-size mode the cover still has two 50 mm lines for separate horizontal and vertical printer checks. Each numbered board page now also has a horizontal 50 mm line, in its own footer below the existing chart and legend. Print at **Actual size / 100%**, not Fit, measure between the two tick centers, and compare several neighboring peg centers before using the paper under a transparent board. A horizontal footer alone cannot verify vertical stretch. Auto-fitted diagrams are not actual-size guides and show no ruler.

Verified on actual 320px Chromium downloads of the bundled NASA Earth example: 48×48 cells, 4 standard tiled boards and one A4 cover, in 5 mm low-ink mode. Poppler rasterization at 300 dpi measured 49.9957 mm between both tick centers on each of the four board pages. The average across 29 adjacent intervals on the full board measured 4.9983 mm (individual raster intervals 4.9953–5.0377 mm). The cover raster and every board's chart and legend raster were identical before/after; both color and low-ink auto-fitted PDF downloads were entirely byte-identical. This validates the delivered file, not a physical printout or a particular printer.

The optional 320px browser gate uses `BEADIFY_SHOTS_DIR` to save real files. Compare its 5 mm downloads from the previous and current version:

```sh
BEADIFY_URL=http://127.0.0.1:3000/ BEADIFY_SHOTS_DIR=/path/to/exports node test/workspace.browser.js --paper-only
python3 tools/audit-print-raster.py before/beadify-boards-48x48-mono-5mm.pdf after/beadify-boards-48x48-mono-5mm.pdf
node test/run.js pdf.test.js paper-precision.test.js
```

The PDF tests additionally cover 2.6/5/6 mm, partial panels and an intentionally dense 300-color chart that requires legend continuation pages. Download/raster tools are development-only.

Some full single-board, actual-size charts also qualify for the separate [one-sheet edition](single-board-sheet-audit.md) with both horizontal and vertical 50 mm rulers. It is opt-in and does not change the original board page or any replacement/download defaults.
