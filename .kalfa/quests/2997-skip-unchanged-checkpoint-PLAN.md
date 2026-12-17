# Plan: a checkpoint save of unchanged text writes no rows (ticket 2997)

Ticket: https://github.com/kamp-us/tea-fabrika/issues/2997, found while planning
https://github.com/kamp-us/tea-fabrika/issues/2906. The pull request body says `Closes #2997`.
Version: `next/`, in `next/packages/libfabrika` only. Built on main at `17ce878`, which holds
https://github.com/kamp-us/tea-fabrika/pull/2995 (`f29cbad`, ticket 2906) and its plan
`.kalfa/quests/2906-checkpoint-save-reads-PLAN.md`. Installed: Node 26.13.0 with SQLite 3.54.0 (`node:sqlite`); the
workerd binary (1.20261026.1) carries SQLite 3.53.4.

**No call is under 80%. No call needs the owner.** The charge laws already say a save of unchanged text charges
nothing: Q5 (`runtime/QuotaRunnerTest.ts:140-168`) expects `writes` +0 and a byte delta of 0 when the text is equal,
T2906 L3 expects `{ writes: 0, bytes: 0 }`, and `QuotasSql.change` drops a `(0, 0)` charge
(`processes/QuotasSql.ts:690`). Today the save charges nothing for that case but still rewrites every row. This
change makes the rows match the charge; it changes no charge.

```text
The whole idea. Each checkpoint row is written with an upsert that skips itself when the stored text is the same:
  INSERT ... ON CONFLICT (...) DO UPDATE SET checkpoint = excluded.checkpoint
    WHERE checkpoint IS NOT excluded.checkpoint RETURNING 1 AS written
and only parts past the new end are deleted. SQLite compares inside the engine; no text comes back to JavaScript,
and no SELECT is sent, so T2906 L1 and L2 stay green. The charge's `writes` is then "did any row come back",
which replaces the second, separate compare `unchanged` makes today.
  unchanged whole save:  1 row, about N bytes   ->  0 rows, 0 bytes
  unchanged split save:  5 rows, about 2x text  ->  0 rows, 0 bytes
  split, last part only: 5 rows, about 2x text  ->  1 row, one part's bytes
```

## The answer

- **Skip the write in SQL, not in JavaScript (90%).** The save cannot read the old text to decide: T2906 L1 says a
  save with no account sends no SELECT, and T2906 L2 says no checkpoint text comes back. An upsert whose
  `DO UPDATE` has a `WHERE` does nothing when the `WHERE` is false (https://sqlite.org/lang_upsert.html, "the
  WHERE clause on the DO UPDATE"). So the database makes the call, on both paths, with or without an account. The
  Node homes and every StartChild law (no account) get the saving too, which a JavaScript check behind the account
  guard would miss.
- **Write only what differs, part by part (90%).** Today the save deletes every part and inserts them all again
  (`runtime/ProcessStore.ts:443-459`). The new save upserts the head and each part with the same skip, then sends
  `DELETE FROM process_checkpoint_parts WHERE process=? AND part>=?` with the new part count (0 for a whole
  checkpoint). A split save that changes only its last part writes that one row.
- **The charge's `writes` comes from the rows written (85%).** Each write ends `RETURNING 1 AS written`; `writes` is
  1 when any of them returned a row, else 0. That drops `unchanged` (`:153-180`), which compares the same text a
  second time today, and `Stored.split.parts`, which only `unchanged` reads. `measure` stays: the byte delta needs
  the old size, and it must run before the writes. The charge then runs after the writes, still inside the same
  transaction and before the letters' charges (so `charges[0]` is still the head charge T2906 L3 reads). All of
  `change`'s state is SQL rows in that transaction (`QuotasSql.ts:687-715`), and `protect` sees the throw after the
  rollback (`:633-653`), so a charge that does not fit still writes nothing.
  For every text this store can write, "a row was written" and "the text differs" are the same fact: equal text has
  equal parts at the store's fixed width. The one case they part is a build that changes the width: the same text
  then splits differently, rows are written, and both today's rule and the new one charge 1. So no charge moves.
  The doubt (15%): this makes the charge depend on `RETURNING` on Cloudflare, see Risk.
- **The statement prefixes stay.** Fault seams key on them: `StartChildTest.ts:370` and
  `Runner.integration.test.ts:3015` on `INSERT INTO process_state`, `StartChildTest.ts:377` on
  `INSERT INTO process_(state|checkpoint_parts)` with the checkpoint text in its params. Every save still sends the
  head upsert and one upsert per part with its text, whether SQLite then skips it or not, so every seam still fires
  where it fires today. No test keys on the parts `DELETE` (`rg process_checkpoint_parts next/` finds only
  `ProcessStore.ts` and its laws).
- **The same file already does this for the activity row.** Node's `activity` returns early when the stored text is
  the same (`ProcessStore.ts:347`). That one reads the row because the row is tiny; here the compare moves into the
  write because the rows are up to 2 MB.

## What I read

- `runtime/ProcessStore.ts` whole: `measure` `:125-145`, `unchanged` `:153-180`, `save` `:399-486`, `load`
  `:375-398`, the activity skip `:345-349`.
- `runtime/ProcessStore.laws.test.ts` whole: T2852 L8 and T2906 L1 to L3, the `Step` generator (classes (a) to (i),
  `:161-189`), `aim` `:253-300`, `reached` `:303-332`, `ledgerAccount`, `answering`, `checkSteps` `:378-478`, and the
  two pinned two-process scenarios `:515-532`.
- `runtime/ProcessStore.integration.test.ts` (P11): save and load round trips, a refused save keeps the old state
  (`:180-204`), selected stores. None reads raw part rows.
- `processes/Quotas.ts:113-139` (`Accounting`), `processes/QuotasSql.ts:625-715` (`protect`, `change`).
- `runtime/QuotaRunnerTest.ts:140-168` (Q5), `ledger/NodeSqlite.ts` (`transaction` rolls back on a throw).
- Seams: `runtime/StartChildTest.ts:355-385`, `runtime/Runner.integration.test.ts:1918` (fails the first
  `SELECT checkpoint FROM process_state`, which only `load` sends since 2906) and `:3015`,
  `node/IsolateUsage.integration.test.ts:290` (snapshots `process_state` by `rowid`; an upsert keeps the rowid),
  `cloudflare/runtime.ts:660-662` (reads the head row directly; the head's value rules are unchanged).
- `RETURNING` already ships in product code: `ledger/internal/ledgerStore.ts:303`.

### Settled notes searched

`rg -il` over `.kalfa/decisions .kalfa/glossary .kalfa/patterns .kalfa/runbooks` for "upsert|ON CONFLICT",
"unchanged|no-op|noop", "checkpoint", "RETURNING|rows written|rowsWritten". Hits read:
`patterns/a-law-watches-calls-with-a-recorder.md` (a recorder for service calls; these laws watch rows, so a SQLite
trigger is the closer tool), `patterns/effect-long-body-is-a-shelf.md` and `decisions/1883`, `0001`, `2523`, `2892`
(the word "unchanged" in other senses). No decision covers how a store writes or charges a checkpoint row.

### Lanes checked

Open pull requests and branches for 2907, 2908, 2965 and 2993: none touches `ProcessStore.ts` or
`ProcessStore.laws.test.ts`. https://github.com/kamp-us/tea-fabrika/pull/3016 edits comments in
`ProcessStore.integration.test.ts` and `StartChildTest.ts` only, and https://github.com/kamp-us/tea-fabrika/pull/3014
edits `processes/QuotasTest.ts`; this plan edits neither. Runner.ts is not touched. No clash.

## How others do it

- **SQLite:** the upsert's `DO UPDATE ... WHERE` is the documented way to make an update conditional on the stored
  row (https://sqlite.org/lang_upsert.html). `RETURNING` gives one row per row actually inserted, updated or deleted
  (https://sqlite.org/lang_returning.html, since 3.35.0). Probe on this box, `node:sqlite`, with triggers logging
  each row change:

  ```text
  whole first          head insert, 3 bytes
  whole same           nothing
  whole changed        head update, 3 bytes
  split first          2 part inserts 1,200,001 bytes, head update 0 bytes
  split same           nothing
  split last changed   1 part update, 600,001 bytes
  split 2 -> 3 parts   1 part insert
  split 3 -> 2 parts   1 part delete
  split -> whole       2 part deletes, head update
  RETURNING 1 on a skipped upsert or an empty delete returns [] ; on a real write, [{ written: 1 }]
  ```

- **PostgreSQL** ships `suppress_redundant_updates_trigger()` for this exact waste: "prevent any update that does
  not actually change the data in the row" (https://www.postgresql.org/docs/current/functions-trigger.html). The
  plain-SQL form is `UPDATE ... WHERE col IS DISTINCT FROM $new`, which `IS NOT` is in SQLite.
- **Elm** skips work when nothing changed: `Html.Lazy` reuses the old view when its arguments are the same
  (https://package.elm-lang.org/packages/elm/html/latest/Html-Lazy). The idea carries; the store has no reference to
  compare, so the database compares the value.
- **Erlang/OTP:** `dets:insert` and mnesia writes always write; a `gen_server` that wants to skip compares its
  in-memory state first. 2906 already ruled out an in-memory copy for this store (other store instances write the
  same rows, `QuotaRunner.test-support.ts:339-344`), so the compare stays in SQLite.

## The shape

Sketch, in `runtime/ProcessStore.ts`. Names are the build's to keep or change.

```ts
// Sketch. A write that SQLite skips when the stored text is the same. Each returns one row per row it wrote.
const HEAD =
  "INSERT INTO process_state (process, checkpoint) VALUES (?, ?) ON CONFLICT (process) DO UPDATE SET checkpoint = excluded.checkpoint WHERE checkpoint IS NOT excluded.checkpoint RETURNING 1 AS written";
const PART =
  "INSERT INTO process_checkpoint_parts (process, part, checkpoint) VALUES (?, ?, ?) ON CONFLICT (process, part) DO UPDATE SET checkpoint = excluded.checkpoint WHERE checkpoint IS NOT excluded.checkpoint RETURNING 1 AS written";
const TAIL =
  "DELETE FROM process_checkpoint_parts WHERE process=? AND part>=? RETURNING 1 AS written";

// Sketch. What the store holds before a save, measured in SQLite; `parts` goes, since only `unchanged` read it.
const Stored = Schema.TaggedUnion({
  none: {},
  whole: { size: Schema.Int },
  split: { size: Schema.Int },
});
```

`save`'s transaction becomes (sketch):

```ts
sql.transaction(() => {
  const account = options.accounting;
  const isRecovery = account !== undefined && recovering(sql);
  // Sizes only, and only for an account: the byte delta needs the old size before the rows change.
  const stored = account === undefined ? undefined : measure(sql, options.process);
  const split = parts.length > 1;

  const written =
    sql.exec(HEAD, options.process, split ? "" : text).length +
    (split
      ? Arr.reduce(
          parts,
          0,
          (n, checkpoint, part) => n + sql.exec(PART, options.process, part, checkpoint).length,
        )
      : 0) +
    // A whole checkpoint keeps no parts; a split one keeps exactly its own.
    sql.exec(TAIL, options.process, split ? parts.length : 0).length;

  if (account !== undefined && stored !== undefined) {
    const size = bytes(text);
    const old = Stored.match(stored, {
      none: () => 0,
      whole: ({ size }) => size,
      split: ({ size }) => size,
    });
    const key = Stored.isAnyOf(["none"])(stored) ? bytes(options.process) : 0;
    // One checkpoint write when any row changed: the same as "the text differs" at this store's fixed width.
    account.change("checkpoint", written > 0 ? 1 : 0, size - old + key, at, isRecovery);
  }

  // The placed-letters loop: unchanged.
});
```

Calls the build may take without asking (each 90%): the SQL text, as long as the head and part writes still start
with `INSERT INTO process_state` and `INSERT INTO process_checkpoint_parts`; whether `Stored` folds `whole` and
`split` into one case now that both hold only a size (`.kalfa/patterns/effect-tagged-value-is-matched.md` applies
either way); `IS NOT` or `<>` (the column is `NOT NULL`, so they agree). The `unchanged` doc comment's width caveat
goes with it, and the charge's comment says the new rule in one line.

Risk (85%): Cloudflare's Durable Object SQL must run `RETURNING` and the upsert `WHERE`. Both are plain SQLite,
3.35.0 and 3.24.0, well under workerd's 3.53.4, and `ledgerStore.ts:303` already runs `DELETE ... RETURNING` in
the same object. No test here runs `ProcessStore` on real workerd. If it fails, the fallback keeps the upserts and
puts `unchanged` back for the charge (design A below), and the build says which shipped.

Design A, weighed and not picked: keep `unchanged` for the charge and add only the upsert skip. It touches less of
the charge path, but it compares an unchanged split text twice per save (once in `unchanged`, once in the
upserts), and the charge and the rows would keep two separate rules that only agree by argument. B makes the charge
read what the save did.

## One value traced through

Process `p`, width `w`, an account `A`, rows logged by a trigger.

1. Save 1, `t1` of `w + 10` ASCII units. `measure`: `none`. HEAD inserts `""` (1 row), PART inserts parts 0 and 1
   (2 rows), TAIL deletes nothing. `written` 3. Charge `(1, utf8(t1) + utf8(p))`.
2. Save 2, the same `t1`, no account. No `measure`. HEAD: stored `""` is `""`, skipped. PART 0 and 1: same text,
   skipped. TAIL `part>=2`: nothing. Zero rows written, no SELECT sent. Today: 2 deletes, 1 head update, 2 inserts.
3. Save 3, the same `t1`, with `A`. `measure`: `split { size: utf8(t1) }`. Same writes, all skipped. `written` 0.
   Charge `(0, 0)`, which `QuotasSql` drops.
4. Save 4, `t2` = `t1` with its last unit changed. PART 1 updates (1 row). Charge `(1, 0)`.
5. Save 5, a small whole `t3`. HEAD updates `""` to `t3` (1 row); TAIL `part>=0` deletes parts 0 and 1 (2 rows).
   Charge `(1, utf8(t3) - utf8(t2))`. `load` reads the head, not empty, and answers `t3`.

## Laws

All in `runtime/ProcessStore.laws.test.ts`, on in-memory `node:sqlite`, beside T2906 L1 to L3, reusing `aim`,
`reached`, `partsOf`, `widthFor`, `ledgerAccount` and the per-process oracle. Rows written are read from the
database itself, not from the store's SQL: after a first `load` makes the tables, the test adds temporary triggers
(`CREATE TEMP TRIGGER ... AFTER INSERT/UPDATE/DELETE ON process_state / process_checkpoint_parts`) that log
`(table, op, process, part)` into a temp table, and reads and clears that log around each save. Temp objects live
only in that connection and never touch the store's own tables.

The row oracle for one save, from the old and new text the test keeps (old head is `""` when the old text split,
else the old text; parts from `partsOf`):

- head: `insert` when no old row; `update` when the new head value differs from the old one; nothing otherwise.
- part `i` below the new part count (0 for whole): `insert` when there was no old part `i`, `update` when its text
  differs, nothing otherwise.
- part `i` at or past the new count: `delete` when an old part `i` exists.
- no row of any other process.

| Id       | Law                                                                                                                                                                                              | Kind                 | Inputs                                                                     | Plant that turns it red                                                          |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------- | -------------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| T2997 L1 | A save of the text the process already holds writes no row to `process_state` or `process_checkpoint_parts`, with or without an account                                                          | test                 | generated, (b), (d), copies of both, among (a) to (j), both account values | P1, P2, P3. Red on main today.                                                   |
| T2997 L2 | Every save writes exactly the oracle's rows, and afterwards the process's rows are the split of the new text and no other process's rows changed                                                 | test                 | generated, (a) to (j), with and without `copy`                             | P3, P4, P5, P9. Red on main today (main deletes and inserts every part).         |
| T2997 L3 | With an account, the head checkpoint charge's `writes` is 1 exactly when the save wrote a checkpoint row, else 0                                                                                 | test                 | generated, (a) to (j)                                                      | P6, P7, P8. Green on main (same fact as "text differs"); it pins the new source. |
| W1       | T2852 L8, T2906 L1 to L3 and both pinned scenarios, P11, Q5 and the Q laws, Runner.integration's checkpoint faults, the StartChild laws and IsolateUsage stay green with no edit to their checks | test, existing       | their own                                                                  | none new; a red one means a seam or a charge moved                               |
| W2       | Rows and bytes written per save drop as the measure below says                                                                                                                                   | evidence, not a gate | the measure                                                                | none; numbers go in the pull request body                                        |

All three run through the same driver as T2906, `checkSteps(steps, law)`, with `type Law` grown to take the three
new ids. The T2906 laws keep their own `Steps` generator and their checks untouched.

Plants (each in product code, run by hand in the build step, reverted, never committed):

- P1: drop the `WHERE` from the head upsert. Red: L1 via (b), (d) (the head is rewritten).
- P2: drop the `WHERE` from the part upsert. Red: L1 via (d), L2 via (e) (part 0 rewritten).
- P3: go back to delete-all-then-insert. Red: L1 via (d), L2 via (e).
- P4: the tail delete uses `part>?`. Red: L2 via (j) shrinking 3 to 2, and (c) or (g) split to whole (a stale part
  stays; `load` still answers right for a whole head, so only L2 sees it).
- P5: a whole save deletes from `parts.length` (1), not 0. Red: L2 via (c), (g).
- P6: `writes` counts only the head's `RETURNING`. Red: L3 via (e).
- P7: `writes` counts only the parts' and tail's `RETURNING`. Red: L3 via (a), (f).
- P8: `writes` is always 1. Red: L3 via (b), (d); T2906 L3 too.
- P9: the tail delete drops `process=?`. Red: L2 via (c) with `copy` (another process's parts are deleted).

## Generators

`Step2997` is `Step` with `reach` from `Reach2997 = Literals([...Reach's literals, "three_parts"])`, drawn the same
way (`Arbitrary.schema`, 1 to 6 steps). `aim` and `reached` each gain the one new case; their existing cases do not
change, so the T2906 laws draw and check exactly what they do today.

- (a) to (i): as T2906 names them (`ProcessStore.laws.test.ts:161-189`): first save, same whole, split resized,
  same split, split last part changed, whole changed, same bytes across shapes, multibyte at the split index, and a
  save with no account between charged ones. `copy` runs a step again in a second process that holds the same text,
  which reaches the process filter in every write and in the tail delete.
- (j) `three_parts`: an old 2-part split grown to 3 parts (even `pick`), or an old 3-part split shrunk to 2 (odd
  `pick`), as long ASCII pads with the multibyte head `longSplit` uses. It is the only class where the tail delete
  starts past 0 and removes a row, and where a part is inserted beside parts that stay. Landing check: both old and
  new split, and their part counts are 2 and 3 in either order.

A text that shrinks by whole parts while every kept part stays equal cannot occur: the checkpoint's JSON ends in a
fixed suffix, so the new last part always differs. So no class aims at a delete-only save, and L3's plants do not
need one.

Runs: `runsFor({ fast: 15, full: 100 })`, seed 119120, timeout 120 s, as T2906. A 3-part text is about 2 MB, so a
run holds at most about 14 MB of rows in memory. If fast depth passes 10 s on a 4-core box, the build lowers fast
to 10 and says so.

## Measure: before and after

The pull request body carries a table of rows and bytes written per save, before (main) and after, for: unchanged
whole, unchanged split (2 parts), split with only the last part changed, and whole changed. Measure on the same box.

How: a temporary test file, never committed, `src/runtime/ProcessStore.measure.test.ts`, run once on main before any
product edit and once after. It builds a store over in-memory `node:sqlite` with `storeOver`'s wiring, calls `load`
once, adds the same temp triggers the laws use but logging `octet_length` of the new text (insert, update) or the
old text (delete), then for each case makes the setup save, clears the log, makes the measured save and prints
`{ case, rows: { insert, update, delete }, bytes }` from `SELECT op, count(*), sum(bytes) FROM log GROUP BY op`.
Bytes written count inserted and updated text; deleted bytes print on their own. Also print the median wall time of
20 unchanged split saves, as a side note.

Expected, from the probe above (the build reports what it measures, not this):

| Save                              | Before: rows, bytes                                            | After: rows, bytes          |
| --------------------------------- | -------------------------------------------------------------- | --------------------------- |
| unchanged whole, N bytes          | 1 update, N                                                    | 0, 0                        |
| unchanged split, 2 parts, T bytes | 1 head update + 2 deletes + 2 inserts, T written and T deleted | 0, 0                        |
| split, last part changed          | same 5 rows                                                    | 1 update, last part's bytes |
| whole changed                     | 1 update + an empty parts delete, N                            | 1 update, N                 |

The CI time of `StartChild.integration.test.ts` on the pull request's run goes in too, against main's last run.

## Files

| File                                                             | Change                                                                                                              | Product lines expected    |
| ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- | ------------------------- |
| `next/packages/libfabrika/src/runtime/ProcessStore.ts`           | three skipping writes; charge `writes` from rows written, after the writes; `unchanged` and `Stored.split.parts` go | about +25, -45            |
| `next/packages/libfabrika/src/runtime/ProcessStore.laws.test.ts` | T2997 L1 to L3, the trigger log, the row oracle, class (j)                                                          | 0 (about +150 test lines) |

Not touched: `runtime/Runner.ts` (another lane), `processes/QuotasSql.ts`, `processes/Quotas.ts`,
`cloudflare/runtime.ts`, `ProcessStore.integration.test.ts`, `StartChildTest.ts`, every other law file.

## Size

1. **Laws.** T2997 L1 to L3 and class (j), committed first: L1 and L2 red on main, L3 green. Before committing, run
   the measure on main and keep the numbers. About one agent hour.
2. **Build.** The `save` change. Run T2997 L1 to L3 and T2906 L1 to L3, plants P1 to P9 one at a time (revert each),
   then W1: `src/runtime/ProcessStore.laws.test.ts`, `src/runtime/ProcessStore.integration.test.ts`,
   `src/node/QuotaRunner.charges.test.ts`, `src/runtime/Runner.integration.test.ts`,
   `src/node/StartChildBoundary.integration.test.ts`, `src/node/StartChild.integration.test.ts`,
   `src/node/StartChildExit.integration.test.ts`, `src/node/IsolateUsage.integration.test.ts`; the measure again;
   then `pnpm format`, `pnpm lint`, `nice -n 15 pnpm exec turbo run test typecheck --affected` (it reaches
   `@kampus/fabrika`'s quota laws) and `pnpm check`. About two agent hours, most of it the StartChild files.

## Glossary

No new domain word. `written` is a column alias inside the module.

## Findings

1. **`Accounting.change`'s doc says it takes "a write's exact row count", but a checkpoint save charges `writes`
   0 or 1 whatever the rows.** `processes/Quotas.ts:117` against `ProcessStore.ts:434-440` (one charge of 1 for a
   save that writes up to 4 rows) and Q5's `0 : 1` check (`QuotaRunnerTest.ts:161`). Either the doc or the charge is
   wrong; which one is a charge-rule question, not this ticket's. This plan keeps 0 or 1.

What this plan cannot tell us: whether `RETURNING` and the upsert `WHERE` run in a deployed Durable Object (no test
here runs real workerd storage, though `ledgerStore.ts:303` already relies on `RETURNING`), how Cloudflare bills
the rows an upsert reads to compare (it reads the old row in SQLite, as today's `unchanged` does), and the CI time
until the pull request's run lands.

## Open questions

None for the owner. Charges do not change (95%), so the charge laws need no call.
