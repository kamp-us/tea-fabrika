# w-libs log

Started 06:44 UTC, hand-in by 07:10 UTC. Hypotheses are written before each run. Results are added below each one.

## H1 (experiment 1, ports)

Written 06:50, before any port ran. Guess from reading the six files:

- `Sequence`: needs the slice only. It never used `Step.after`. Port is the same file.
- `Audit`: a fold. It loses the time of each line, since a fold has no clock.
- `Undo`: today's `Scoped.ts` is already a watcher that never refuses, plus a contract. Ported already.
- `Permission`: middleware. It loses every step that is not an input.
- `RateLimit.make` (`take`): slice plus a clock read in the handler. `RateLimit.steps`: middleware over `take`.
- `Every`: none of the four doors. It is a `Command` that asks for itself. It needs the kernel's outside work door.

## H2 (experiment 2, refusals)

Written 06:50. A watcher `Permission` can refuse an answer step of a command and a start step. Middleware cannot,
since those are not inputs in the contract. I expect the smallest case to be: Jobs, one `start`, a host rule
"no step may set a job to done". Old form: the answer is refused. New form: no place to put the rule.
I do not know what the kernel does with a refused answer (drop it, retry it, stop). The test will say.

## H3 (experiment 3, time)

Written 06:50. Time comes from `Clock` read inside a step (handler or middleware), or from a `Command` whose
`run` sleeps. A fold gets no time unless the kernel puts a time on the step it shows.

## H4 (experiment 4, take the right away)

Written 06:50. With `Watcher`'s failure type set to `never`, I expect compile errors only in `lib/Permission.ts`,
`lib/RateLimit.ts` (`steps`), the kernel's own catch in `Process.ts` (maybe a warning, not an error), and the
copies of these in `findings/*`. I expect `Undo`, `Audit`, `Fold` and `Scoped` to compile unchanged.

## H5 (experiment 5, a fifth door)

Written 06:50. If H2 holds, the smallest door is a declared guard on a command's answer, or nothing: the author
writes the rule in `onSuccess`. A host that does not own the page has no door.

## H6 (experiment 5, the door for a refused answer), written 06:49 before the run

The old watcher held a refused answer with its request (`stuck`) and took it on a retry. I expect the same end
from two doors we already have, with no kernel right: the command's `onSuccess` parks the answer in a state
(slice) when the rule says no, and a declared input `release` (contract) applies it later. I expect the outside
work to run once, and the parked answer to live through a kill. I expect it to fail in one way: only the
author can write it. A host that does not own the page has no place for it.

## Results

All runs: `npx vitest run findings/v1/w-libs/` from `lab/`, 12 tests pass. `npx tsc --noEmit -p findings/v1` is clean.

- **H1: held, with one surprise.** `Sequence` and `Every` never called `Step.after`, so there is nothing to port.
  `Audit` as a fold keeps the same lines as the old watcher on the same moves. `RateLimit` ports as its own
  `take` plus a middleware. `Undo` was ported before me (`../../edits/lib/Scoped.ts`). The surprise: I expected
  at least one that cannot be ported at all. None of the six is like that. What cannot be ported is one USE of
  `Permission`, not the library (H2).
- **H2: held.** The old `Permission` refuses an answer step. The kernel holds the answer as a stuck request and
  takes it on a retry once the rule allows it (my test, and `candidates/joined/breaks/component.test.ts` C6).
  The contract has no entry for a command, so middleware cannot stand there. What I did not expect: a
  middleware CAN refuse by what the step did, since it wraps the handler. It runs it, reads the state and fails,
  and nothing is kept (the `Cap` test).
- **H3: held.** `RateLimit.take` reads `Clock` inside the step, in the old form and the new. `Every` gets time
  from a command whose `run` sleeps. A fold gets time only if a handler stamps it into a state the fold is over.
  That costs the author one state and one line in each handler, and it misses answer steps unless `onSuccess`
  stamps too.
- **H4: partly wrong.** Six files stop compiling, not the four I named: `lib/Permission.ts`, `lib/RateLimit.ts`,
  `stranger/Quota.ts`, `findings/edits/lib/Recorded.ts`, `findings/v1/lib/Audit.ts`, `findings/v1/programs/Bank.ts`.
  I missed `stranger/Quota.ts` and the three in `findings/`. `Process.ts` still compiles. `Undo.ts`, `Audit.ts`,
  `Fold.ts`, `Scoped.ts`, `Search.ts` compile unchanged, as I expected. Full output: `take-away.txt`.
- **H6: held.** The parked answer lives through a kill, the work ran once, and a release while locked takes
  nothing each time. The failure I expected is real: it is the author's code, on the author's page.

## H7 (a host's rule from outside), written 06:51 before the run

The contract is data and the construction is an effect. So I expect a host can take an author's declaration
and build, put its own middleware on every input, and add the code and its state, with no change to the
author's page and no right to refuse in the kernel. I expect it to refuse `peek` too, like the old
`RateLimit.steps`. I expect it to fail when the author hands out a finished layer and not the build.

**H7: held.** The wrapped page refuses `save` and `peek` with `TooFast` after two inputs, and the author's page
is untouched. Not tested: an author who hands out a layer only. 13 tests pass, types clean.
