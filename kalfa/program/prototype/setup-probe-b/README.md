# Setup probe B: check the table that setup returns, in the source

Throwaway study for the design experiment of ticket 4078, at `29564882`. Nothing here goes to main.

**The answer.** For the source, yes: a checker can prove from the `.fab.ts` text that the table setup returns is this declaration's own and
complete, and it refuses a wrong one before setup runs. For the loaded code, no: setup hides the handlers from the loader, so somebody must vouch
for them. Comparing the loaded bytes with the checked bytes closes most of that, and not all. By the stricter score of N9 (code that gets through
is a failure) this form **fails N9**.

**S1.** `.of` does not take a later step's saved answers, because its setup runs before any step. For the same reason a tool in setup never
works: the program dies at every start, and neither the checker nor `tsc` says so. A setup that only makes helpers survives every restart.

## What is here

| File                       | What it is                                                                               |
| -------------------------- | ---------------------------------------------------------------------------------------- |
| `check.ts`                 | the checker, on the TypeScript 7.0.2 of this repo                                        |
| `library.patch`            | the changes to the library and the loader, for a second worktree only                    |
| `cases.ts`, `run-cases.ts` | the cases in the new form, and the same faults in today's form                           |
| `n9.ts`                    | checked source and loaded code differ, with the real `build-mini.ts` and the real loader |
| `trace.ts`                 | V1: the three programs through the built `kalfa` on SQLite, with kills and restarts      |
| `forged.ts`                | a caller that skips the loader and makes its own receipt                                 |
| `pack.ts`, `convert.ts`    | how long the check takes, also with all 24 programs in the new form                      |
| `author/`                  | the three programs, today's text and the probe's                                         |
| `results/`                 | what the runs printed                                                                    |

To repeat it, from the root of a checkout of this branch, after `pnpm install --frozen-lockfile`:

```sh
bash kalfa/program/prototype/setup-probe-b/run.sh ~/probe-b-patched            # everything, about 6 minutes on 4 cores
bash kalfa/program/prototype/setup-probe-b/run.sh ~/probe-b-patched n9         # one part: cases, life, private, n9, trace, pack or typescript
(cd ~/probe-b-patched/kalfa/program/prototype/setup-probe-b && node forged.ts)
```

## How it works

1. The build reads each program with the TypeScript checker. It follows symbols, never text, from `implementation` to
   `Program.implement(declaration, Program.gen(function* () { ... return declaration.of({ ... }) }))`.
2. It gives a proof: the handler names, and a hash of each author file it read.
3. The build refuses when the compiler read other bytes than the checker.
4. The loader turns the proof into a receipt for `Program.bind`. `bind` compares its names with the loaded declaration. A setup with no receipt is
   refused.
5. The byte check: Node's load hook compares the bytes it is about to run with the proof. For the built `kalfa`, a small first file holds the hash
   of the bundle.

`init`, `timeout` and `outputs` stay outside setup, in a third argument, and are checked by value as today. So they cannot use setup's closures.
That was this probe's choice.

## The cases

All by run. Calls of setup, handlers and services during inspection and binding were 0 in every row.

| Case                                                                               | Asked                     | Probe B                                                     | Today's form                             |
| ---------------------------------------------------------------------------------- | ------------------------- | ----------------------------------------------------------- | ---------------------------------------- |
| V1 three programs in place                                                         | accepted, same trace      | accepted, same trace                                        | control                                  |
| V2 setup apart, types inferred                                                     | accepted                  | accepted                                                    | accepted                                 |
| V3 two handlers, one closure                                                       | accepted                  | accepted, one shared counter counts 1, 2                    | not run: no setup                        |
| V4 input named `outputs`, and real outputs                                         | accepted                  | accepted                                                    | accepted                                 |
| N1 missing                                                                         | refused                   | refused at the build                                        | refused at opening                       |
| N2 extra                                                                           | refused                   | refused at the build                                        | refused at opening                       |
| N3 not a function (number, cast, call result, `let`, getter, const read too early) | refused                   | refused at the build                                        | refused at opening (number, call result) |
| N3 a generator function as handler                                                 | refused                   | refused at the build                                        | **accepted**, dies at the first message  |
| N4 another table on a second path                                                  | refused, or checked too   | each path is checked; a missing handler there is refused    | not run: no paths                        |
| N5 spread, computed name                                                           | exact, or refused         | refused; `["first"]` is read exactly                        | refused by value                         |
| N6 another declaration's table, same fields                                        | refused                   | refused; an alias or re-export of the right one is accepted | refused                                  |
| N7 service not declared                                                            | refused                   | refused at the build                                        | **accepted**, dies at the first use      |
| N7 the same, hidden by a cast to a false type                                      | refused                   | **accepted**, dies at the first use                         | **accepted**, dies at the first use      |
| N8 `any`, `@ts-nocheck`, look-alike library                                        | refused                   | refused at the build                                        | not run                                  |
| N8 the declaration's type lies                                                     | refused                   | the checker accepts, `bind` refuses                         | not run                                  |
| N9                                                                                 | refused, or shown to pass | see below                                                   | refused at opening                       |

One right program is refused: a handler that a call gives back, `first: on("first")`. Today's form accepts it. None of the 24 programs of the pack does this.

### N9

| What differs                                                          | Today's form                          | B alone                                         | B and the byte check                   |
| --------------------------------------------------------------------- | ------------------------------------- | ----------------------------------------------- | -------------------------------------- |
| built file: a handler taken out, made `5`, or a third put in          | refused, 0 calls                      | **accepted**: setup runs, then the process dies | refused, 0 calls                       |
| source edited between the check and the load                          | refused, 0 calls                      | **accepted**: setup runs, then it dies          | refused, 0 calls                       |
| stale check                                                           | not run                               | not run                                         | refused at the build                   |
| never checked                                                         | does not apply                        | refused, 0 calls                                | refused, 0 calls                       |
| built file and its pinned hash both edited                            | does not apply                        | does not apply                                  | **accepted**: setup runs, then it dies |
| a caller that makes a false receipt                                   | does not apply                        | **accepted**: setup runs, then it dies          | **accepted**: it skips the loader      |
| only the body of a handler edited, in the built file or in the source | **accepted**, and the other body runs | accepted in the built file                      | refused, 0 calls                       |

The score, by the rule that only a refusal before setup on the real load path passes:

| Door                          | Today's form | B and the byte check                                              |
| ----------------------------- | ------------ | ----------------------------------------------------------------- |
| a pack loaded from its source | passes       | passes. The hash is taken of the bytes that Node is about to run  |
| the built `kalfa`             | passes       | **fails**: the two last rows with a hash or a receipt get through |
| a direct `Program.bind`       | passes       | **fails**: a false receipt gets through                           |

In the built `kalfa` the check and the run are never on the same file. The check reads the source, and esbuild's output runs. Three links join them:
the checker's hashes equal the compiler's, the build compiles twice and compares, and the pinned hash covers the output.

**The record of the checked bytes.** From source, the checker makes it and it lives in the memory of the compiled pack, beside the program's version.
In the built `kalfa`, `build-mini.ts` writes one hash into the first file, in the same folder and with the same owner as the bundle. Nothing signs it.
Today's form needs no record: `bind` looks at the loaded handlers themselves.

**What the loader has today already.**

| Check today                                  | What it covers                                       | What it leaves                                         |
| -------------------------------------------- | ---------------------------------------------------- | ------------------------------------------------------ |
| `bind` reads the loaded handlers             | every wrong table, at every door                     | nothing, for a plain table. It cannot see into a setup |
| `versioned` hashes every input at the build  | names the version, and B's proof is compared with it | the load does not look at it again                     |
| `reserve` in `build-pack.ts`                 | a second build in one process with other bytes       | an edit between the build and the first import         |
| `build-mini.ts` reads and compiles all twice | an edit during the build                             | an edit of the built file later                        |
| `unchanged` in `Installed.ts`                | the saved versions of the installed programs         | it does not cover a pack's load                        |

So the byte check at load is new, and today's form has the last row of the first table open.

## S1: what setup may do

Each program is checked, loaded by the real loader, and run on one journal: the host dies at the end of step 2, then two starts with no message, then
one more message. A program that the checker refuses was also run by hand, to see what the refusal prevents. Results: `results/life.txt`.

| Setup                                                               | At the build               | Over the restarts                                                                                                               | Supported                                                                       |
| ------------------------------------------------------------------- | -------------------------- | ------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| uses a tool, the step uses another one                              | **accepted**, `tsc` silent | dies at every start, from the first: `tool login was used outside a step`. No message is ever taken                             | **no**                                                                          |
| uses the same tool as the step                                      | **accepted**, `tsc` silent | the same. No wrong value                                                                                                        | **no**                                                                          |
| today's shape, both tools in the handler, two or the same           | accepted                   | right: the saved answers come back, no tool runs twice                                                                          | control                                                                         |
| only makes helpers, and the step uses one tool twice through them   | accepted                   | right, and the saved rows are the same as today's                                                                               | yes                                                                             |
| takes an answer from a service                                      | accepted                   | asked again at each start, also at one with no message. Step 2 ran again with another answer                                    | yes, but the answer is not saved. Today a handler's own call is asked again too |
| keeps its services for a helper that writes a state and uses a tool | accepted                   | right                                                                                                                           | yes                                                                             |
| starts a worker                                                     | **accepted**, `tsc` silent | works, but the worker of a dead life goes on: after one supervised restart 2 ran, and none stopped until the host's fiber ended | **no**                                                                          |
| opens a resource, scope left open                                   | refused                    | by hand: stays open for the life, then closes                                                                                   | **no**, by the types                                                            |
| opens a resource inside `Effect.scoped`                             | accepted                   | closed before the first step, and the steps get the closed one                                                                  | **no**                                                                          |
| writes a state, reads the step's id, starts a timer                 | refused                    | by hand: dies at every start                                                                                                    | **no**, by the types                                                            |
| counts in a closure variable                                        | accepted                   | the count is lost at a restart: totals 1, 2, 3 where a saved state gives 1, 3, 6. Today's module variable is wrong too: 1, 5, 8 | **no**                                                                          |

How often setup runs, counted: once in each boot. Two processes of one program at the same moment: 2. Two boots under one pid: 2. Outputs of a stopped
process, read twice at the same moment with no services given: 0. The publications read by another process before any message, twice at the same
moment: 0. There is no first read that could start setup, because setup is over before the first message.

One odd road: a program run directly inside a step of another program. There a tool in setup works, because it takes the outer step's numbers. No
wrong value came out in one try, but it is the way in which the forms of probe A went wrong.

The alias, a table in a variable with one handler deleted, compiles without a cast. The checker refuses it: ``Write the handlers in place:
`.of({ name: handler, ... })`. The build does not follow a table made somewhere else.`` Run by hand, setup runs and then the process dies.

## State is private

`read_ticket` keeps its answer in a private state named `latest`. With that state renamed to `hidden`, or to `answer` like the output itself, the public
`answer` and the public description stay the same. When the output does not read the state, a state with the output's own name and schema shows
nothing. This holds in both forms (`private.ts`, `results/private.txt`).

One catch, also in both forms: the state's name is the key of its saved value. A process that saved its answer under `latest` and starts again with
the renamed program shows `answer: null`. This was run on the process alone. The host's own check of a new version was not in the way, and may stop it.

## What holds by structure, and what does not

- **By the shape of the source:** N1, N2, N3, N4, N5, N6. The rule is a fixed literal, given to this declaration's `of`, at the end of each path.
- **By the types that the checker reads:** N7, and the `any` part of N8. A cast to a false but exact type gets through.
- **By value, on the loaded code:** the names in the receipt against the loaded declaration, and `init`, `timeout` and `outputs`.
- **By bytes:** N9.
- **By trust alone:** the receipt. Today `bind` looks at the loaded handlers itself, and needs to trust nobody. In B it trusts its caller.

## The same behavior

`ci`, `read_ticket` and `changerequest` ran the same histories in both forms: normal ends, kills in the middle of a host call, restarts, late and
double answers, a wrong argument, a failing host. Calls, outputs, spans, saved rows and failures are the same file (`results/trace.json`) once
drawn ids and times are replaced by names. Setup ran 0 times at opening and once in each life, also in a life that got no message.

| Tests on the patched copy                         | As they are                                                                   | When `bind` lets them pass without a receipt (`PROBE_TRUST=1`) |
| ------------------------------------------------- | ----------------------------------------------------------------------------- | -------------------------------------------------------------- |
| `kalfa/program`                                   | 1068 of 1069; the one failure is the list of exports, which has `receipt` too | not needed                                                     |
| the pack                                          | 4 of 22 files fail                                                            | 295 of 295                                                     |
| `fabrikalfa/app`                                  | 31 of 84 files fail                                                           | 1103 of 1103                                                   |
| `kalfa/os`, 20 files on packs, builds and startup | 115 of 115                                                                    | not needed                                                     |

The failures looked at are tests and helpers that import a program and bind it themselves, with no loader and so no receipt.
One product file does it too: `fabrikalfa/app/src/Programs.ts`. Two library tests run but no longer typecheck against the new overloads:
`Consumer.test.ts` and `Timer.declared.test.ts`.

## Time

| The whole pack, 24 files | 3 in the new form | All 24 in the new form                  |
| ------------------------ | ----------------- | --------------------------------------- |
| cold, a new process      | 0.42 s            | 0.73 s (0.9 to 1.3 s on a busy machine) |
| again, same process      | 0.02 s            | 0.03 to 0.06 s                          |
| after one edit           | 0.03 s            | 0.03 to 0.05 s                          |

The build of `kalfa` with the pack took 76.1 s today and 78.0 s with the probe, side by side, once.

## What an author reads first

```text
n1_missing/demo.fab.ts:7:27 Handler "second" is missing. `declaration` declares that input, and each input needs one handler.
```

`tsc` on the same file says `TS2741 Property 'second' is missing in type ...`, and then a type of several lines. For N3 with a cast, N5, N6 and N7
`tsc` says nothing, and the checker's line is the only one.

## What this cannot tell us

- The checker uses TypeScript's `unstable` API, the only one that 7.0.2 has, and a comment in `pnpm-workspace.yaml` already plans for 7.1. 16 calls
  were broken in 5 ways each, 80 in all. 78 let no wrong program through: the check stops, or it refuses too much. The other 2 are
  `isTypeAssignableTo` saying yes to everything, and then N7 gets through. A smaller change of meaning, or a new kind of syntax, was not tried.
- `kalfa/os/src/build-states.ts` proves a program's saved state only from an object literal with two arguments. A program in the new form would
  seem to lose that proof. Read, not run.
- No program here has an `init` or a `timeout`, so their place in the third argument is a sketch.
- The Cloudflare entry was not run with a new-form program.
- The hidden service (N7, cast) was not solved. A generated form would read the same types, so it would probably not solve it either: a guess.
- The checker could perhaps be taught to refuse a tool or a worker in setup. The types do not say it, so it would be a new rule. Not tried.
- Probe C was not started.
