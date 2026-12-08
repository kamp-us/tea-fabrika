---
summary: What Restate, Azure Durable Functions, Temporal and Inngest record about the loser of a race or deadline, about a result that lands afterward, and whether an answer sent before the deadline can lose to the timeout after an outage, and whether our "late" needs a stamp-versus-due rule (C87, D149).
---

# When a race or a deadline decides: the loser, the late result, and the outage

Read on 2026-12-08. I downloaded each docs page and source file with `curl` and stripped it to text myself. No
summarizing fetch was used for any claim below. Docs pages were read in the parts cited, and source files in the
functions cited. Nothing ran: every claim about behavior is from reading text or code, so no source here is graded
above B. Where a line is my reading and not a stated fact, it says "my reading". Every spelling of ours is a
placeholder. Earlier files are named by file name.

## The answer first

**No engine compares an answer's stamp to the deadline. Each one lets the order of one log, or one atomic claim,
decide, and each hides a rule that can make a pre-deadline answer lose. So yes, our "late" needs a stamp-versus-due
rule, in one place only: the moment the hub is about to record a timeout (D149).**

1. **The winner is saved, the loser is recorded or dropped, and nobody re-picks.** Restate and Azure fix the winner by
   replaying a stored order of results. Temporal does the same through its event history. Inngest does it with an
   atomic claim on the wait: the first claimer saves the step result, the second is told it lost. So a replay never
   picks another winner. Effect's `raceAll` agrees (effect-workflow.md lesson 7). This is already our rule (gates:
   first answer wins; the rest are late), so steal it as is.
2. **A loser's later result is kept in the record in three of four engines.** Azure and Temporal write it into the
   history, Restate into the journal. Inngest keeps the event in its event store but drops it for that wait. None
   hands the late result to the code that already moved on. Our "late is recorded, not delivered" matches.
3. **Whether an answer sent before the deadline can lose after an outage: yes, in three of four, and by different
   accidents.** Inngest compares the *handler's clock now* to the wait's expiry, so an answer queued before the
   deadline and handled after it is dropped. Azure's storage backend orders by queue insertion, and the timer message
   is inserted when the timer is armed, so in a backlog the timeout sorts before a later answer (my reading).
   Temporal and Restate order by what the server appended, so an answer the server accepted first wins, but an answer
   still on the sender's side during an outage arrives after. Temporal's shared core even puts signals before timers
   in one batch, whatever the stamps say, which is the reverse accident: a signal stamped after the deadline can win.
4. **Nobody drains an answer stream up to a deadline.** That confirms flow-timers.md lesson 5. The nearest cousin is
   Temporal core's "signals first" job order, a rule by kind, not by stamp.

**How sure.** Moderate. Each engine has one source code read (grade B) plus docs (D), and four independent reads agree
that no stamp-versus-due check exists. But I read parts of each engine, not the whole server, and I ran nothing. The
Azure ordering claim and the Restate server path are my reading and weaker (about 60%). The lean on C87 is 70%.

## The table: engine against the three questions

| Engine | What the loser's later result does | Winner saved so a replay cannot pick another? | Can an answer sent before the deadline lose to the timeout after an outage? |
|---|---|---|---|
| Restate | Recorded: it is a journal notification, kept in order. Not delivered to code that already moved on; the loser keeps running ("do not interrupt losing coroutines"). | Yes, through the stored order of notifications. Combinators "log the order of completion". | Server accepted it first: it wins by log order. Still on the sender's side during an outage: it loses. No stamp-versus-due check read. Late-resolve path: open. |
| Azure Durable Functions | Recorded: `TaskCompleted` and `EventRaised` stay in the history. Not seen by the finished `WhenAny`. The orchestration cannot close while the loser's timer is open. | Yes, history replays in stored order, and time is the stored `OrchestratorStarted` stamp. | Yes, in the Azure Storage backend (my reading): the timer message is inserted at arming time, so in one backlog it sorts before a later answer. Other backends: unread. |
| Temporal | Recorded: a late signal is a `WorkflowExecutionSignaled` event, buffered if no handler. Not delivered to the finished race. A lost timer keeps running unless cancelled. | Yes, history order, plus a fixed job order inside one workflow task (core: signals before timers; Go: first case added). | Server-appended order decides. Inside one batch core picks the signal even if the timer fired first. Go picks by case order, not by stamp. A signal sent while the server was down never arrives in time. |
| Inngest `waitForEvent` | Dropped for that wait: an expired pause "assumes the event did not occur in time". The event itself stays for other functions. A losing parallel wait stays open until its timeout. | Yes: an atomic claim on the pause, and the step result saves once (`ErrDuplicateResponse` on the second). | Yes, plainly: expiry is checked against the handler's clock now (`pause.Expires.Before(e.now())`), not against the event's time. A queued early answer is dropped. |
| Effect `raceAll` (earlier read) | Dropped: losers are interrupted. | Yes, saved under a name; a restart returns the saved result. | Not read. Both results already stored at restart: which one `Effect.raceAll` picks is untested. Open. |

## What I would steal, in order

1. **steal: the decision is one saved fact.** Record `decided { by: answer | timeout }` once per wait. Replay reads
   it and never re-runs the race (Restate, Azure, Temporal, Inngest all end up here).
2. **steal: the losing result is kept and marked.** Keep a late answer in the record with the word `late` and the
   gap, never deliver it to a route. (Azure history, Temporal history, Restate journal.)
3. **steal: cancel the loser's timer when an answer wins.** Azure will not close the orchestration until it is done;
   Temporal calls leaving it a bug; flow-timers.md lesson 8 already says the same.
4. **avoid: decide "in time" by the handler's clock at handling time.** That is Inngest's check. After any outage it
   turns every queued answer into a miss.
5. **avoid: order by arming time.** Azure's timer message carries the stamp of when it was armed, not when it is due.
6. **open: a rule by kind (signals first) instead of by stamp.** It fits "an answer a person sent should beat a
   timeout", but it also lets an answer stamped after the deadline win, which is the wrong kind of unfair for a
   deadline someone relies on.

## Evidence table

| Claim | Source | Grade | Stance |
|---|---|---|---|
| Restate combinators "log the order of completion, ensuring deterministic behavior during replays" | [Concurrency](https://docs.restate.dev/develop/ts/concurrent-tasks) | D | steal |
| Restate `race`, `any` and `select` "do not interrupt losing coroutines"; a timeout "does not undo external work that has already started" | [Concurrency](https://docs.restate.dev/develop/ts/concurrent-tasks) | D | steal (agrees with gates: losers not stopped) |
| Restate notification order "is significant: on replay the SDK MUST observe the same relative order it observed when processing" | [protocol doc, lines 156-158](https://github.com/restatedev/sdk-shared-core/blob/b0db3a820be41e5a263207d2d0fd45b2634c9b78/docs/service-invocation-protocol.md#L156-L158) | D (vendor spec, not a standard) | steal |
| Restate's core feeds notifications one at a time and re-checks the race after each, so the first to arrive in journal order wins; once decided "the Future is immutable" | [async_results_state.rs L168-L296](https://github.com/restatedev/sdk-shared-core/blob/b0db3a820be41e5a263207d2d0fd45b2634c9b78/src/vm/async_results_state.rs#L168-L296) | B | steal |
| Restate: "the order in which the SDK observes completed subtrees is part of the user-visible semantics" (a shared handle across two races) | same file, L213-L216 | B | avoid (one answer in two races is a trap; see gates family rules) |
| Restate sleep: the SDK computes the wake-up time and "if the Restate Server and the SDK have different system clocks, the sleep duration might not be accurate" | [Scheduling & Timers](https://docs.restate.dev/develop/ts/durable-timers) | D | avoid (also in flow-timers.md) |
| Restate stores a timer as an absolute `wake_up_time` that completes a journal entry | [timer.rs L30](https://github.com/restatedev/restate/blob/5272f2c383abf373b224135bb1fa64c5a6af58c7/crates/wal-protocol/src/timer.rs#L30), [timer service L429](https://github.com/restatedev/restate/blob/5272f2c383abf373b224135bb1fa64c5a6af58c7/crates/timer/src/service/mod.rs#L429) | B | steal (agrees with flow-timers.md P1) |
| Restate `orTimeout` arms a fresh sleep at call time and has no cancel for it | [promises.ts L159-L175](https://github.com/restatedev/sdk-typescript/blob/a42b22d298f7d2017d46c098663a99d94bfd4f00/packages/libs/restate-sdk/src/promises.ts#L159-L175) | B | avoid (arming time is not the deadline; mint `due` once) |
| Restate awakeable: "Resolved or rejected once"; for long waits "combine the primitive with a durable timer" | [Signals and external events](https://docs.restate.dev/develop/ts/external-events) | D | steal |
| Restate says nothing on a resolve that lands after the timeout won | same page | D | open |
| Azure: "cancel any created durable timers if your code doesn't wait for them to complete"; status is not Completed "until all outstanding tasks ... are either completed or canceled" | [Durable timers](https://learn.microsoft.com/en-us/azure/azure-functions/durable/durable-functions-timers) | D | steal |
| Azure: when-any "simply lets the orchestrator function ignore the result and move on"; it does not stop the loser | same page | D | steal |
| Azure code leaves the run open while tasks are open, with a TODO to make that a setting | [TaskOrchestrationExecutor.cs L177-L179](https://github.com/Azure/durabletask/blob/23756797ad72f4c69523de0dd4f79ec5369b0b1f/src/DurableTask.Core/TaskOrchestrationExecutor.cs#L177-L179) | B | steal |
| Azure orchestrator time is the stored `OrchestratorStarted` stamp, history replays in stored order | same file, L157 and L166-L173 | B | steal (agrees with flow-timers.md P1) |
| Azure: "This behavior ensures that winner is the same for every repeated call to Task.WhenAny" | [Human interaction](https://learn.microsoft.com/en-us/azure/azure-functions/durable/durable-functions-phone-verification) | D | steal |
| Azure: an event for a name nobody awaits "is added to an in-memory queue"; no such instance means "the event message is discarded"; delivery is at-least-once | [External events](https://learn.microsoft.com/en-us/azure/azure-functions/durable/durable-functions-external-events) | D | steal / open (in-memory is rebuilt by replay, my reading) |
| Azure: a result for a task no longer open is logged "Duplicate TaskCompleted Event" and ignored; a loser still open takes its result | [TaskOrchestrationContext.cs L476-L590](https://github.com/Azure/durabletask/blob/23756797ad72f4c69523de0dd4f79ec5369b0b1f/src/DurableTask.Core/TaskOrchestrationContext.cs#L476-L590) | B | steal |
| Azure Storage: timer message is queued with `initialVisibilityDelay = FireAt - now`, so its insertion time is the arming time | [TaskHubQueue.cs L184](https://github.com/Azure/durabletask/blob/23756797ad72f4c69523de0dd4f79ec5369b0b1f/src/DurableTask.AzureStorage/Messaging/TaskHubQueue.cs#L184) | B | avoid |
| Azure Storage sorts a dequeued batch by queue insertion time, then by sequence number: "Azure Storage is the ultimate authority on the order in which messages were received" | [ControlQueue.cs L164-L272](https://github.com/Azure/durabletask/blob/23756797ad72f4c69523de0dd4f79ec5369b0b1f/src/DurableTask.AzureStorage/Messaging/ControlQueue.cs#L164-L272) | B | avoid (consequence is my reading) |
| Temporal: "Timers are persisted, so even if your Worker or Temporal Service is down ... the sleep() call will resolve" | [Timers (TypeScript)](https://docs.temporal.io/develop/typescript/timers) | D | steal (already in flow-timers.md) |
| Temporal: `Promise.race` of a signal promise and `sleep('30 days')` "resolve at the earlier of either system time or human intervention" | same page | D | steal |
| Temporal Go: "If multiple items are available, the order of matching is not defined" | [Selectors (Go)](https://docs.temporal.io/develop/go/selectors) | D | avoid |
| Temporal Go code: `Select` walks `s.cases` in the order added and takes the first ready one | [internal_workflow.go L1454-L1470](https://github.com/temporalio/sdk-go/blob/8eb09c9014ab43e72fc03775fe15cad47abc7060/internal/internal_workflow.go#L1454-L1470) | B | avoid (the docs say undefined, the code says case order) |
| Temporal Go applies history events one at a time and runs the code at `WORKFLOW_TASK_STARTED`, so a batch can hold both a signal and a fired timer | [internal_event_handlers.go L1350-L1363](https://github.com/temporalio/sdk-go/blob/8eb09c9014ab43e72fc03775fe15cad47abc7060/internal/internal_event_handlers.go#L1350-L1363) | B | open |
| Temporal core orders jobs in one activation: "4. signals/updates 5. all others", "to ensure that langs observe jobs in the same order during replay as they would have during execution" | [workflow_activation.proto L29-L56](https://github.com/temporalio/sdk-rust/blob/6098d2fd8fc6384ec7a7d07baaeb529730f26a63/crates/protos/protos/local/temporal/sdk/core/workflow_activation/workflow_activation.proto#L29-L56) | B | open (a rule by kind) |
| Temporal records a signal as `WorkflowExecutionSignaled`; the Go SDK "buffers signals when there are no channels created for them" | [Events](https://docs.temporal.io/references/events), [message passing (Go)](https://docs.temporal.io/develop/go/message-passing) | D | steal |
| Temporal: a lost race's `sleep.then` "will still continue to execute" (antipattern) | [Timers (TypeScript)](https://docs.temporal.io/develop/typescript/timers) | D | steal (cancel the loser) |
| Inngest: `waitForEvent` returns "the matching event, or null if the timeout expires"; "The wait only sees events sent after it starts listening" | [wait for event](https://www.inngest.com/docs/features/inngest-functions/steps-workflows/wait-for-event) | D | steal / avoid (see start-order gap in section below) |
| Inngest: a losing `step.waitForEvent()` "is not cancelled: it remains an active pause ... until its timeout is reached" | [step.waitForEvent reference](https://www.inngest.com/docs/reference/functions/step-wait-for-event) | D | avoid (our `stop open` is the visible fix) |
| Inngest: an expired pause is treated as "the event did not occur in time", checked as `pause.Expires.Time().Before(e.now())` | [executor.go L3123-L3126](https://github.com/inngest/inngest/blob/e0e0547fba2cb27abfe649cff7be81053b3446ae/pkg/execution/executor/executor.go#L3123-L3126) | B | avoid |
| Inngest: "if we did not consume the pause, it implies another handler raced to consume the pause first" | same file, L3696-L3698 | B | steal |
| Inngest: the timeout path saves the step once and "cannot resume as the pause has already been resumed and consumed" | same file, L3432-L3436 | B | steal |
| Inngest: the pause keeps living after expiry "to check timeout branches"; "if the pause has not yet been consumed we can safely assume the event was not received" | [pause.go L190-L202](https://github.com/inngest/inngest/blob/e0e0547fba2cb27abfe649cff7be81053b3446ae/pkg/execution/state/pause.go#L190-L202) | B | steal (the timeout is a job that checks "consumed?") |
| Effect `raceAll` returns a persisted result when present, else completes a named deferred with the first result | effect 4.2.1 `src/workflow/DurableDeferred.ts` L424-L455 (the installed copy, as in effect-workflow.md) | B | steal |

## Restate

Restate has the cleanest model for "the winner is saved". A handler's every step lands in a journal. Completions arrive
as notifications, and "on replay the SDK MUST observe the same relative order it observed when processing" (protocol
doc, grade D). The core resolves a race by feeding notifications one at a time and stopping at the first that completes
the race ([async_results_state.rs](https://github.com/restatedev/sdk-shared-core/blob/b0db3a820be41e5a263207d2d0fd45b2634c9b78/src/vm/async_results_state.rs#L205-L207),
grade B). So the first in journal order wins, on the first run and on every replay.

- **Loser.** The docs say `race`, `any` and `select` "do not interrupt losing coroutines", and a timeout "does not undo
  external work that has already started". The loser's result still arrives as a journal entry. Nothing delivers it to
  the code that moved on. The default is that unfinished coroutines are "abandoned" when the main part returns.
- **Timers.** A sleep is a journal entry with an absolute wake-up time. The docs warn that the SDK computes it and the
  server uses it, so different clocks make "timers ... fire earlier or later than expected". This is the clock-skew
  point flow-timers.md already took (lesson 3). `orTimeout` arms a fresh sleep when called, so its deadline is "call
  time plus length", not a fixed instant. Our `due` is minted once, so it is the better shape.
- **Awakeable.** One-shot ("Resolved or rejected once"). The docs do not say what a resolve does after a timeout won
  the race. I read the shared core: a notification that nobody awaits stays in `ready` until taken, so it is kept, not
  lost. What the server does with a second resolve was not read.
- **After an outage.** Both the timer and the awakeable completion are appended by the server. If the server accepted
  the answer first, it is first in the journal and wins. If the sender could not reach the server, the answer arrives
  after the timer. My reading: no stamp-versus-due check exists, because order in the journal is the check.

## Azure Durable Functions

Azure is event sourcing by name: "Orchestrator functions use event sourcing ... orchestrator functions must be
deterministic". Time inside the orchestrator is the stored `OrchestratorStarted` stamp, so a deadline computed from it
is the same on every replay.

- **Loser.** `Task.WhenAny` / `when_any` returns the first finished task and "simply lets the orchestrator function
  ignore the result and move on". The activity is not stopped and, on a consumption plan, still bills. The loser's later
  `TaskCompleted` stays in the history and sets the loser task's result (the code logs "Duplicate" only for a task no
  longer open).
- **The timer rule.** "cancel any created durable timers if your code doesn't wait for them", because the run does not
  become Completed "until all outstanding tasks ... are either completed or canceled". The source has a TODO to allow
  closing with open tasks. This is a strong precedent for flow-timers.md lesson 8: cancel the lost race's timer, and
  do not leave a wait that blocks the run from closing.
- **Winner saved.** The history order is the winner. The docs give the odd reason that `CurrentUtcDateTime` "ensures
  that winner is the same for every repeated call". What really makes it stable is that replay reads stored events in
  stored order.
- **Late external event.** Docs: an event for a name nobody waits on is "added to an in-memory queue", and picked up if
  the orchestration later listens. Events are at-least-once, so the docs say to carry a unique id.
- **After an outage (my reading, not run).** In the Azure Storage backend a timer is a queue message inserted at arming
  time with a delay until `FireAt`. A dequeued batch is sorted by insertion time ("Azure Storage is the ultimate
  authority on the order in which messages were received"). So a timer armed on day 0 for day 30, and an answer raised
  on day 29.99 that sat unprocessed through an outage, both become visible together after day 30, and the timer sorts
  first. The answer was sent before the deadline and lost. I did not run this, and I did not read the other backends.

## Temporal

The already-read parts (cancellation scopes, parent close policy, the Timers page on persisted timers) are not repeated.
New here are the job order and the late signal.

- **Winner saved.** The server writes the order into the history (`WorkflowExecutionSignaled`, `TimerFired`). On
  replay the SDK sees the same order. Two SDK families break a tie inside one workflow task in different ways:
  - Core-based SDKs (TypeScript and others): "4. signals/updates 5. all others". A signal handler runs before the code
    that awaits the timer, so in one batch the signal wins even if `TimerFired` came first in the history. Core says it
    does this "to ensure that langs observe jobs in the same order during replay as they would have during execution".
  - Go: the docs say "the order of matching is not defined". The code walks the cases in the order they were added, so
    the first case you wrote wins.
  Both are stable on replay. Neither compares a stamp to the deadline.
- **Loser.** A late signal after the timeout is still a `WorkflowExecutionSignaled` event. In Go the SDK "buffers
  signals when there are no channels created for them". The finished race does not see it. A timer left running in a
  lost race is a documented antipattern.
- **After an outage.** If the worker was down and the server was up, the signal and the timer are both appended, in the
  order the server saw them, and the next workflow task carries both. Then the rules above decide. If the server was
  down, the sender never got an "accepted", so the signal was never "sent before the deadline" in the record (my
  reading of the docs, not a stated rule).
- **What the signals-first rule means for us.** It is a drain by kind. It protects an answer that came before the
  deadline in the same batch, but it also lets an answer stamped after the deadline win, because it never looks at
  stamps. For a deadline a person relies on ("approve by Friday") that is unfair in the other direction.

## Inngest `waitForEvent`

Inngest is the only one of the four that states the deadline test in code, and it tests the wrong thing.

- **How a wait works.** A wait is a "pause" with an `Expires` time. An event that matches resumes it. A timeout is a
  queued job that fires at expiry and checks whether the pause was consumed: "if the pause has not yet been consumed we
  can safely assume the event was not received". Both the event path and the timeout path claim the pause atomically
  ("relying on state store atomicity"); the loser is told so ("another handler raced to consume the pause first") and
  the step result is saved once ("cannot resume as the pause has already been resumed and consumed").
- **Winner saved.** Yes: the step output is stored once, so a replay of the function reads the same answer or `null`.
- **Loser.** An event that reaches an expired pause is dropped for that wait. The code comment: "Some pauses may be nil
  or expired, as the iterator may take time to process. We handle that here and assume that the event did not occur in
  time." The event stays in the store for other functions.
- **After an outage.** The test is `pause.Expires.Before(e.now())`: the handler's clock now against the expiry. The
  event's own send time is never compared (I read `handlePause`; the only event-time comparison is the cancel case).
  So an event queued at 9:59 for a 10:00 deadline, handled at 10:05 after a stall, is "not in time". This is the
  failure D149 exists to prevent, shipped in a product, and the code comment admits the cause: "the iterator may take
  time to process".
- **A gap the docs name.** "The wait only sees events sent after it starts listening". An answer sent before the wait
  exists is lost. Our flow arms the wait and the step together, so this only matters if a step can answer before the
  flow records the arm. Worth a law (see below).
- **Losing waits.** In a parallel race "a losing step.waitForEvent() ... remains an active pause ... until its timeout".
  That is the "work that runs on after a decision with no word for it" from gates lesson 12.

## Effect (recap, one re-read)

`DurableDeferred.raceAll` returns "a previously persisted result when present, or completing a named deferred with the
first result". I re-read the installed 4.2.1 source: it checks `engine.deferredResult` first and records the exit once.
That is the winner-saved rule, in code. The losers are interrupted, so a loser's later result is dropped. What I did
not test: if a restart finds both an answer deferred and a clock deferred already complete and no saved winner, which
one `Effect.raceAll` returns. That is the same question as the outage case above.

## What this means for our language

All spellings below are placeholders.

1. **Keep two meanings of "late", with two names for the reason.** (C87.)
   - *Round-late*: the answer names a closed round. No clock is read. Gates stays as written.
   - *Deadline-late*: the Ledger stamp of the answer is after `due`. A clock value is read, but only the stamp the
     Ledger already put on the entry, against the `due` minted once, and only inside the drain.
   One word, two reasons, shown as `late (round)` and `late (due)` in the trace (placeholder spelling).
2. **The rule in one sentence (placeholder).** "An answer is on time if its Ledger stamp is at or before `due`. The hub
   records a timeout only after it has heard every on-time answer for that wait." A tie (stamp equals `due`) goes to the
   answer. That is D149 with a tie rule, and it needs no new syntax in a line.
3. **Record the decision once.** Write `decided { wait, by: answer | timeout, at }` (placeholder) the first time a wait
   resolves. A replay reads it. This also answers "can a replay pick another winner": no.
4. **Record the loser.** A late answer becomes `heard late { due, stamp, gap }` (placeholder), never delivered to a
   route. This is Azure's and Temporal's history, and flow-timers.md P4 already says "recorded".
5. **Do not copy Inngest's check.** Never compare the hub's clock now to `due` to judge an answer. Compare the stamp.
6. **Do not copy a rule by kind.** Signals-first protects the person and punishes the deadline. A stamp rule can
   do both.
7. **Cancel the timer of a wait an answer won, and let nothing block the run's close.** Azure and Temporal both say so.
   A timer left open is a leak and, in Azure, a stuck run.
8. **Laws to add to flow-timers.md P10 (placeholders).**
   - Both an answer stamped before `due` and the timeout are in the record after a 10 day outage: the answer is heard,
     the wait is `decided by answer`, and no `timeout` is recorded.
   - An answer stamped after `due` but sitting in the same batch as the due timeout is `late (due)`, recorded, and not
     delivered, whatever order they arrive in.
   - Two arrivals of the same pair in either order give the same `decided`.
   - A step that answers between its own start and the flow's record of the arm is heard (the Inngest gap).
   - A replay of a decided wait never reads the Ledger again for that wait.

### Conflicts to list for the owner (not overruled)

- **3507 (a newer output replaces one the parent has not taken yet) against the drain.** The drain needs to read every
  answer stamped before `due`, not only the newest. The settled notes list "should a flow hear every output value" as
  open, so this is not a conflict yet, but D149 depends on the answer being "every output", not "the newest". If the
  newest-only rule is final, D149 can only drain the newest answer per step.
- **Gates "late means a closed round, no clock" against timers P4.** Already C87. This file's lean is both, with two
  reasons, not one word with one meaning.

## What this cannot tell us

- **Nothing ran.** Every claim is from reading text or code. The Azure ordering consequence, the Temporal batch
  claims and the Inngest drop are my readings of code paths, not observed runs.
- **Parts, not whole servers.** I did not read Restate's partition processor (how the fired timer becomes a journal
  entry), Temporal's history service (how a timer and a signal are ordered on the server), or Inngest's queue and event
  intake. The "server order decides" lines for Restate and Temporal rest on the docs, not on server source.
- **Restate's late awakeable.** The docs say nothing on a resolve after the timeout won. I inferred "recorded, not
  delivered" from the core and the protocol doc, not from a stated rule.
- **Azure's other backends** (MSSQL, Netherite, the managed scheduler) were not read. The ordering finding is for the
  Azure Storage backend only.
- **Temporal's other SDKs.** I read the Go SDK and the shared core's job order, not the TypeScript or Python glue. The
  job-order rule applies to SDKs built on the core, which I did not list one by one.
- **Effect's tie.** Not tested (see above).
- **Time skew.** The stamp-versus-due rule still has the edge case flow-timers.md P4 names: if the step's Ledger and
  the hub disagree by `s` seconds, an answer within `s` of the deadline can land on either side. No engine here
  measures it either.
- **Read through a summarizing fetch: none.** Every page and file was downloaded and stripped by me. The Restate
  protocol file in the `service-protocol` repo is an older version (it still speaks of `CompletionMessage`); I used the
  current copy in `sdk-shared-core` instead. Source links use the commit I read; line numbers match that commit.
- **No reads on hardware or PLC gates**, as asked.

## Sources read

- Restate: [Scheduling & Timers](https://docs.restate.dev/develop/ts/durable-timers),
  [Concurrency / Coroutines](https://docs.restate.dev/develop/ts/concurrent-tasks),
  [Signals and external events](https://docs.restate.dev/develop/ts/external-events); source in
  [sdk-shared-core](https://github.com/restatedev/sdk-shared-core), [sdk-typescript](https://github.com/restatedev/sdk-typescript)
  and [restate](https://github.com/restatedev/restate).
- Azure: [Durable timers](https://learn.microsoft.com/en-us/azure/azure-functions/durable/durable-functions-timers),
  [External events](https://learn.microsoft.com/en-us/azure/azure-functions/durable/durable-functions-external-events),
  [Human interaction](https://learn.microsoft.com/en-us/azure/azure-functions/durable/durable-functions-phone-verification),
  [Code constraints](https://learn.microsoft.com/en-us/azure/azure-functions/durable/durable-functions-code-constraints);
  source in [durabletask](https://github.com/Azure/durabletask).
- Temporal: [Timers (TypeScript)](https://docs.temporal.io/develop/typescript/timers),
  [Selectors (Go)](https://docs.temporal.io/develop/go/selectors),
  [Message passing (Go)](https://docs.temporal.io/develop/go/message-passing),
  [Events](https://docs.temporal.io/references/events); source in [sdk-go](https://github.com/temporalio/sdk-go)
  and the [shared core](https://github.com/temporalio/sdk-rust).
- Inngest: [wait for event](https://www.inngest.com/docs/features/inngest-functions/steps-workflows/wait-for-event),
  [step.waitForEvent](https://www.inngest.com/docs/reference/functions/step-wait-for-event); source in
  [inngest](https://github.com/inngest/inngest).
- Ours, by file name: flow-timers.md (P4, lessons 5 and 8), flow-gates.md (rounds, lessons 8 to 10, 12),
  flow-delivery.md (lesson 11), effect-workflow.md (lesson 7), flow-language-index.md (D149, C87).
