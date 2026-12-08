---
summary: What the runner does to the other branches and to the gate when one step inside an AND split answers `down`, `error`, `timeout` or `gap`, from BPMN cancel and compensation, the workflow patterns, Erlang/OTP supervisors, Trio, Python TaskGroup, Java structured concurrency, Effect, Step Functions, GitHub Actions, Temporal, sagas, Chorex and Choral, with a traced build, review and ci line and a checker rule.
---

# When one branch of an AND split fails

Question: in `a & b`, step `a` answers `down` or `error`. What does the runner do to `b`, and what does the gate that
waits for both do? Three choices were on the table: withdraw the siblings at once, let them finish, or let the author
choose per gate. This note also asks whether the count gate needs a third end besides `met` and `unmet`.

Every spelling below is a placeholder. The shapes are the proposal. The line grammar is the one in
[flow-gates.md](flow-gates.md) and [flow-choreography.md](flow-choreography.md).

## The answer in short

1. **A failed step is one answer of that step, and it never kills its siblings by itself.** The flow monitors its steps
   and does not link to them. A crash that the step's own restart policy fixes never reaches the flow. Only `down`
   (the restart policy ran out) does. [flow-gates.md](flow-gates.md) already says this; the sources back it.
2. **Yes, the count gate needs a third end.** Placeholder name: `broke`. `unmet` stays "enough steps said no".
   `broke` is "a step failed, and mending it would have met the count". Folding both into `unmet` sends a reviewer
   outage to the builder as if it were review notes. The trace below shows it costing three pushes and two fix rounds
   for nothing.
3. **The gate is the region, and `N of M` is the knob that says how many failures it tolerates.** The field splits in
   two. Library scopes (Trio, TaskGroup, Java, Effect, Step Functions, GitHub's matrix) cancel siblings on the first
   failure and offer a named opt-out. Engines (BPMN, OTP) leave the choice to the author, per region. A flow is an
   engine, so the author chooses, with a closed menu.
4. **Siblings are not withdrawn by a failure.** They end when their round closes or the flow ends (both already
   agreed). `stop open` on the gate withdraws them early. I take the field's reason, not its default: cancel when the
   result can no longer be used. After `broke`, the round may stay alive (a person decides), so the siblings' work may
   still be good.
5. **Checker.** One new tier 1 hint (`broke` unrouted), one lint (`broke` and `unmet` routed to the same input), and
   tier 2 gets one injected failure per path, so it can print the crash run as a numbered list.

**What it costs.** About 400 lines with tests, in five places (gate decision, runner's reading of `down`, tier 1, tier 2,
the page 1 sheet), and 14 to 20 agent hours. These are guesses sized against the numbers in
[flow-gates.md](flow-gates.md) and [flow-patterns.md](flow-patterns.md), not measurements.

**How sure.** About 85% that restarts stay below the line and the flow only hears `down` after the policy runs out.
About 70% on the third end. About 60% on "no automatic withdraw in v1". About 55% on fast deciding over waiting for
everyone (the trace shows the price). About 30% on every spelling.

One result I ran here, because it surprised me: with a fast gate, the same final answers can end `broke` or `unmet`
depending on which arrives first (lesson 9). Only that one flip exists. It is the strongest argument for a later `wait`
knob.

---

## Ranked lessons

Ranked by how much they change the design. Each is tagged steal, avoid or open.

1. **steal: a failure is its own kind of end, not a quiet "no".** BPMN keeps three things apart. A **Cancel** is a
   deliberate abort of a transaction, an **Error** is a hazard ("the Activity is interrupted (without compensation)"),
   and an **Escalation** "by default is assumed to not abort the Activity" and lets "other active threads" run on.
   Choral says the same from the type side: "it is more convenient to represent failures in return types". Our gate
   can end by vote (`unmet`) or by failure (`broke`), and the routes must tell them apart. Sources: BPMN 2.0.2, the
   Transaction Sub-Process outcomes and Tables 10.88 and 10.90
   ([spec](https://www.omg.org/spec/BPMN/2.0.2/PDF)); Choral section 4.1 and the discussion
   ([paper](https://arxiv.org/abs/2005.09520)).
2. **steal: the region is drawn by the author, and the strategy is named per region.** OTP supervisors take
   `one_for_one` (default: "only that child process is affected"), `one_for_all` ("all other child processes are
   terminated and then all child processes are restarted") and `rest_for_one`. BPMN's region is the Sub-Process an
   Error boundary event is attached to; the workflow patterns say BPMN gets Cancel Region only "by enclosing the tasks
   ... in a subprocess". Java's `Joiner` is the same idea as a closed menu of policies. For us the gate's member list
   is the region, and the gate line is where the choice lives. Sources:
   [supervisor](https://www.erlang.org/doc/apps/stdlib/supervisor.html),
   [Cancel Region](http://www.workflowpatterns.com/patterns/control/new/wcp25.php),
   [JEP 505](https://openjdk.org/jeps/505).
3. **steal the reason, not the default: cancel siblings when the scope's result is dead.** Trio ("If any task inside the
   nursery finishes with an unhandled exception, then the nursery immediately cancels all the tasks inside the
   nursery"), Python's TaskGroup ("the remaining tasks in the group are cancelled"), Java ("the failure of one subtask
   ... trigger to cancel other unfinished subtasks and then fail itself"), `Effect.all` ("a failure requests interruption
   of other effects that have already started"), Step Functions Parallel ("all its branches are stopped") and GitHub's
   matrix (`fail-fast` cancels in-progress and queued jobs) all do it. In every one the scope returns one value, so a
   failed child makes it impossible and the siblings are waste. A flow gate can go on after `broke`, so the reason does
   not always hold. Each system also names an opt-out: `mode: "result"`, `Joiner.awaitAll()`, `fail-fast: false`.
   Sources: [Trio](https://trio.readthedocs.io/en/stable/reference-core.html),
   [asyncio](https://docs.python.org/3/library/asyncio-task.html), [JEP 505](https://openjdk.org/jeps/505),
   [Effect.ts](https://github.com/Effect-TS/effect-smol/blob/main/packages/effect/src/Effect.ts),
   [Parallel state](https://docs.aws.amazon.com/step-functions/latest/dg/state-parallel.html),
   [run job variations](https://github.com/github/docs/blob/main/content/actions/how-tos/write-workflows/choose-what-workflows-do/run-job-variations.md).
4. **steal: a restart is below the line, and the parent hears only when the restarts run out.** OTP: "if more than MaxR
   restarts occur within MaxT seconds, the supervisor terminates all child processes and then itself", and its own
   supervisor then sees that. Program's restart policy is the same ("when it runs out, the process stops and waits for
   a person"). So `down` means the name ended, not that one life died. Sources:
   [supervisor](https://www.erlang.org/doc/apps/stdlib/supervisor.html),
   [Program glossary](../../kalfa/program/GLOSSARY.md), Restart policy and Awaiting restart.
5. **avoid: links between siblings, and a flow that links to its steps.** An Erlang link is two-way ("Links are bidirectional"), and
   our glossary says what it does: when one process ends for a reason other than `normal`, "the other ends too, unless
   it traps exits". A link
   among the branches would be `one_for_all` with no way to choose. A monitor is one-way and delivers a message. Keep
   it ([flow-gates.md](flow-gates.md) already does). Sources:
   [processes](https://www.erlang.org/doc/system/ref_man_processes.html), Links.
6. **avoid: "ignore the losers" as a quiet default, and read "cancelled" as a request.** Step Functions: "When a
   parallel state fails, invoked Lambda functions continue to run". Effect: "Waiting for fiber cleanup does not ensure
   external work stops". Temporal's `TRY_CANCEL` doc: "the Child may complete ... before the cancellation is delivered,
   resulting in a situation where the Parent workflow thinks its child was cancelled, but the child actually completed
   successfully". So a withdrawn sibling can still answer, and the flow needs the late rule (steal, already agreed) and
   a bystander hint (already proposed). Sources: [Parallel state](https://docs.aws.amazon.com/step-functions/latest/dg/state-parallel.html),
   [Effect.ts](https://github.com/Effect-TS/effect-smol/blob/main/packages/effect/src/Effect.ts),
   [Temporal TS SDK](https://github.com/temporalio/sdk-typescript/blob/main/packages/workflow/src/interfaces.ts).
7. **steal: in a race, a failure does not win.** `Effect.raceAll` "keeps waiting until one effect succeeds or every
   effect has failed", while `Promise.race` settles on the first rejection too. For `1 of` and `first of`, reserved
   answers should not be the winner. The race ends `broke` only when every racer failed. Source:
   [Effect.ts](https://github.com/Effect-TS/effect-smol/blob/main/packages/effect/src/Effect.ts), `raceAll`.
8. **steal: the tolerated failure count is `N of M`; do not add a `significant` flag.** Step Functions' Map has a
   tolerated failure count ([flow-gates.md](flow-gates.md) steals it already). OTP's `significant` children and
   `auto_shutdown` are the same need from the other side: some children matter, some do not. A count gate already says
   it, and `2 of (r1, r2, r3)` carries on after one `down`. GitHub's `continue-on-error` is an advisory member. Source:
   [supervisor](https://www.erlang.org/doc/apps/stdlib/supervisor.html), Automatic Shutdown.
9. **open: with a fast gate, the end depends on arrival order.** I ran every state of gates up to 4 members (script in
   scratch, not kept). A gate that has seen `r1 down` and waits on `r2` ends `broke`. If `r2` then says `changes`, the
   final answers `{down, changes}` would have ended `unmet` had `changes` come first. 340 (state, later answers) pairs
   flip, all from `broke` to `unmet`, none the other way. Waiting for all members removes it. Cost to decide: a `wait`
   knob, or accept the order dependence and route both ends. No source covers it; the closest idea is that a merge
   must not depend on order ([flow-algebra.md](flow-algebra.md)).
10. **steal: the end of a region is a barrier, and siblings must still be there to unwind.** Chorex makes every actor
    pause at the end of a checkpoint block ("the monitor sends an 'all clear' signal") so that a crash anywhere can
    unwind all of them to the rescue block. Our steps are long-lived, so they are still there. What cannot be unwound is
    finished work: BPMN says "If an Activity is still active, it cannot be compensated, but rather needs to be
    canceled", and the saga page says "a developer must design compensating transactions". Withdraw covers the first,
    a routed undo step covers the second, and no automatic undo in v1 (agrees with [flow-gates.md](flow-gates.md)).
    Sources: [Chorex](https://arxiv.org/abs/2511.15820), BPMN 2.0.2 section 13.5.5,
    [saga](https://microservices.io/patterns/data/saga.html).
11. **open: retry one member, or the whole round?** OTP `one_for_one` restarts only the dead child. `one_for_all`,
    Chorex and Step Functions' state-level retry redo the whole block. Our program restart policy is `one_for_one`
    below the line. Above it, a rerun of one member inside an open round is blocked by the input key (the same push is
    the same message). It needs an attempt in the key. No v1 spelling here.
12. **open: does the monitor's down fire for each life or only when the name ends?** The Program glossary says a down
    message comes "when that pid ends", and a process awaiting restart (between lives) has an `exited` fact.
    [flow-types.md](flow-types.md) says `down` is "the process stopped on a defect and was not restarted". The flow must
    act on the `ended` fact, not on each life's down. Not decided in any file; it decides lesson 4.

---

## Per source area

### BPMN 2.0.2 (spec, read as raw text)

- **A plain AND split has no failure rule.** A Parallel Gateway synchronizes or splits. Failure comes from events. "If
  no catching Event is found for an error or escalation trigger, this trigger is unresolved" (section 10.5.1). That is
  the silent case we must not copy: our unrouted `broke` ends the flow loudly.
- **Error versus escalation.** "Note that an Error Event always interrupts the Activity to which it is attached, i.e.,
  there is not a non-interrupting version of this Event" (Table 10.90). An Escalation end event leaves "other active
  threads ... not affected" (Table 10.88). So BPMN lets the author pick "kill the siblings" or "let them run" by
  the kind of event, and the region is the Sub-Process.
- **Interrupting means cancel the whole region.** "The parent Activity is canceled after either the error handler
  completes or Sequence Flow from the boundary Event is followed" (section 10.5, Interrupting Event Handlers). While the
  handler runs the parent is `Failing` (section 13.5): a state between the failure and the end.
- **Transaction.** Three outcomes: success, Cancel (rolled back, with compensation), Hazard (interrupted "without
  compensation"). Only Cancel compensates. Compensation undoes finished work; active work "needs to be canceled"
  (section 13.5.5).
- **Multi-instance.** `cancelRemainingInstances` (default true) cancels the other instances when the completion
  condition holds. This is the knob our family gate's `stop open` copies.
- **Limit.** BPMN never says what a parallel join does when one branch ends in an Error and nothing catches it. I did
  not run an engine.

### Workflow patterns (read as raw HTML)

- **Cancel Task (WCP-19):** "cancellation is not guaranteed and it is possible that the task will continue executing
  to completion", a race between the cancel and the task. Guaranteed cancellation needs the task built for it.
- **Cancel Case (WCP-20):** the whole instance is removed and "recorded as having completed unsuccessfully". Our
  `stopped`.
- **Cancel Region (WCP-25):** disable a set of tasks, "withdrawn" if running. Used "for handling unexpected errors".
  Our region is the round's open work. **Cancel MI Activity (WCP-26):** instances that finished "are unaffected".
  **Cancelling Discriminator and Partial Join (WCP-29, WCP-32):** the join fires, then the rest are cancelled and the
  join resets. These are our `1 of` and `N of` with `stop open`.
- None of the pages says what a failure (not a success) in one branch does. They cover cancel as a deliberate act.

### Erlang/OTP (docs, read as raw text)

- **Strategies.** `one_for_one` (default), `one_for_all`, `rest_for_one` (the dead child and those started after it).
  `rest_for_one` is about start order. In `a & b` there is no order, so it only means something on a chain such as
  `a -> b -> c`, where routes are the dependency.
- **Intensity and period.** Default 1 restart in 5 seconds. Past it the supervisor ends its children and itself.
- **Child types.** `permanent`, `transient`, `temporary`. A temporary child "is never restarted (even when the
  supervisor's restart strategy is rest_for_one or one_for_all and a sibling's death causes the temporary process to be
  terminated)". A per-push check (CI for push 1) is such a child: a retry must not start it again for a dead round.
- **Ending order.** Children are terminated "in the reverse order" of start, each with its shutdown time, `shutdown`
  then `kill`. We already have the exit signal and shutdown time.
- **Links.** Two-way, `normal` exits are quiet. Monitors give one message and no death for the watcher.

### Trio, Python TaskGroup, Java structured concurrency (docs, raw text)

- **Trio:** a nursery cancels its tasks on the first unhandled exception, waits until all are done, and raises
  "grouped into a single BaseExceptionGroup or ExceptionGroup". Several failures are kept, not just the first. The way
  to keep siblings alive is to catch inside the child.
- **Python:** "The first time any of the tasks belonging to the group fails ... the remaining tasks in the group are
  cancelled", and all exceptions "are combined in an ExceptionGroup". `gather` "will not" cancel. (The page I read is
  the in-development one: `TaskGroup.cancel()` there says "Added in version 3.15".)
- **Java (JEP 505):** the default is "waits for all subtasks to succeed or any subtask to fail". `Joiner`s are the
  menu: `allSuccessfulOrThrow`, `anySuccessfulResultOrThrow`, `awaitAll`, `awaitAllSuccessfulOrThrow`, `allUntil`.
  `close` "always waits for threads executing subtasks to finish, even if the scope is cancelled", so a subtask that
  ignores the interrupt "may delay the closing of a scope indefinitely". That is the price of waiting.
- **What they share:** a parent that waits for children, so no child outlives the scope. Our flow does not wait for
  withdraw replies (open in [flow-gates.md](flow-gates.md)); the end-of-flow `shutdown` then `kill` is the only wait.

### Effect, Step Functions, GitHub Actions, Temporal

- **Effect 4.2.1.** `Effect.all` fails on the first failure, requests interruption of started effects and "waits for
  those fibers to finish, including their finalizers", and `mode: "result"` "run[s] every effect and collect[s] each
  success or failure". Interruption is a request: in an uninterruptible region the fiber "continues until it next
  enters an interruptible region".
- **Step Functions Parallel:** one failing branch fails the state and stops the rest, but Lambda work and activity
  workers keep going unless they heartbeat.
- **GitHub Actions:** `fail-fast` (default on) cancels "all jobs that are in progress or queued" when a job with
  `continue-on-error: false` fails. A job with `continue-on-error: true` does not affect the others.
- **Temporal (TS SDK doc comments):** four child cancellation types (`ABANDON`, `TRY_CANCEL`,
  `WAIT_CANCELLATION_REQUESTED`, `WAIT_CANCELLATION_COMPLETED`, the default). It shows that "do not wait", "wait for
  the request to land" and "wait for the child to finish" are three different promises.

### Sagas, Chorex, Choral

- **Saga page:** failed local transaction, then "the changes made by the completed steps are undone by compensating
  transactions"; the cost is "Lack of automatic rollback". Finished work is a different problem from running work.
- **Chorex:** one crash makes all actors unwind to the `rescue` block, after a new process takes the dead one's place
  from a checkpoint. The recovery messages "bypass the queue that inter-process messages must normally go through".
  That is `one_for_all` plus a barrier. Our hub is the monitor. Ours differs in that the steps know nothing of
  flows, so the hub sends a withdraw message in the normal way and does not rewind any step.
- **Choral section 4.1:** a try-catch must sit at one role because "all roles need to obtain information about which
  handler to execute". In our design the hub is that one place, so no step needs to learn it. The discussion says the
  authors prefer failures as return values.

---

## A trace that tries to break it

Real shapes: a review step that costs money per call, a CI step that costs minutes, a build step that may be told to
fix, a cap of 2 on fix, a restart policy, a flow restart, a late answer.

```
build --ticket 7 as b { pushed by push stop open -> review.check as r1 & ci.check as c }
all of (r1, c) as g { met -> done, unmet -> b.fix max 2 }          // today: two ends
```

(`all of (r1, c)` is [flow-choreography.md](flow-choreography.md)'s spelling. [flow-gates.md](flow-gates.md) writes the
case name too, `all of (r1.approved, c.green)`; this note does not need the difference.)

### Trace 0: today's two ends, the reviewer is out for the day

| Step | Event | Flow does | Cost so far |
| --- | --- | --- | --- |
| 1 | `b` answers `pushed` (p1) | opens round p1, asks `r1.check(p1)` and `c.check(p1)` | CI starts |
| 2 | `r1` ends: restart policy ran out, `down` | g counts a reserved answer as not approved, so `all of 2` cannot be met: **`unmet` at once**, notes: `{ r1: down }` | one review call wasted |
| 3 | `unmet -> b.fix` (use 1 of 2) | builder gets a fix message with no review notes | builder tokens |
| 4 | `b` answers `pushed` (p2), nothing changed | round p1 closes, `stop open` withdraws `c`'s p1 run, opens p2, asks `r1` (name ended: `noproc` at once) and `c` | CI start 2 |
| 5 | `r1` `down{noproc}` | `unmet` again, `b.fix` (use 2 of 2) | builder again |
| 6 | `b` answers `pushed` (p3) | same again, `unmet`, the cap is hit: `limit` | CI start 3 |

Result: three pushes, two fix rounds, three CI starts, and the flow ends in `limit`. The fault was a reviewer outage.
The two-end gate cannot say so. This is the break. (Hand trace; I did not run a flow.)

### The fix: three ends

```
build --ticket 7 as b { pushed by push stop open -> review.check as r1 & ci.check as c }
all of (r1, c) as g { met -> done, unmet -> b.fix max 2, broke -> stopped }
```

The gate counts four kinds of members, per round: A approved, D answered another declared case (a vote against), R
ended in a reserved answer (`down`, `error`, `timeout`, `gap`), P still waiting. N is the count needed.

| Test, in this order | End |
| --- | --- |
| A is at least N | `met` |
| A + P is at least N | wait |
| A + P + R is at least N (mending the crashed ones would meet it) | `broke` |
| otherwise (votes alone sink it) | `unmet` |

The run in scratch checked all states for gates up to 4 members: every state has exactly one outcome, and `met` and
`unmet` never change after they are decided. Only `broke` can later have been `unmet` (lesson 9).

### Trace 1: crash, restart, hub restart, late answer

| Step | Event | Flow does | Gate g, round p1 |
| --- | --- | --- | --- |
| 1 | `b` answers `pushed` (p1) | opens the round, asks `r1` and `c` | r1 P, c P |
| 2 | `r1` life 1 dies on a defect | hears a life end. Waits for the `owed` fact, which may land after the down message (corrected in cross-check, see flow-programlife.md P2). Not a failure. Trace line only | r1 P, c P |
| 3 | `r1` life 2 reads `check(p1)` again, same delivery id, dies again. The policy (placeholder: 1 restart) runs out, `ended` fact | the flow reads r1's outputs to their head first (nothing for p1), then hears `down` | r1 R, c P |
| 4 | same instant | A=0, P=1, R=1, N=2: waiting cannot meet it, mending r1 could: **`broke`**, payload `{ r1: down, c: open }`. Decision and route use saved in the flow's States | decided `broke` |
| 5 | `broke -> stopped` | flow ends `stopped`. It sends `shutdown` to `c`. `r1` has no live process | decided |
| 6 | the flow restarts here, before writing `stopped` | replays from its cursor. `down(r1)` is already folded, g already decided, the route is not used twice. `stopped` is written once | decided |
| 7 | +2 s: `c` answers `green` (p1) | flow is stopping and g is decided: not routed. Logged: `late: c green p1, g decided broke` | decided |
| 8 | +5 s: `c` has not exited | `kill` (the shutdown time) | |

End line (index D65 style): `stopped: g broke, r1 down (defect, restarts used 1). c's green arrived 2 s after the decision and was dropped.`

What it shows. The restart (step 2) is invisible, as it should be. The repeat (step 6) fires nothing twice. The late
answer (step 7) is correct to drop for `stopped`, but a good CI result was thrown away. With `broke -> person.ask` in
place of `stopped`, the person would decide with `c: open` in front of them and lose `c`'s answer. That is the weak
spot of "decide at once, withdraw nothing" (lesson 9, and the three ways in proposal 3).

### Trace 2: an awkward restart that changes the answer

| Step | Event | Flow does |
| --- | --- | --- |
| 1 | `r1` life 1 writes `approved` (p1) to its output stream, dies before the step is confirmed | flow hears `approved` for r1: g has r1 A |
| 2 | life 2 runs `check(p1)` again (a model, so the answer may differ) and says `changes` | what the gate does here depends on the output id. Output entries are keyed `end:<delivery id>` ([flow-ledgercursor.md](flow-ledgercursor.md)), so the rerun is the same id. Whether a same-id, other-body output is refused I did not read |

If the second answer is accepted, "newest per step" flips r1 from approved to changes. If it is refused, the first wins
and the later answer is a defect of r1. Open, and it needs a test on the real Ledger. A step that answers for a round,
then answers again with another case, is not a failure of the gate to handle; it is a rule to write down.

### Trace 3: `down` after the step already answered

| Step | Event | Flow does |
| --- | --- | --- |
| 1 | p1 round open. `r1` answers `approved`, then exits `normal` (a one-shot program) or dies on cleanup | g: r1 A |
| 2 | `down` for r1 arrives | **retracts nothing.** `down` only decides the steps with open work in this round. r1 has none |
| 3 | `c` answers `red` (p1) | A=1, D=1: `unmet`, `b.fix` (use 1) |
| 4 | `b` answers `pushed` (p2) | asks r1: the name ended, `noproc` at once: g: r1 R, `broke -> stopped` |

The failure shows up one round late. The trace line for step 4 should say "r1 has been down since round p1" so the
person does not blame p2. This is the repeat in the new round, and it is where a two-end gate would loop.

---

## Proposals for our language

Every spelling is a placeholder. "Agrees" and "conflicts" name the earlier file.

**P1. A step's failure is one answer of that step.** `down`, `error`, `timeout`, `gap` reach the gate as the step's
answer. `down` is acted on only when the name ended (restart policy ran out), after its stream is read to the head. A
life dying with a restart owed is a trace line, not an answer. *Agrees with* [flow-gates.md](flow-gates.md) (monitor,
not link), [flow-types.md](flow-types.md) (reserved answers), [flow-delivery.md](flow-delivery.md) (read to head before
acting on `down`, `gap`). Needs the answer to lesson 12.

**P2. A third gate end, `broke`.** The table above. Its payload keeps the same shape as `unmet`'s: every answer that
arrived, keyed by step, plus the failed steps' reserved answers and the pending ones as `open`. A family gate names
the instance (`r[bob]`). `broke` is a reserved gate answer like `down`: unrouted, it ends the flow `stopped` and names
the step, and it needs no route on page 1. *Conflicts with* [flow-gates.md](flow-gates.md), which counts a reserved
answer toward `unmet` and names the instance there ("r[bob] went down (defect)"). The change is a split of that case.
*Extends* [flow-choreography.md](flow-choreography.md)'s "gate waits on a member that cannot answer".

**P3. Siblings, three ways, ranked for v1.**

| Way | What happens | For | Against | Sure |
| --- | --- | --- | --- | --- |
| a. Decide at once, withdraw only with `stop open` | siblings run on, their answers are late | cheapest to build, already the lean in [flow-gates.md](flow-gates.md) | trace 1 step 7: a good answer is thrown away | 60% |
| b. Decide at once, withdraw whenever the program can | saves money, closes the bystander gap | the field's default | withdraw is cooperative and half the steps will not declare it, so a quiet no-op | 40% |
| c. Wait for every member, then decide | the end depends only on the final answers (lesson 9), the person sees the whole picture | removes order dependence | a doomed round runs to the end; the wait is bounded only by member deadlines | 35% |

Take (a) in v1, add the hint, and let the first trial decide whether `wait` (placeholder, the knob for (c)) is
needed. The end rules stay: a closed round or a ended flow ends open work with no syntax. *Agrees with*
[flow-gates.md](flow-gates.md) (`stop open` opt-in, flow end ends children) and
[flow-choreography.md](flow-choreography.md) (bystander hint). *Conflicts with* nothing; it narrows the open item in
[flow-gates.md](flow-gates.md) "whether `unmet` fires fast or waits" by showing the order flip.

**P4. A `down` never retracts a round answer.** A step's reserved answer applies to its open work in the round only.
A step that answered and then ended leaves its answer standing, and fails the next round it is asked into.

**P5. In a race, a failure never wins.** `1 of (...)` and `first of (...)` ignore reserved answers as winners and end
`broke` only when every racer failed. *Conflicts mildly with* [flow-ledgercursor.md](flow-ledgercursor.md) D53 ("first
of is the first answer heard"): read "answer" as "case the step declared". *Agrees with* lesson 7.

**P6. A late answer says why it is late.** Two reasons, one text each: `round closed by <key>` (the old rule) and `gate
decided <end>` (new). Both are dropped and logged, never an error. *Extends* [flow-gates.md](flow-gates.md).

**P7. Checker.** Codes are placeholders.

- `flow/gate-broke-unrouted` (tier 3 hint). Shows what will happen:

```
hint flow/gate-broke-unrouted: g can end broke, and nothing routes it
  all of (r1, c) as g { met -> done, unmet -> b.fix max 2 }
                      ^ if review.check goes down (its restarts ran out), g ends broke. The flow ends stopped and ends ci.check's run.
hint (check before applying): say it on purpose with `broke -> stopped`, or route it to a person.
```

- `flow/broke-routed-like-unmet` (tier 1 warning): `broke` and `unmet` go to the same input. "A crash is not a review
  note: b.fix would run with nothing to fix, as in trace 0." About 15 lines. It stops the author from rebuilding the
  conflation by hand.
- `flow/route-beside-gate` (existing, tier 1 error) must also fire on a member's reserved answer: `r1.down -> ...` next
  to a gate that counts r1 is the multi-merge again.
- `flow/bystander-keeps-working` ([flow-choreography.md](flow-choreography.md), tier 3) names the failure case: "after
  `broke`, ci keeps running push 1. Add `stop open`, or route `broke` to `stopped`." It stays quiet when `broke` goes to
  `stopped`, since the flow end ends every step.
- Tier 2 gets one move more: any member may answer one reserved answer, at most once per path. Each member then has its
  declared cases plus four reserved ones to try. The bound of one per path is my own cut to keep the search small, with
  no source behind it ([flow-patterns.md](flow-patterns.md) proposal 5 has the budget). The counterexample prints like
  trace 1: numbered, who answered what. The message must say "if r1 is down", since a restart policy may make that rare
  ([flow-patterns.md](flow-patterns.md) proposal 6, the honest direction).
- Both ends of the order flip (lesson 9) show up in tier 2, so both `broke` and `unmet` routes must exist. Without
  this, one is only found at run time.

**P8. Page 1 sheet: one sentence.** "A gate ends `met`, `unmet` or `broke`. `broke` means a step failed. If you do not
route it, the flow stops and says which step." That is the cost to the 15 minute bar. It must be tried with the
first-contact trial ([flow-usability.md](flow-usability.md)).

**P9. No automatic undo.** Finished work that must be undone is a routed undo step. *Agrees with*
[flow-gates.md](flow-gates.md) (no reverse-order sagas in v1) and with BPMN's rule that only finished work is
compensated.

**Order of work.** Gate decision function and its table test first (60 lines, a 4 member exhaustive test like the one
here). Then the runner reading `ended` versus `owed` (about 40). Then the tier 1 lints (about 90). Then tier 2 (about
50). Page 1 sheet and README last. About 400 lines with tests, 14 to 20 agent hours.

---

## What this cannot tell us

- **How often a real flow hits `broke`.** No source measures it. The first 20 real flows in
  [flow-patterns.md](flow-patterns.md)'s plan can.
- **Whether a person or agent learns the third end.** The 15 minute bar is untested; the sentence in P8 is a guess.
- **Whether deciding at once or waiting is better.** It depends on what a doomed round costs and what a person does with
  `broke`. The scratch run shows the order flip but not its frequency.
- **Whether the restart rerun can flip a vote** (trace 2), and whether the monitor's `down` fires per life or per name
  (lesson 12). Both need the real Program and Ledger.
- **Whether Program's Tool can stop a model call in flight.** Carried from [flow-gates.md](flow-gates.md); it decides
  how much a withdraw saves.
- **The one-failure-per-path bound in tier 2.** My choice, unchecked.
- **Retry of one member** (lesson 11): no spelling, no source that settles it for long-lived steps.
- **Absence is not proof.** I found no engine that has a third gate end named for failure; I read about twenty
  systems across this and the earlier files, not all.

## Sources not read, or read only in part

- **Read as raw text, so quotes are exact:** BPMN 2.0.2 (PDF to text; I read the transaction, event, compensation and
  handling passages, not the whole spec), the workflow patterns pages WCP-19, 20, 25, 26, 27, 29 and 32 (HTML over
  HTTP), the Erlang supervisor, supervisor principles and processes pages, Trio's core reference (nurseries, cancel
  scopes, shielding), the Python asyncio task page (in-development version), JEP 505, Effect 4.2.1's `src/Effect.ts`
  (`all`, `raceAll`), the Step Functions Parallel page, GitHub's docs source for job variations, the Temporal TypeScript
  SDK's `interfaces.ts`, the saga page, and the Chorex and Choral papers (the passages on restarts, rescue, exceptions
  and error handling; not their evaluations).
- **Read through a summarizing fetch:** one Temporal page (child workflows). It named only `ABANDON` and said nothing
  about siblings, so I used the SDK's own comments instead. Nothing else here came through a summarizer.
- **Not read:** Akka and Pekko supervision, Kubernetes Jobs and their failure policy, Airflow trigger rules, Argo's
  `failFast` and retry strategy, GitHub's "re-run failed jobs", the workflow exception patterns paper, the BPMN event
  based gateway text for this question, session types with exceptions (the works Choral cites), Chorex's evaluation,
  Temporal's parent close policy page, and Python's stable (non-development) asyncio page.
- **Not run:** no engine and no flow. Only the 40 line enumeration of gate states (not kept), and a hand trace.
