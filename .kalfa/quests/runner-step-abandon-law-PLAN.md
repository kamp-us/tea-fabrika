# Plan: a law holds step's abandon of a stale attempt (ticket 2993)

Ticket: https://github.com/kamp-us/tea-fabrika/issues/2993. Pull request: not opened yet; it will say `Fixes #2993`.
Version: `next/`, `@kampus/libfabrika` only. Read on branch `fabrikalfa/runner-step-abandon-law` at `17ce878` (main,
after https://github.com/kamp-us/tea-fabrika/pull/2991 and https://github.com/kamp-us/tea-fabrika/pull/2995). Installed:
effect 4.1.3 (patched), `@demlik/tea` from the catalog. A law-only ticket: no product line changes.

## The answer

1. **Step's abandon is needed.** Removing `yield* abandon;` at the top of `step` (`runtime/Runner.ts:1318`) wedges the
   runner: after one failed `threw` or `check_threw` save, the same runner's next `msg` is refused with `LedgerError
   bad_row` and the journal stays `stepping` or `checking`. `booted`'s abandon (2991) does not cover it, because the
   next call finds `live` still loaded and never runs `booted`.
2. **No law catches it today.** With that one line removed, the whole libfabrika suite stays green (see "What I ran").
   So the ticket's 70% guess was right.
3. **The law:** T2993 L1, four enumerated cases, a stand-in that fails one recovery save after a program throw in a
   step. Green on main, red on all four with the abandon removed. Proved in a scratch run, restored after.
4. **The stand-in moves to one shared file.** 2952's `world()` and this one differ only in where the program throws.
   Call, 70% sure: extract it to `runtime/RunnerStuck.test-support.ts` with a `where` control (`init`, `update`,
   `refuse`), and both law files import it. Fallback if the lead prefers not to touch the 2952 file: the new law file
   holds its own copy. The doubt: it touches a file 2991 just merged, but only its setup, never its assertions.

## What I ran

Scratch only: a throwaway test file next to the runner and one-line plants in `Runner.ts`, each restored with
`git checkout`; `git status` was clean after. The scratch test is the four cases below.

| Product code                                                   | stepping, 2nd throws | stepping, 2nd returns | checking, 2nd throws | checking, 2nd returns |
| -------------------------------------------------------------- | -------------------- | --------------------- | -------------------- | --------------------- |
| main                                                           | green                | green                 | green                | green                 |
| P1: `step` without `yield* abandon` (`:1318`)                  | red: `bad_row`       | red: `bad_row`        | red: `bad_row`       | red: `bad_row`        |
| P2: `abandon` clears only `stepping`, not `checking` (`:1302`) | green                | green                 | red: `bad_row`       | red: `bad_row`        |
| P3: `abandon` sends `abandoned` but skips `continueRecovery()` | red: `bad_row`       | red: `bad_row`        | red: `bad_row`       | red: `bad_row`        |

Journal saves seen on main, stepping case, second update returns:
`idle, checking, stepping, writing_exit (failed), clearing_attempt, idle, checking, stepping, idle, stepping, idle`.
Under P1 the saves stop at `writing_exit (failed)`, and the journal stays `stepping`. Under P3 it stays
`clearing_attempt`.

P1 against the whole libfabrika suite (`vitest run` in `next/packages/libfabrika`, the package's own `test` script):
212 test files passed, 1150 tests passed, 32 skipped. Nothing went red. Integration files are not in that
script and were not run.

## How others do it

- **Erlang/OTP.** A supervisor keeps one running instance per child spec. `restart_child/2` answers
  `{error, running}` when it still thinks the child runs: the old record must be cleared before a new start (OTP
  `supervisor` docs). The journal is that record here: one open attempt, cleared before the next begin.
- **Elm.** `update` takes the model as it is; a stale field the last step left is cleared by the caller before the
  next msg. tea's supervisor refuses a `begin` on a journal that is not `idle` (`runtime/internal/supervisor.ts`, law
  J14 in `runtime/internal/supervisor.begin.laws.test.ts`), so the runner must hand it an idle journal.
- **This repo.** 2952's plan (`.kalfa/quests/booted-stuck-init-PLAN.md`) settled one `abandon` helper used by `booted`
  and `step`, and its law shape: a stand-in store that fails one recovery save, enumerated cases. This plan reuses
  both. 0065 (`.kalfa/decisions/0065-program-processes-follow-otp.md`) says process management follows OTP.

## The shape

No product change. The shared stand-in, as a sketch:

```ts
// runtime/RunnerStuck.test-support.ts, a sketch.
/** Where the stand-in program throws while `throws` is set. */
type Where = "init" | "update" | "refuse";

export const world = (where: Where) => {
  // controls: inits, throws, armed, restored, failed, saves (as 2952's world has them today)
  // init, update.add and refuse each throw `TypeError` when `controls.throws && where === <theirs>`,
  // and arm the fault only on the first throw: `controls.armed = controls.failed.length === 0`.
  // The recovery Sql fails the first save after arming whose journal `_tag` is neither
  // `stepping` nor `checking`, as a full disk would (decode the saved value, match the tag).
  // input(id, n) takes a distinct InputId per call, so two msgs are two letters.
};
```

One arming rule fits both tickets. For init, the throw comes before the begin, so the begin's `stepping` save must
pass and the `threw` save (`writing_exit`) fails. For update and refuse, the attempt is already saved, so the first
save after the throw is the `writing_exit` and it fails. Matching the decoded `_tag` replaces 2952's
`value.includes('"stepping"')`, a text search that a letter id holding that word would fool.

`input(id, n)` today hands every call the same `InputId`. The step law sends two msgs, so the second must carry its
own id; otherwise the receipt check (`Runner.ts:2873`) answers it before any step runs.

## One value traced

Process `P`, program `counter`, the stand-in fails one save, case "stepping, second returns".

1. `r.open("one")`: `ready` runs `ensure` (journal `idle P`), `load`, `booted` (init returns). `live` is set.
2. `r.msg(first)`: `ready` finds `live`. `accept` calls `step("fresh")`. `abandon` does nothing. `begin` saves
   `checking`; `admitted` saves `stepping`; update throws and arms the fault. `observed` sends `threw`; its save
   (`writing_exit`) fails. The call fails; the journal stays `stepping P/first`. `live` stays set.
3. `r.msg(second)`: `ensure` changes nothing (`woke` is true; `stepping` is work, so `recovering` is false). `ready`
   finds `live`, so no `booted`. `accept` calls `step("fresh")`: `abandon` sees `stepping`, saves `clearing_attempt`,
   then `idle`. `begin` saves `checking`, the update returns, the journal ends `idle`, the answer is `accepted`.
4. Under P1, step 3 skips the abandon; `begin` meets `stepping`, the begin cell answers the same model, and `complete`
   fails with `LedgerError bad_row` (`Runner.ts:785-791`).

## Generators

L1 is enumerated, not drawn by fast-check: two choices of two values, so all four cases run every time, which a
random draw cannot promise. Every case: `open` (init returns), then a first `msg` whose program throws and whose
`threw` or `check_threw` save fails, then a second `msg` with a new letter id.

- `(a)` the update throws, leaving `stepping`; the second update throws again.
- `(b)` the update throws, leaving `stepping`; the second update returns.
- `(c)` the fresh check (`refuse`) throws, leaving `checking`; the second check throws again.
- `(d)` the fresh check throws, leaving `checking`; the second check returns.

`(c)` and `(d)` pass the same earlier checks as `(a)` and `(b)` and reach `abandon`'s `checking` branch, which no
other case reaches.

What each case asserts:

- after the first msg: it failed, exactly one save failed, and the journal is `stepping` (`(a)`, `(b)`) or `checking`
  (`(c)`, `(d)`);
- after the second msg: it is not refused with `bad_row`, still exactly one save failed;
- `(a)`, `(c)`: the journal is `waiting_start` (the second crash was recorded and recovery began);
- `(b)`, `(d)`: the second msg answers `accepted` and the journal is `idle`.

Not a class here: a second call that reaches `step` through `catchUp`'s fold (phase `saved`) instead of `accept`.
The abandon runs before `step` reads its phase, so the same line holds both; a law for it needs a letter placed
past `live.pos` by another writer, which this stand-in has no way to send.

## Laws

| Law      | Kind                                                     | Inputs                     | Plant (product code that turns it red)                                                                                        | Red on                     |
| -------- | -------------------------------------------------------- | -------------------------- | ----------------------------------------------------------------------------------------------------------------------------- | -------------------------- |
| T2993 L1 | test, `runtime/RunnerStepStuck.laws.test.ts`             | enumerated, `(a)` to `(d)` | P1: `step` without `yield* abandon` (`Runner.ts:1318`)                                                                        | `(a)`, `(b)`, `(c)`, `(d)` |
| T2993 L1 |                                                          |                            | P2: `abandon` clears `stepping` only, not `checking`                                                                          | `(c)`, `(d)`               |
| T2993 L1 |                                                          |                            | P3: `abandon` without `continueRecovery()`                                                                                    | `(a)`, `(b)`, `(c)`, `(d)` |
| T2952 L1 | test, `runtime/RunnerBootedStuck.laws.test.ts`, as it is | enumerated, its four cases | none new: its stand-in moves to the shared file; it stays green on main and red under its own P1 (`booted` without `abandon`) |                            |

L1 is green on main, so there is no red laws commit. The laws-and-build step proves each plant red on a scratch
copy, never on the branch, and says so in the pull request.

## Files

| File                                                                  | Change                                                                            | Product lines expected |
| --------------------------------------------------------------------- | --------------------------------------------------------------------------------- | ---------------------- |
| `next/packages/libfabrika/src/runtime/RunnerStuck.test-support.ts`    | new: the shared stand-in `world(where)`, moved from the 2952 law file and widened | 0 (test, about +170)   |
| `next/packages/libfabrika/src/runtime/RunnerBootedStuck.laws.test.ts` | imports `world("init")`; its assertions unchanged                                 | 0 (test, about -150)   |
| `next/packages/libfabrika/src/runtime/RunnerStepStuck.laws.test.ts`   | new: T2993 L1, four cases                                                         | 0 (test, about +70)    |

`layer-rules.json` may need no row: `processes/Process.test-support.ts` is the model, and `pnpm lint:layers` says if
one is missing. None of these files belong to the open lanes (2907 tasks ledger, 2908 node/repositories, 2965
stand-ins' reason words, 2997 checkpoint store); 2965 lists no file in `runtime/RunnerBootedStuck*`.

## Size

1. Move the stand-in to `RunnerStuck.test-support.ts` and point the 2952 law at it; T2952 L1 green, and red under its
   own P1 on a scratch copy. About half an agent hour.
2. Add `RunnerStepStuck.laws.test.ts`; green on main, P1, P2, P3 red as the table says on a scratch copy; then
   `pnpm format`, `pnpm lint`, `turbo run test typecheck --affected` for libfabrika. About 1 agent hour.

Each slice lands whole; together they are one pull request.

## Words

No new domain words. "Attempt", "abandoned", "begin" and "stale attempt" are the supervisor's and 2952's.

## Findings

1. **`step`'s second abandon (`Runner.ts:1331`, after a failed activity write) looks held, not checked.**
   `runtime/RunnerAdmissionTest.ts` law A3 runs `activity_save:same_runner` and `activity_save:reopened`, which fail
   that write. I did not plant it, so about 70% sure A3 goes red without it. Worth one plant run in slice 2.
2. **2952's stand-in matches a journal by text search** (`value.includes('"stepping"')` in
   `runtime/RunnerBootedStuck.laws.test.ts`). It works today; slice 1 replaces it with a decoded `_tag` match, so this
   is fixed in passing, not a separate ticket.
3. **A crash whose save failed is still dropped, not counted** (2952's plan, Findings 2): the abandon moves the
   journal to `idle` with no `threw`, so restart intensity never sees the first crash. Unchanged here.

## What this plan cannot tell us

The scratch runs used this stand-in, not a real full disk. The shared-stand-in move was not tried; I expect T2952 L1
to stay as it is because only its setup moves, about 90% sure. The `catchUp` path to `step` was not run.

## Open questions

None for the owner. One for the lead: shared stand-in file (my call, 70%) or a copy in the new law file?
