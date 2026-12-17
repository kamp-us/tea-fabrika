# Plan: the runner reads a checkpoint only when it uses it (ticket 2996, next/)

Ticket: https://github.com/kamp-us/tea-fabrika/issues/2996. Branch `fabrikalfa/runner-checkpoint-reads`, from main
81c177a. All paths are under `next/packages/libfabrika/src/runtime/` unless they say otherwise.

**No call is under 80%. No call needs the owner. No new stored shape: nothing is a design call.**

## What is wrong today (main 81c177a)

1. `Runner.ts:1623-1630`, in `catchUp`: `const saved = yield* store.load` runs before the "no letters and not dirty"
   early return, so a fold with nothing to do reads the whole checkpoint (the head row, plus every
   `process_checkpoint_parts` row when it is split). `catchUp` runs inside `ready()` (`Runner.ts:1831-1850`), and
   `ready()` runs at the top of `open`, `due`, `init` and `msg` (`:2705`, `:2830`, `:2865`, `:2909`, `:2923`, ...).
   So every call on a live runner pays one full checkpoint read before it does anything, and an accepted letter pays
   it twice: once in `ready()`'s empty fold, once in `accept`'s own fold (`:3225`).
   The ticket's line 1619 is this site; the `load` at `:1482` is the cold-wake load, which uses what it reads.
2. `Runner.ts:1077-1103`, the `checkpointing` case: `previous.load` runs first, for every origin, and the crash branch
   then calls `(yield* next.load) === null`, a second full read, only to ask whether the successor has a checkpoint.
   When it has one, both reads are thrown away. That is the replay after a cut at `after_checkpoint`.

`ProcessStore.ts:190` has `load` only; nothing answers "is there a checkpoint" without the text.

## How others do it

- **Read only what you use.** SQLite answers existence with a key lookup and no column of text: `SELECT 1 ... WHERE
  key=?` or `EXISTS (...)` (https://sqlite.org/lang_expr.html#the_exists_operator). `process_state`'s key is
  `process` (`ProcessStore.ts:91`), so the lookup is one index probe.
- **Elm and OTP** have nothing to say here: this is a store read inside our host, not a message or a process shape.
  OTP's `gen_server` keeps its state in memory and never re-reads it per call; we re-read because the runner's
  checkpoint is the truth across crashes, so the fix is to read it only when a fold happens, not to cache it.
- The repo already does this for the save: ticket 2906 made the save read sizes, not text
  (`.kalfa/quests/2906-checkpoint-save-reads-PLAN.md`), and ticket 2997 makes an unchanged save write nothing
  (https://github.com/kamp-us/tea-fabrika/pull/3025).

## The shape

```ts
// ProcessStore.ts, in ProcessStorage, beside `load`.
/** Whether the process has a saved checkpoint, read by key: no checkpoint text leaves SQLite. */
readonly exists: Effect.Effect<boolean, LedgerError>;

// ProcessStore.ts, beside `load: read(...)`.
exists: read(
  () => sql.exec("SELECT 1 AS found FROM process_state WHERE process=?", options.process).length === 1,
),
```

A split checkpoint keeps an empty head row in `process_state` (`ProcessStore.ts:444-448` on main writes `""` as the head; PR 3025's
`WRITE_HEAD` still writes the head on every save), so the head row alone answers existence, whole or split.

```ts
// Runner.ts, catchUp: the read moves below the early return. Nothing else moves.
const letters = yield * Stream.runCollect(mailbox.read(process.name, state.after));

if (letters.length === 0 && options.dirty !== true) {
  return { state, fresh: [] as ReadonlyArray<Dispatched>, mine: Option.none<History>() };
}

const saved = yield * store.load;
```

```ts
// Runner.ts, the checkpointing case. Sketch: match j.origin by its tag
// (.kalfa/patterns/effect-tagged-value-is-matched.md), not by `_tag ===`.
// manual: load previous (it uses the checkpoint's turn and saved.after), as today.
// crash:  if (yield* next.exists) do nothing; else load previous and, if not null, save it to next with cmds: [].
```

Calls I made (each mine, no owner needed):

- **Name `exists`** (85%). A plain word, read as `yield* next.exists`. `saved` is taken (the checkpoint's own field),
  `has`/`is` are question words. Rename freely in review.
- **Load `previous` only in the branch that uses it** (90%). The ticket names only the `next.load`; leaving the
  `previous.load` above the branch keeps one wasted full read on the same path. Same file, same case, three lines.
- **A fold that reads no checkpoint no longer fails on a corrupt one** (85%). Today a bad `process_state` row fails
  every call through `ready()`; after, it fails only at the next real fold or cold wake. Nothing should depend on the
  empty fold failing; W1 below says so if something does.
- **The cold wake still reads twice** (`load()` at `:1482`, then `catchUp` at `:1847` when it folds). Out of scope;
  see Findings.

## One value traced

Live runner for process `p`, checkpoint split in 2 parts, inbox at `after = 3`, no new letter. A watcher calls
`open("watcher")`.

1. `open` -> `ready()` -> `live !== null` -> `ack(live.pos)` -> `catchUp(live)`.
2. `ended` is false. `mailbox.read(p, 3)` gives 0 letters.
3. Main: `store.load` sends `SELECT checkpoint FROM process_state` (1 row, `""`) and `SELECT checkpoint FROM
   process_checkpoint_parts` (2 rows, the whole text), decodes it, then returns early. After: returns early; no
   checkpoint statement is sent.
4. The watcher is answered from `live` as before.

Crash replay: `A` crashed, successor `B`; the runner was cut at `after_checkpoint`, so `B` already has a checkpoint.
On resume, main reads `A`'s whole checkpoint, then `B`'s whole checkpoint, then does nothing. After: one `SELECT 1
... WHERE process='B'`, 1 row, then nothing.

## Laws

Highest law id on main: `T2993 L1`; no `T2996` id exists. "Checkpoint text read" means a `Sql.exec` whose returned
rows hold a `checkpoint` key (the two `load` SELECTs; PR 3025's `measure` returns `size`, not `checkpoint`).

| Id       | Law                                                                                                                                                                                                                                                                                            | Kind                                                                                                                                                          | Inputs                                                       | Plant that turns it red                                                                                                                                                                                                               |
| -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| T2996 L1 | On a live runner, a call that folds no letter sends no checkpoint text read, and each accepted fresh letter sends exactly one                                                                                                                                                                  | test, `RunnerCheckpointReads.laws.test.ts` (new), in the `RunnerWorld.test-support.ts` world with a counting `wrap`, as `RunnerFreshLetter.laws.test.ts` does | generated: (a), (b)                                          | P1. Red on main: 1 head read (plus parts) per empty `open`, 2 loads per letter. The build records main's exact counts first; if a letter costs other than 2 on main, it asserts main minus the empty fold's read and the PR says why. |
| T2996 L2 | `exists` answers exactly `load !== null`, and no row it returns holds a string                                                                                                                                                                                                                 | test, `ProcessStore.laws.test.ts`, appended at the end (PR 3025 edits this file higher up)                                                                    | generated: (s1) to (s5), among T2906's `Steps`               | P2, P3, P4                                                                                                                                                                                                                            |
| T2996 L3 | On resume after a cut at `after_checkpoint` (crash origin, successor already saved), the replayed `checkpointing` step sends no checkpoint text read, for either process                                                                                                                       | test, `RunnerSupervision.integration.test.ts` (in-memory stand-in, runs anywhere), beside the `after_checkpoint` path at `:881`                               | generated as that walk already does (history empty or saved) | P5, P6. Red on main: 2 loads.                                                                                                                                                                                                         |
| W1       | T2852 L9, T2906 L1 to L3, the T2997 laws once 3025 lands, `RunnerSupervision.integration` (every `after_checkpoint` and manual Restart path), `Runner.integration`, `RecoveryGaps.integration`, StartChild, StartChildExit and StartChildBoundary (L6) stay green with no edit to their checks | test, existing                                                                                                                                                | their own                                                    | none new; red means a fold lost its checkpoint or a copy was skipped                                                                                                                                                                  |
| W2       | Checkpoint rows and bytes read drop as the measure below says                                                                                                                                                                                                                                  | evidence, not a gate                                                                                                                                          | the measure                                                  | none; numbers go in the PR body                                                                                                                                                                                                       |

L3's window: from the resume call until the `after_checkpoint` fault seam fires (the world's `cut` machinery already
hooks `fault`). If the world records only the cut fault, the build adds a one-line marker in the test world, not in
product code. The crash-with-no-successor-checkpoint branch (the copy happens) stays covered by W1: the existing
`after_start` and `due` paths check that `B` wakes with `A`'s model.

Plants (each in product code, each reverted):

- P1: put `const saved = yield* store.load` back above the early return in `catchUp`. Red: L1 via (a), (b).
- P2: `exists` as `load` then `!== null`. Red: L2 via (s2), (s3) (strings come back).
- P3: `exists` asks `process_checkpoint_parts` only. Red: L2 via (s2).
- P4: `exists` drops `WHERE process=?` (`SELECT 1 FROM process_state LIMIT 1`). Red: L2 via (s4).
- P5: `previous.load` back above the origin branch. Red: L3.
- P6: the crash branch asks `(yield* next.load) === null` again. Red: L3.

## Generators

- (a) a live runner with no accepted letter, then 1 to 3 more `open("watcher")` calls.
- (b) 1 to 8 accepted fresh letters (bodies as T2852 L9's `Letters`), each `msg` counted, then 1 to 3 empty `open`
  calls.
- (s1) no save ever for the process.
- (s2) a whole checkpoint saved.
- (s3) a split checkpoint saved (T2906's split-size step).
- (s4) another process id saved (whole or split) over the same `Sql`, this one never: reaches the `process=?` scope.
- (s5) a sequence that moves whole -> split -> whole for the process, `exists` checked after each save.

(s1) to (s5) are drawn as `Steps` in the T2906 generator's style; the T2906 and T2997 laws keep their own generators
and checks untouched.

## Measure: before and after

Measure on main before any product edit, then after, on the same box; both go in the PR body.

1. **Rows and bytes read, L6 and StartChild.** Reuse 2906's temporary tally, never committed:
   `.kalfa/quests/2906-checkpoint-save-reads-PLAN.md`, "Measure", the `tallied` wrap in
   `node/StartChild.test-support.ts`'s `connect` and `afterAll(writeTally)` in `StartChildBoundary.integration.test.ts`
   and `StartChild.integration.test.ts`. Run each at fast depth with `SQL_TALLY=<scratch file>`. Report per file:
   calls, rows and bytes of `SELECT checkpoint FROM process_state ...` and `SELECT checkpoint FROM
   process_checkpoint_parts ...`, and the calls of the new `SELECT 1 AS found ...`.
2. **The new laws' own counts.** T2996 L1's per-`open` and per-letter reads and L3's reads, on main (red) and after.
3. **Time.** From `next/packages/libfabrika`, without the tally, median of 3 runs of vitest's `Duration`:
   `nice -n 15 pnpm exec vitest run src/node/StartChildBoundary.integration.test.ts` and the same for
   `src/node/StartChild.integration.test.ts`.

## Files

| File                                               | Change                                                                                            | Product lines expected   |
| -------------------------------------------------- | ------------------------------------------------------------------------------------------------- | ------------------------ |
| `runtime/ProcessStore.ts`                          | `exists` in `ProcessStorage` and its one-query body beside `load`                                 | about +6                 |
| `runtime/Runner.ts`                                | `catchUp`: move one line; `checkpointing`: match the origin, `exists`, load `previous` per branch | about +12, -8            |
| `runtime/RunnerCheckpointReads.laws.test.ts` (new) | T2996 L1                                                                                          | 0 (about +80 test lines) |
| `runtime/ProcessStore.laws.test.ts`                | T2996 L2, appended                                                                                | 0 (about +60 test lines) |
| `runtime/RunnerSupervision.integration.test.ts`    | T2996 L3, a counting wrap on the `state` storage's `sql`                                          | 0 (about +50 test lines) |

Not touched: `ProcessStore.ts`'s `save`, `measure` and `Stored` (PR 3025's lane), `cloudflare/`, every existing
check. PR 3025 and this PR both edit `ProcessStore.ts` and `ProcessStore.laws.test.ts`, in different hunks
(`exists` sits by `load` at `:190` and `:375`; 3025 edits `:109-180` and `save`). Whichever lands second rebases;
expect no logic clash, since `exists` reads only the head row's key, which 3025 still always writes.

## Size

1. `exists` in `ProcessStore.ts` with T2996 L2. Lands whole on its own.
2. `catchUp`'s moved read with T2996 L1. Lands whole on its own.
3. The `checkpointing` case on `exists` with T2996 L3. Needs slice 1.

About 1 to 2 agent hours for all three, most of it the L3 window and the measure.

## Glossary

No new domain word. `exists` is a method name, not a term.

## Findings

- **The cold wake reads the checkpoint twice.** `ready()` with `live === null` runs `load()` (`Runner.ts:1482`, full
  read) and then `catchUp(loaded, { dirty })` (`:1847`), which reads it again whenever it folds. Nothing saves a
  checkpoint between the two (`load()` only records an upgrade and sends supervisor messages). Handing `load()`'s
  checkpoint to that one fold would save one full read per cold wake that folds. Own ticket; it changes `catchUp`'s
  input, so it wants its own shape (not an optional field that means "unknown").
- **`catchUp` still loads the whole checkpoint to read `turn` and to test `saved === null`** on every real fold
  (`:1631-1641`). The `null` test could use `exists`; the `turn` needs the text unless it gets its own column, which
  would be a new stored shape and a design call. Not proposed here.

## Unresolved questions

None for the owner.
