# Reuse unchanged SQLite rows in the Gateway Tasks tests

[#2971](https://github.com/kamp-us/tea-fabrika/issues/2971), part of [#2891](https://github.com/kamp-us/tea-fabrika/issues/2891). Plan against `next/` on main at `c7a6ba78c`. Keep the reserved-call assertions and the independent end-of-walk secret audit. Cut physical whole-table reads in the Node test fixture, not in Gateway, access, ledger, Tasks or telemetry product code.

```ts
// Sketch. Same values, same comparison, fewer physical reads on the same test connection.
type StoredRows = () => ReadonlyArray<ReturnType<Sql["exec"]>>;

const beforeStored = move === "reserved" ? w.store.storedRows() : [];
const answer = yield* w.route(current, method, { ...base, [field]: tape.secret });

if (move === "reserved") {
  expect(inputs()).toEqual(beforeInputs);
  expect(w.store.storedRows()).toEqual(beforeStored);
  // Keep the three assertions on the live sums query and the refused/reason checks below.
}
```

## Source trace and scope

Paths below this section are relative to `next/packages/libfabrika/src/` unless linked otherwise.

| Source | On `70e9290` and on `c7a6ba78c` | What it proves or reads |
| --- | --- | --- |
| `node/gateway/Tasks.integration.test.ts:27–47,81–84` | Same file. `open` owns a temp file, opens `TestDatabase.make` through `nodeSql`, keeps one `Sql` facade over a `ScopedRef`, and calls `TasksTest.suite(open)`. `reopen` replaces the connection, not the file. | The query reaches real `node:sqlite` and materializes rows in `ledger/NodeSqlite.ts`. Reopen itself issues neither quoted full-table query. |
| `gateway/TasksTest.ts:582–591,1085–1128` | Same code. `walk` selects `reserved` in A11 and A12. `storedRows` reads all columns and rows in `entries`, `measurements`, `unsent` before **and** after every reserved call, in that order. It does not do this for a `malformed` move. | Same row arrays before and after, same `gateway/inputs`, a refused answer with `reason: "reserved"`, and a live `sums` query with rows, unique `(piece, hour)` pairs, and positive counts. A later malformed-result call for `tasks.finish` is outside this pair, as before. |
| `gateway/TasksTest.ts:1165–1239` | Same code. A12 separately enumerates main tables through `sqlite_master` once at the end of each case. It issues the same quoted `SELECT *` text per table, but uses the rows for another law. | Secret audit over frames, URLs (including initialized ledger bodies), logs, live and stored spans/content, measurements/summaries/refusals, attachments/state and ledger. Keep table discovery, quoting, all original source values, serializers and raw/URI/double-URI/Base64/Base64Url forms. This scan must stay fresh and must not call the cached fixture method. |
| `gateway/TasksTest.ts:469–478,639–643,1106,1146–1147` | Same code. Other helpers read only `gateway/inputs` via a filtered SQL query or read a task through `Tasks.read`. | Not the literal quoted full-table reads. Keep both existing input checks, task equality and notice checks. |

The historical [#2907 plan, M2 and Findings](https://github.com/kamp-us/tea-fabrika/blob/9e26a16ae/.kalfa/quests/tasks-read-from-rev-PLAN.md#measuring-before-and-after) reports 854 calls each for the quoted `entries` and `measurements` reads, and 178,943 returned measurement rows, at fast depth on a 4-core box. It grouped by query text, so it did not distinguish these two sites. Ten completed fast A12 cases imply ten end-of-walk scans per table; `854 = 2 × 422 + 10` is the source-derived split if those are the only matching calls in that receipt. The old report gives no `entries` rows, `unsent` counts or per-site tallies. The matched archived-source replay below measured the split, independently of the report and the current-main run.

[#3107](https://github.com/kamp-us/tea-fabrika/pull/3107) changes gateway membership reads and ledger paging, not these two test sites. It is not a prerequisite. The existing fixture uses those production layers unchanged. Do not edit or instrument their source, take a cherry-pick, or use that PR's receipt as this lane's baseline. If a shared edit or dependency turns out to be necessary, stop and raise it with the lead **before** writing it. Keep the same production tree in both counting runs, including if main later takes #3107.

## Known way and shape

[Elm](https://guide.elm-lang.org/architecture/) separates state from observations; do not change the state machine to make an observation cheaper. [OTP Common Test](https://www.erlang.org/doc/apps/common_test/write_test_chapter.html) sets up and tears down resources per case. Here Effect's existing `Effect.scoped`, `TestDatabase.make` and `ScopedRef.fromAcquire` / `ScopedRef.set` already do that. Follow [the Effect test pattern](../patterns/effect-tests-run-in-it-effect.md) and [the scoped platform-edge pattern](../patterns/effect-platform-wrapped-once.md). No machine, service layer, wire, domain schema or stored format changes.

Use SQLite's [row-level TEMP triggers on `main` tables](https://www.sqlite.org/lang_createtrigger.html#temp_triggers_on_non_temp_tables). This repo uses them already in `runtime/ProcessStore.laws.test.ts:450` and `runtime/RunnerSupervision.integration.test.ts:1333`. Reuse the technique, not those modules' specialized record formats. SQLite's [session extension](https://www.sqlite.org/sessionintro.html) ignores tables without a declared primary key, including `measurements` (`telemetry/internal/measurements.ts:34`). A same-connection `PRAGMA data_version` also misses the connection's own commits. Row counts, high-water marks or a hash are not a replacement for exact equality. A write/no-write assertion on its own would be stricter than the original snapshot, which compares final values, including when a write rolls back or leaves them the same.

**Call (95%):** add a fixture-local `storedRows()` to `TasksTest.Store`. Keep `sql` for all other reads, `reopen` and layers as today. Node owns one cached reader per acquired `DatabaseSync`, beside its `nodeSql`. Read the [`node:sqlite` 26.13.0 API](https://nodejs.org/docs/v26.13.0/api/sqlite.html#databaseistransaction) (`isTransaction` is already used in `NodeSqlite.ts`). Both source revisions pin Effect and `@effect/vitest` 4.1.3, fast-check 4.10.2 and Vitest 5.1.2 in `pnpm-lock.yaml`; root `package.json` pins Node 26.13.0. The planning checkout has no installed package source. Before writing Effect code, read the installed Effect `AGENTS.md` in the build checkout. The sketch introduces no new Effect API or dependency.

**Call (90%):** do not narrow what the comparison sees. Only reuse an array when SQLite proves no relevant change. Plain code over `Sql` and the connection's transaction status is enough. Do not move a Node import into `gateway/TasksTest.ts` or add a shared cache to `@kampus/vitest`. Per [0098](../decisions/0098-each-package-owns-its-own-parts.md), this fixture owns the change. No setting: the three tables are the law's fixed observation, not a tuning choice. No new domain words.

### Connection rules

1. Use the exact original three `SELECT *` queries in the original order on a miss. No ordering, filtering, projection, fingerprinting, or writes to these tables from the observer. Keep returned row arrays read-only to consumers; replace a cached array, never update its rows in place. Keep the old `beforeStored` alive until the comparison.
2. At the first snapshot outside a transaction, after the Gateway has made its tables, create one TEMP table with a counter per watched table and three `AFTER` TEMP triggers per main table for `INSERT`, `UPDATE` and `DELETE`. Qualify the trigger targets with `main`. Each trigger bumps only its table's counter in the same SQLite transaction. Store no row bodies in the witness. Read all three counter values in one small query. Same counter on the same connection allows reuse; a changed counter means reread that table, even for a same-value write. Do not infer no change from the number of rows. Missing or invalid counters permanently bypass the cache on that connection, never producing a cache hit.
3. This test owns the file and writes through one connection at a time. `ScopedRef.set` briefly opens two connections, but no law writes while that handoff occurs. The new connection gets a cold reader, not a copied counter or cached array. It installs its own TEMP witness lazily, and close removes the old one. Do not publish a snapshot from an open transaction: fall back to the original reads without seeding or replacing the cache. Rollback restores both rows and counter; an uncached in-transaction read cannot poison a later commit that reuses its counter value.
4. Row triggers do not witness DDL. Capture SQLite's [`PRAGMA main.schema_version` and `PRAGMA temp.schema_version`](https://www.sqlite.org/pragma.html#pragma_schema_version) after installing the witness. Check them before relying on any counter; if either has changed, bypass the cache for the life of that connection and use the original queries. This handles DROP/recreate with identical keys, changed columns, and witness removal without treating stale arrays as evidence. A missing table still fails through the original SQL. Do not write these pragmas. No concurrent writer, pragma overrides, attachment or manual edits of the fixture's TEMP metadata are part of this single-owner test. If a case gains another writer, keep that case on direct reads rather than extending this witness silently.
5. A12's `sqlite_master` query remains against the main catalog. TEMP witness tables and triggers do not join that catalog. Nothing except the reserved pair uses cached rows; `sums` and all other reads are direct. No change to rate, schema, roles, mail wake, traces, case counts, coverage checks, timeouts or cleanup. Keep the current `Sql` forwarding and transaction boundaries.

### Trace one value

In an A11 draw with a live hands client, valid `tasks.started` fields and a generated reserved `by`, prior accepted moves have already written ledger and telemetry rows. The first observation reads the SQLite arrays, or refreshes only tables whose counters moved since the last reserved check. `w.route` takes its own `gateway/inputs` observation, calls the real Gateway and puts the answer through the connection. `Gateway.ts:1344–1364` checks the rate budget and takes the reserved branch; `refuse` tags its span. `telemetry/Sink.ts:508–555` counts tagged refusals without storing their span row. The rate limiter and `sums` may write without moving the three watched counters. The after observation uses exact previously read rows only where the counters are unchanged. If a regression updates even one existing measurement without changing the row count, the update trigger moves that counter and `toEqual` sees the changed value. After a reopen, even equal small counter numbers cannot reuse an old connection's rows. The independent A12 audit still scans the final persisted state.

## Generators

- **(a) Existing Gateway `Tape`, unchanged.** `Arbitrary.schema(Tape)`: a request from `RequestSchema.fields` with typed process ID, 60–100 cells (`move`, `pick`, `variant`, capabilities `git`/`node`/`docker`, build, `sentAt`, `seen`, `TaskResult`) and a lower-case 12–24 character synthetic secret. Walks choose state-eligible moves with the same modulo picks, same focus order, same `done` and `required`/`targetRequired`; do not filter or redraw. Retain A11/A12's reserved `id`, `by`, `for`, `arrivedAt` and malformed `target`, `as`, `has`, `build`, `connection`, `extra` over `take`, `read`, `started`, `finish` and the wrong finish-result shape. Coverage floors stay exactly as written, not a claim that every method/field Cartesian pair already runs. Seed `119120`, concurrency `1`, timeout `120_000` ms per law. `FABRIKA_TEST_DEPTH=fast` (also the unset default) / `full` through `@kampus/vitest/Depth.ts`:

  | Focus | Fast | Full |
  | --- | ---: | ---: |
  | G1 | 10 | 100 |
  | G2 | 10 | 60 |
  | A4, A6, A7, A9, A11 (each) | 25 | 100 |
  | A8, A10 (each) | 30 | 60 |
  | A12 | 10 | 40 |
  | W1 (also W2/W2b) | 10 | 60 |
  | Total across 11 tests | 225 | 880 |

- **(b) Fixture row equality.** One Effect Schema property at seed `119120`, `runsFor({ fast: 10, full: 40 })`, concurrency `1`. Each draw supplies a synthetic text value and replacement (derive distinct values by separate prefixes), a bounded number of earlier rows (`1–32`), and a valid row key. Within **each** draw, cover all three watched tables, a PK-less measurement table (with repeated values), nullable text and unrelated writes. Compare the cached view with the original direct query after each fixed move: empty and populated cold read, unchanged, committed insert, update with unchanged row count, delete, and delete/reinsert or same-value update. For deletion and replacement, always leave an existing row to reach the check. No new Gateway tape and no account data.
- **(c) Fixture lifecycle and DDL.** Use the same property draws; cross a dirty read inside a transaction, rollback, then commit a different update from the same prior counter. Also reopen the same file after a cold snapshot at counter zero. Write a different row after reopen but before the first snapshot on the new connection: both readers' first witnesses start at zero. Then mutate again after the new witness is active. On separately warmed connections, drop/recreate a watched table with different content at the same key, remove a TEMP trigger before a tracked mutation, or remove one witness counter before a tracked mutation. In each case verify direct-read parity. Query a genuinely missing watched table as a fixed negative example. Other tables stay valid so each mutation reaches the intended guard.
- **(d) Pinned SQL count scenario.** Real SQLite with 32 synthetic rows in each of the three watched tables, then cold snapshot, eight unchanged pairs separated by writes to an unrelated table, one update on one watched table, and another unchanged pair. No generated cardinality needed for this budget: the snapshot count is independent of row values, and (b) covers values and sizes. Keep direct oracle queries outside the measured path.

## Laws

| Law | Check and input | Plant that makes it red |
| --- | --- | --- |
| A11 / A12 reserved branch: same exact ledger, measurement and unsent row arrays; same inputs, refusal reason, live refusal aggregation and task/notice checks. | Existing test, (a), with only snapshot acquisition replaced. | Fixture-only injection in disposable synthetic SQLite: alter a non-key column, insert a row, or delete a row during the reserved observation of each watched table. The original `toEqual` must go red, not just the statement counter. No production edits. |
| A12 secret audit: same sources and encodings over final observations. | Existing test, (a). Fresh targeted audit read is not counted as a cache hit. | Fixture-only synthetic sentinel in an existing persisted audited row after the last reserved pair: final audit goes red. Do not print the sentinel to prove the plant. |
| A4, A6–A10, G1, G2, W1/W2/W2b: no authorization, negative cases, race, reconnect/reopen, listing/waiting, waking, outcome or trace check has been bent. | Existing tests, (a); all original assertions, coverage sets and timing stay. Review the diff and run the whole file unchanged at both depths. | Existing source-named plants stay as written. The new fixture cannot substitute an answer, span, doorbell or task read. Do not plant by editing another lane's product files. |
| R1: each snapshot equals the direct SELECT arrays, in table and row order; unrelated writes and same-value updates cannot change the answer. | Test, (b), `TasksStoredRows.integration.test.ts`. Use real SQLite to exercise trigger behavior, not a mocked `Sql`. | Remove each INSERT, UPDATE and DELETE trigger in turn, or read only counts/keep mutable baselines: the matching generated step returns stale or wrong rows. Blindly treating every write as inequality fails the same-value step. |
| R2: a cache cannot outlive its connection or publish uncommitted rows, and a missing witness or DDL cannot silently bypass invalidation. | Test, (c), same file. | Carry cache into reopen; reuse the old watch after reconnect without new triggers; publish the in-transaction read across rollback; ignore a main or TEMP schema-cookie change; treat a missing counter as its last value. Each makes its corresponding direct comparison or missing-table check red. |
| R3: reuse is real, at the SQLite edge. | Test, (d), same file. The budget is three full-table SELECT calls / 96 rows cold, zero / zero across eight unchanged pairs, one / 32 after the update, zero / zero for the final unchanged pair. | Always SELECT, invalidate on the unrelated write, or refresh all watched tables on one change. Values still match, but count fails. A renamed, moved or replaced full scan must still count. |

The small fixture owns its schema solely to prove cache semantics. Production schema, real authentication, spans, rate limiting, and reopen semantics still get the full original suite. Do not add a host-only law: SQLite itself is the needed integration edge; App/Electron, OS supervision, signals and remote services prove nothing here.

## Matched local SQLite receipt

The lead measured main at `c7a6ba78c` and independently replayed the archived `70e9290` source. Both ran in network-disconnected Linux with Node 26.13.0, 4 CPUs, one Vitest worker, and `FABRIKA_TEST_DEPTH=fast`: 11 tests passed on each, with 225 successful generated cases at seed `119120`. The lockfiles differ only in unrelated workspace importers; the replay used the same pinned libfabrika and next Vitest dependencies. The six per-site SELECT call / returned-row pairs matched exactly:

| SQLite table | Reserved before/after, 422 pairs (`TasksTest.ts:1110`) | End-of-A12 audit (`TasksTest.ts:1194`) | Total |
| --- | ---: | ---: | ---: |
| `entries` | 844 / 11,804 | 10 / 194 | 854 / 11,998 |
| `measurements` | 844 / 174,460 | 10 / 4,483 | 854 / 178,943 |
| `unsent` | 844 / 3,174 | 10 / 40 | 854 / 3,214 |

The measurement total also exactly matches the historical report. No after counts are claimed. Use local synthetic data in disposable checkouts on the same eligible Linux runner, preferably network-disconnected with the pinned toolchain and prepared dependencies. Do not run tests or install during planning. No profile, log or receipt prints bind values, rows, keys, sentinels or trace payloads. No real signals, `launchctl` or Electron on the laptop; do not fan out a root test or `pnpm check` on it. The selected Node files use temporary SQLite and generated in-process WebCrypto/Effect, not a listener, remote URL, real process or desktop. Use eligible CI for wider checks.

1. Base is `c7a6ba78c` and after is that base plus the test-only change. The [historical #2907 receipt](https://github.com/kamp-us/tea-fabrika/issues/2907) is context, not the left column. If rebased, rerun both on the new shared production base. Record revisions, Node, SQLite, pnpm and Vitest versions, seed, depth, workers and 11 test results. From `next/packages/libfabrika`, use the measured invocation for both instrumented sides: `FABRIKA_TEST_DEPTH=fast VITEST_MAX_WORKERS=1 pnpm exec vitest run src/node/gateway/Tasks.integration.test.ts`. Keep the setup and config the same. Match the full-depth baseline and build using the same invocation with `FABRIKA_TEST_DEPTH=full`; also run the new fixture law at both depths. No change to `120_000` or case counts.
2. Count at the actual delegating `nodeSql`/`Sql.exec` fixture boundary in scratch copies, only **after** forwarding and counting `rows.length`, not guessed calls from selects in source. Put the hook below cache lookup so no cache hit is counted as a read and no direct reader escapes the counter. Attribute reads to reserved before, reserved after, A12 audit or other (scratch phase labels around the existing sites). Match full scans by table and SQL semantics, not just the old quoted spelling; separately count witness and pragma queries and the unchanged filtered inputs, reserved sums, and production `job:`/`target:`/`gateway/access` reads. Check no substitute scan was shifted to raw `DatabaseSync`, SQL aggregation or an uncounted path. Use the same counter on both sides, scoped to one file and reset before each measured invocation. Do not commit the scratch hook; only deterministic R3 stays.
3. Report SELECT calls **and returned rows** per watched table/site, reserved case count `R`, and audit count `S`, plus per-focus case/coverage pass and widened-check results if run in CI. Baseline structure: `2R + S` full reads per watched table (no other matching site expected); fast `S = 10` on green runs. Built passing reserved calls should reuse all three arrays on the after side, at most one full read per table on the before side. Expect at most `R + S` per table in this workload, strictly fewer reserved-path full reads and returned rows for `entries` and `measurements`, and no change in A12 audit calls or law coverage. If fallback or extra traffic violates the bound, locate it; do not loosen the budget or hide reads. Keep `unsent` counts visible. Report both sides' added witness cost and elapsed time if collected, but do not use wall time or historical 854 as a pass gate. Row totals can vary with generated identities and runtime details; remeasure a reversed pair if noise prevents attribution.
4. Review the diff assertion by assertion, including `required` coverage, and check format, lint/layers/boundaries and libfabrika typecheck with the repo's configured tools. Verify R1–R3 plants in disposable copies and remove the plants. Keep the integration and plant runs isolated; the lead coordinates broader checks. No product file or shared package config belongs in the diff.

## Files

| File | Change | Product lines expected |
| --- | --- | ---: |
| `.kalfa/quests/tasks-test-table-reads-PLAN.md` | This record | 0 |
| `next/packages/libfabrika/src/gateway/TasksTest.ts` | Add the one fixture method and call it at the existing two observation sites; delete the replaced local reader | 0 (~6 test lines touched) |
| `next/packages/libfabrika/src/node/gateway/Tasks.integration.test.ts` | Attach one reader per acquisition and forward the fixture method | 0 (~10 test lines) |
| `next/packages/libfabrika/src/node/gateway/TasksStoredRows.test-support.ts` | The local SQLite witness and reader; no other consumer | 0 (~60–90 test lines) |
| `next/packages/libfabrika/src/node/gateway/TasksStoredRows.integration.test.ts` | Generated direct-read comparison and fixed SQL budget | 0 (~100–150 test lines) |

## Size

1. One test-only PR, 4 test files, about 180–260 test lines and 2–3 agent hours plus runner time. Take the matched base receipt, add and plant the witness laws, wire the fixture without altering the public-law assertions, then take the matched build receipt and full-depth proof. No new owner choice, production change, migration, dependency, config knob or separate cleanup slice.

## Findings

- [#2907/#2972](https://github.com/kamp-us/tea-fabrika/pull/2972) concerns the Task stream fold; [#3107](https://github.com/kamp-us/tea-fabrika/pull/3107) concerns membership replay. Their SQL families can dominate wall time independently of this change. `gateway/TasksTest.ts:1109–1117,1189–1194` locates the receipt's quoted full-table reads in test observations instead. This plan cannot tell how much scheduled CI wall time the reduced materialization will save, or how this fixture performs under a different workload or connection model.
