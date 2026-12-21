# One inventory edit must not revert another color

Separate tabs used to merge at the brand level. If the stock view in tab B had not refreshed yet, editing MARD A2 could replay its old copy of MARD A1. In two real Chromium workbenches (320px and desktop), A1 originally 10 was set to 101 in tab A; saving A2=202 in stale tab B put A1 back to 10.

Regular number edits, full named material bulk changes and imports now merge only the changed material rows into the latest saved inventory. Relative +/− takes the latest written value (unless the same material has a pending edit in that tab). A failed local save still reports an error; an unrelated refresh can combine saved rows with pending rows in memory, and a retry saves both without reverting the other tab's change. A confirmed load of a whole inventory profile still intentionally replaces the whole inventory. No data is transmitted; these tests use dummy quantities in fresh profiles. This is a sequential, same-origin storage merge, not a claim of transactional writes between processes or sync across devices.

Run `node test/stock-rows.browser.js` on the local app for the real delayed-tab case, a relative increment, a brand-tagged import and exact reload. `node test/run.js stock-ui.test.js` covers quota failure, rebase and retry while preserving another physical brand.
