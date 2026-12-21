# Cancel a slow color solve without losing the previous chart

The existing **取消这次生成** action now also stops the background color matcher, not just large-photo preparation. Escape offers the same action when no panel is on top. A canceled attempt never becomes undo history, never swaps in a different comparison sample, and leaves the selected photo in place. The prior result, if still using the same material palette, remains available for comparison, assembly or export. The next Generate starts a fresh background solver rather than waiting for the canceled one.

The option is not shown for synchronous browser fallback, where JavaScript cannot be safely interrupted, or when an active material-palette change would leave the old chart's labels invalid. We do not pretend those paths can be canceled. This does not upload a photo or modify inventory. User-selected new dimensions remain selected for the next attempt.

Real 320px Chromium verification with the NASA Earth JPEG: use the file picker, stop the first solve before a held worker boot, then retry with a normal worker to get 29×29. Confirm one physical row, start a 64-column solve, then stop it with Escape. The existing PDF is byte-identical and the real change in settings has not touched the old comparison pixels, file stock, assembly row or undo depth. A subsequent real retry exports the 64×64 chart. Large-photo worker cancellation and the offline/no-worker fallback were also exercised. The artificial first-boot hold is a deterministic timing test, not a performance score.

```sh
BEADIFY_URL=http://127.0.0.1:3000/ node test/solve-cancel.browser.js
node test/run.js worker-dispatch.test.js
```
