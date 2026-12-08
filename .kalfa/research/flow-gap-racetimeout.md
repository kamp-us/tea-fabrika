---
summary: When an answer reached the record before a deadline but the timeout is heard first after downtime, which should win, and how Temporal, Restate, Azure Durable Functions, AWS Step Functions, Cloudflare Workflows and Erlang order a timer and a message that are both ready; recommends keeping Program's timers-first law and draining by the Ledger's arrival time inside the flow (timers P4).
---

# A late-heard timeout against an answer that came in time

Read on 2026-12-08. I downloaded each page or source file with curl and turned it into text myself. I used no
summarizing fetch. One call went to Temporal's own docs search endpoint, only to find the right page; I then read the
page itself. Nothing ran: no engine, no test. Every claim about our code is from reading the checkout at `0a441d288`.
Every spelling of ours is a placeholder. Earlier files are named by file name. Serves q05 and q10.

## The answer first

**Keep Program's timers-first law as it is. In the flow, before you record a timeout, hear the step's answers that
arrived by `due`, and let an answer that ties with `due` win. Compare the Ledger's own arrival time to `due`, not the
writer's clock.** This is timers P4, and the other engines back its result, though none uses its method.

1. **No engine puts a ready timer ahead of a ready message by rule.** Each engine decides by the order of its own record.
   And in each engine the timer's firing is itself recorded at `due` by a part that stays alive during the outage (the
   server). So when a worker comes back late, the record already says "answer, then timeout". Temporal's server writes the
   signal when it accepts it and `TimerFired` at the due time (by its docs); Azure's and Restate's servers are described
   the same way, and I did not read their servers. The late-heard timeout cannot jump the line, because it never waited
   in line.
2. **Program's timeout is different.** It is made inside the process, so it has no place in any record until the process
   hears it. At boot, and after every step, Program fires all due timers before it takes the next waiting message. So the
   timeout takes the place of "now", not the place of `due`. That is the source of the 11:59 yes losing to the 12:31
   timeout. It also happens with no outage: a process still busy past `due` fires the timer before the next queued answer.
3. **Why not "record order only".** If the hub wrote the timeout when it heard it (12:31), then an answer that came in at
   12:15, after the deadline, would be older in the record and win. A restart would stretch every deadline. That breaks
   "a restart never extends a deadline" (flow-budgets.md P10 law 3). Record order alone is right only if something alive
   writes the timeout at `due`, as Temporal's server does. Our host can be a laptop that is off. So we rebuild that
   order after the fact, with the stamp.
4. **The stamp already exists, and it is not called a stamp.** An entry as read has `arrivedAt`, "the Ledger's own
   clock" ([Entry.ts](https://github.com/kamp-us/tea-fabrika/blob/0a441d288/kalfa/ledger/src/Entry.ts#L58-L68)). In the
   Ledger glossary a "Stamp" is a slot another context fills, not a time
   ([GLOSSARY.md](https://github.com/kamp-us/tea-fabrika/blob/0a441d288/kalfa/ledger/GLOSSARY.md#L38-L40)). Earlier files
   say "the Ledger stamps the entry"; they mean `arrivedAt`. `sentAt` is the writer's clock, and must not decide this.
5. **Who is told, in the engines.** Nobody, mostly. Temporal and Azure keep a late event in the record and run the
   handler or buffer it; AWS and Cloudflare tell the sender with an error. Ours should keep the late answer in the record
   and tell the sender in the trace line.

**How sure.** Moderate on the rule "drain by arrival time, tie to the answer". Several A to C sources (source I read in
Temporal, Restate and Azure) agree that record order decides and nothing ranks timers first. The load-bearing step, that
each server records the timer's firing at `due`, I checked only in docs (grade D), not in server source. 70% on P4 as
written (up from 65%). 60% on "tie goes to the answer". 85% that timers-first is wrong for a flow.

**Cost.** None beyond P4: about 70 lines plus a cut test, as flow-timers.md sized it. One new thing: a law that runs the
11:59 / 12:00 / 12:15 trace below.

## Evidence

| # | Claim | Source | Grade | Stance |
|---|---|---|---|---|
| 1 | A Temporal timer survives a down worker or service; the sleep resolves when both are back | [Timers (Python SDK)](https://docs.temporal.io/develop/python/timers) | D | steal |
| 2 | Every event has `event_time`, "the time the Temporal Service recorded the Event"; `TimerFired` and `WorkflowExecutionSignaled` are events in one history | [Events](https://docs.temporal.io/references/events) | D | steal |
| 3 | In one activation Core orders jobs: init, patches, seeds, signals and updates, all others (timer fires), local activities, queries; signal handlers run before the workflow's routines | [workflow_activation.proto lines 27 to 62](https://github.com/temporalio/sdk-core/blob/HEAD/crates/protos/protos/local/temporal/sdk/core/workflow_activation/workflow_activation.proto) | B | steal |
| 4 | Python SDK splits jobs into patches, then signals and updates, then everything else; a newer flag applies every job before any routine runs, so job order cannot hide state from the same task | [_workflow_instance.py, the activation loop](https://github.com/temporalio/sdk-python/blob/main/temporalio/worker/_workflow_instance.py) | B | steal |
| 5 | `wait_condition(fn, timeout)` is `asyncio.wait_for` on a condition future; a timeout raises `TimeoutError`, the signal's state change is kept either way | [_workflow_instance.py `workflow_wait_condition`](https://github.com/temporalio/sdk-python/blob/main/temporalio/worker/_workflow_instance.py) | B | steal |
| 6 | TypeScript `condition(fn, timeout)` races `sleep(timeout)` (false) against the condition (true) and cancels the loser | [workflow.ts lines 1378 to 1394](https://github.com/temporalio/sdk-typescript/blob/main/packages/workflow/src/workflow.ts) | B | steal |
| 7 | A Signal that arrives while the closing task runs is not dropped: the service rejects the completion as Unhandled Command, discards its commands and hands a new task that includes the Signal | [Handling messages, "Finishing handlers"](https://docs.temporal.io/handling-messages), [Workflow Task errors](https://docs.temporal.io/references/workflow-task-errors#unhandled-command), proto line 422 | D, B | steal |
| 8 | Check the signal queue in the same task that closes; do not wait on a Timer between the check and the return, or a signal that comes during the wait is delivered but not processed | [Handling messages](https://docs.temporal.io/handling-messages) | D | steal |
| 9 | You can only send a Signal to an execution that has not closed | [Message passing (Python)](https://docs.temporal.io/develop/python/message-passing) | D | steal |
| 10 | Restate combinators "log the order of completion", so replay is deterministic | [Concurrent tasks](https://docs.restate.dev/develop/ts/concurrent-tasks) | D | steal |
| 11 | Restate `orTimeout` builds a race of the promise and a durable sleep; the promise is attached first and a sleep that wins rejects with `TimeoutError` | [promises.ts lines 159 to 173](https://github.com/restatedev/sdk-typescript/blob/main/packages/libs/restate-sdk/src/promises.ts) | B | steal |
| 12 | The shared core reads ready notifications without removing them and queues new ones in arrival order; "the order in which the SDK observes completed subtrees is part of the user-visible semantics" | [async_results_state.rs lines 165 to 225](https://github.com/restatedev/sdk-shared-core/blob/main/src/vm/async_results_state.rs) | B | steal |
| 13 | Restate docs say how to combine an awakeable with a timer ("for long waits, combine the primitive with a durable timer") and say nothing about a tie or a late resolve | [Signals and external events](https://docs.restate.dev/develop/ts/external-events) | D | open |
| 14 | Azure `when_any` completes with "the first task to complete"; losers are not canceled | [durabletask-python task.py lines 915 to 944](https://github.com/microsoft/durabletask-python/blob/main/durabletask/task.py) | B | steal |
| 15 | Azure's worker handles new history events one at a time, in history order, and resumes the orchestrator after each; a `timerFired` or `eventRaised` that comes first completes the race | [durabletask-python worker.py, event loop and `process_event`](https://github.com/microsoft/durabletask-python/blob/main/durabletask/worker.py) | B | steal |
| 16 | Azure buffers an event for a name nobody waits on (and for a completed run), and discards one for an unknown instance | [worker.py `eventRaised`](https://github.com/microsoft/durabletask-python/blob/main/durabletask/worker.py), [External events](https://learn.microsoft.com/en-us/azure/azure-functions/durable/durable-functions-external-events) | B, D | open |
| 17 | The human pattern: "If the person responds before the timer fires, the orchestrator processes the response. If the timer fires first, ... the timeout"; no tie rule is written | [Human interaction](https://learn.microsoft.com/en-us/azure/azure-functions/durable/durable-functions-phone-verification) | D | open |
| 18 | The caveat: cancel the timer when the other branch wins; the run is not "Completed" until every outstanding timer is done or canceled; cancel does not stop the loser's work | [Timers](https://learn.microsoft.com/en-us/azure/azure-functions/durable/durable-functions-timers) | D | steal |
| 19 | Step Functions: a late `SendTaskSuccess` gets `TaskTimedOut`: "the task token has either expired or the task associated with the token has already been closed" | [SendTaskSuccess](https://docs.aws.amazon.com/step-functions/latest/apireference/API_SendTaskSuccess.html) | D | steal |
| 20 | A task that exceeds `TimeoutSeconds` fails with `States.Timeout`; a callback task that times out gets a new random token; a Catch field can route the error | [Task state](https://docs.aws.amazon.com/step-functions/latest/dg/state-task.html), [Callback with task token](https://docs.aws.amazon.com/step-functions/latest/dg/connect-to-resource.html) | D | steal |
| 21 | Cloudflare `waitForEvent` times out by throwing, and the instance fails unless the call is in a `try`; default timeout 24 hours | [Events and parameters](https://developers.cloudflare.com/workflows/build/events-and-parameters/) | D | steal |
| 22 | Cloudflare `sendEvent` throws if the instance is not running or has errored; an event sent early is buffered until a matching `waitForEvent` | [Workers API](https://developers.cloudflare.com/workflows/build/workers-api/), [Events and parameters](https://developers.cloudflare.com/workflows/build/events-and-parameters/) | D | steal |
| 23 | Erlang `receive ... after` runs the timeout body only "if no matching message has arrived within ExprT" | [Expressions, receive](https://www.erlang.org/doc/system/expressions.html) | D | steal |
| 24 | Program fires every due timer, earliest first, after each handled message, and before any new message at boot; `due` is `at <= now` | [process.ts lines 488 to 499, 543 to 560](https://github.com/kamp-us/tea-fabrika/blob/0a441d288/kalfa/program/src/internal/process.ts#L488-L560), [timers.ts line 124](https://github.com/kamp-us/tea-fabrika/blob/0a441d288/kalfa/program/src/internal/timers.ts#L124-L125) | B | avoid for a flow |
| 25 | Law T3 pins it: after downtime the timeout is "the first step of each later life, before its first new message", with a probe message waiting in the input | [timers.test-support.ts lines 454 to 496](https://github.com/kamp-us/tea-fabrika/blob/0a441d288/kalfa/program/src/laws/timers.test-support.ts#L454-L496) | B | steal (leave it alone) |
| 26 | The Ledger has its own clock per entry (`arrivedAt`); `sentAt` is the writer's clock and the Ledger reads none of such slots | [Entry.ts](https://github.com/kamp-us/tea-fabrika/blob/0a441d288/kalfa/ledger/src/Entry.ts#L58-L68), [GLOSSARY.md lines 207 to 215](https://github.com/kamp-us/tea-fabrika/blob/0a441d288/kalfa/ledger/GLOSSARY.md#L207-L215) | B | steal |

## What each engine does

The question each time: is there a written tie-break, is the late answer kept, who is told.

### Temporal

- **Tie-break.** Two layers. The history is one ordered list, and the service writes the signal when it accepts it and
  `TimerFired` when the timer comes due (rows 1, 2). A worker that was down gets both in one task, signal first if the
  signal was first. Then Core reorders inside the task so that "signal and update handlers should be invoked before
  workflow routines are iterated", and timer fires sit under "all others" (row 3). So a signal and a timer in the same
  task: the signal is applied first. That is a written rule, with its reason: replay must see the same order as the first
  run.
- **What I could not settle.** Which branch wins `condition(fn, timeout)` when both are ready in the same task. The TypeScript
  worker applies each job and then checks conditions, in the order Core gave
  ([worker-interface.ts lines 179 to 188](https://github.com/temporalio/sdk-typescript/blob/main/packages/workflow/src/worker-interface.ts)).
  Whether a signal handler's change is visible at that check depends on when the handler body runs, and I did not run it.
  Python's single-batch flag says its aim: apply all jobs, then drive routines (row 4). So the intent is "the signal's
  state is seen", but I have not seen the tie run in either SDK. The Go and Java forms I did not read.
- **Late answer kept?** Yes. A signal after the timeout still becomes a history event and its handler runs; the workflow
  has already chosen its branch. After the workflow closes, the sender cannot send at all (row 9).
- **Who is told.** The sender is told only that the service accepted it. The workflow's author sees it in the handler and
  the history. The closing race is the sharp one: a signal that arrives while the closing task runs makes the service
  reject that completion and run the signal first (row 7). That is "drain before you close" from flow-delivery.md lesson
  11, and the docs add a warning that fits us: do not wait on a Timer between the drain check and the return (row 8).
- **Takeaway.** Order comes from one server clock that stamps both events. That is the thing we lack when the hub is
  off, and the thing P4 rebuilds.

### Restate

- **Tie-break.** Notifications reach the SDK in the order the server sends them (I did not read the server). The shared
  core handles them as a queue in that order, and resolves a race at the first notification that completes any leaf (row 12). When two are already
  ready, its own comment says the SDK decides, "and the order ... is part of the user-visible semantics". In the
  TypeScript SDK, `orTimeout` puts the awaited promise first and the sleep second, and tries children in that order, so
  the awakeable wins a tie (row 11). That is code, not a promise in the docs.
- **Late answer kept?** The docs are silent. The awakeable is one-shot and lives on its own, so I expect a late resolve
  to be accepted and ignored by the race, but I did not read the server (row 13).
- **Who is told.** Not documented for the sender.
- **Takeaway.** A tie goes to the message by code order. Cheap to copy as our rule, and written down there only in the
  source.

### Azure Durable Functions

- **Tie-break.** None written for timer against event (row 17). The code settles it: the worker takes history events one
  at a time and resumes the orchestrator after each, and `when_any` returns the first to complete (rows 14, 15). So
  history order decides, and a tie cannot happen inside one orchestrator. The order in which the backend wrote a
  timer-fired message and a raised event after an outage I did not read.
- **The documented caveat.** Cancel the loser timer, or the run stays open until the timer would have fired; and
  cancel does not stop the loser's work (row 18). For us: when an answer wins, the hub closes the wait, so a later
  timeout is a no-op, never a second decision.
- **Late answer kept?** Buffered if nobody waits for that name, dropped if the instance is unknown (row 16). The source
  comment says why: "completed executions leave abandoned waits behind", so trailing events are buffered, so
  continue-as-new can carry them over.
- **Who is told.** Nobody. A log line says "has been buffered".

### AWS Step Functions

- **Tie-break.** Not written. The service is one writer; whichever call it handles first decides.
- **Late answer.** Rejected. `SendTaskSuccess` after the timeout gets `TaskTimedOut` (row 19). The state machine had
  already failed with `States.Timeout`, or taken a Catch route, and a callback task that times out gets a new token, so
  an old token cannot answer a new try (row 20).
- **Who is told.** The sender, by an error at call time. The execution history shows the timeout.
- **Takeaway.** The token is a round key, which matches flow-gates.md: an answer for a closed round is late. It also shows
  the flip side: this engine tells the sender at once, which a person typing into fabsh would want.

### Cloudflare Workflows

- **Tie-break.** None written. Closed source; docs only.
- **Timeout.** `waitForEvent` throws on timeout and fails the instance unless caught (row 21).
- **Late answer.** `sendEvent` throws if the instance is not running or errored. If the author caught the timeout and
  went on, the instance runs, and an event for a name nobody awaits is buffered (row 22).
- **Who is told.** The sender, by a thrown error, when the instance ended. Otherwise nobody.

### Erlang (a language reference, for contrast)

- `receive ... after` runs the timeout body only when no matching message has arrived (row 23). The mailbox is read
  first. It has no outage case, since a process does not sleep through its own timer. It does show the oldest
  convention: a message that is already there beats the clock.

### Program and its laws

- Timers first, at boot and after every step (row 24), and law T3 pins it with a probe waiting in the input (row 25).
  The law tests the order of a timer and an unrelated message, not a timer and the answer it waits for. So P4 can sit in
  the flow's handler and leave T3 green. Changing Program itself would break a pinned law and would be wrong for a plain
  process, where a timeout is simply a message.
- The timer's `due` is the app's `Clock` at the start plus the length. The Ledger entry's `arrivedAt` is the Ledger's
  clock. On one runtime these may be the same clock. I did not check that they are.

## A trace that can break the idea

A flow waits on a review for 30 minutes, `due` 12:00:00. The host is off from 11:58 to 12:31. The step wrote these
answers to its stream. `arrivedAt` is the Ledger's clock.

| Entry | `arrivedAt` | Meaning |
|---|---|---|
| a1 `changes` | 11:59:30 | came in time |
| a2 `approved` | 12:00:00 | ties with `due` |
| a3 `red` | 12:15:00 | after `due` |

| Rule | What the hub does at 12:31 | Result |
|---|---|---|
| Timers first (today) | records `timeout`, then a1, a2, a3 are late | the person's yes at 11:59 is lost |
| Record order only (timeout written when heard) | a1, a2, a3 all heard, then timeout | a3 beats a deadline it missed; a restart stretches the deadline |
| Drain by `arrivedAt <= due` | hears a1 and a2 (`changes`, then `approved`), closes the wait; timeout and a3 are late | what Temporal's history would have said |

The awkward parts, checked:

- **A repeat.** a1 routes `changes -> b.fix`, which arms a new wait with a new `due`. The old wait is closed, so a2 for the
  old round is late by the round rule. Then the drain stops at a1 and a2 and a3 are late. That is the gates rule, not the
  clock, deciding. So: drain only up to the first answer that closes the wait.
- **A restart in the middle of the drain.** The drain's read must be a recorded use (flow-timers.md P4), or a rerun may
  hear a different set. After a1 is heard and the hub is cut, the rerun hears a1 once (delivery id) and goes on.
- **No second decision.** After the wait closes, the timer's message may still arrive. It is `late`, recorded, and does
  nothing, like Azure's caveat.
- **Skew.** If `due` came from the hub's clock and `arrivedAt` from the Ledger's, an answer within the skew of `due` can
  land on either side. That edge is arbitrary in any engine; what P4 removes is losing an answer by a full outage.
- **A yes still in the step's inbox.** P4 only sees answers the step already wrote to its output stream. A yes the step
  has not yet turned into an answer at `due` is not covered. In Temporal "accepted by the server" is one point for both
  events, so the gap does not exist there. For us it is the step's own deadline, not the hub's: open.

## What this means for our language

All spellings here are placeholders.

1. **The rule, in the checker's and the runner's words.** A timeout belongs at its `due` in the record. The flow hears
   every answer of that step that arrived at or before `due`, in record order, then the timeout if the wait is still open.
   Placeholder trace line: `timeout dropped: a2 approved arrived 12:00:00, due 12:00:00` and
   `late: a3 red arrived 12:15:00, wait w closed by a2`.
2. **Ties go to the answer.** `arrivedAt <= due`. This matches Restate's code order and Temporal's signals-before-timers
   order. It also reads fairly to a person: you clicked in time.
3. **Mint `due` from the Ledger's clock when you can.** If the flow's `armed` entry has an `arrivedAt`, then
   `due = arrivedAt + length` puts both sides of the compare on one clock and drops the skew. Program's own timer uses
   its `Clock`; this asks the flow to also keep the Ledger's reading. Cost and fit: open, see questions.
4. **Say who is told.** A late answer is kept in the record and shown in the trace (flow-gates.md: late answers are not
   errors). The sender gets the named reason, as AWS does. Placeholder diagnostic code: `flow/answer-after-due`.
5. **Do not touch Program.** Put the drain in the flow's own handler (P4). T3 stays. The busy-process case is covered too,
   because the drain runs whenever the hub hears a timeout, not only at boot.
6. **Reconciling C87.** Gates say late means "names a closed round, no clock". That stays true for which round an answer
   belongs to. The clock enters in one place: a timeout closes its round at `due`, and `arrivedAt` against `due` says
   whether an answer got there first. Temporal and AWS each have both a round key (token) and a deadline, so the two
   rules live together.

### Conflicts for the owner (not overruled)

- The ruling that a newer output replaces one the parent has not taken yet
  ([ruling comment](https://github.com/kamp-us/tea-fabrika/issues/3494#issuecomment-7512990431), "Found in the records",
  and its open question about hearing every output). P4 needs the step's answers in order, not only the newest. If the
  hub hears only the newest output, the drain cannot work. Listed, not decided.
- flow-timers.md lesson 4 and C87 say "Ledger stamp"; the Ledger's glossary means something else by Stamp. Rename to
  `arrivedAt` in the flow records.
- flow-timers.md lesson 1 mints the deadline from Program's clock. Point 3 above suggests the Ledger's clock. The two
  files disagree on nothing yet, but a choice is needed.

### Unresolved questions

- Mint `due` from the Ledger's `arrivedAt`, or keep Program's `Clock`?
- Tie to the answer: ok?
- A yes still in the step's inbox at `due`: whose deadline is it?
- Hub hears every output (stream) or only the newest? P4 needs the stream.
- Tell the sender of a late answer: in the trace only, or as an answer they can route?

## What this cannot tell us

- **No tie was run.** I read code and docs. I did not run a signal and a timer in the same task in Temporal, an awakeable
  and a sleep in Restate, or an event and a timer in Azure.
- **When each server writes the timer's firing.** The claim "recorded at `due`, while the worker is down" rests on docs
  (rows 1, 2). I did not read Temporal's server, Restate's server or the Azure backend. If one of them recorded the
  firing only when a worker polled, then its order would be "heard time", and the support for P4 gets weaker.
- **Backend order after downtime.** How Azure's storage queues order a visible timer message and a raised event when both
  have waited is not in what I read. The orchestrator code is deterministic in history order; the history's own order
  comes from the backend.
- **Restate's late resolve.** Not documented in what I read, and I did not read the server.
- **Step Functions and Cloudflare Workflows.** Docs only. Step Functions' service and Cloudflare's runtime are closed;
  neither documents a tie.
- **Skew size.** No figure for a laptop against the Ledger host, or for two runners.
- **Whether Program's `Clock` and the Ledger's `arrivedAt` are one clock** on each host. I read the type and the
  glossary, not each runner.
- **Learnability.** Whether "an answer on time wins, even if the flow heard it late" reads naturally is for the
  first-contact trial (flow-usability.md).

## Sources not read, or read only in part

No summarizing fetch. Each file was fetched by curl and I read the cited passages.

Read only in part:

- Temporal [Handling messages](https://docs.temporal.io/handling-messages) and
  [Workflow Task errors](https://docs.temporal.io/references/workflow-task-errors) (the closing section and the Unhandled
  Command entry; Temporal's docs search endpoint was used once, with a generic question, to find them);
  [Events](https://docs.temporal.io/references/events) (the two events and `event_time`);
  [Python message passing](https://docs.temporal.io/develop/python/message-passing) (wait conditions, send a signal).
- The Temporal Python, TypeScript and Core files named in the table, around the cited lines only.
- Restate's [Concurrent tasks](https://docs.restate.dev/develop/ts/concurrent-tasks) and
  [Durable timers](https://docs.restate.dev/develop/ts/durable-timers) (the combinator and timeout parts), the TypeScript
  `promises.ts` and the shared core's future resolution (the comment and the loop, not the tree reducer).
- Azure's Durable Functions pages (timers, external events, human interaction) and `durabletask-python`'s `task.py` and
  `worker.py` (the any-task, the timer-fired and event-raised branches).
- The AWS pages for `SendTaskSuccess`, the Task state and the callback pattern. Heartbeats, Retry rules and the ASL spec's
  list of catchable errors I did not read.
- Cloudflare's two Workflows pages (waitForEvent, sendEvent).
- The Erlang page, only the `receive` section.

Not read: Temporal's server (timer queue, task scheduling, how events batch into one task) and its Go and Java SDKs
(`AwaitWithTimeout`); Restate's server and its other SDKs; the Azure Durable Task Framework for .NET (`Task.WhenAny` in
the runtime) and the storage and Durable Task Scheduler backends; Cloudflare's runtime; the prototype composition test
(not needed for this question); flow-hardware.md (still in progress, and no read on hardware or PLC gates was made).
