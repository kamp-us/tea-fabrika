# Second opinion on the prototype "workflow"

Effect 4.2.2, one box with 4 cores, Node 22. The builder's folder is unchanged, and its 32 tests pass here. My evidence
is 68 tests in this folder. A counterexample is a test that **passes when the bad thing happens**, so a fix turns it red.

```sh
cd lab
npx vitest run redteam/workflow                    # everything, about 3 minutes
npx vitest run redteam/workflow/two-models.test.ts # one topic, seconds
node --no-warnings redteam/workflow/cost.ts        # start time, tables, cost per input
node --no-warnings redteam/workflow/statements.ts  # SQL statements for each kind of input
```

## The answer

- **The step is sound.** State rows, events and the step's stored result commit in one SQL transaction. I cut the
  process before every statement of six kinds of input and never saw a half step, a lost input or a repeated event.
- **The model around the step is not.** The code between steps runs again on every wake and may read state rows, so the
  two durable models part with one input, no crash and no bug in the engine. The compiler is silent.
- **The best case is not better.** On T5 this model, `ideal` and `service` give the same counts. On T12 it is worse: one
  defect from the host ends Watch's clock for good.
- **Decision 0004 still stands for state, and this is new evidence for it.** The danger it names (two durable models side
  by side) shows up as wrong data in five tests. It does not have to stand against `Activity` as a record of outside
  work, because that piece runs without the engine.
- **The piece to take is `Activity` over your own store**, 37 lines (`lifted.ts`). Nothing else comes with it.

## The shared suite

Run through `adapter.ts`, 25 seeds of 40 operations, every SQL statement counted as one storage call, `BEGIN` and
`COMMIT` included.

| | Result |
| --- | --- |
| C1 to C6 | **all pass**, no failing seed (`conformance.test.ts`) |
| C4 made deeper: a cut before each of the first 90 statements of save, find, archive, undo, scan, poll | **passes**, 540 cuts (`cuts.test.ts`) |
| One input with a host call, a step, a sleep, a step and a delivery, cut before each of the first 150 statements | **passes**, all 150 cuts landed (`cuts.test.ts`) |

A `save` is about 36 to 39 statements in 6 transactions, a `find` that Brief hears 64 in 12, a `poll` that Brief hears
83 in 15 (`statements.ts`; one run, polling adds a few). The builder's T2 cut a `save` at 4 points, all inside one of
those transactions, plus two points around a delivery. The verdict was right. The test asked an easy question.

**What the adapter had to settle:**

- **It drives a port, not the builder's programs.** `port.ts` rewrites the three programs on the builder's kernel and
  libraries, with the suite's choices. The builder's own Notes with undo also passes 25 seeds with a kill after every
  operation (`own-programs.test.ts`).
- **Brief as built parts from the reference in two places.** It takes any `found` for the full list, so a search makes it
  forget notes: a program bug, one line to fix. It also calls a change `repeated` when it comes back after another one:
  a defensible reading of the SPEC.
- **There is no way to ask what a process has said.** Events live inside activity results in the engine's own tables.
  The adapter reads upstream's private tables. A product would need a second store for events, or would lean on that
  format.
- **How a cut works.** In one process: the database closes, the open transaction rolls back, and no fiber runs again. A
  separate test uses real processes and `SIGKILL`.

## Where the two durable models part

All in `two-models.test.ts`. The first three need no crash.

1. **A read between steps applies a step twice.** `const n = yield* count.get`, then `step("add/" + n)`, then a durable
   sleep. On waking, the handler runs from the top, reads the row its own step changed, takes a new name and adds again.
   One input, count 2. This compiles, because the kernel gives handlers `Store` and `Process`.
2. **Undo under a run that already has its result sells the last item twice.** `reserve` takes the last item and the run
   sleeps. Undo puts the row back. A second order takes it. The first run wakes, its stored result still says `true`,
   and it ships.
3. **Two inputs of one process interleave between their steps.** Five inputs that read in one step and write in the
   next leave a count of 1. The builder listed this as not tested. A process is not a queue here.
4. **The state rows are not the process.** Keep every state row, lose the engine's rows, send the same input again: it
   is applied twice. Dedupe and timers live only on the engine's side. So "save the state, start from it" holds only for
   the whole file.
5. **The other way round:** lose the state rows and keep the engine's. The input answers `saved 1`, and there is no note.

Numbers 1 to 3 are properties of the model, since a program needs only a sleep or a second step to meet them. Numbers 4
and 5 are what a backup, a copy or a cleanup of one side would do.

**What did not break:** a kill between the row write and the activity result. They are in one transaction.

## The silent same-name rule

All in `names.test.ts`.

- **How a library author hits it:** a library function that is itself a step. `Log.write("started")` then
  `Log.write("finished")` keeps only "started". The author cannot know how often a program calls it.
- **Steps and bare Activities share one name space.** A library's Activity named `fetch` and a program's step named
  `fetch`, with different results, make the input fail for good.
- **The kernel can refuse it.** A layer of about 20 lines around the engine's `activityExecute` keeps the names seen in
  one run and dies on the second. It covers bare Activities too, and a new input still works. The limit: the first step
  is already committed when the second is refused.
- **The rule is not only this model's.** `Step.once` in `ideal` and `service` also hands the first answer back in
  silence when a key is used twice (`best-case.test.ts`). It is worse here, because here it drops whole steps with
  their writes.

Other names that meet in silence:

- **Process `team/ada` with message `1`, and process `team` with message `ada/1`, are one input.** The second is dropped.
  Shallow bug in the kernel's `idempotencyKey`: use `JSON.stringify([process, id])`.
- **One event wired to two inputs of one process reaches only one of them.** Both deliveries carry the same id. Shallow
  bug: put the input's name in the id.
- **The builder's own Watch and Brief cannot share a process id.** Both keep a state named `told`, with two shapes, and
  Brief then fails. State is keyed by process and name, without the program.

## Code that changes under stored runs

All in `evolution.test.ts`.

| Change while a run is half done | What happens |
| --- | --- |
| A step is removed | Its write stays, the run ends well, nothing says so |
| A step's result gets a new shape | The run dies half done. Going back to the old code does not help: the failure is stored |
| Two steps swap names | Each gets the other's stored result, in silence |
| A durable sleep is renamed | It is slept again, in full |
| A durable sleep is made shorter | The old length counts |
| An input kind is renamed while a message of it waits | The message is answered with a failure for good, old code included |
| The program is renamed | It forgets which inputs it took (a repeat is applied twice), and its sleeping runs never wake |
| A connection is added | The receiver gets events said before the connection was made |

**A failure is an answer, and it is stored.** This is behind most of the damage. An event that reaches a receiver with a
bug is lost for good after the bug is fixed, and the sender is told nothing.

Upstream knows the limits: its advice for an incompatible change is a new workflow tag, with the old workflow kept
registered until its runs finish (`Activity.ts`, Gotchas).

## Is the best case better?

`best-case.test.ts`, times the host is asked for one input that a death interrupts:

| | workflow | ideal | service |
| --- | ---: | ---: | ---: |
| With the wrapper, death after the answer is stored | 1 | 1 | 1 |
| With the wrapper, death before it is stored | 2 | 2 | 2 |
| The author forgets the wrapper | 2 | 2 | 2 |

- **This model also needs the author to remember.** The wrapper is called `Activity`. Forgetting costs more here: a plain
  host call in a handler with two sleeps ran three times with no crash (`two-models.test.ts`).
- **What upstream does have:** `Activity.idempotencyKey`, a key that is the same on the second ask, so the outside system
  can drop the repeat. That is the only honest way to close the middle row. `service` names the idea and did not build it.
- **What else is better here:** a slow host call does not hold the process (the builder's T11), and a clean shutdown
  waits for the answer and stores it (`stop.test.ts`).
- **T12 is worse here.** Ten deaths in a row lose and repeat nothing (`time.test.ts`). But one defect from the host ends
  the chain for good: a restart does nothing, and posting `tick/0` again does nothing. In `service` a restart brings the
  clock back. In `ideal` the next poll simply asks again. The cause is the shape: each tick has to live to start the next.
  "When I last fired" as a state plus a loop does not have this weakness.

## What to take, and what comes with it

**Take `Activity` as a type, and supply the recorder.** Upstream leaves a seam: `WorkflowEngine.makeUnsafe`. `lifted.ts`
fills in one of its functions and refuses the others.

- It gives: a name, schemas for the answer and the error, typed errors, `Activity.retry` with one key for each attempt,
  and the idempotency key.
- It adds two rules upstream lacks: a second Activity of one name is refused, and a defect is not kept as an answer.
- It needs a place for a text under a key. A line in a process's journal would do. **Shown over an in-memory map only.**
- It brings: `effect/workflow` (marked unstable) and a digest service for the key. No cluster, no SQL, no replay.
- It does not bring durable sleep, retry with a schedule, or waiting for a person. Those need the replay engine.

The cheaper choice is `Step.once`, about 15 lines in `service`, plus a stable key and an error on a repeated name. I
would pick that if Kalfa does not want an unstable module in its public types. How sure: fairly. The difference is taste
and stability, not behavior.

## What a one-laptop user drags in

`cost.ts`, one run on this box, beside `ideal` over SQLite:

| | workflow | ideal |
| --- | ---: | ---: |
| Extra load time of the modules | about 400 ms | about 33 ms |
| From there to the first answer | 100 to 250 ms | 25 to 34 ms |
| One `find`, 500 in a row | 10.1 ms | 1.1 ms |
| CPU while idle | 17.5 ms each second | 0.3 ms each second |
| Memory | 162 to 190 MB | 115 to 129 MB |
| Tables, indexes | 4, 5 | 1, 0 |
| Rows kept after 504 inputs | 2,016 | 504 |
| File size | 909 KB | 106 KB |

- **It grows without end, and upstream says not to clean it.** `MessageRetention` warns: do not use it for workflow
  entities, "which rely on stored replies to know what already ran". One Watch tick leaves about 10 rows
  (`time.test.ts`). At one tick every 5 seconds that is about 170,000 rows a day.
- **The code underneath:** the engine, its sharding, its storage and its entity manager are about 8,900 lines with
  comments. The public modules among them are marked unstable.
- **Concepts that show through:** execution, activity, attempt, replay, suspend, durable clock, runner, shard. The author
  must hold the first six to write a correct handler.
- In fairness, `ideal` folds its whole journal at each start, so its start grows with history. I did not measure where
  the two cross.

## Two copies, real kills, clean stops

`stop.test.ts`, real Node processes on one file:

- **Two live copies, 100 saves under the same ids sent to both: each lands once.** Three runs with different overlaps.
  Two copies are fenced by the step's transaction: the second copy cannot store a second reply, so its writes roll back.
  This is not promised by upstream, whose `SingleRunner` is for one process.
- **Outside work is not fenced.** The same two copies made 40 host calls for 20 inputs.
- **`SIGKILL` 12 times at varied moments under 100 saves:** 100 notes, 100 ids.
- **A clean stop inside a step or a host call:** the input is done once after the restart.

## Two libraries by a stranger

In `lib/`, public surface only, tested in `stranger.test.ts`.

- **Rate** (at most n in a time window) went well: 14 lines, one state and the `Clock`. It holds under 20 at once, across
  a restart, and a failed step gives its place back. A library that only needs state composes.
- **Audit** (which step changed which state) did not. Like Undo, it can only wrap `Store`, so the order of two layers
  decides what happens, and both orders compile. Under Undo it logs Undo's own journal as if the program wrote it. Over
  Undo, **undo erases the audit log**, and the undo is never audited.
- **I had to reach around:** the current step is not in the type of `Store.set`, so a wrapper can only look for it.
- **The surface is missing:** a step's changes as a value (both `ideal` and `service` have it), a hook for each step, a
  way for a library to run its own fiber or step, a way to read what was said, and a way to remove a state.

## Undo past the builder's cases

`undo.test.ts`. The first four are wrong data.

- After a state is renamed with the builder's own SQL fix, undo says `undone`, changes nothing a person sees, and brings
  the old row back.
- Undo overwrites a newer write that was made outside a step.
- A row that a library removes through `Store.remove` is not journaled, so undo takes back the wrong thing. Shallow bug.
- An input with two steps is half undone: undo knows steps, a person sends inputs.
- The journal is one row that holds every before and after in full: 39 KB after 25 saves, 597 KB after 100. Shallow in
  this library, but the surface offers no better place.

## What the surface lets an author write

`surface.test.ts`. All of it compiles.

- **A host call inside a step, or a step inside a step, hangs.** My reading of the cause: the step holds the only
  connection, and the inner activity waits for it. An unrelated save in another process waits too. The message stays in the file, so the next start
  hangs again. "Hangs" means no answer in 2.5 to 3 seconds. This is the mistake I came closest to making, since
  "call the host where you need it" is what the other models teach. The kernel could refuse it with one check for `Step`.
- **Read-only code can write.** `view` stops `state.set`, not the public `Store.set`.
- **`update` calls its function twice.** A library that draws an id inside it returns one id and stores another. Shallow
  bug.

## The twelve questions

| | Builder | Mine | Why |
| --- | --- | --- | --- |
| T1 | holds | **confirmed** | C1, and the cuts. The kernel's savepoint is what makes a failed step vanish |
| T2 | holds | **confirmed, by far more than was tested** | 540 and 150 cuts, 12 real kills |
| T3 | holds | **confirmed, with a weak test** | "Interrupt the workflow in the middle of a step" accepts both nothing and everything as a pass. My clean stops pass |
| T4 | holds | **weaker than claimed** | 100 saves and two copies hold. Two inputs with two steps each lose updates |
| T5 | holds, at least once | **confirmed for the wrapper** | Without the wrapper it repeats on every wake, no crash needed |
| T6 | holds | **confirmed, with a hole** | C3 passes. `a/b` with `c` and `a` with `b/c` are one input |
| T7 a, c, d | holds | **not checked again** | Read only. They rest on `Schema` |
| T7b | breaks | **confirmed, and undo makes it worse** | See Undo |
| T7e | breaks | **broken in a worse way** | The builder tested a new container. With a new field, old code reads without complaint and drops it at its next write |
| T7f | half | **weaker than claimed** | See the table of changes |
| T8 | holds, two breaks | **confirmed, two more** | One event to two inputs, and Watch with Brief under one process id |
| T9 | holds | **weaker than claimed** | Holds for one step and unchanged names |
| T10 | holds, one hole | **weaker than claimed** | A view can write, a host call in a step compiles, a state read between steps compiles |
| T11 | half | **confirmed, and worse** | A nested call holds every process with no end, also after a restart |
| T12 | holds | **broken** | One defect from the host ends the clock for good (`time.test.ts`, first test) |

**The four patterns seen across models:**

1. Two libraries with one state name share it in silence: **yes**.
2. Old code drops new fields: **yes**.
3. Undo and counters do not mix: **avoided for the sequence**, because the program leaves it out by name (C6 passes). The
   builder's own test shows an id given twice when it is not left out.
4. Outside work in a step repeats: **yes** for a plain call. The wrapped call inside a step hangs instead.

## Does decision 0004 still stand?

| Part of it | My reading |
| --- | --- |
| `Workflow` must not hold our state | **Stands.** Here it does not even hold it, and the two models still part |
| Replay engines are banned | **Stands.** Reads between steps, renames and stored failures all come from replay |
| `Entity` and `Sharding` are banned from holding state | **Not decided here.** They are present only under the engine. The cluster prototype's report should answer it |
| Nothing from `effect/workflow` | The decision does not say this, and I would not read it so. `Activity` as a record of outside answers holds no state that moves |

## Reading it as a newcomer

1. **What runs twice?** Handler code looks like plain Effect code. Whether a line runs once depends on whether it is in a
   `step`, an `Activity`, or neither, and nothing on the page says so.
2. **Three words for one thing.** `step`, `view` and `Activity.make` are all activities. Watch uses upstream's name
   directly, so the kernel does not hide the engine and does not teach it either.
3. **`connect` returns a Layer that pushes into a shared array when it is built.** I read it three times to see that a
   connection is made by building it.

## The verdict

- **Should survive:** a step's writes, its events and its answer to the message commit in one transaction, under the
  message's id. It gave every crash result above and also fenced two live copies. It needs one transaction and one
  unique key, not a workflow engine.
- **Should not survive:** code that runs again between steps, beside state that lives elsewhere.

## What this cannot tell us

- Whether stored runs survive an Effect upgrade. There is one version here.
- Power loss. A kill leaves what the system had buffered, a power cut may not.
- Long history: the longest run here is about 500 inputs.
- More than two copies, another database, or a copy that is frozen and comes back.
- How `lifted.ts` behaves over a real journal, under cuts.
- Whether a fixed kernel (names refused, `Store` hidden from handlers, nested calls refused) would be pleasant to use.
  I believe those three checks would stop the silent failures in "The silent same-name rule" and "What the surface lets
  an author write", and number 1 of the two models. They would not help with numbers 2 and 3 there, or with changed code.
- The timings are one run on one box, good for the size of a difference and not its exact value.
