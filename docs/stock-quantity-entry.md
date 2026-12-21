# Invalid manual stock counts leave the existing count untouched

Entering −1, a decimal or a number too large for exact integer arithmetic no longer converts it to another amount. An empty field is still explicitly unrecorded; entering 0 really means no stock. Increment buttons likewise cannot overflow. The browser may reject some bad keystrokes before the workbench sees them; when the workbench receives an invalid edit, it restores the existing count and explains that nothing changed.

The prior Chromium workbench at 320px and desktop changed a real sample count from 63 to zero on −1, accepted 2.7 as two and stored an imprecise quantity unchecked. Run `node test/stock-quantity.browser.js` against the local app to verify the revised number editor, maximal exact-integer step, explicit zero versus blank, and reload. Dummy stock only.
