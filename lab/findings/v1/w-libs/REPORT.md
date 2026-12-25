# w-libs: can the right to refuse leave the kernel?

**Yes, but.** All six libraries go through the four doors, or never needed `Step.after` at all. None of them
needs a watcher that refuses. A host can still put its own rule on every input of a page it does not own,
with no kernel right: the contract is data and the construction is an effect, so the host wraps both from
outside (tested). The "but" is small and exact: a rule that someone other than the author puts on an ANSWER
of outside work or a START step. The old watcher refused those and the kernel held the answer for a retry.
The author can do the same with a slice and a declared input (tested). A host cannot. How sure: high for the
six libraries and the host wrap (13 tests), medium for "nothing else needs it" (I read the lab, not the product).

Run from `lab/`: `npx vitest run findings/v1/w-libs/` (13 pass), `npx tsc --noEmit -p findings/v1` (clean),
`sh findings/v1/w-libs/take-away.sh` (experiment 4, about a minute). Hypotheses and results: [LOG.md](./LOG.md).

## The six

Lines are of the library file. "Page" is what the author's page must now write. All tests are in
[libs.test.ts](./libs.test.ts); the old library and the port run on the same moves.

| Library      | Doors                                                | Lines before | Lines after                                                         | Casts                                               | What the page writes                                                    | Lost                                                                                                                           | Test                                                                |
| ------------ | ---------------------------------------------------- | ------------ | ------------------------------------------------------------------- | --------------------------------------------------- | ----------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------- |
| `Sequence`   | slice                                                | 12           | 12, unchanged                                                       | 0                                                   | `yield* Sequence.make(name)` as before                                  | nothing                                                                                                                        | used in every page here                                             |
| `Every`      | none of the four: the kernel's `Command`             | 71           | 71, unchanged                                                       | 0                                                   | as before                                                               | nothing                                                                                                                        | "Every runs unchanged", with a kill and a reopen                    |
| `Audit`      | fold                                                 | 15           | about 15 on the page, over `Fold.ts` (116, shared)                  | 1 (`step.after.stamp as number`)                    | the fold, plus one state and one line in each handler for the time      | the time of a line, unless a handler stamps it. Answer steps get no stamp unless `onSuccess` stamps too                        | "Audit as a fold keeps the same lines"                              |
| `RateLimit`  | slice (`take`, 24 lines kept) and a declared refusal | 31           | 24, plus 2 lines for the middleware's class and 8 for its code      | 1 (`as never` on the middleware, as in `guards.ts`) | `.middleware(Limit)` on the inputs it counts, and the middleware's code | the host form (`steps`, 6 lines) as a library. A host gets it back by wrapping the contract and build (about 15 lines, tested) | "OLD `RateLimit.steps`", "NEW: the same limit", "holds over a kill" |
| `Permission` | declared refusal                                     | 10           | a class (3) and its code (about 8), as in `../candidate2/guards.ts` | 1 (`as never`)                                      | `.middleware(Permission)` where it applies                              | answer and start steps. The host keeps inputs by the same wrap                                                                 | experiment 2 below, and `../test/guards.test.ts`                    |
| `Undo`       | contract and a watcher that never refuses            | 122          | 472 (`../../edits/lib/Scoped.ts`) and 23 (`UndoContract.ts`)        | not counted by me                                   | 4 places (`../test/candidate2.test.ts`)                                 | ported before me, not by me. It compiles with the right taken away                                                             | experiment 4                                                        |

Better: a refusal is now a typed failure in the contract (`TooFast`, `Capped`, `Denied`), not a `StepRefused` with
a string, and a caller can read which inputs may fail with it. Worse: the author must place it, and can forget
an input. `peek` was refused by the old limit and is answered by the new one. Whether that is a gain or a loss
depends on who the rule belongs to.

## Experiment 2: what the old refusal covered

- **An answer of outside work.** Old: `Permission` refuses the answer step of `fetch`. The kernel keeps the
  answer with its request as stuck, the job stays `running`, and after the rule allows it a retry takes it. The
  work is not done again. New: `Jobs.declaration.inputs.requests` is `start`, `undo`, `redo`. A command is not
  in the contract, so there is nothing to put middleware on.
- **A rule on what a step did.** Old: "no step may ask for outside work" refuses `start`. New: a middleware
  wraps the handler, so it can run it, read the state and fail. Nothing of the step is kept and it fails the
  same way each time (the `Cap` test). So "after the handler" is not lost for inputs. A middleware cannot see
  the step's events or requests as data. It reads states.
- **Another library's input.** Covered by where `.middleware` stands on the page (`../test/guards.test.ts`).
- **A step that a watcher makes.** A watcher adds to a step. It makes none. Nothing to cover.
- **A refusal that must reach every step.** I found one, and it is already in the kernel with no watcher: the
  size limit, `candidates/joined/kalfa/Process.ts` line 582 (`TooBig` becomes `StepRefused`). A frozen process
  is the host stopping the process, which it owns. I did not find a third. This is from reading, not a test.

## Experiment 3: where time comes from

- `RateLimit.take` reads `Clock.currentTimeMillis` inside the step, old and new. The window is a state, so it
  holds over a kill.
- `Every` is a command that asks for itself. Its `run` sleeps outside the step and the next time is saved with
  the request. It needs the kernel's outside work, which is not one of the four doors and was never
  `Step.after`.
- A fold is given no time (`Fold.Seen` has seven fields, none a clock). To get one, a handler reads the clock
  and writes a state the fold is over. Cost: one state, one line in each handler. A smaller fix would be a
  time on the step the kernel shows. I did not build that.

## Experiment 4: the right taken away

`take-away.sh` copies `candidates/joined` and `findings/` to a temp folder, sets the watcher's failure type to
`never` (2 lines of `Step.ts`), and type-checks every project before and after. Six new errors, one file each:

1. `candidates/joined/lib/Permission.ts`
2. `candidates/joined/lib/RateLimit.ts` (`steps` only)
3. `candidates/joined/stranger/Quota.ts` (a loan limit by a step's events)
4. `findings/edits/lib/Recorded.ts` (`guard`, the Undo design before `Scoped`)
5. `findings/v1/lib/Audit.ts` (the full trail refuses; candidate 2 has it as a fold and a check)
6. `findings/v1/programs/Bank.ts` (the total rule as a watcher; candidate 2 has it as `keepsTotal`)

The kernel's `Process.ts`, `lib/Undo.ts`, `lib/Audit.ts`, `Fold.ts`, `Scoped.ts` and `Search.ts` compile
unchanged. Tests that use a refusing watcher and would lose their subject: `candidates/joined/breaks/record.test.ts`,
`breaks/component.test.ts` (C6, L2, L3, "cannot catch a refusal"), `stranger/loans.test.ts`, and the tests over
4 to 6. I did not run them against the copy: the change is in types only, so they would still pass at run time.
The copy lacks `lab/conformance` and `lab/contenders`, so it has 644 errors of its own. Only the difference counts.

## Experiment 5: a fifth door?

Not needed for the author. A refused answer goes through two doors we have: `onSuccess` parks the answer in a
state when the rule says no (slice), and a declared input `release` takes it later (contract). Tested: the work
runs once, the parked answer lives through a kill, a release while locked takes nothing each time, and after
the unlock one release takes it and the next takes nothing.

A host's rule over inputs needs no door either. The test "a host's rule with no right to refuse" takes the
author's declaration and build, puts the host's `Limit` on every input with `.middleware`, and adds the code
and its state around the build. `save` and `peek` are both refused, as with the old `RateLimit.steps`, and the
failure is typed. It needs the author to hand out the build effect, not only a finished layer.

What is left with no door: a host's rule over answer and start steps, and the kernel's own list of stuck
requests with its `retry`. If that must stay, the smallest door I can name is the old one kept for hosts alone:
`Process.make`'s `with` may refuse, a library inside a page may not. I did not build or test that.

## What this cannot tell us

- Whether a host needs a rule over a page it does not own. That is a product call, not a lab result.
- Whether the host wrap holds when the author gives only a finished layer. I expect not, and did not try it.
- Anything about the product's own packs. I read only `lab/`.
- Run-time cost of the change. I changed types only. A kernel with the refusal code path removed was not built.
- Whether a time on the step is better than a stamped state. Not built.
- Old `Audit` and the fold were compared on inputs only, not on answer or start steps.
- The line counts for `Undo` compare two designs by other workers. I did not port it myself.
