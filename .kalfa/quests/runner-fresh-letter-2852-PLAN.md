# Plan: a recovery save costs what changed, not every receipt the process ever accepted (ticket 2852)

Ticket: https://github.com/kamp-us/tea-fabrika/issues/2852. The pull request says `Closes #2852`. Version: `next/`,
product code in `next/packages/libfabrika` only. The measuring stick is the four runner contract files in
`next/apps/fabrika/src/exam/runner-contract*.test.ts` (https://github.com/kamp-us/tea-fabrika/pull/2843), read and run,
never edited. Paths and lines are checked against `origin/main` at `04d41e8`. Installed: effect 4.1.3, vitest 5.1.2,
Node 26.13. `Runner.ts` does not change (it has 3 lines left under its lint cap).

**Read this first.** The contract laws will get a few percent faster at most. In their small processes (8 letters or
fewer), the repeated work this plan cuts is about 8% of a fresh letter (3.73 to 3.44 ms, median, noisy). Most of the
rest is 18 writes and reads that each do a different job for crash safety: 6 journal saves, 4 activity markers, 2
checkpoint saves, the append, the `stepped` record, the ack, 2 inbox reads and 3 status reads. Cutting those needs an
owner call: "fewer writes per letter" (out of scope, as the brief says) or reading `at` from the step's snapshot
(Findings 1). **The real cut is elsewhere.** A fresh letter costs more with every letter the process accepted before it:
6.8 ms at letter 1 to 100, 27.8 ms at letter 701 to 800. Each of its 6 journal saves encodes every receipt again. This
plan makes that flat apart from the check (11.4 ms at letters 701 to 800).

```text
Per fresh letter, fabrika's exam world, 8 letters per case     main      after
  SQLite transactions                                          21.13     20.13   (the .13 is the ledger's tables, once per case)
  journal row reads (SELECT ... process_recovery)               8         6
  old-journal decodes (RecoveryStore decode + recovering())    14         0
  JSON.stringify calls at the k-th letter                      18 + 6k   21      (k = letters accepted so far, 1 to 12)
  JSON.parse calls per letter (from the 2nd)                   25        11
  ms per letter, letters 1-8, interleaved A/B, median          3.73      3.44
  ms per letter, letters 701-800 of one process                27.8      11.4
The four cuts: (1) a receipt object is encoded once per store, (2) the old journal row is decoded at most once per save,
and not at all when it is the text this store last wrote or read, (3) watchers publish reads with no transaction and
watchers and replies make their tables once, (4) a checkpoint save asks whether the journal is in recovery only when an
account will be charged.
```

No call here is under 80% sure.

## The profile: where the 21 transactions and the decodes come from

Measured with a temporary probe (how to rerun it is below). One accepted fresh letter, in order. `Runner.ts` lines are
the call sites; the step names are the Effect spans.

| #   | Transaction                           | Call site                                                        | Why                                 |
| --- | ------------------------------------- | ---------------------------------------------------------------- | ----------------------------------- |
| 1   | `process.status` (ledger transaction) | `Runner.ts:1181` (`ensure`, the step's one fresh lifecycle read) | the call's lifecycle                |
| 2   | `ledger.read` of the inbox            | `Runner.ts:1621` (`catchUp` from `ready`, 0 rows)                | mail that came while idle           |
| 3   | `process.status`                      | `Runner.ts:1320` (`step`, for `at` only)                         | the check step's `begin.at`         |
| 4   | `recovery.save` journal `checking`    | `Runner.ts:770` (`send`, from `begin` at 1322)                   | crash record: check begun           |
| 5   | `process.activity` stepping           | `Runner.ts:1334`                                                 | wake marker                         |
| 6   | `recovery.save` journal `stepping`    | `Runner.ts:770` (`admitted`, 3125)                               | the receipt with its input          |
| 7   | `recovery.save` journal `idle`        | `Runner.ts:770` (`finished`, 1422)                               | check done                          |
| 8   | `process.activity` idle               | `Runner.ts:1428`                                                 | wake marker                         |
| 9   | checkpoint save, turn `prepared`      | `Runner.ts:3200` (`ProcessStore.ts:346`)                         | crash record before the append      |
| 10  | `ledger.append` the letter            | `Runner.ts:3201`                                                 | the inbox                           |
| 11  | `recovery.save` journal `idle`        | `Runner.ts:770` (`compacted`, 3215)                              | the receipt drops its input         |
| 12  | `ledger.read` of the inbox            | `Runner.ts:1621` (`catchUp`, mine, 1 row)                        | fold what was appended              |
| 13  | `process.status`                      | `Runner.ts:1320` (`step`, for `at` only)                         | the fold step's `begin.at`          |
| 14  | `recovery.save` journal `stepping`    | `Runner.ts:770` (`begin`)                                        | crash record: fold begun            |
| 15  | `process.activity` stepping           | `Runner.ts:1334`                                                 | wake marker                         |
| 16  | `recovery.save` journal `idle`        | `Runner.ts:770` (`finished`)                                     | fold done                           |
| 17  | `process.activity` idle               | `Runner.ts:1428`                                                 | wake marker                         |
| 18  | `ledger.append` `stepped` record      | `Runner.ts:1718`                                                 | the process's own stream            |
| 19  | checkpoint save                       | `Runner.ts:1785` (`ProcessStore.ts:346`)                         | the new model                       |
| 20  | `process.ack`                         | `Runner.ts:1787`                                                 | tells the brain the inbox pos       |
| 21  | `watchers.publish` load               | `Runner.ts:1590` (`WatchersSql.ts:135`)                          | **a read inside `BEGIN IMMEDIATE`** |

The journal decodes, per letter: every `recovery.save` reads the journal row (`RecoveryStore.ts:278`) and decodes it
twice, at `RecoveryStore.ts:282` (to merge receipts) and `:307` (only for the account's recovery flag): 12. Each
checkpoint save also calls `recovering(sql)` (`ProcessStore.ts:366`), which reads the journal row again and parses it
(`RecoveryStore.ts:417-427`), even with no account to charge: 2 more reads and 2 parses. That is the ticket's "6"
(the 6 `JOURNAL` reads) and 14 decodes in all.

Time per letter by span (a tracer that times spans on the real clock, `runner.msg` only, 800 letters, main):

| Span                                                      | per letter | ms per letter, self | at letters 301-400 |
| --------------------------------------------------------- | ---------: | ------------------: | -----------------: |
| `runner.step` (runner code, 2 checkpoint saves, placings) |          1 |                1.74 |               2.05 |
| `recovery.save`                                           |          6 |                1.08 |          **11.20** |
| `ledger.transaction` (3 status, 1 ack)                    |          4 |                0.64 |               0.67 |
| `ledger.append`                                           |          2 |                0.36 |               0.40 |
| `ledger.read` + `mailbox.read`                            |          2 |                0.44 |               0.51 |
| `process.activity`                                        |          4 |                0.13 |               0.20 |
| everything else                                           |            |                0.45 |                0.5 |

Only `recovery.save` grows. Inside it, at 300 to 400 receipts, per letter: `changes` 6.5 ms (it encodes every receipt
to compare it with its row), `check` 2.7 ms (the whole journal, every receipt, through Effect Schema), the rest 1 ms.
The supervisor keeps every receipt for good (`internal/supervisor.ts:356`, `:405`, `:448`), and `Runner.ts:771` keeps
the caller's own `next` object, so an unchanged receipt is the same object from save to save.

CPU profile (`--cpu-prof`, 1,600 letters plus their worlds, 9.1 s): Effect runtime and Schema 4.3 s self,
`NodeSqlite.ts` `exec` 1.8 s self (SQLite's own work), `recovery.save` 1.6 s inclusive.

### How the probe was run, and how to rerun it

Nothing in the repo was committed or left changed (`git status` clean after each run).

1. A scratch folder outside the repo with `package.json` `{"type":"module"}`, a `node_modules` link to
   `next/apps/fabrika/node_modules`, and a `vitest.config.ts` whose `include` is `["*.test.ts"]`. Its test imports
   `world`, `makeProgram` and `incoming` from `next/apps/fabrika/src/exam/runner-contract.test-support.ts` by absolute
   path, then per case: `world`, `w.runner()`, `runner.open("watcher-1")`, 8 `runner.msg(incoming(k, ...))`, each
   accepted. Run with `nice -n 15 ./node_modules/.bin/vitest run <file> --silent=false`.
2. Counts: a temporary edit to `ledger/NodeSqlite.ts` keeps a global counter that is on only around `runner.msg`. In
   `transaction` it records `Fiber.getCurrent()`'s `References.CurrentStackFrame` chain (each frame's name and the first
   `libfabrika/src` line of its `stack()`), which names the `Runner.ts` call site through Effect's fiber. `exec` counts
   statements by text, and a line in `RecoveryStore.ts` `decode` counts decodes. Restore with
   `git checkout next/packages/libfabrika`.
3. Span times: `Effect.withTracer` around `runner.msg` with a `Tracer.make` whose spans subclass `Tracer.NativeSpan` and
   time themselves with `process.hrtime.bigint()` (the test clock stands still); self time is a span less its children.
4. Growth: one process, 400 or 800 fresh letters, ms per bucket of 100.
5. JSON counts: `JSON.stringify` and `JSON.parse` replaced by counting wrappers around each `runner.msg`.
6. A/B: each prototype cut behind a `globalThis` flag, configs alternated round by round in one process (16 rounds of
   25 cases), median per config. Single cuts are inside the noise (about ±15% per round); only the sums are reported.
7. CPU profile: `--pool=forks --execArgv=--cpu-prof --execArgv=--cpu-prof-dir=<scratch>`, summed by function with a
   throwaway script (each frame once per sample).

The contract files, all four at once, main against the prototype of all four cuts (env flag), 2 runs each: 31.7 s and
29.3 s on main, 29.7 s and 28.9 s with the cuts; every law green both ways.

### Settled notes searched

`rg -il` over `.kalfa/decisions`, `.kalfa/glossary`, `.kalfa/patterns`, `.kalfa/runbooks` for "receipt", "journal",
"watchers", "weakmap|memoiz|reference equality|by identity", "begin immediate|read.*transaction|transactionSync". Read:
`patterns/durable-objects-sleep.md` (its diagram already shows `publish` as "load saved membership", no transaction;
memory may be dropped between calls, so a memo is a cache only), decisions 0009 and 1811 (the journal is a ledger
stream; nothing on its cost), and the quests `runner-speed-2753-PLAN.md` (the `ready` flag, Findings 1 to 5),
`runner-contract-speed-PLAN.md` (Findings 1, the source of this ticket) and `t753-l16-full-depth-PLAN.md` (lines 170 to
177 and 505: the `status` reads for `at` stay fresh, "since `at` is the referee's clock"). No note decides how a
recovery save finds what changed, or whether a read takes a transaction.

## How others do it

- **Skip work on the same immutable value by reference.** Elm's `Html.Lazy` skips a view when its arguments are the
  same values by reference; React's `memo` and Immer's structural sharing rest on the same rule: an unchanged part of
  an immutable state keeps its reference (from the libraries' docs as I know them; the network here could not reach
  package.elm-lang.org to re-read). The supervisor is a tea machine and never changes a receipt in place, so cut 1
  keys a receipt's text on the object the caller passes.
- **Write and check the change, not the state.** Event-sourced stores append the event and snapshot rarely; T936
  already writes only changed receipt rows (`internal/recovery.ts:93-94`). Cut 1 makes finding them cost the change.
  Checking only the change is the remaining step, and it is a design call (Findings 2).
- **A read needs no write lock.** SQLite runs a statement outside `BEGIN` in its own automatic transaction, and
  `BEGIN IMMEDIATE` takes the write lock at once (sqlite.org, `lang_transaction.html`, from memory; the host was not
  reachable). Durable Objects' SQL `exec` outside `transactionSync` is atomic per statement too. Cut 3 reads with one
  `SELECT`, as `ProcessStore.load` and `RecoveryStore.load` already do.
- **Tables once.** The `ready` flag of `ProcessStore.ts:176-186` and of 2753's `RecoveryStore` is the shape here.
- Erlang/OTP has nothing on storage cost; its terms are immutable, which is the premise of cut 1.

## The shape

### Cut 1 and 2: `RecoveryStore.save` (a sketch, `runtime/RecoveryStore.ts`)

```ts
// internal/recovery.ts: changes takes how to get a receipt's text; its default is today's encoder.
export const changes = (
  name: string,
  rows: ReadonlyMap<string, string>,
  receipts: Iterable<Receipt>,
  text: (receipt: Receipt) => string = encodeReceipt,
): Changes => {
  /* as today, with text(receipt) where encodeReceipt(receipt) stands */
};

// recoveryStore, beside `known`.
// A receipt is an immutable value: the same object always has the same text, so it is encoded once.
const texts = new WeakMap<Receipt, string>();

const text = (receipt: Receipt) => {
  const known = texts.get(receipt);

  if (known !== undefined) {
    return known;
  }

  const encoded = encodeReceipt(receipt);
  texts.set(receipt, encoded);

  return encoded;
};

// The journal row this store last wrote or read, decoded. A row with the same text decodes the same.
let last: { readonly text: string; readonly journal: Decoded } | null = null;

const journalIn = (row: Record<string, SqlValue>) =>
  last !== null && row.value === last.text ? last.journal : decode(row.value);

// save, inside the transaction (only the changed lines):
const saved = check(value);
// `check` returns copies. The caller's own receipt objects, in the same order, are the memo's keys.
const given = (value as Kept).receipts;
const old = readJournal();
const prior = old === undefined ? null : journalIn(old); // one decode at most, none when the row is `last`
const receipts = new Map(Arr.map(prior?.receipts ?? [], (r) => [r.letter, r]));

for (const [i, receipt] of saved.receipts.entries()) {
  receipts.set(receipt.letter, given[i] ?? receipt);
}

const { changed, growth: added } = changes(options.name, rows(generation), receipts.values(), text);
const previous = prior; // was a second decode(old.value)
// after the commit, when it returns: the row now holds `text`.
last = { text, journal: { ...saved, receipts: [] } };

// load: after the snapshot decodes, `last = { text: journalRow.value, journal: saved }` (a legacy row keeps its
// inline receipts in `journal`, so the next save still merges them).
```

Why no answer changes:

- `encodeReceipt(r)` of a valid receipt depends only on `r`'s fields. `given[i]` passed `check` in this same save, so
  it is a valid receipt, and its text equals the text of its decoded copy (checked on effect 4.1.3: `encode(original)
  === encode(decode(original))`, an extra key dropped by both). The type is readonly (`Receipt.Type`), and the only
  caller, `Runner.ts:770`, passes the supervisor's own immutable state. A store that sees a new object encodes it.
- `last` keys on the row's text, not the generation, so another store's save (a successor over the same `Sql`) or a
  legacy row is decoded as today. After a commit the row holds `text` whether the save wrote it or it was already
  equal; `{ ...saved, receipts: [] }` is what `decode(text)` gives for the two fields the save reads (`receipts`, and
  the journal state `recoveryState` reads). A refused or cut save leaves `last` as it was, as `known` does
  (`RecoveryStore.ts:345`).
- `check` stays whole on every save, as the store's doc says. It is the cost that still grows (Findings 2).

Sure: 85% (the doubt: a future caller that changes a receipt in place; the readonly type is the guard).

### Cut 3: watchers and replies (a sketch)

```ts
// WatchersSql.layer and RepliesSql.layer, each in its own closure, as ProcessStore.ts:176-186.
let ready = false;

// Runs before any transaction: a CREATE inside one that rolls back would leave `ready` true and no table.
const tables = () => {
  if (!ready) {
    sql.exec(TABLE);
    ready = true;
  }
};

// load(sql, name) loses its CREATE. Every entry point calls tables() first, outside its transaction:
publish: ... yield* stored(() => { tables(); return load(sql, descriptor.name); }) // one SELECT, no transaction
open/end: stored(() => { tables(); return sql.transaction(() => step(...)); })      // unchanged transactions
// RepliesSql: reply and rememberReply call tables() before load / before sql.transaction.
```

Sure: 90%. `publish`'s load was the only read wrapped in a transaction; the pattern doc already draws it without one.

### Cut 4: `ProcessStore.save` (a sketch, `runtime/ProcessStore.ts:366`)

```ts
// Only an account reads the flag: without one, the journal row is not read at all.
const isRecovery = options.accounting !== undefined && recovering(sql);
```

Sure: 85% that it belongs. It helps any wiring without an account (every Node test world, the measuring stick); the
Worker always has one (`cloudflare/runtime.ts:2454`), so there it changes nothing.

## One value traced

The exam world: letters 1 to 4 accepted, so the supervisor's state holds receipts R1 to R4 (R1 to R3 compacted, the
objects the earlier saves were given). Letter 5 arrives.

1. `begin` (journal `checking`): `send` saves `next`, whose `receipts` array is the same array as before. `check`
   decodes all four (unchanged). `readJournal` returns the row this store wrote last; its text equals `last.text`, so
   no decode. `given` = R1..R4, each in `texts`, so `changes` encodes nothing: 0 receipt encodes, 0 decodes (main: 4
   encodes, 2 decodes). Journal row changes (state), so 1 write plus the generation.
2. `admitted`: the array is `[...R1..R4, R5]`. R5 is new: 1 encode, 1 receipt row written (main: 5 encodes, 2 decodes).
3. `finished`, `compacted` (R5 becomes R5', a new object with `input: null`: 1 encode), `begin`, `finished`: 0, 1, 0,
   0 encodes.
4. Per letter: 2 receipt encodes and 6 journal texts, whatever came before: 21 `JSON.stringify` at any k. Main: the
   six saves encode 5, 5, 5, 5, 5, 5 receipts here, 18 + 6k in all.
5. Watchers: `publish` sends one `SELECT` with no `BEGIN`; replies sends no `CREATE`. The checkpoint saves at 9 and 19
   read no journal row. 20 transactions, 6 journal reads, 0 old-journal decodes.

## Generators

- `(a)` a tape of 1 to 16 saves on one store, each value made from the last the way the supervisor makes it: add a new
  receipt object; replace one with a new object of changed content (`tries + 1`, or `input` to `null` with a digest);
  replace one with a new object of equal content; keep the same array and change a head field. Receipts from the
  `Receipt` schema with small letter ids, so letters repeat.
- `(b)` as `(a)`, some receipt objects carrying an extra key (passes `check`, reaches the encode of the caller's object).
- `(c)` as `(a)`, with a second store over the same `Sql` and name (a successor) saving between two of the first
  store's saves (passes the text check with another text and reaches the decode).
- `(d)` a legacy single-row snapshot written by hand first (receipts inline in the journal row, no generation row),
  then a load or none, then the tape `(a)` (reaches `last` seeded from a load with inline receipts).
- `(e)` as `(a)`, with one save whose transaction is cut after the journal row is read (the `cutting` `Sql` of
  `RecoveryStoreReadsTest.ts`), so `last` must stay as it was.
- `(f)` a walk of 2 to 20 watcher calls (`open`, `publish`, `end`) with 0 to 3 clients, over a counting `Sql`.
- `(g)` as `(f)` and a tape of `reply` and `rememberReply` calls, with the first call's transaction throwing after the
  `CREATE` ran inside it (reaches the `ready` flag).
- `(h)` checkpoint saves with and without an account, with the journal row absent, in a work state (`idle`,
  `checking`, `stepping`) or in recovery (any other state).
- `(i)` a runner with 1 to 12 fresh letters, bodies of 0 to 64 characters, each accepted.

## Laws

| Law | Kind | Inputs            | What it says                                                                                                                                                                                                                                                                                                                                                       | Plant that turns it red                                                                                                        |
| --- | ---- | ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------ |
| L1  | test | `(a)` `(b)` `(c)` | After every save, the long-lived store's rows (journal, receipts, generation) and its `load` equal a fresh store's that made the same saves.                                                                                                                                                                                                                       | `texts` keyed by letter, not object: a changed receipt keeps its old row.                                                      |
| L2  | test | `(a)` `(b)`       | A save makes `JSON.stringify` calls equal to a save with no receipts plus the receipt objects this store has not saved before (counted with `vi.spyOn(JSON, "stringify")` around the save).                                                                                                                                                                        | No memo: one call per receipt per save.                                                                                        |
| L3  | test | `(a)` `(c)` `(d)` | A save makes no `JSON.parse` of the journal row when the row holds the text this store last wrote or loaded, and one otherwise (after `(c)`'s other save, or on a legacy row with no load).                                                                                                                                                                        | Today's second decode (`:307`): 2 parses. Or `last` used without the text check: 0 parses after `(c)`, and L1 differs.         |
| L4  | test | `(d)`             | A legacy snapshot's inline receipts are still in every later `load`, whether or not the store loaded before its first save.                                                                                                                                                                                                                                        | `last` seeded on load with `receipts: []`.                                                                                     |
| L5  | test | `(e)`             | After a cut save, the next save answers and writes as a fresh store does.                                                                                                                                                                                                                                                                                          | `last` set inside the transaction before it commits.                                                                           |
| L6  | test | `(f)`             | `publish` runs no transaction; `open` and `end` run one each; each layer sends its `CREATE` once; every delivery and saved row equals the same walk on today's sequence (a fresh layer per call).                                                                                                                                                                  | `publish` load inside `sql.transaction`, or `CREATE` per call.                                                                 |
| L7  | test | `(g)`             | Replies sends its `CREATE` once per layer; after a first call whose transaction rolled back, the next call still finds its table and answers as a fresh layer.                                                                                                                                                                                                     | `ready = true` set inside the transaction (the next call fails "no such table"). Same class for watchers' `open`.              |
| L8  | test | `(h)`             | Without an account a checkpoint save reads no `process_recovery` row; with one, its charge's recovery flag equals `recovering(sql)` on the same rows.                                                                                                                                                                                                              | Without: `recovering(sql)` always called. With: the flag skipped too (false while in recovery).                                |
| L9  | test | `(i)`             | Per accepted fresh letter through `runner.msg`: one transaction fewer than main in this world (main's number measured first, expected 21, so 20), 0 `CREATE` statements after the first letter, one `process_recovery` read per journal save (6), and the same `JSON.stringify` count for every letter.                                                            | Any of cuts 1, 3, 4 undone: stringify grows by 6 per letter, or 21 transactions, or 8 journal reads, or a `CREATE` per letter. |
| L10 | test | existing          | Unchanged laws stay green with no edit: the four `runner-contract*.test.ts` files, `RecoveryStore.laws.test.ts` L1 and L2, `RunnerResend.laws.test.ts`, `RunnerRecovery.laws.test.ts`, and the scheduled-only `RecoveryStoreReadsTest`, `WatchersTest`, `RepliesTest`, `RunnerWatchersTest`, `RunnerRepliesTest` through their `node/*.integration.test.ts` files. | Any change to an answer, a refusal, a row or a charge.                                                                         |

All laws use generated inputs through `@effect/vitest`'s `it.effect.prop` with `runsFor`, as their neighbors do. Counting
is on stand-ins, never wall time: a counting `Sql` (as `RecoveryStoreReadsTest.ts` `counted` wraps `exec`; here it also
counts `transaction`), and `vi.spyOn(JSON, ...)` only around the call a law measures. The probe saw the stringify
count flat at 21 for letters 1 to 12, so L9's flat count is a real property, not luck. Lint or type cannot see a cost,
so every law is a test. All are plain test files, so the pull request's `test` leg runs them (`*.integration.test.ts`
runs only on the scheduled leg).

L9 needs a runner world with a real fresh append. `RunnerResend.laws.test.ts:106-261` has the world but its
`CheckedWriter.append` dies by design. Its world moves, word for word, into `runtime/RunnerWorld.test-support.ts` with
one option, `append: "die" | "send"` (default `"die"`, so every resend law reads as today), and a `wrap` for the `Sql`.
Call: 80%; the other way, a second copy of 160 lines, is the duplication 2837 and 2843 just removed.

## Files

| File                                                                  | Change                                                      | Product lines expected   |
| --------------------------------------------------------------------- | ----------------------------------------------------------- | ------------------------ |
| `next/packages/libfabrika/src/runtime/RecoveryStore.ts`               | `texts` memo, `last` row memo, one decode, `given` receipts | 30                       |
| `next/packages/libfabrika/src/runtime/internal/recovery.ts`           | `changes` takes `text` (default `encodeReceipt`)            | 3                        |
| `next/packages/libfabrika/src/runtime/WatchersSql.ts`                 | `ready` flag, `publish` reads with no transaction           | 12                       |
| `next/packages/libfabrika/src/runtime/RepliesSql.ts`                  | `ready` flag, `load` without `CREATE`                       | 10                       |
| `next/packages/libfabrika/src/runtime/ProcessStore.ts`                | `isRecovery` only with an account                           | 1                        |
| `next/packages/libfabrika/src/runtime/RecoveryStore.laws.test.ts`     | L1 to L5 added (160 lines today)                            | 0 (about 260 test lines) |
| `next/packages/libfabrika/src/runtime/WatchersSql.laws.test.ts`       | new: L6                                                     | 0 (about 130)            |
| `next/packages/libfabrika/src/runtime/RepliesSql.laws.test.ts`        | new: L7                                                     | 0 (about 110)            |
| `next/packages/libfabrika/src/runtime/ProcessStore.laws.test.ts`      | new: L8                                                     | 0 (about 120)            |
| `next/packages/libfabrika/src/runtime/RunnerWorld.test-support.ts`    | new: the resend world, moved, with `append` and `wrap`      | 0 (about 190)            |
| `next/packages/libfabrika/src/runtime/RunnerResend.laws.test.ts`      | imports the world; no law changes                           | 0 (about −160)           |
| `next/packages/libfabrika/src/runtime/RunnerFreshLetter.laws.test.ts` | new: L9                                                     | 0 (about 150)            |

Every file stays under 1,000 lines. `Runner.ts` does not change.

## Size

1. **Receipt texts once, journal row decoded once** (cuts 1 and 2), with L1 to L5. About 2.5 agent hours.
2. **Watchers and replies** (cut 3), with L6 and L7. About 1.5 agent hours.
3. **Checkpoint save without an account** (cut 4), with L8. About 1 agent hour.
4. **The runner budget** (move the world, then L9). About 2 agent hours. Lands after 1 to 3, or L9 is red.

Each slice lands whole. Then the end checks from `AGENTS.md`: `pnpm format`, `pnpm lint`,
`nice -n 15 pnpm exec turbo run test typecheck --affected`, `pnpm check`, and the scheduled laws of L10 by path once
from `next/packages/libfabrika`: `nice -n 15 pnpm exec vitest run src/node/RecoveryStoreReads.integration.test.ts
src/node/Watchers.integration.test.ts src/node/Replies.integration.test.ts`.

## How to measure, for the pull request body

Same box, main and the branch, each three times, median.

1. **The measuring stick.** From `next/apps/fabrika`: `nice -n 15 pnpm exec vitest run
   src/exam/runner-contract.test.ts src/exam/runner-contract-replay.test.ts src/exam/runner-contract-crash.test.ts
   src/exam/runner-contract-delivery.test.ts --reporter=verbose`. Expect no change beyond the noise (29 to 32 s both).
2. **Per letter and growth.** The scratch probe above (steps 1, 4), outside the repo: ms per letter for 8-letter cases
   and for letters 701 to 800 of one process. Expected: about 3.7 to 3.4 ms, and 27.8 to 11.4 ms.
3. **Counts.** L9 prints none; quote this plan's table, or rerun probe steps 2 and 5 with a temporary edit, restore
   with `git checkout next/packages/libfabrika`, and check `git status` before any commit.

Nothing in `next/apps/fabrika` is edited, even for a probe.

## Records

- Glossary: no new word. "Receipt", "journal" and "generation" are in the code already; nothing new reaches a caller.
- No decision record: each cut is how the store does what its doc says, and each is easy to undo.
- Pattern: `durable-objects-sleep.md` already draws `publish` without a transaction; no change.

## What this plan cannot tell us

- All times come from one 4-core cloud box; single runs move about ±15%. The counts are the firm numbers.
- workerd's SQLite and the Worker's RPC were not measured. There, each of the 3 status reads per letter is an RPC to
  the brain, likely the biggest cost per letter; this plan does not touch them (Findings 1).
- After the cuts a fresh letter still grows by about 1 ms per 100 accepted letters, from the whole-journal `check`.
- Cut 4 does not help the Worker, which always has an account.
- The contract laws barely move, because their processes are small and most of a small letter's cost is the writes.

## Open questions

None blocks this pull request. Each call above names how sure it is. For the owner, later tickets:

1. Findings 1: may a step's `at` come from the step's status snapshot? (2 status reads per fresh letter, RPCs on the
   Worker.) Lean yes, 70%: `at` stays the brain's clock, read at most a few ms earlier in the same call; t753 chose
   fresh reads, so this undoes that choice.
2. Findings 2: bound the receipts, or check only what changed?

Unresolved:

- `at` from step snapshot? owner, later ticket.
- receipts kept forever, check O(n): bound or delta-check? owner, later ticket.
- fewer writes per letter (6 journal saves, 4 markers, 2 checkpoints)? owner, already out of scope.

## Findings

1. **Two of a fresh letter's three status reads exist only for `at`** (`Runner.ts:1320`, in `step`; one more per
   replayed letter). `ensure` already read the status at the start of the same permit step (`Runner.ts:1181`), and the
   snapshot (`Runner.ts:590-604`) drops on any start, exit or down. Reading `lifecycle` there cut 2 transactions per
   fresh letter and about 5% of its time in the prototype. t753's plan (lines 170 to 177) kept these reads fresh
   because `at` is the referee's clock. On the Worker the manager is remote (`cloudflare/runtime.ts:2589`), so each is
   an RPC. Owner call.
2. **Receipts are kept forever, and every save checks all of them** (`internal/supervisor.ts:356`, `:405`, `:448`;
   `RecoveryStore.ts:269`). After this plan, `check` is the only per-letter cost that grows: about 2.7 ms per letter at
   350 receipts. Two ways out, each a design call: bound the receipts kept (a retention rule for `id_reused` checks),
   or check only the changed receipts beside the journal head, which needs the struct-level checks of `Supervision`
   (`internal/supervisor.ts:97-130`) to run on receipts the store trusts. `load` also reads every receipt row on open.
3. **A fresh letter steps the program twice**: once in the check step (`Runner.ts:3089-3176`, `admit`, `fresh` and
   `update`), then again in the fold (`Runner.ts:1705`). Each has its own `begin`, `finished` and activity markers:
   about half of the letter's writes. Folding the checked result instead is the "fewer writes" call.
4. **`NodeSqlite` runs `BEGIN IMMEDIATE` and `COMMIT` through `db.exec`**, parsed each time (`ledger/NodeSqlite.ts`
   `transaction`). Preparing both once was inside the noise in the A/B; not worth a change alone.
5. **With an account, each checkpoint save still reads and parses the journal row** to learn whether it is in recovery
   (`ProcessStore.ts:366`, `RecoveryStore.ts:417-427`). The runner holds that answer (`recovering(supervision)`), but
   the store sits below it. Small; noted only.
