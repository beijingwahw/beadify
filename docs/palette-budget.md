# Hard color and stock budgets across all samplers

A limited set of colors used to be enforced only during the first quantization.
The default artwork/physical and raw/sRGB families could choose different sets;
regional composition could then take their union, and APEX could introduce
more colors from the full catalog. In the 29-column experiment a requested
12 colors yielded 40 for NASA Earth and 39 for the synthetic portrait.

The pipeline now selects a single set of real catalog indices, shares it across
both spaces and all four dither families, and scopes APEX's nearest-candidate
list to that set. Optional solver and tile-composite outputs are adopted only
when they still obey it. This makes the optimizer compare feasible candidates,
rather than accept an attractive but unbuildable result and clip it in the UI.
Where finite stock is supplied, candidates cannot cause a new or larger
per-color shortage relative to the stock-aware starting design. When total
inventory is insufficient the pattern stays within the color cap and the
actual amount missing is computed from the final design. JPS falls back to the
stock-aware selector when its candidate is incompatible with stock.

This is a manufacturing constraint, not an aesthetic ranking. A 12-color
pattern can be less faithful than a design incorrectly using 40 colors.
Independent screenshot/PDF checks verify the cap is not just a sidebar label.

Reproduce:

    node test/run.js palette-budget
    node test/run.js physical
    node test/run.js perceptual
    node tools/bench-craft.js --photo --out /tmp/beadify-craft-budget
    node tools/bench-craft.js --quick --photo --stock --out /tmp/beadify-craft-stock
    # After starting Beadify on loopback and installing optional Playwright/Chromium:
    node test/workspace.browser.js --budget-only

The Chromium check creates the real Earth sample, changes the existing
advanced control to 12 colors, verifies the actual palette and comparison
panel, then obtains PNG and the resulting A4 PDF through their real buttons.
