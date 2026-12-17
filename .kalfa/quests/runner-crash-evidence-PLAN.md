# Plan: keep a committed init crash through restart

[PR #3136](https://github.com/kamp-us/tea-fabrika/pull/3136) delivers one standalone regression law in `next/` (`@kampus/libfabrika`).
The [owner lifted the hold for this law](https://github.com/kamp-us/tea-fabrika/issues/2994#issuecomment-7331157125):
land it through the protected merge queue after exact-diff review and green checks. Reference, but do not close,
[#2994](https://github.com/kamp-us/tea-fabrika/issues/2994). No runtime, retry policy or receipt accounting changes, and no additional law.

```text
open(client) → init throws on A → commit observation → cut before exit
  retry on the same or rebuilt Runner → exit A → alarm → start B
  open(client) succeeds → reload exactly the observation saved for A
```

The [immutable historical plan and eight traces](https://github.com/kamp-us/tea-fabrika/blob/4b1b1529f55fc14ca17ba2c9940bd378bdda3a0a/.kalfa/quests/runner-crash-evidence-PLAN.md#measured-evidence-for-the-proposal-draft-not-a-decision)
and [verified replay artifact index](https://github.com/kamp-us/tea-fabrika/issues/2994#issuecomment-7330721950)
hold the scratch evidence. This law covers only committed init rows (e) and (f). Keep the probe and its output out of the PR and CI.

## Known way and existing code

[Elm](https://guide.elm-lang.org/architecture/) separates computing the next model from running effects. Tea's
installed `docs/explanation/durability-model.md` starts restoration at the last successful save. In
[`Runner.ts`](../../next/packages/libfabrika/src/runtime/Runner.ts), `send` saves before installing the next model,
`observed` reaches `after_observation` after that save but before exit work, and `ensure` resumes pending recovery
before checking for an interruption. A `ProgramDown` reply alone does not prove a commit.

[OTP](https://www.erlang.org/doc/system/sup_princ.html#maximum-restart-intensity) separates exit from restart, as do
repo decisions [0007](../decisions/0007-otp-supervision-per-program.md) and [1811](../decisions/1811-program-processes-follow-otp.md).
Rebuilding a Runner discards its memory, not its stored process identity. On main, the existing init law does not cut
at `after_observation`, and [`RunnerSupervision.integration.test.ts`](../../next/packages/libfabrika/src/runtime/RunnerSupervision.integration.test.ts)
already cuts there for a fresh update.

## Shape and one value traced

Reuse the existing Effect schemas, with no new setting or dependency. `pnpm-lock.yaml` pins tea 0.31.0,
Effect 4.1.3 (patched) and `@effect/vitest` 4.1.3. The existing `it.effect` fixture uses `TestClock`, scoped SQLite,
the one-shot fault hook and the alarm recorder. No host-only law is needed.

```ts
// Sketch: use the existing Supervision schema, not a new test schema.
type Saved = Pick<Supervision, "journal" | "observations">;
```

1. Set the clock to `10000` and boot A once. Arm the init `RangeError` and cut once at `after_observation`.
   Before any further Runner call, independently load `writing_exit` from `recoveryStore.load`. The crash origin
   names the saved failure for A, `<A>/init`, `build-a` and sequence `1`. Save the decoded singleton observation
   (`process: A`, `letter: <A>/init`, `seq: 1`, `at: 10000`, `phase: saved`, `error: RangeError`) for comparison.
   The lifecycle stream still contains only A's start.
2. Disarm the throw. Retry the identical `open(client)` without advancing time. In the rebuilt case, close the
   first Runner scope, reopen the stores and build a distinct Runner without booting again. Require
   `ProgramDown(saved_letter)`, advance `TestClock` to the recorded alarm, call `due` once and reopen successfully.
3. Require exactly one `exited(A)` with `crashed(saved_letter, RangeError)`, then `started(B)` and
   `restarted(A → B)` for `saved_letter` and `build-a`. Independently reload `idle(B)` and compare the entire
   observation array to the one from step 1, after checking lifecycle. Losing, replacing or duplicating it fails the law.

## Generators

Two fixed inputs, each with a fresh fixture: (a) reuse the same Runner, (b) rebuild over the same saved rows.
No random inputs: the paths differ only in whether Runner memory survives, and both must reach the final equality.

## Laws

| Law                                                                                              | Kind and inputs                                              | What turns it red                                                                                                                                                                                                                                                                                                |
| ------------------------------------------------------------------------------------------------ | ------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A committed init crash survives restart as the exact original observation, on both Runner paths. | Test, (a) and (b), with the save and lifecycle checks above. | Scratch only: drop just the saved init observation for the original process, letter and sequence in `runtime/internal/supervisor.ts` at `checkpointed`. Keep exit, start and checkpoint completion intact. Both cases must pass reopen, lifecycle and `idle(B)` before failing the settled observation equality. |

The law is already on the branch. The [independent review](https://github.com/kamp-us/tea-fabrika/pull/3136#issuecomment-7330645948)
records the red proof in both cases and 5/5 green in the unchanged-runtime offline `src/node/runtime/RunnerInit.integration.test.ts` suite.
The scratch mutation is not part of the PR.

## Files

| File                                                     | PR scope                                                                                                                                                                           | Product lines expected |
| -------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------: |
| `next/packages/libfabrika/src/runtime/RunnerInitTest.ts` | Existing law and local fixture wiring. Match ordered lifecycle entries as `read` returns them (`_tag` and `body`), without decoding them again or importing from the ledger layer. |                      0 |
| `.kalfa/quests/runner-crash-evidence-PLAN.md`            | Standalone law plan with pointers to the original evidence.                                                                                                                        |                      0 |

## Size

1. One slice: two files, about 100 existing test lines, no product lines. Allow about half an agent hour for the plan
   and exact-diff review, excluding check and queue time.

No new glossary words. A rebuilt Runner is a new object, not a new process.

## Findings

No separate defect established. This law starts after a confirmed commit. It cannot decide what to do after a failed
or uncertain save or show what happens during real storage loss or eviction.
