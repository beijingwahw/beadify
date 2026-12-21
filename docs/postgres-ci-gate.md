# Run the real PostgreSQL release check

The ordinary test runner intentionally strips `DATABASE_URL` before launching suites. The old CI job supplied it, but the integration test silently ran only its unit checks. CI now uses `BEADIFY_TEST_POSTGRES_URL`; the runner forwards it only to `localpg.test.js`. With no fixture, a normal `npm test` still does not need PostgreSQL.

Point this at a disposable loopback PostgreSQL database named with the `_test` suffix. The suite rejects remote hosts, other database names and URL query options before connecting. Once connected, it creates its own small temporary **schema** with a new random name. The test server applies the real schema at its first query; the test uses real create/read/list/OG/delete and pool-drain paths. Cleanup drops only the schema created by that run, not an existing `public.patterns` table. The fixture role needs the ability to create schemas in that database. Do not use a production connection.

```sh
BEADIFY_TEST_POSTGRES_URL=postgres://fixture_role@127.0.0.1:5432/beadify_test npm run coverage
```

The suite's summary says `integration flow against real PostgreSQL` when the live path ran. An invalid configured URL or a fixture that can't be reached fails rather than silently skipping. CI's permissions, schedule, dependency/audit commands and pinned action versions are unchanged.
