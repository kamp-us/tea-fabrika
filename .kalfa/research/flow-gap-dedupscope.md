---
summary: How long a receiver treats a repeated message with the same key as the same one, what resets that, and who supplies the key, read from nine durable engines and run on the Ledger, so we can pick between "one start of the target", "as long as the stream" and "a window".
---

# How long is a repeated key "the same message"?

Question (q02): when a sender repeats a message with the same key, how long does the receiver treat it as the same one?
What resets that: a restart of the receiver, a new run, a deliberate rerun? Does the key come from the input's author or
from the sender? Which horizon do we pick, and which key builds the inbox entry id for a flow's own send and for a
deliberate rerun?

Read on 2026-12-08. Docs and source were fetched raw with `curl` (HTML stripped by a small script, never a summarizing
fetch). Nothing here overrules a settled ruling in
[3494](https://github.com/kamp-us/tea-fabrika/issues/3494#issuecomment-7512990431). Every new spelling is a placeholder.

## The answer

**Pick "one start of the target". The input's author declares which fields mean "the same". The runtime adds the
target's start to the id, and nothing else. A deliberate rerun is a changed key field (an attempt), never a longer or
shorter clock.** About 75% sure of the pick. Certainty of the answer: moderate to high. The horizon rule is checked
against code and a run (two independent B sources plus one engine family that agrees); the exact key spelling is not.

- **"As long as the stream" fails in our Ledger, every time.** A restarted target skips every entry written before its
  new `started` fact. The same key then hits the old entry, the Ledger says "already kept", and the new life never
  hears it. I ran it (grade B, below): the second life heard 0 of 1 sends. With another body it is a crash.
- **A longer horizon than one start protects nothing here.** The new life cannot read the old entry in any case, so
  keeping the old id alive only loses messages. This is the strongest point. It is why the answer does not depend on
  how any other engine tunes its clock.
- **"A window" fails two ways.** A retry that lands just past the edge is a duplicate (ran: 2 heard for 1 send; SQS,
  NATS and Temporal's own docs say the same). A retry inside the window across a restart is lost, and that depends on
  timing, the worst kind of bug. The Ledger also has no clock and no prune, so a window is a new feature.
- **"One start" has one honest failure.** A retry that crosses a deliberate restart of the target runs twice, because
  the new start is a new run. The fix is outside the inbox: the effect carries its own tool key
  ([flow-delivery.md](flow-delivery.md) P4.5). Every engine below pays the same bill at its own reset point.
- **What resets it:** a new start of the name resets it. A supervised restart does not: I ran a crash and restart, and
  both `started` facts carry one journal key, so the key still dedupes. A deliberate rerun resets nothing. It must
  differ in the key, and I ran that too: without an attempt in the key the rerun is swallowed.
- **Who supplies the key:** the receiver's author says which fields count (like Inngest's function expression and
  Effect's `primaryKey`). The sender fills them from the answer it holds. Engines that let the sender invent the whole
  key (SQS, NATS, Restate, Step Functions) cannot see inside the body. We can, since inputs are typed.

## The table

Grades: B is source read or a run, D is official documentation. "Key from" says who supplies the key.

| Engine | Scope (unique within) | Horizon | Restart or new run of the receiver | Same key, other body | Key from |
| --- | --- | --- | --- | --- | --- |
| Temporal, start (Workflow Id, request id) | Namespace and Workflow Id. A request id is checked against the current run's saved ids | Open: one at a time, always. Closed: the Reuse Policy reads retained runs, "last 30 days" by default. Request id across runs: off by default | A new run (retry, continue-as-new, reset) keeps the Workflow Id, gets a new Run Id. Default policy allows a new run after a close | Request id only, the body is not looked at (B). A live id with another request id follows the Conflict Policy, default Fail | Sender sets the Workflow Id. The SDK sets the request id |
| Temporal, signal | The author's key, in the signal input, checked in workflow code | The workflow's own memory: until the run ends, or until it forgets | The author carries the set across continue-as-new, or the guard is gone | The author's code decides | Workflow author declares, sender fills |
| Temporal, update | Update Id, within one run | One run. "Per Workflow run" | Continue-as-new resets it, so the author dedupes in code | Update-with-Start attaches to the existing update by id. The page does not say it compares input | Sender, a UUID by default |
| Temporal, Workflow Streams | Publisher id and sequence | Publisher TTL, 15 minutes | Pruned at each continue-as-new | A retry past the TTL "is treated as a fresh publish, producing a duplicate" | Client, generated |
| Restate, idempotency key | Service, object key, handler, key (and a scope if set) | Retention. Default 24 hours. Set per service or handler, with a server maximum | A restart of the deployment changes nothing: the key lives in Restate's store. Retention expiry frees the id | The duplicate gets the first one's result or joins it. The duplicate path I read does not compare input (B) | Sender sends the header. The receiver's config sets the horizon |
| Restate, workflow `run` | Workflow name and key | Once per workflow id, until completion retention (default 24 hours) | A second `run` gets a "workflow already invoked" failure. An idempotency key on `run` is ignored with a warning | Not compared | Sender (the id) |
| Step Functions, StartExecution (Standard) | Account, region, state machine, name | While running: same name and same input succeeds with the first answer. After close: error until 90 days after close | No receiver restart. A rerun needs a new name | Different input: `ExecutionAlreadyExists` (400). The same page also says a closed run with the same input errors | Sender (the name) |
| Azure Durable Functions, start | Instance id in a task hub | The instance record. The Functions host default does not start over a running instance (an error or a silent skip, by setting) and overwrites a finished one | A finished instance restarts as a new generation (Generation plus 1) with the same id. Core library default (no dedupe list): overwrites in any state | Not compared. Only the status of the old one is checked | Sender (or a random id) |
| Azure Durable Functions, external event | None on the server. At-least-once | Entity messages: a 30 minute window. Orchestrations: none, the author adds an id in the event | Duplicates can come from "restarts, scaling, crashes". The SQL provider is transactional and has none. An event to a missing instance is thrown away | Author's code decides | Author's convention |
| DBOS | Workflow id, the primary key of the status table | As long as the row exists (retention default not read). A queue dedup id is released when the workflow leaves the queue | Recovery reruns pending work under the same id. A second start returns the existing one (or is refused with the `reject` option) | The first input stays, silently. Another function, class or config name is `DBOSConflictingWorkflowError` | Sender, or an id derived from the parent |
| Inngest, event id | The event id | 24 hours. The duplicate still shows in event history | No receiver restart in the model | Not compared. "Reusing an ID for a genuinely new occurrence suppresses work" | Sender |
| Inngest, function idempotency | One function, one value of the author's expression over the event | 24 hours per value. Other functions on the same event still run | After 24 hours the same value runs again | Not applicable: the key is computed from the body | Function's author declares |
| SQS FIFO | Queue, or message group if the scope is set to group | 5 minutes. Tracked even after the message is received and deleted | A resend after the interval "can't" be detected: it is a new message | Accepted, not delivered. Silent | Sender, or a hash of the body by queue setting |
| NATS JetStream | Stream, `Nats-Msg-Id` | Stream's duplicate window, default 2 minutes, counted from the first store | After a server restart the map is rebuilt from stored messages inside the window | "We only consult the message ID not the body." Silent | Publisher. The stream sets the window |
| Our Ledger today | Stream and entry id | Forever. No delete, no prune ([flow-ledgercursor.md](flow-ledgercursor.md) lesson 9) | The inbox belongs to the name. A new start skips older entries (ran) | `IdReused`, an error (ran). Today `sendOn` turns it into a defect | Runtime or caller |

Two things the table shows that no single row does.

1. **Every engine whose key names a long-lived thing grew a reuse knob for "the old one is finished".** Temporal has the
   Reuse Policy, Azure has the overridable states, DBOS has `reuse_policy`, Step Functions has the 90 day wait. Our
   target's start id is that knob, made automatic: a new start is "the old one is finished".
2. **Only Step Functions and our Ledger refuse a changed body.** Everyone else drops it silently. Refusing is the
   minority position, so the typed error has to be good (see below).

## Evidence table

| Claim | Source | Grade | Stance |
| --- | --- | --- | --- |
| Start dedup compares the request id only. Across runs it is off by default | [startworkflow/api.go](https://github.com/temporalio/temporal/blob/main/service/history/api/startworkflow/api.go) `handleConflict`, [dynamic config](https://github.com/temporalio/temporal/blob/main/common/dynamicconfig/constants.go) `EnableCrossRunRequestIDDedup` | B | Steal: horizon is the current run. |
| Reuse Policy reads closed runs kept in retention, "last 30 days" by default | [Workflow Id and Run Id](https://github.com/temporalio/documentation/blob/main/docs/encyclopedia/workflow/workflow-execution/workflowid-runid.mdx) | D | Avoid: a horizon that is the store's retention. |
| Conflict and Reuse are two policies: one for a live id, one for a closed id | same page, [enums](https://github.com/temporalio/api/blob/master/temporal/api/enums/v1/workflow.proto) | D | Steal: split "while live" from "after finished". |
| Update Id dedup is per run. Signals use the author's own key in the workflow | [handling messages](https://github.com/temporalio/documentation/blob/main/docs/encyclopedia/workflow-message-passing/handling-messages.mdx) | D | Steal: the author says what "same" means. |
| Signal-with-start still needs the author's processed-ids set | [Signal with Start](https://github.com/temporalio/documentation/blob/main/docs/design-patterns/signal-with-start.mdx) | D | Avoid: server start dedup does not dedupe messages. |
| A publish retry past the 15 minute TTL is a duplicate | [Workflow Streams](https://github.com/temporalio/documentation/blob/main/docs/encyclopedia/workflow-message-passing/workflow-streams.mdx) | D | Avoid: a window. |
| Idempotency retention defaults to 24 hours, set by service or handler | [config/invocation.rs](https://github.com/restatedev/restate/blob/main/crates/types/src/config/invocation.rs) | B | Steal: the receiver's side sets the horizon. |
| The idempotency id is (service, object key, handler, key) | [identifiers.rs](https://github.com/restatedev/restate/blob/main/crates/types/src/identifiers.rs) `IdempotencyId` | B | Steal: scope the key to the target. |
| A duplicate gets the first result or joins it. A workflow `run` ignores the key | [state_machine/mod.rs](https://github.com/restatedev/restate/blob/main/crates/worker/src/partition/state_machine/mod.rs) near line 1150, [invocations](https://github.com/restatedev/documentation/blob/main/docs/concepts/invocations.mdx) | B, D | Open: input comparison on the full path unread. |
| Same name and input while running succeeds. Closed or other input errors. Name reuse after 90 days | [StartExecution](https://docs.aws.amazon.com/step-functions/latest/apireference/API_StartExecution.html), [quotas](https://docs.aws.amazon.com/step-functions/latest/dg/service-quotas.html) | D | Open: the page contradicts itself on a closed run. |
| A start over a non-running instance makes a new generation. A running one is not started over | [AzureStorageOrchestrationService.cs](https://github.com/Azure/durabletask/blob/main/src/DurableTask.AzureStorage/AzureStorageOrchestrationService.cs) near line 1801, [OverridableStates.cs](https://github.com/Azure/azure-functions-durable-extension/blob/dev/src/WebJobs.Extensions.DurableTask/OverridableStates.cs) | B | Steal: a new start is a new generation. |
| Entity messages dedupe inside a 30 minute window | [DurableTaskOptions.cs](https://github.com/Azure/azure-functions-durable-extension/blob/dev/src/WebJobs.Extensions.DurableTask/Options/DurableTaskOptions.cs) `EntityMessageReorderWindowInMinutes` | B | Avoid: a window. |
| External events are at-least-once. Add an id in the event | [external events](https://learn.microsoft.com/en-us/azure/azure-functions/durable/durable-functions-external-events) | D | Steal: author puts the id in the body. |
| A workflow id is a primary key. Other input is ignored. Another function name is an error. `reuse_policy` can reject | [_sys_db.py](https://github.com/dbos-inc/dbos-transact-py/blob/main/dbos/_sys_db.py) near line 1654, [_context.py](https://github.com/dbos-inc/dbos-transact-py/blob/main/dbos/_context.py) | B | Steal: a typed refusal on a mismatch of the target. |
| Event id and function expression both dedupe for 24 hours. Reusing an id suppresses real work | [Inngest idempotency](https://www.inngest.com/docs/guides/handling-idempotency) | D | Steal: two doors, author and sender. Avoid: a clock. |
| FIFO dedup is 5 minutes, scope queue or group, silent on a body change, tracked after delete | [SendMessage](https://docs.aws.amazon.com/AWSSimpleQueueService/latest/APIReference/API_SendMessage.html), [outage recovery](https://docs.aws.amazon.com/AWSSimpleQueueService/latest/SQSDeveloperGuide/designing-for-outage-recovery-scenarios.html), [SetQueueAttributes](https://docs.aws.amazon.com/AWSSimpleQueueService/latest/APIReference/API_SetQueueAttributes.html) | D | Avoid: a window. |
| JetStream checks the id only, 2 minute default, counted from first store, rebuilt after a restart | [model deep dive](https://github.com/nats-io/nats.docs/blob/master/using-nats/jetstream/model_deep_dive.md), [stream.go](https://github.com/nats-io/nats-server/blob/main/server/stream.go) `checkMsgId`, `purgeMsgIds`, `rebuildDedupe` | D, B | Avoid: a window. Steal: rebuild from the log. |
| A keyed id with the start in it is kept and heard by the new life. Without it, 0 of 1 | My run on `MemoryLedger`, below | B | Steal: the start in the id. |
| A repeated key inside one start swallows a deliberate rerun unless the key has an attempt | My run, below | B | Avoid: relying on the horizon for reruns. |

## One short section per source

**Temporal.** The server holds three different guards, and none is a message dedup for our case.
A start is guarded by the Workflow Id (one open run, ever) and a request id kept with the current run. Cross-run request
id dedup is a config flag that defaults to off ([constants.go](https://github.com/temporalio/temporal/blob/main/common/dynamicconfig/constants.go)
line 3542). A closed id is judged by the Reuse Policy, against runs the namespace still keeps (30 days by default, per
the docs). Messages are the author's job: signals carry the author's key, updates have an Update Id that dedupes "per
Workflow run". Signal-with-start is atomic for the start and the signal, and the page still adds a processed-ids set to
the workflow. The lesson: Temporal splits "while live" (Conflict Policy) from "after finished" (Reuse Policy), and puts
message dedup in the receiver's code. That matches "the author says which fields".

**Restate.** The cleanest match to "the receiver sets the horizon". The sender sends `idempotency-key`. The id is
(service, object key, handler, key), so one key under two virtual objects is two ids. Retention is a receiver-side
setting, 24 hours by default, with a server-wide maximum. A deploy restart changes nothing, because the record is in
Restate's own store. A workflow's `run` handler ignores the key and runs once per workflow id instead. The duplicate
path I read does not compare the input.

**Step Functions.** A name is the key, and the horizon has two parts: idempotent while running, then an error until 90
days after close. A different input is an error. The API page says both "a closed execution errors" and "same name and
input are considered idempotent" in different sentences. I record it as a conflict inside one source and do not lean on
the closed case. Express executions are not idempotent at all.

**Azure Durable Functions.** The instance id is the key and a new start over a finished instance is a new generation
with the same id. The Functions host default is "overwrite only non-running states". The core library default
overwrites in any state. External events have no server dedup: the docs tell the author to put an id in the event.
Entity messages do dedupe, inside a 30 minute window, which is the one clear window example in this family.

**DBOS.** The workflow id is a primary key, so the horizon is "as long as the row". The insert is "on conflict, keep
the first": the first input wins silently, and a different function name is the one refused case. A queue dedup id is
the fourth horizon: held only while the workflow is in the queue, then released. That one fits a doorbell (an entry that
repeats until read), not a send.

**Inngest.** Two doors on purpose: the sender's event id, and the function author's expression over the event. Both are
24 hours. The page warns that reusing an id for a genuinely new occurrence "suppresses work", which is our rerun
problem in a sentence. Source is closed to me: docs only.

**SQS FIFO.** The dedup id lives 5 minutes, scoped to the queue or to a message group, and survives delete. A resend after
the interval is a new message, and the guide says so under outage recovery. The body change is silent.

**NATS JetStream.** The id is checked alone, for a stream-set window (2 minutes by default). The window counts from
the first store. After a server restart the map is rebuilt by scanning stored messages in the window, so the dedup
state is derived from the log, never kept apart. That is the right instinct for us too, and it is the only engine here
that says how it recovers.

## A run: P6 cases 4 and 5 on `MemoryLedger` (grade B)

Setup: [flow-ledgercursor.md](flow-ledgercursor.md) P6, built over the package's own test world (`world`, `startHearer`,
`appSend` in `kalfa/program/src/InboxLedger.test-support.ts`) with a real `MemoryLedger`, real facts streams, no runner.
The repo has no keyed id yet, so the test builds it by hand, as P4 spells it: `keyed:` plus base64url of sha256 over the
JSON of `[input tag, target start, key values]`. The start is the newest `started` fact's journal key. The test lives in
scratch, outside the repo, and imports the support files by path. About 220 lines, 6 tests, 0.7 seconds, all green.

| Case | What I did | What happened |
| --- | --- | --- |
| 4a | Send `merge{p1}` twice, same key, same body | One entry. The target heard it once. The second send answered with no error |
| 4b | Same key, other body | The id is refused. Through `Process.send` it is a defect: "was sent before with another message" ([ledgerInbox.ts](../../kalfa/program/src/internal/ledgerInbox.ts) line 146). The inbox stayed at 1 |
| 5, start in the id | Stop the target, start it again, send the same key | New id, kept (2 entries), the second life heard 1, the first heard 1 |
| 5, no start (the trap) | Same, with the start left out of the hash | The send answered with no error. The inbox stayed at 1. **The second life heard 0.** The entry sits at position 2, the new `started` at position 4, and the reader drops any entry at or before its start ([ledgerInbox.ts](../../kalfa/program/src/internal/ledgerInbox.ts) line 213), so it never will |
| 5, trap, other body | The flow's next round carries a changed field the key ignores | The send is a defect, a crash in the sender. This is the hard form of the trap |
| Supervised restart | A step dies, the supervisor restarts it, then the same key is sent again | Two `started` facts, one journal key. The resend is kept once, heard once. One start spans restarts |
| Rerun, same key | Same key again inside one start, "run CI again on p2" | Swallowed: heard 1, inbox 1. This is the `flaky` row in [flow-versioning.md](flow-versioning.md), now run |
| Rerun, key with attempt | Key `[p2, 2]` | Kept: heard 2, inbox 2 |
| Window model | Id carries `floor(t / 120 s)`. Send at t=119, retry at t=121 | Two entries, heard twice, for one logical send. A deliberate send at t=130 and t=160 (same bucket) was swallowed |

The window row is a model of the id function over the real Ledger. The Ledger has no clock, so there is no engine to
run. It shows what a time bucket in the id does, not how SQS or NATS behave.

The negative result ("heard 0") is bounded by a few thousand yields. The position check is what makes it a proof: the
reader rule is in the code, and I read it in the same run.

## What this means for our language

All spellings are placeholders. Nothing here changes a ruling.

1. **Horizon: one start.** The id is `keyed:<hash of [input tag, target start, key values]>`. The checker and the
   runtime add the start. The author never types it, so the author cannot forget it. This is the position
   [flow-ledgercursor.md](flow-ledgercursor.md) P4 already took. I now back it with a run and with the "nothing older
   is ever read" argument, and I record that it overtakes the line in [flow-delivery.md](flow-delivery.md) P3 ("the
   guard lives as long as the inbox stream").
2. **Key fields: the input's author.** `key: [push]` on an input (placeholder). The sender fills the fields from the
   answer it holds. This is what lets two independent flows, or a flow and a person, converge on one merge for one push.
   A sender-invented key cannot do that, and a sender cannot know what the author meant by "same".
3. **A flow's own send.** The id comes from the author's key fields plus the start, and nothing about the flow's run or
   route. A flow that restarts replays its step with the same delivery id and the same body, so it resends the same id:
   kept once. P3's idea of a sender-built key (run, route, source revision) goes into the body as the author's field
   instead, where the key can see it. The answer already carries what makes it new ([flow-delivery.md](flow-delivery.md)
   lesson 6), so the revision is a field the flow fills, not a part of the id.
4. **A deliberate rerun.** Two ways, and the first is my lean (about 65%).
   - The author puts an `attempt` field in the key, and the route that makes a cycle (`flaky -> c.check`) fills it
     from the flow's count for that route. I ran this: kept, and heard twice.
   - A reserved `again` counter in the flow's journal, spelled by a person (`--again`, placeholder), mixed into the id
     only when used. Replays reuse the saved count, so a replay is still one send. It costs a new word everyone learns.
5. **A checker rule, placeholder `flow/rerun-swallowed`.** A route that closes a cycle into a keyed input, where no key
   field can change between rounds, is a warning: the second round will be dropped, as the table shows. This is cheap
   and catches the `flaky` case at the line.
6. **A typed `KeyConflict` on the send's error list, not a defect.** Today `sendOn` dies on `IdReused`. Since only two
   systems here refuse a changed body, the refusal must be easy to read: name the input, the key, and which fields
   differ. The trap's second form (a changed field the key ignores) turns into a crash otherwise.
7. **Two things this does not buy.** A retry across a deliberate restart of the target runs twice. The effect behind
   the step needs its own tool key. And "until read" (DBOS's queue rule) is the right horizon for a doorbell, which
   [flow-ledgercursor.md](flow-ledgercursor.md) lesson 3 already uses. Keep both: a send is "one start", a doorbell is
   "until read".

Conflicts to list for the owner (none overrules a ruling):

- [flow-delivery.md](flow-delivery.md) P3 ("lives as long as the inbox stream", "the flow builds the key") against
  [flow-ledgercursor.md](flow-ledgercursor.md) P4 ("one start", "the author's key"). My read sides with P4.
- The open item in 3494, "a repeated answer (the same push twice) runs the handler twice in every shape": this read
  makes dedupe opt in per input, so the default stays "twice". The owner decides whether the opt-in is the answer.
  I found no line on repeat dropping in [0121](../decisions/0121-flow-replaces-the-runtime-pipe.md).

## What this cannot tell us

- **No engine was run.** Everything about Temporal, Restate, Azure, DBOS, SQS, NATS and Step Functions comes from docs
  and from source at the main branch on 2026-12-08. A released version may differ.
- **Temporal:** I read the start path and the config flag, not how long a run's saved request ids live. The 30 day
  figure is the docs' retention example, not a proven default for every namespace.
- **Restate:** one function's duplicate path and the config defaults. The ingress and the full request path are unread, so
  "body not compared" holds for that function only.
- **Step Functions:** one page contradicts itself on a closed run. I cannot say which sentence is right without a run.
- **Azure:** the Learn pages for starting an instance did not state the rule in text I could extract. I relied on source.
  History retention of the Storage provider is unread.
- **DBOS:** the default retention for finished workflows is unread, so "as long as the row" may have a clock under it.
- **Inngest:** docs only. Whether the same event id with another body is compared is not stated.
- **SQS:** the guide does not say whether a repeat inside 5 minutes extends the window. Not tested.
- **My run:** memory ledger only, no runner, no Cloudflare, no clock. The keyed id is my stand-in, `JSON.stringify`
  rather than RFC 8785. The window case is a model, not an engine. Six tests is a handful, not coverage. The test file
  is not in the repo; the cases above are the whole of it.
- **Our language's ergonomics:** no one has written a `key: [push, attempt]` line under time pressure. The 15 minute
  bar for it is untested.
- Not used: [flow-hardware.md](flow-hardware.md), as asked.
