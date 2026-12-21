# Photo proportions and editable-chart size

The workbench and portable chart format share a limit of 256 columns, 4,096 rows and 262,144 cells. The column slider retains its own limits. The intentionally narrower cloud saving schema does not redefine local editing, printing or portable files.

An out-of-format photo/size pairing now shows the real proposed dimensions and an actionable request to reduce columns or crop the photo. The main action offers to crop it in place, then returns to Generate once the sizing is legal. Other generation entry points stay guarded. Preview statistics, generation and the quality advisor do not allocate or dispatch an unsupported grid. Already legal shapes, including long/lateral layouts under their budget, keep the exact same sizing and conversion. No color-matching default changes.

The optional 320px Playwright test uses a synthetic 12×2,000 still. It shows the 48×8,000 proposal, watches that the invalid generation and unavailable advisor send no jobs, then uses the real crop interface and exports a valid 29×29 PDF. Run node test/chart-format-limits.browser.js with the local service and Playwright.
