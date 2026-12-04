# Plan: booted abandons an attempt a failed call left open (ticket 2952)

Ticket: https://github.com/kamp-us/tea-fabrika/issues/2952. Pull request:
https://github.com/kamp-us/tea-fabrika/pull/2991, which says `Fixes #2952`. Version: `next/`, `@kampus/libfabrika`
only. Read on branch `fabrikalfa/booted-abandons-stuck-init` at `79b759f` (main plus the red law). Installed: effect
4.1.3 (patched), `@demlik/tea` from the catalog. Files touched: `runtime/Runner.ts` and
`runtime/RunnerBootedStuck.laws.test.ts`, nothing else, so the supervisor (2957), tasks ledger (2907),
node/repositories (2908), follow stand-in (2932) and checkpoint store (2906) lanes cannot conflict.

## The answer

1. **The fix:** `booted` runs `abandon` first, before init runs, so a load never starts with an attempt a failed call
   of this runner left open. `step` already does this right before its begin; it switches to the same `abandon`
   helper, so the runner has one way to clear a stale attempt.
2. **The committed law L1 needs one fix to its stand-in.** As committed, no product fix can turn it green. Its fault
   re-arms on every init throw, so the second call's own `threw` save fails too and the journal ends `stepping`
   again. The ticket asks for a store that "fails one recovery save", so the fault arms on the first init only.
3. **L1 grows to four enumerated cases:** fresh or restored load, and a second init that throws again or returns.
   The "returns" case shows a second, smaller face of the same fault: on main, a second call whose init returns
   succeeds but leaves the stale `stepping <pid>/init` attempt in the journal until some later step clears it.

I proved points 2 and 3 with scratch runs on a copy of the two files, then restored them (`git status` clean):

| Stand-in fault         | Product code                | L1, second init throws                                     | Second init returns, journal must be `idle` |
| ---------------------- | --------------------------- | ---------------------------------------------------------- | ------------------------------------------- |
| re-arms (as committed) | main                        | red: `bad_row`                                             | not tried                                   |
| re-arms (as committed) | `abandon` after init throws | red: `clearing_attempt` save failed, journal `stepping`    | not tried                                   |
| re-arms (as committed) | `abandon` before init       | red: second `writing_exit` save failed, journal `stepping` | not tried                                   |
| arms once              | main                        | red: `bad_row`                                             | red: journal `stepping`                     |
| arms once              | `abandon` after init throws | green                                                      | red: journal `stepping`                     |
| arms once              | `abandon` before init       | green                                                      | green                                       |

The saves the re-arming stand-in saw with `abandon` before init:
`idle, stepping, writing_exit (failed), clearing_attempt, idle, stepping, writing_exit (failed)`.

## How others do it

- **Erlang/OTP.** A supervisor keeps at most one running instance per child spec. When `restart_child` or
  `start_child` finds a child it still thinks is running, it does not start a second over it: the old one must be
  cleared first (`supervisor` docs, `restart_child/2` returns `{error, running}`). The runner's journal is the same
  kind of record: one open attempt per process, and a new begin first clears the stale one. OTP clears a dead child
  before the restart, not after the new start fails, which is why `abandon` goes before init here.
- **Elm.** `update` takes the model as it is. A stale field the last step left is the caller's job to clear before
  the next msg, not something the next msg's handler should trip over. tea's supervisor here refuses a `begin` on a
  non-idle journal (`runtime/internal/supervisor.ts`, begin cell, law J14 in
  `runtime/internal/supervisor.begin.laws.test.ts`), so the runner must hand it an idle journal.
- **This repo.** `step` (`Runner.ts:1316-1324`) already abandons a pending `checking` or `stepping` attempt before its
  begin, with the comment "Pending work here belongs to a failed live call; a reopened runner has already captured
  its interruption in ensure." `booted` is the one begin that skipped it. 0065
  (`.kalfa/decisions/0065-program-processes-follow-otp.md`) says process management follows OTP.

## The shape

```ts
// Runner.ts, a sketch. booted (now at :1437): clear a stale attempt, then run init.
/** A throw in the program's init is supervision's, as a step's is: observed, then the wait.
 *  First it abandons any attempt a failed call of this runner left open, as `step` does.
 *  The journal takes the init attempt, under the letter `<pid>/init`, only once init has thrown,
 *  so a load whose init returns leaves the journal's counts as they were. */
const booted = (
  init: Effect.Effect<Step, ProgramDown>,
): Effect.Effect<Step, RunnerFailure> =>
  abandon.pipe(Effect.andThen(init), Effect.catchIf(/* unchanged */));

// step (now :1316-1324): the inline abandon becomes the helper, the same two effects.
if (supervision !== null) {
  // The permit excludes an active callback. Pending work here belongs to a failed live call;
  // a reopened runner has already captured its interruption in ensure.
  yield * abandon;
  const { at } = yield * (yield * coordinator).status(process.name);
  yield *
    complete(
      SupervisorMsg.cases.begin.make({
        /* unchanged */
      }),
    );
}
```

`abandon` (`Runner.ts:1299`) is `complete(abandoned { seq })` then `continueRecovery()`, and nothing when the journal
holds no `checking` or `stepping` attempt or `supervision` is null. That is exactly step's inline block today, so the
step change moves no behavior. `booted`'s error type does not grow: `abandon` fails with `LedgerError` or a recovery
store error, both already in `RunnerFailure` through `complete`.

Why before init, not inside the catch right before the begin: placed in the catch, a second init that returns leaves
the stale attempt open while the runner reports itself live (the last row of the table above). A later step clears
it, but an object restart in between makes the next life's `ensure` capture it as `interrupted` and charge the new
process a crash for a call that already failed. Before init, every load starts from a journal with no stale attempt.

Call, 85% sure: **abandon the stale attempt, do not record it as a crash.** The first init really threw, but its
record was lost with the failed save, and this matches `step` exactly. Recording it would change both callers and
is a separate question (see Findings 2).

## One value traced

Process `P`, program `counter`, init always throws, the stand-in fails one save.

1. `r.open("one")`: `ready` runs `ensure` (journal `idle P`), then `load`, then `booted`. `abandon` does nothing (no
   attempt). Init throws; the catch begins `P/init` (journal `stepping`, saved), then `observed` sends `threw`. That
   save (`writing_exit`) fails, so the journal stays `stepping P/init` and the call fails with `down`.
2. `r.open("two")`: `ready` runs `ensure`; `woke` is already true, so no interrupted capture. `live` is null, so
   `load` runs `booted` again. `abandon` sees `stepping P/init`: `abandoned` moves it to `clearing_attempt` (saved),
   `continueRecovery` clears it to `idle P` (saved). Init throws, the catch begins `P/init` again (a new seq), and
   this time the `threw` save works: the crash is recorded and recovery starts.
3. On main, step 2 skips the abandon; the begin finds `stepping`, the begin cell answers the same model, and
   `complete` fails with `LedgerError bad_row` (`Runner.ts:785-791`).

## Generators

L1 is enumerated, not drawn by fast-check: its inputs are two booleans, so all four cases run every time, which a
random draw cannot promise. The stand-in fails exactly one recovery save, the first save after the first init throw
that is not a `stepping` journal (the init attempt's `threw`).

- `(a)` fresh load, second init throws. The ticket's case: `booted` from `load`'s `saved === null` branch
  (`Runner.ts:1505`).
- `(b)` restored load, second init throws. An earlier life saved a model (as `RunnerInitTest.ts` L8 "init crash"
  does: a call whose init returns, a `due(0)` that saves, then a reopen), so `booted` runs from the saved-state branch
  (`Runner.ts:1529`).
- `(c)` fresh load, second init returns `{ count: 0 }`. The second open answers.
- `(d)` restored load, second init returns.

What each case asserts after the second call:

- every case: `inits` is 2, exactly one save failed, the second call is not refused with `bad_row`;
- `(a)`, `(b)`: the journal is no longer `checking` or `stepping` (the crash was recorded and recovery began);
- `(c)`, `(d)`: the second open succeeds and the journal is `idle`.

## Laws

| Law      | Kind                                                                                        | Inputs                     | Plant (product code that turns it red)                                                                                | Red on                     |
| -------- | ------------------------------------------------------------------------------------------- | -------------------------- | --------------------------------------------------------------------------------------------------------------------- | -------------------------- |
| T2952 L1 | test, `runtime/RunnerBootedStuck.laws.test.ts`                                              | enumerated, `(a)` to `(d)` | P1: `booted` without `abandon` (main as it is)                                                                        | `(a)`, `(b)`, `(c)`, `(d)` |
| T2952 L1 |                                                                                             |                            | P2: `abandon` moved into the catch, after init throws and right before the begin                                      | `(c)`, `(d)`               |
| T2952 L1 |                                                                                             |                            | P3: `abandon` run in `load` only on the fresh branch (`saved === null`), not in `booted`                              | `(b)`, `(d)`               |
| existing | test, `RunnerInitTest.ts` L8 init crash, L8, L9                                             | generated                  | none new: they run `booted` on a journal with no stale attempt, where `abandon` does nothing, so they must stay green |                            |
| existing | test, every libfabrika runtime test that runs a step (for example `RunnerAdmissionTest.ts`) | as they are                | none new: `step`'s block becoming `abandon` is the same two effects, so they must stay green                          |                            |

The laws commit changes only the law file (the one-shot fault and the four cases) and is red on main, on all four
cases. The build commit changes only `Runner.ts`. Each plant runs on a scratch copy, never the branch.

No law here goes red if `step` loses its abandon: the four cases never reach a step with a stale attempt (`booted`
cleared it). See Findings 1.

## Files

| File                                                                  | Change                                                                                                  | Product lines expected |
| --------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- | ---------------------- |
| `next/packages/libfabrika/src/runtime/Runner.ts`                      | `booted` runs `abandon` before init, its doc comment says so; `step`'s inline abandon becomes `abandon` | about +3, -5           |
| `next/packages/libfabrika/src/runtime/RunnerBootedStuck.laws.test.ts` | fault arms once; a `throws` control and a restored setup; four enumerated cases with their assertions   | 0 (test, about +40)    |

## Size

1. Laws commit: the law file as above, seen red on main in all four cases. About 1 agent hour.
2. Build commit: `Runner.ts`, then `pnpm format`, `pnpm lint`, the law file, `turbo run test typecheck --affected`
   for libfabrika, and the three plants on a scratch copy. About 1 agent hour.

Each slice lands whole; together they are one pull request.

## Words

No new domain words. "Attempt", "abandoned" and "begin" are the supervisor's own (`supervisor.ts` Msg cases).

## Findings

1. **No runner-level law holds `step`'s abandon.** `rg -l abandon` over libfabrika's test files finds only
   `runtime/internal/supervisor.laws.test.ts` and `runtime/internal/supervisor.begin.laws.test.ts`, both on the
   reducer, not on the runner. A law like L1, with a stand-in that fails one save in a step's `observed`, would hold
   it. About 70% sure no other law catches it: I searched by word, I did not run a plant.
2. **A crash whose save failed is dropped, not counted,** in `step` and now `booted` alike. The program really threw,
   but the abandon moves the journal to `idle` with no `threw`, so restart intensity never sees it. A new life
   instead counts it as `interrupted` (`ensure`, `Runner.ts:1252-1272`). Whether the same runner should record it,
   for example as `interrupted` as a new life would, is a design question for its own ticket; this plan keeps
   today's `step` behavior.

## What this plan cannot tell us

The restored cases `(b)` and `(d)` were not run in scratch; only the fresh cases were. They go through the same
`booted`, so I expect the same results, about 90% sure. The scratch runs used the law's own stand-in, not a real
full disk.
