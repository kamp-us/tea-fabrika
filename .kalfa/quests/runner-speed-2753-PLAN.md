# Plan: the runner reads a resent letter once, makes its recovery tables once, and copies rows cheaply (ticket 2753)

Ticket: https://github.com/kamp-us/tea-fabrika/issues/2753. The pull request says `Closes #2753`. Version: `next/`,
inside `next/packages/libfabrika` only. Nothing in `next/apps/fabrika` changes: p25's replay law in
`next/apps/fabrika/src/exam/runner-contract-replay.test.ts` is the benchmark, read and run, never edited. Paths are
checked against `origin/main` at `8281319`. Installed: effect 4.1.3, vitest 5.1.2, fast-check 4.10.2, Node 26.13.

**No call is under 80%.** Each call below says how sure it is.

```text
The whole idea. p25's replay law, 300 runs, 5,000 letters, phases summed (this box, base 13.1 to 13.9 s):
  seed appends 0.9 s | open, replaying saved letters 4.6 to 4.9 s | resending every letter 6.6 to 7.1 s | rest 0.9 s
  A resend reads the inbox page 3 times; two of those fetch the same letter (up to 256 rows, about 9 here).
  Change                                           measured saving   risk
  1. accept reuses the letter msg already read      1.6 to 2.0 s     low: an entry at a rev never changes
  2. nodeSql copies each row with one plain loop    about 0.4 s      low: same plain objects, same values
  3. RecoveryStore makes its tables once            about 0.1 s      low: ProcessStore and ledgerStore already do
  All three together: 11.1 to 11.2 s (17 to 20% less). Transactions per letter: 11.8 -> 10.8.
  Laws count reads and statements on stand-ins (a wrapped Ledger, a wrapped Sql), never wall time.
```

## The answer

- **The biggest waste is the resend path, not the transaction count alone.** `runner.msg` for an accepted letter
  reads the inbox page at `placed.rev - 1` to check the body (`Runner.ts:2855`), then `accept` reads the same page
  again to check the writer (`Runner.ts:3054`). Each read is one `ledger.read` transaction that decodes every row past
  that rev (up to `PAGE`, 256), keeps only the first, and throws the rest away. Passing the first read into `accept`
  cuts one of the three reads and about a quarter of the resend phase.
- **"About 4 transactions per letter" is the resend.** Per resent letter: 3 inbox reads plus 1 `process.status` turn.
  Per saved letter the open replays: 6 (journal `begin` and `finished` saves, activity `stepping` and `idle`, one status
  turn, one `stepped` record). Per seeded letter: 1 append. Together 11.8 per letter, which matches the ticket's 12.
- **"~9 rows per read" is `Stream.runHead` over a page.** `Ledger.read` pulls a whole page; `runHead` keeps one row.
  The inbox here holds 0 to 32 letters, so a read at letter k returns the rest of the inbox, about 9 on average.
- **The table fix is real but small.** `RecoveryStore` sends 3 `CREATE TABLE IF NOT EXISTS` on every call: 31,785
  statements in the law, about 0.15 s of SQL. It is in the ticket and costs 4 lines, so it goes in.
- **The open phase stays as it is.** Its six writes per letter are the crash-safety record of each step. Cutting them
  is a design call (Findings 1).

## What I read, and what runs today

- `ledger/internal/ledgerStore.ts:382-410`: `read` runs `behind` and the page query in one `atomic` step
  (`BEGIN IMMEDIATE`), then `decodeRow` (an Effect Schema decode with a JSON body) on every row.
  `ledger/internal/ledgerPages.ts`: `pages` asks for page after page; a short page is the last.
- `ledger/internal/ledgerStore.ts:196-212` and `runtime/ProcessStore.ts:176-186`: both keep a `ready` flag and make
  their tables on the first call only. `runtime/RecoveryStore.ts:140-144`: `tables()` runs all three statements on
  every `load`, `save`, `receipt` and `input`.
- `runtime/Runner.ts:2842-2866` (`msg`): `placed` from `store.placed` or `store.placedByAny`; if found, read the letter
  at `placed.rev - 1`, refuse `id_reused` when its body differs, else `accept(yield* ready(), input)`.
- `runtime/Runner.ts:3039-3066` (`accept`): refuses `bad_msg` first, then reads `prior` the same way, reads the letter
  at `prior.rev - 1` again, refuses `id_reused` when its writer (`by`, `for`) differs, else answers `accepted`.
- `runtime/Runner.ts:1828-1848` (`ready`) and `1610-1630` (`catchUp`): `ended` reads the status (one ledger turn),
  then one inbox read past `state.after` (0 rows on a resend), then `store.load`, then an early return.
- `ledger/NodeSqlite.ts:55-58`: `exec` builds each row again with `Rec.toEntries`, `Arr.map` and `Rec.fromEntries`.
  node:sqlite gives each row as an object with a null prototype (checked on Node 26.13:
  `Object.getPrototypeOf(row) === null`), so a copy to a plain object stays.
- The ledger never changes or drops an entry: `entries` takes only INSERTs, and `rev` is one counter for the whole
  log (`ledgerStore.ts:259-270`; the same fact is written at `ProcessManager.ts:186-192`). Nothing in libfabrika runs
  `DELETE FROM entries` or `DROP TABLE` (`rg` over `src`).

### How I measured

All on this cloud box, main at `8281319`, the checkout restored with `git checkout` after each run (`git status` clean).

1. **Phases.** A throwaway copy of p25's law, placed for one run in `next/packages/libfabrika/src/` and deleted after,
   wrapped each phase (world, seed appends, save, runner build, `open`, resends) in `performance.now()` and summed over
   the 300 runs. Three base runs: 13.1, 13.5 and 13.9 s, so noise is about ±0.5 s.
2. **Transactions and statements.** A throwaway `NodeSqlite.ts` that tagged each transaction with the text of every
   statement inside it and the phase it ran in. Base: 59,200 transactions. With change 1: 54,200.
3. **Prototypes.** Each change written in a scratch patch, timed with the phase probe, then restored.

| Run (phase sums, ms) | open           | resend         | total            |
| -------------------- | -------------- | -------------- | ---------------- |
| base (three runs)    | 4,558 to 4,936 | 6,422 to 7,122 | 12,770 to 14,032 |
| change 3 only        | 4,826          | 7,231          | 14,046           |
| change 1 only        | 5,052          | 5,263          | 12,300           |
| change 2 only        | 4,775          | 6,501          | 13,196           |
| 1 + 3                | 4,556 to 4,784 | 4,904 to 5,129 | 11,265 to 11,795 |
| 1 + 2 + 3            | 4,549 to 4,647 | 4,657 to 4,695 | 11,119 to 11,173 |

Counts from the statement probe, before and after:

| What                                   | before | after             |
| -------------------------------------- | ------ | ----------------- |
| ledger transactions in the law         | 59,200 | 54,200            |
| inbox page reads during resends        | 14,925 | 9,950             |
| `CREATE TABLE` sent by `RecoveryStore` | 31,785 | 900 (3 per store) |

### Settled notes searched

`rg -il` over `.kalfa/decisions`, `.kalfa/glossary`, `.kalfa/patterns`, `.kalfa/runbooks` for "point read|one entry
by|read by id", "ledger page|PAGE", "CREATE TABLE|tables are made|made once", "BEGIN IMMEDIATE|transactions",
"performance|speed|per letter|cpu profile", "counted|stand-in sql", "Ledger.read|mailbox.read". Read: the hits in
`effect-services-and-layers.md` (the ledger layers and `pages`), `effect-platform-wrapped-once.md` (`nodeSql` is the one
border for node:sqlite), decisions 0076 (a far `Ledger` has no transaction, so its read contract crosses the wire)
and 0083, and `.kalfa/quests/slow-laws-2708-PLAN.md` (p25's first profile). No note decides how a store makes its
tables or how many reads a resend takes. The `ready` flag in `ledgerStore.ts` and `ProcessStore.ts` is the shape
already in the code, so change 3 copies it.

## How others do it

- **Read immutable data once.** An append-only log entry at a given position never changes, so a reader may keep
  what it read. Kafka consumers and EventStoreDB subscriptions both cache by position for this reason
  (EventStoreDB, "Reading events": https://developers.eventstore.com/clients/grpc/reading-events.html; a stream read
  takes `fromRevision` and `maxCount`). Change 1 keeps the read only inside one call, the smallest scope that removes
  the waste.
- **Bounded reads.** The same EventStoreDB page and Kafka's `max.poll.records`
  (https://kafka.apache.org/documentation/#consumerconfigs_max.poll.records) let a reader ask for one event. Our
  `Ledger.read` has no count. Adding one changes the `Ledger` contract that crosses the wire (0076), so it is not in
  this pull request (Findings 2).
- **Schema setup once per connection.** SQLite parses and checks `CREATE TABLE IF NOT EXISTS` every time it runs
  (https://www.sqlite.org/lang_createtable.html). The usual way is a migration step at open; this repo's way is a
  `ready` flag on the first call, kept here.
- **node:sqlite rows.** `StatementSync.all()` returns an array of row objects
  (https://nodejs.org/api/sqlite.html#statementallnamedparameters-anonymousparameters). A copy is still needed for a
  plain prototype; it only needs to be one loop.
- Elm and OTP have nothing to say about storage cost. OTP's mailbox matches a message once and keeps it; change 1
  does the same within one call.

## The shape

### 1. `accept` reuses the letter `msg` read (a sketch, `runtime/Runner.ts`)

```ts
// msg, the accepted-placing branch (Runner.ts:2852-2862)
const placed = yield * store.placed(input.id) ?? yield * store.placedByAny(input.id);

if (placed !== null) {
  const letter = yield * Stream.runHead(mailbox.read(process.name, placed.rev - 1));
  // ... the body check, unchanged ...
  return yield * accept(yield * ready(), input, { rev: placed.rev, letter });
}

// accept gains one optional argument: what msg already read, and at which placing.
function accept(
  state: Live,
  input: Delivery,
  known?: { readonly rev: Rev; readonly letter: Option.Option<History> },
) {
  // ... the bad_msg check, unchanged and still first ...
  const prior = yield * store.placed(input.id) ?? yield * store.placedByAny(input.id);

  if (prior !== null) {
    // An entry never changes and revs only grow, so a letter found at this placing is still the first entry past
    // prior.rev - 1. A read that found nothing may find a later letter, so it is read again.
    const letter =
      known !== undefined && known.rev === prior.rev && Option.isSome(known.letter)
        ? known.letter
        : yield * Stream.runHead(mailbox.read(process.name, prior.rev - 1));
    // ... the writer check and the accepted answer, unchanged ...
  }
}
```

Why this changes no answer: the second read is `runHead` of the inbox past `prior.rev - 1`. When the first read found
an entry E there, every entry appended since got a rev past E's (one counter, only INSERTs), so the second read finds E
again. When `prior` differs from `placed` (an earlier life's placing, then this life's after `ready()`), the read runs
again. When the first read found nothing, it runs again. The other `accept` caller (`Runner.ts:2906`) passes nothing
and reads as today. Sure: 90%.

### 2. `nodeSql` copies a row with one loop (a sketch, `ledger/NodeSqlite.ts`)

```ts
exec: (query, ...params) =>
  Arr.map(prepared(query).all(...params), (row) => {
    // One pass: this is the hottest loop under every ledger read. The copy keeps a plain prototype.
    const plain: Record<string, SqlValue> = {};

    for (const key of Object.keys(row)) {
      plain[key] = value(row[key]);
    }

    return plain;
  }),
```

Same keys, same order, same values, same `TypeError` for a blob. workerd's `Sql` is a different file and does not
change. Sure: 85% that this belongs here (the ticket names `NodeSqlite.ts`; the doubt is that it is the test and local
path only).

### 3. `RecoveryStore` makes its tables once (a sketch, `runtime/RecoveryStore.ts:140`)

```ts
// The tables exist once one call has made them; a call that fails first leaves `ready` false.
let ready = false;

const tables = () => {
  if (ready) {
    return;
  }

  for (const query of TABLES) {
    sql.exec(query);
  }

  ready = true;
};
```

The same flag as `ProcessStore.ts:176-186`. Each store is one name's journal in one `Sql`, made once per runner
(`Runner.ts:630`). Sure: 95%.

## One value traced

p25 seeds 5 letters, saves their placings, opens the runner, then resends letter 3 (`placed.rev = 3`).

1. `msg`: `store.placed("letter_..3")` gives `{rev: 3, pos: 3}`.
2. Read 1: `mailbox.read("notes-exam:1", 2)` pulls one page, entries 3, 4, 5; `runHead` keeps entry 3. Its id matches
   and its body matches, so no `id_reused`.
3. `ready()`: `ended` reads the status (one ledger turn, unchanged). Read 2: `mailbox.read(name, 5)`, the catch-up,
   0 rows. Nothing to fold.
4. `accept(state, input, {rev: 3, letter: Some(entry 3)})`: not `bad_msg`. `prior` is `{rev: 3, pos: 3}`. Today:
   read 3 pulls entries 3, 4, 5 again. Now: `known.rev === 3` and the letter is found, so entry 3 is reused. Its
   writer matches, so the answer is `{_tag: "accepted", rev: 3, pos: 3}`.
5. Total: 2 inbox reads and 1 status turn, where today it is 3 and 1.

## Generators

- `(a)` a tape of 1 to 24 calls on one `RecoveryStore`, each `load`, `save` (a journal with 0 to 3 receipts),
  `receipt` or `input`, over a counting `Sql`.
- `(b)` the same tape, with the first `CREATE TABLE` the store sends thrown once by the `Sql` (passes every check up
  to the table step and reaches the flag).
- `(c)` a runner with 1 to 12 seeded letters (bodies from p25's `Body`-like text), their placings saved; letter k
  (any of them) resent unchanged.
- `(d)` as `(c)`, resent with another body (same id).
- `(e)` as `(c)`, resent with the same body and another writer: `by` or `for` changed. Passes the body check in `msg`
  and reaches the writer check in `accept`, which now reads the reused letter.
- `(f)` a placing saved for a letter id with a rev past the inbox's end. The first read finds nothing.
- `(g)` two seeded letters A and B with different writers; a placing for A's id saved at B's rev; A resent. The first
  read finds B, whose id differs, so neither check compares.
- `(h)` a table of 1 to 8 rows, each with 1 to 6 columns of generated text (any Unicode), safe integers or null.
- `(i)` the same, with one column a blob of 0 to 16 generated bytes.

## Laws

| Law | Kind | Inputs   | What it says                                                                                                                                                                                                                                                          | Plant that turns it red                                                                          |
| --- | ---- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| L1  | test | `(a)`    | A `RecoveryStore` sends each of its 3 `CREATE` statements once, on its first call, whatever the tape; every answer equals a fresh store's on the same rows.                                                                                                           | `tables()` without the flag: 3 per call.                                                         |
| L2  | test | `(b)`    | The call whose `CREATE` throws fails with `Storage`; the next call sends the `CREATE` statements again and answers as a fresh store does.                                                                                                                             | `ready = true` set before the loop: the next call skips the tables and fails on a missing table. |
| L3  | test | `(c)`    | An accepted letter resent unchanged answers its first placing and reads its inbox twice: at `rev - 1`, then the catch-up at the checkpoint's `after`.                                                                                                                 | `accept` reads the letter again: 3 reads.                                                        |
| L4  | test | `(d)`    | A resend with another body is refused `id_reused`, steps nothing, and reads its inbox once.                                                                                                                                                                           | `ready()` run before the body check: 2 reads.                                                    |
| L5  | test | `(e)`    | A resend with another writer is refused `id_reused`, steps nothing, and reads its inbox twice.                                                                                                                                                                        | The reused letter skips the writer check: answers `accepted`.                                    |
| L6  | test | `(f)`    | A placing whose first read finds nothing still answers that placing, and reads `rev - 1` again: 3 reads.                                                                                                                                                              | Reuse a read that found nothing: 2 reads.                                                        |
| L7  | test | `(g)`    | A placing whose first read finds another letter answers that placing, with no `id_reused`, in 2 reads.                                                                                                                                                                | Reuse the found letter without its id check: B's writer differs, so `id_reused`.                 |
| L8  | test | `(h)`    | `nodeSql(...).exec` returns plain objects (`Object.prototype`), `toStrictEqual` to the rows written, keys in `SELECT` order.                                                                                                                                          | Return node:sqlite's rows as they are: null prototype.                                           |
| L9  | test | `(i)`    | A blob column still throws `TypeError` from `exec`.                                                                                                                                                                                                                   | The loop copies without `value()`: no throw.                                                     |
| L10 | test | existing | Unchanged laws stay green with no edit: p25 (all of `runner-contract-replay.test.ts`), P34 "id reuse at the runner" (`RunnerRecovery.laws.test.ts`), `RunnerAdmissionTest`'s retry and changed walk, `RecoveryStoreReadsTest` L5 to L7, `RuntimeCauseTest` C1 and C4. | Any change to an answer, a refusal reason or a written row.                                      |

All laws use fast-check through `@effect/vitest`'s `it.effect.prop` or `fc.assert`, with `runsFor` as the files beside
them do. Counting is on stand-ins, never wall time:

- L1, L2: a counting `Sql` around `nodeSql(new DatabaseSync(":memory:"))`, as `RecoveryStoreReadsTest.ts` wraps
  `exec` (its `counted` and `cutting`). Count statements that start with `CREATE`.
- L3 to L7: a counting `Ledger` layer around `LedgerSql.layer(sql, ...)`, which records every `read(stream, after)`
  on `<name>/inbox`. `Mailbox.layer` and `ProcessStore.layer` get the wrapped `Ledger`. The `ProcessManager` keeps its
  own database, as `RunnerRecovery.laws.test.ts:415` does. A law checks the list of `after` values, not SQL text, so a
  change to the referee's queries cannot break it.
- These are plain test files, so the pull request's `test` leg runs them. `*.integration.test.ts` runs only on the
  scheduled leg (`.github/workflows/scheduled.yaml:78-80`). Sure: 85%.

## Files

| File                                                              | Change                                                                    | Product lines expected   |
| ----------------------------------------------------------------- | ------------------------------------------------------------------------- | ------------------------ |
| `next/packages/libfabrika/src/runtime/RecoveryStore.ts`           | `ready` flag in `tables()`                                                | 4                        |
| `next/packages/libfabrika/src/ledger/NodeSqlite.ts`               | one-loop row copy; drop the unused `Rec` import                           | 8                        |
| `next/packages/libfabrika/src/runtime/Runner.ts`                  | `msg` passes `{ rev, letter }`; `accept` takes `known?` and reuses        | 10                       |
| `next/packages/libfabrika/src/runtime/RecoveryStore.laws.test.ts` | new: L1, L2                                                               | 0 (about 90 test lines)  |
| `next/packages/libfabrika/src/runtime/RunnerResend.laws.test.ts`  | new: L3 to L7, the world copied from P34 in `RunnerRecovery.laws.test.ts` | 0 (about 260 test lines) |
| `next/packages/libfabrika/src/ledger/NodeSqlite.test.ts`          | new: L8, L9                                                               | 0 (about 60 test lines)  |

## Size

1. **RecoveryStore tables once**, with L1 and L2. About 1 agent hour.
2. **nodeSql row copy**, with L8 and L9. About half an agent hour.
3. **One letter read per resend**, with L3 to L7. About 2 agent hours; most of it is the world.

Each slice lands whole and passes alone. Then the end checks from `AGENTS.md`: `pnpm format`, `pnpm lint`,
`nice -n 15 pnpm exec turbo run test typecheck --affected`, `pnpm check`. Also run the scheduled-only laws in L10 by
path once: `nice -n 15 pnpm exec vitest run src/node/RecoveryStoreReads.integration.test.ts
src/node/RunnerAdmission.integration.test.ts` from `next/packages/libfabrika`.

## How to measure, for the pull request body

Same box, before (main) and after (the branch), each three times; report the median.

1. **Law time.** From `next/apps/fabrika`:
   `nice -n 15 pnpm exec vitest run src/exam/runner-contract-replay.test.ts -t "accepted replay"`. Report Vitest's
   time for that one test. The lead's before: 13.8 s. Expected after: about 11.3 s.
2. **CPU profile.** The same command with
   `--pool=forks --execArgv=--cpu-prof --execArgv=--cpu-prof-dir=<a scratch folder>`. Sum each function's inclusive
   time by name with a throwaway script outside the repo (count a frame once per sample). Report total samples and the
   inclusive time of `transaction` and `exec` (`NodeSqlite.ts`), `read` and `try` (`ledgerStore.ts`) and `try`
   (`RecoveryStore.ts`). Profile line numbers are of transformed code; use function names.
3. **Counts.** Quote this plan's table (59,200 to 54,200 transactions, 14,925 to 9,950 resend reads, 31,785 to 900
   `CREATE`). Re-counting needs a temporary edit to `NodeSqlite.ts`; if the builder does it, restore the file with
   `git checkout` and check `git status` before any commit.

Nothing in `next/apps/fabrika` is edited, even for a probe: another lane works there.

## Records

- Glossary: no new word. "Resend" is already the mailbox's word (`Mailbox.ts`, "a resend is one line").
- No decision record: each change is how the code does what it already does, and each is easy to undo.
- No pattern doc changes: the `ready` flag and `nodeSql` as the one border stay as `effect-platform-wrapped-once.md`
  describes them.

## What this plan cannot tell us

- All numbers come from one cloud box, with about ±0.5 s of noise between runs. Change 3 alone is inside that noise;
  its count (31,785 to 900 statements) is the firm number.
- workerd's SQLite was not measured. Changes 1 and 3 run there too; change 2 does not.
- Under `turbo run test --affected` on a busy box the law is slower for reasons outside this code (2708's Findings 1).
  This plan does not measure that.
- After all three changes, most of the law's time is still the Effect runtime per call and the open's six writes per
  replayed letter. This pull request does not touch either.
- L7's class needs a placing saved at another letter's rev, which the runner itself never writes. It pins today's
  answer; no real flow is known to reach it.

## Open questions

None blocks this pull request. One is for the owner, for a later ticket (Findings 2): should `Ledger.read` take a
count, as EventStoreDB's `maxCount` does?

Unresolved:

1. Bounded `Ledger.read` (a count)? Later ticket, owner.
2. Fewer writes per replayed letter? Design call, owner.

## Findings

1. **Replaying a saved letter takes six transactions** (`Runner.ts:1303-1430`, `step`): `begin` and `finished`
   journal saves, `stepping` and `idle` activity markers, a fresh `process.status` turn used only for `at`, and the
   `stepped` record. The open phase is 4.6 to 4.9 s of the law, about 0.9 ms per letter. Batching a catch-up into one
   journal save and one marker would change what a crash in the middle leaves, so it is a design call.
2. **No bounded read.** A one-row read for the resend's letter check (a scratch hack: `LIMIT 1` for that read only)
   saved another 0.6 s on top of change 1. It needs a count on `Ledger.read`, which crosses the wire (0076).
3. **`catchUp` loads the checkpoint before its early return** (`Runner.ts:1620-1627`): on a resend with no new mail
   the load is thrown away. Moving it after the return saved 0.5 s in a prototype, but a checkpoint that no longer
   decodes would then fail one step later than today, so it is left out.
4. **`RecoveryStore.save` decodes the old journal row twice** (`RecoveryStore.ts:273` and `298`). Pure waste; the
   measured gain (0.1 to 0.3 s) was inside the noise.
5. **`WatchersSql` runs `CREATE TABLE IF NOT EXISTS process_watchers` inside each `open` and `publish` transaction**
   (`WatchersSql.ts:116`, `135`, through `load`): 544 times in the law, too few to matter here.
