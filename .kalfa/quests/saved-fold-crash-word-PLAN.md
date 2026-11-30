# Plan: a law catches a saved fold's wrong crash word (ticket 2929)

Ticket: https://github.com/kamp-us/tea-fabrika/issues/2929. Pull request: not opened yet; it will say `Fixes #2929`.
Version: `next/`, `@kampus/libfabrika` only. Read on branch `fabrikalfa/saved-fold-crash-word` at `c09d20c` (main).
A laws-only ticket: no product line changes.

## The answer

1. **The gap is real, and narrow.** At `runtime/Runner.ts:1706-1709` the catch-up wraps a saved letter's fold in
   `stepped(..., crashWord("saved"))`. `stepped` (`Runner.ts:1425`) fails with `ProgramDown({ reason })` only when
   the fold _returns_ `refused`. A fold that _throws_ is reported inside `step`, from its own phase, so T2853 L5
   (`RunnerPhase.laws.test.ts`) never reaches this word. That is why the ticket's swap turned nothing red.
2. **How a fold returns `refused`.** The tea stepper's `fold` never does (`Program.ts:947`, it throws instead). A
   worker execution can: `workerExecution`'s `fold` decodes the worker's answer with the whole `Step` union
   (`Execution.ts:378`), so `{ _tag: "refused", reason }` comes back as a refused step. That is the input the law
   needs, and it is a real one: an isolate's program is code we do not trust.
3. **The law:** T2929 L1 in `RunnerPhase.laws.test.ts`. Seed saved letters, make the world's worker `fold` answer
   `refused` on one of them, open: the open fails with `ProgramDown` whose `reason` is `saved_letter`. Under the
   plant it is `step`.
4. **The world grows one option.** `RunnerWorld.test-support.ts` gets `refuseFold?: number`: the 0-based fold call
   that answers `refused`. Call, 85% sure: a count beats a letter id here because the world's `fold` sees only
   `(model, msg)`, and saved letters fold in inbox order (T2853 L4 holds that order).

Not proven yet: this step only reads. The laws-and-build step proves L1 green on main and red under each plant on a
scratch copy, and says so in the pull request.

## How others do it

- **Erlang/OTP.** An exit reason says where a process died, and a supervisor and a log read it; a wrong reason is a
  wrong report, not a cosmetic slip (OTP Design Principles, "Supervisor Behaviour", restart and exit reasons).
  Decision 0065 (`.kalfa/decisions/0065-program-processes-follow-otp.md`) says process management follows OTP here.
- **Mutation testing.** The ticket's check (swap one argument, see if any test fails) is a hand-run mutant, as
  Stryker and PIT run them automatically: a surviving mutant marks a missing test. This plan kills that one mutant.
- **This repo.** T2853 L5 already holds the throw side of the same phase split, with the same world and generators.
  L1 sits next to it and reuses its generator `(a)`.

## The shape

No product change. The world option, as a sketch:

```ts
// runtime/RunnerWorld.test-support.ts, a sketch.
type Options = {
  readonly append?: "die" | "send";
  readonly wrap?: (sql: Sql) => Sql;
  readonly before?: (input: Before) => Effect.Effect<void>;
  /** The 0-based fold call that answers `refused`, as a worker's program may; every other fold folds. */
  readonly refuseFold?: number;
};

// inside world(), the worker execution:
const folds = { n: 0 };
// ...
fold: async (model, msg) =>
  folds.n++ === options.refuseFold ? Step.cases.refused.make({ reason: "planted" }) : pure.fold(model, msg),
```

`Step` is `runtime/Program.ts`'s schema. A plain object `{ _tag: "refused", reason: "planted" }` works too, since
the worker answer is decoded anyway; use the schema's `make` so a schema change shows here.

The law, as a sketch:

```ts
it.effect.prop(
  "T2929 L1: a saved letter whose fold answers refused fails the open with ProgramDown saved_letter, never step",
  {
    saved: letters.saved,
    index: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 1000 })),
  },
  ({ saved, index }) =>
    Effect.gen(function* () {
      const w = yield* world({ refuseFold: index % saved.length });
      const placed = yield* Effect.forEach(saved, (b, i) =>
        w.seed(delivery(letterId(i + 1), i + 1, b, OWNER)),
      );
      const down = yield* Effect.flip(w.open(placed));
      expect(
        Schema.is(ProgramDown)(down),
        "the open fails with ProgramDown",
      ).toBe(true);
      expect(down).toMatchObject({ reason: "saved_letter" });
    }),
  options,
);
```

The law asserts only the reason. It does not assert the process state or the inbox: a refused fold is not a throw,
so it never reaches `observed`, and what the process ends in on this path is not what the ticket asks about.

## One value traced

Saved letters `letter_1`, `letter_2`, `refuseFold: 1`.

1. `w.open(placed)` saves both placings as accepted, then `runner.open` runs `ready`: `load`, then `catchUp`.
2. `letter_1` is accepted (`store.placed`), so the catch-up calls `step("saved", ...)` with the world's `fold`.
   Fold call 0 folds; `stepped` passes the `stepped` step through; the model moves.
3. `letter_2`: fold call 1 answers `refused`. `workerExecution` decodes it as `Step.refused`. `step` succeeds
   (no throw, so `finished` and `idle`). `stepped` sees `_tag: "refused"` and fails with
   `ProgramDown({ reason: crashWord("saved") })`, which is `saved_letter`.
4. The failure leaves `catchUp`, `ready` and the call; `w.open` fails with it. L1 reads `reason: "saved_letter"`.
5. Under P1, step 3 builds `ProgramDown({ reason: "step" })`; L1 is red on `toMatchObject`.

## Generators

- `(a)` 1 to 6 saved letters, bodies of 0 to 64 characters: T2853's `letters.saved`, as it is.
- `(r)` which saved letter's fold refuses: an int 0 to 1000, taken mod the letter count, so the first, a middle
  and the last letter are all reached. The first matters (model still the seeded one); a later one passes the
  earlier folds and reaches the line with a moved model.

Not a class here: a new letter sent by `runner.msg`, which the catch-up folds as `saved` once the inbox holds it.
It reaches the same expression at `Runner.ts:1706-1709`, so it adds no plant that `(a)` with `(r)` misses, and its
`runner.msg` failure path would need its own reading first. Lean scope, as the brief asks.

## Laws

| Law      | Kind                                     | Inputs                             | Plant (product code that turns it red)                                    | Red on     |
| -------- | ---------------------------------------- | ---------------------------------- | ------------------------------------------------------------------------- | ---------- |
| T2929 L1 | test, `runtime/RunnerPhase.laws.test.ts` | `(a)`, `(r)`, seed 119120 as T2853 | P1: `crashWord("saved")` becomes `crashWord("fresh")` at `Runner.ts:1708` | every draw |
| T2929 L1 |                                          |                                    | P2: the word typed by hand as `"step"` at `Runner.ts:1708`                | every draw |
| T2929 L1 |                                          |                                    | P3: `crashWord` maps `"saved"` to `"step"` (`internal/exitReason.ts:5`)   | every draw |

P3 also turns `internal/exitReason.test.ts` and T2853 L5 red; that is fine, it only shows L1 reaches the same word.
L1 is green on main, so there is no red laws commit. The laws-and-build step proves each plant red on a scratch copy,
never on the branch, and lists the runs in the pull request.

## Files

| File                                                               | Change                                                   | Product lines expected |
| ------------------------------------------------------------------ | -------------------------------------------------------- | ---------------------- |
| `next/packages/libfabrika/src/runtime/RunnerWorld.test-support.ts` | `refuseFold` option; the worker `fold` answers `refused` | 0 (test, about +8)     |
| `next/packages/libfabrika/src/runtime/RunnerPhase.laws.test.ts`    | T2929 L1, and a header line naming it                    | 0 (test, about +20)    |

Neither file belongs to the checkpoint-store lane (ticket 2997, https://github.com/kamp-us/tea-fabrika/pull/3025,
which touches `ProcessStore.ts`, `ProcessStore.laws.test.ts` and its plan). `RunnerWorld.test-support.ts` is also
used by `RunnerResend.laws.test.ts` and `RunnerFreshLetter.laws.test.ts`; the option defaults to off, so they are
unchanged.

## Size

1. One slice: the world option and L1, then the three plants on a scratch copy. About half an agent hour.
   Checks: `nice -n 15 pnpm exec vitest run next/packages/libfabrika/src/runtime/RunnerPhase.laws.test.ts`, then
   `pnpm format`, `pnpm lint`, and the affected `test typecheck`.

## Glossary

No new domain word. "Crash word" is the comment's name for `crashWord`'s answer (`internal/exitReason.ts:4`); the plan
uses it only as that function's name.

## Findings

- `Runner.ts:1713`, the `folded._tag === "refused"` branch is reached only by the `receive` side: on the accepted
  side `stepped` already failed on `refused`. Not wrong, but the branch reads as if a saved fold could be skipped.
  Proof: `stepped`'s only success is `step._tag === "stepped"` (`Runner.ts:1425-1427`). No ticket asked; worth a
  one-line comment some day, not here.

## Open questions

None for the owner. One call above, at 85%: the world option counts fold calls rather than naming a letter.
