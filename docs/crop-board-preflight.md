# See the board layout before applying a crop

The crop dialog shows the actual projected width × height in bead cells and the number of 29×29 physical boards. It uses the same rounded image dimensions and sizing rule as generation. If a crop does not fit the selected board budget, the warning appears while adjusting the crop, not only after Apply. The earlier chart and its printable files remain unchanged until Generate is chosen.

Checks cover the same real crop moving between 29×20 and 20×29 on one board, an intentionally too-narrow crop under a one-board cap, and an exact 48-column manual crop that projects and produces 48×33 on four boards. The crop's board description is available to keyboard and screen-reader users near the selection and via Apply, without a live announcement on every pointer move.

Rotating now rotates an existing selected region with the working photo instead of resetting to the whole frame. For a 320px touch selection, the committed output's pixels matched an independent rotation of just the same selected patch exactly. Applying, canceling and confirming the first corner remain separate actions.

## Keep crop movement cheap on large photos

Within the crop dialog, keep only a small preview raster (maximum edge 480px) and redraw the selection and keyboard cursor on it. Photos are immutable while using this dialog: a changed working image or alpha cutout invalidates the raster; exiting frees it. The actual saved crop still comes from the full working photo, not this preview.

For the real NASA Earth photo decoded to 3918×4096 on a 320px Chromium viewport, 32 actual keyboard movements caused 33 full-source draws before this optimization and just 1 after it. Rotating caused exactly one new draw in either version. The encoded preview canvas matched byte for byte both before and after rotation. This counts avoided full-source draws, not phone frame rates or a wall-clock claim.

```sh
BEADIFY_URL=http://127.0.0.1:3000/ BEADIFY_BIG_PHOTO=/path/to/nasa-large.jpg \
  BEADIFY_CROP_OUTPUT=/tmp/beadify-crop node test/crop-raster.browser.js
```

Optionally compare with the same photo in the pre-cache revision using `BEADIFY_CROP_REFERENCE_REPORT` to require exact matching canvas hashes. The older color rendering and material solver are unchanged.
