# Workbench interaction and accessibility audit

The fixed Chromium/axe-core 4.11.3 test uses the public NASA sample and seven states across 320×568 and 1366×900: first visit, photo ready, generated chart, comparison, correction, crop, and assembly. It uses [WCAG 2.2](https://www.w3.org/TR/WCAG22/) A/AA-related rule tags and 37 tab movements through four dialogs per viewport. It does not establish overall accessibility conformance or replace tests with assistive technology and users.

- **Color cards:** each desktop chart state had 47 focusable “replace” controls nested within pin controls. They are now native sibling buttons. The actual keyboard test pins with Space, opens only replace with Enter, then unpins; the active state is exposed as pressed. The card layout and swatches remain where makers expect them.
- **Diagram size:** the desktop range input's clickable height goes from 4 to 28 CSS pixels; the visual track stays thin. This removes the observed [minimum target-size](https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum) flag.
- **Photo crop:** a maker can now select opposite corners with two ordinary taps (without dragging), or place the same corners using arrows and Enter. The orange crop box and footer retain priority; no new toolbar affordance was added. The live status explains first/second corner, overly close points, and keyboard cursor position. Escape clears an incomplete pair before leaving the dialog. This provides a direct alternative to dragging [under WCAG 2.5.7](https://www.w3.org/WAI/WCAG22/Understanding/dragging-movements). The 320px test crops with two taps within two source pixels of its intended area, uses the keyboard to select exactly 72×72, and then generates a real 29×29 diagram. Normal handle drag, rejected out-of-budget crops, old PDF bytes and unaffecting source-crop cancellation are also rechecked.

Afterward the selected automated checks report zero violations in all 14 snapshots, and the observed keyboard focus neither escaped nor became obscured. Some items remain marked for manual review. The compact measurements are in benchmarks/workshop-accessibility.json. This is a checkpoint, not a compliance claim.

Run the optional local tests with Chromium, Playwright and axe-core:

```sh
node test/workshop-a11y.browser.js
BEADIFY_A11Y_ASSERT=1 node test/workshop-a11y.browser.js
node test/crop-points.browser.js
node test/recrop.browser.js
```
