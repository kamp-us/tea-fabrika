# Report: contender "workflow"

Effect 4.2.2, `ClusterWorkflowEngine` over `SingleRunner` and `@effect/sql-sqlite-node`, one Node process, one file.
The upstream clone worked (`/tmp/effect-upstream`). Every claim below names its test or its source line. A claim with
neither is marked **guess**.

## The answer

**One workflow per input over durable state rows works. One workflow per process that loops over signals does not.**

The thesis "a step is an Activity" holds better than I expected: upstream already ships the atomic step. The thesis "a
program is a durable workflow" holds only in the weak form: a program is a *family* of short workflows, one per input,
and its state is not in the workflow at all. It is in rows that Kalfa owns. So the workflow engine gives delivery,
dedupe, the stored step result, host-call memo and timers, and it does **not** give the thing Kalfa's programs are
made of, which is durable named state.

## How upstream finds an activity again on replay (the question that decides whether this model is allowed)

**By name and attempt number, inside one execution. Not by position.**

- `cluster/ClusterWorkflowEngine.ts:1238`: `activityPrimaryKey = (activity, attempt) => \`${activity}/${attempt}\``.
  That key, with the execution id as the entity id, finds the stored reply (used at line 892).
- `workflow/Activity.ts`, `idempotencyKey`: `hash(executionId + "-" + name)`, the same idea, for the author's use.
- An execution is found by `hash(workflow tag + idempotencyKey(payload))`. Not by when it was started.

So reordering two steps, or putting one in a branch, changes nothing (test `T8 identity is the name`). The model is
allowed by hard rule 1.

It still has **one silent rule**, close to rule 2: two activities with the same name in one execution are one
activity. `step("tell")` three times in a loop runs once and hands the first result back three times, with no error
(test `T8 a step's identity is its name inside one execution`). The author must put the loop key in the name. The
compiler cannot see it (`test/types.ts`, `notCaught`). This is not "call these in the same order", but it is a rule a
newcomer learns by losing data.

## The table

| | Verdict | Test (file `test/…`) | What it shows |
| --- | --- | --- | --- |
| T1 | **holds**, after a kernel fix | `questions`: `T1 a step writes two states…`, `T1 the same with a defect` | Nothing is visible. Without the kernel's savepoint it **breaks**: see finding 2. |
| T2 | **holds** | `crash`: `T2 crash at every storage call of save`, `T2 crash around the delivery of an event` | Real kills at storage calls 1 to 4 and before and after delivery. After restart with nothing sent again: state equals the no-crash run, the input is not lost, the receiver hears the event once. |
| T3 | **holds** | `questions`: three `T3 …` tests | A step is uninterruptible and commits whole. Interrupting the sender does not stop the input. `Workflow.interrupt` during a host call ends the run as interrupted and says nothing. |
| T4 | **holds** | `questions`: `T4 100 saves at once…`, `T4 a fiber outside any step…` | 100 ids, two processes apart. A background write waits for the open step and is not swallowed by its rollback. All of this is SQLite's one connection, not the model. |
| T5 | **holds, at least once** | `crash`: two `T5 …` tests | Death during or right after the host call: the host is asked again. Once the answer is stored it is never asked again and only that answer is used. |
| T6 | **holds** | `questions`: `T6 the same message twice…` | Runs once, same events back. A second, different body under the same id is ignored without a word. |
| T7a | **holds** | `evolution`: `T7a` | An optional field. Plain `Schema`. |
| T7b | **breaks** | `evolution`: `T7b` | A renamed state starts empty and nothing says so. One SQL `UPDATE` fixes it. The model has no rename. |
| T7c | **holds** | `evolution`: `T7c` | A union schema reads both shapes. Plain `Schema`. |
| T7d | **holds, with a leak** | `evolution`: `T7d` | The row stays as an orphan. Nothing lists or cleans it. |
| T7e | **breaks** | `evolution`: `T7e` | The step dies, state is untouched (good). But the failure is stored as that message's result for good: fixed code asked with the same id still gets the old failure. |
| T7f | **holds for finished inputs, breaks for one in flight** | `evolution`: two `T7f …` tests | No copy step: state is keyed by `(process, name)`, so new code reads the old rows. An input in flight is replayed by the new code. Same step name: stored result wins, the new body is not run. Renamed step: it runs a second time (count 1002, not 1001). Upstream has no versioning or patch API in `effect/workflow` (searched the source). |
| T8 | **holds, two breaks** | `questions`: two `T8 …` tests | Twice, reordered, branch, per key in a loop: hold. Two libraries with one state name share a row: **breaks**. Same step name twice in one execution: runs once: **breaks**. |
| T9 | **holds** | `questions`: `T9 undo takes back…`; `crash`: `T9 undo after a restart…` | Two states of two libraries, redo, undo twice, undo after a restart, a kill at each of undo's 3 storage calls. Events of the undone step stay said: they are history. |
| T10 | **holds, one hole** | `test/types.ts`, messages in `test/types-errors.txt` | Missing `Host`, a write in a `view`, an unhandled typed error, a wrong input name or shape do not compile. Two steps with one name compile. |
| T11 | **holds for host calls, breaks for steps** | `questions`: two `T11 …` tests | A 1 s host call holds nobody, not even the same process. A 600 ms step holds every process for 600 ms (one SQL transaction, one writer). |
| T12 | **holds** | `time`: `T12 the tick chain survives a death…` | Death inside a 2 s durable sleep. The next life sends nothing, the stored clock fires, the next tick scans. No change told twice, none lost, and starting the chain again under the same id starts nothing. |

Connections (`test/connections.test.ts`): written as `connect({ program, process, event }, { program, process, input })`,
one `Layer` each. The sender's workflow body delivers, right after the step commits, by executing the receiver's
workflow with an id made from the step id and the event's index. **Receiver down breaks in part**: the message is
kept in the file and delivered exactly once when the receiver's program is loaded again, and unrelated inputs go on,
but the sender's own input never finishes while the receiver is missing (test `receiver down…`,
`probes/02-receiver-down.ts`). Cause: inside a workflow the engine retries a send it cannot place
(`ClusterWorkflowEngine.ts:834`, `parent ? retryPersistence : Effect.orDie`).

## The two saved-state laws

1. **A stop at any step is the same run as no stop: holds.** `T2 crash at every storage call` compares the whole state
   after a kill and restart with the state of a run that was never killed. Equal at every kill point.
2. **A replay never repeats outside work: holds once the answer is stored, not before.** The `T5` tests show the
   window: host answered, process died before the answer reached the file, host asked again. For a file listing that
   is safe. For an agent or a person it is not, and the upstream tool for that is `DurableDeferred` (the answer is
   written once under a token by whoever answers). **Guess**: I did not build that path.

## Findings, in order of weight

1. **Upstream has the one-transaction step.** An Activity annotated `ClusterSchema.WithTransaction` runs inside the
   message store's SQL transaction and its reply commits with it (`ClusterWorkflowEngine.ts:681-727` and the
   `Dynamic` annotation at `1101-1106`). State rows written through the same `SqlClient` join that transaction. No
   ledger, no outbox, no idempotency table. Shown by `T2`.
2. **That transaction is crash-atomic, not failure-atomic.** A failed Activity has a stored result too, so the
   handler "succeeds" and the writes of the failed step commit. My first T1 run showed `{a: 1, b: 2}` after a step
   that failed. The kernel wraps the step in a nested `sql.withTransaction` (a savepoint). Three lines, and the
   reason the kernel imports `SqlClient` at all.
3. **The loop shape breaks three ways** (`test/loop.test.ts`, no kernel, only `effect/workflow`):
   - *History growth.* Every signal resumes the workflow from the top. 30 inputs took 32 starts of the body and 496
     loop turns. N inputs cost N²/2.
   - *Reaching it.* A signal is a `DurableDeferred`, found by name. The only name that differs per input is a counter,
     so the sender must know how many inputs came before. A second sender using a taken slot is dropped without a
     word. `DurableQueue` is the other way round (a workflow hands work to a worker), not a mailbox.
   - *Code change.* State is a local rebuilt by replay, so new code rewrites the past: notes saved as ids 1 and 2
     come back as 100 and 101 after a restart with changed code.
4. **Where state lives.** In `kalfa_state(process, name, value)`, JSON text encoded by the state's `Schema`. Not in
   the workflow. A library sees and changes state only through the `Store` service (`get`, `set`, `remove` by process
   and name). Undo is a `Layer` that wraps `Store`: it sees every write of every library, records before and after
   text under the current `Step.id`, and keeps its journal in the same store, so the journal commits with the step.
   It needs nothing private. The sequence is left out of undo by the *program* (`skip: name === noteIds.name`),
   because an id that was handed out must not be handed out again. T9's in-process test does not skip it, to show
   undo across two libraries, and it shows the id 1 handed out twice.
5. **Events are the step's stored result.** That is why they are atomic with the writes (T1) and why delivery after
   a crash is a replay of the workflow body that reads them back and sends again under the same ids (T2). Nothing is
   "unsaid" on undo.
6. **No order between inputs of one process.** Each input is its own execution. Two inputs to one process run at the
   same time and commit in whatever order SQLite lets them. The model has no mailbox. `T11` shows the good side. The
   bad side (an input with two steps can be interleaved by another input) is **not tested**.

## Owned lines and owned concepts

- **Owned lines: 223** (`kernel.ts`, without comments and blank lines). Of these about 60 are types.
  Libraries: Sequence 6, Undo 58. Programs: Notes 41, Notes with undo 21, Watch 50, Brief 35.
- **Owned concepts a program author must learn: 9.** `program`, `state`, `step`, `view`, `connect`, `engine`, and on a
  program `send` / `post`, `say`, `toLayer`. (`heard` is a test helper.)
- **Owned concepts a library author must learn on top: 4.** `Store`, `Process`, `Step`, `Writing`.
- **Owned rules, which cost more than names:** a message needs an id; a step name must be unique inside one handler
  run; code outside steps runs again on every resume, so it must not do anything that matters; a step must be short.
- **Upstream concepts the author must also learn**, because they show through: `Activity` (host calls), `DurableClock`,
  `Layer`, `Schema`, and what "replay" means.

## Upstream modules it leans on

| Module | Used for | Stability |
| --- | --- | --- |
| `effect/workflow` `Workflow`, `Activity`, `DurableClock`, `WorkflowEngine` | everything durable | every export is marked `@stability unstable` |
| `effect/cluster` `ClusterWorkflowEngine`, `SingleRunner`, `ClusterSchema.WithTransaction` | the only engine that survives a death | `@stability unstable`. The engine is 1323 lines and sits on Sharding. |
| `effect/sql` `SqlClient`, `@effect/sql-sqlite-node` | state rows, the savepoint | `@stability unstable` marks in `SqlClient.ts` |
| `Schema`, `Layer`, `Context`, `Effect` | the rest | core |

Engines found: `WorkflowEngine.layerMemory` (plain Maps, `WorkflowEngine.ts:742`, nothing survives a death) and
`ClusterWorkflowEngine.layer` over a `MessageStorage`. With `SingleRunner.layer({ runnerStorage: "memory" })` and a
SQL client it runs in one process with no network. There is no stand-alone SQLite workflow engine.
**Guess**: the memory engine ignores `WithTransaction`, so the kernel's step would not be atomic there. Not run.

Also upstream and not used: `ClusterCron` (a second way to do "every so often"), `MessageRetention` (cleaning old
messages), `Workflow.withCompensation` (sagas), `DurableDeferred` (waiting for a person).

## What an Effect author would find surprising or unidiomatic

- `Process`, `Step` and `Writing` are read from the ambient context. Undo's wrapper uses `Effect.serviceOption(Step)`
  to learn which step a write belongs to, because `Store.set` has no requirement channel for it.
- `Writing` is a marker service that carries no behavior. It exists only to make a type error.
- Handler code between steps looks like ordinary Effect code and is not: it reruns on resume.
- The engine logs `No healthy runners available` every 3 s in a one-process setup, and tearing down a runtime with a
  workflow parked on `Effect.never` took about 15 s (`probes/01-death.ts`). Tests that need a death use a child
  process instead.
- A failure is a value that gets stored. `Effect.die` in a step is "the answer to this message, forever" (T7e).
- `step(name, effect, { success, error })`: results and errors need schemas because they are stored. An Effect
  author expects errors to flow through, not to be registered.

## The strongest argument against this model, as its critic would put it

"You did not hand the programming model to Effect. You handed *delivery* to a 1300-line unstable cluster engine built
for many machines, and then wrote your own state store next to it, in the same file, tied to it by one annotation
and one savepoint that you found by a failing test. Every guarantee you report is the product of two systems you do
not control agreeing on one SQLite transaction. The engine keeps two messages and two replies per input forever
(`probes/03-history-size.ts`: 200 saves, 400 + 400 rows, 410 KB, 7.4 ms per input) in tables whose format is
upstream's private business. Your author must learn replay: unique step names, no work between steps, a failure that
sticks to a message id, a renamed step that runs twice. Those are exactly the hook-style rules the benchmark forbids,
moved from 'order' to 'name'. And the one thing workflows are famous for, a long-lived process as one piece of code,
is the thing you showed does not work. What is left is a transactional message handler with a key-value store. An
`Entity` with `WithTransaction`, or 100 lines over `SqlClient`, gives the same step with less machinery, and only
Watch's timer and host-call memo would be missed."

My own reading: the critic is right about Notes and Brief and wrong about Watch. T5 and T12 came for free and would
be the hard part of any hand-made kernel.

## What this cannot tell us

- Anything about more than one runner, or about Postgres. SQLite's single connection is doing the work in T4 and T11.
- Whether the engine's storage format survives an Effect upgrade with executions in flight.
- Cost at size: I measured 200 inputs, not 200,000, and never ran `MessageRetention`.
- Whether two-step inputs interleave badly in practice (finding 6).
- Whether `DurableDeferred` gives law 2 for an agent's or a person's answer.
- Whether the kernel's step is atomic on any engine but this one.
- Connections here are a fixed `Layer`. "A person connects" at run time would make them durable state, not built.
- Watch reads one folder per tick input. A state per watched path is shown only in `T8`, not in Watch itself.
