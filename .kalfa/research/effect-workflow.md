---
summary: What Effect 4.2.1's Workflow engine (Workflow, Activity, DurableDeferred, DurableClock, DurableQueue, WorkflowEngine) and cluster Entity (Rpc, ClusterSchema, primaryKey, mailbox, passivation) do, read from the installed source, compared with @kalfa/program and the planned @kalfa/flow, with steal, avoid or open for each and answers on the flow runner, repeated messages, init and setup, and Tool.deferred; every claim cited
---

# Effect's Workflow and cluster Entity, read for `@kalfa/flow`

Question ([3494](https://github.com/kamp-us/tea-fabrika/issues/3494)): `@kalfa/flow` compiles a fabsh line into flow
data, a statechart as plain data, and one flow program runs it over long-lived `@kalfa/program` processes. Programs are
to be written in the shape of Effect's cluster `Entity`: `Program.make(name, { args, inputs, outputs })` declares one,
and `Build.toLayer(Effect.gen(...))` returns `Build.of({ ... })`, one handler per input. What do Effect's durable
Workflow engine and its cluster Entity do, and what should we take?

Read on 2026-12-08 from effect 4.2.1's source as installed (`node_modules/.pnpm/effect@4.2.1/node_modules/effect/`;
paths below start at `effect/`), its `ai-docs/src/80_cluster`, this repo at `110d87e5f`, and the prototype at
[`e7eaa0c37`](https://github.com/kamp-us/tea-fabrika/tree/e7eaa0c37093f747e6a9d7ae6c60ecf45dce08de/kalfa/program/prototype).
Every Effect module read here is marked `@stability unstable`. A line marked "my reading" is mine, not the source's.

## Answers

**(a) Build the flow runner on `@kalfa/program`, not on Effect's Workflow engine.** About 85% sure.

- Effect's Workflow is a replay engine. Each wake runs the workflow body again from the top, and saved activity results
  stand in for the work (`effect/src/workflow/WorkflowEngine.ts:788-878`, the rerun at line 828). Code between
  activities runs again, and Effect warns that side effects before a suspension can repeat
  (`effect/src/workflow/Activity.ts:134-140`). Our Recovery replays nothing from the start
  (`kalfa/program/GLOSSARY.md:112`).
- A workflow is code, an `Effect` handed to `toLayer` (`effect/src/workflow/Workflow.ts:142-161`). Flow must be data,
  checked before it runs and handed over by agents (0029). A function cannot be saved as data.
- A child workflow is call and return: the parent awaits one result, and the child ends
  (`WorkflowEngine.ts:529-626`). Our steps are long-lived processes that a flow sends many messages, such as a fix round.
- The durable engine needs cluster Sharding and a `MessageStorage`, which ships for SQL and for memory
  (`effect/src/cluster/ClusterWorkflowEngine.ts:1308-1316`; `MessageStorage.ts:1401`). Ours runs on the Ledger and a
  Durable Object runner.
- Decision [0004](../decisions/0004-tea-is-the-engine.md) already bans Workflow, Entity and Sharding from holding our
  state, after a trial gave two durable models side by side.
- What it costs: we build dedup, a durable first-wins race and answer keys ourselves. The pieces below show how.

**(b) Effect runs a repeated message twice too, unless its message type declares a key.** About 90% sure of the facts.

- A plain Entity message is volatile. Storage never sees it, it has no key, and every send runs the handler
  (`ai-docs/src/80_cluster/10_entities.ts:20-24`; `effect/src/cluster/ClusterSchema.ts:47-49`, default `false`).
- Dedup is opt in, per message type: mark the Rpc `Persisted` and give it `primaryKey(payload)`
  (`effect/src/rpc/Rpc.ts:984-1016`). The storage key is `entityType/entityId/tag/key`
  (`effect/src/cluster/Envelope.ts:487-494`). Saving a second request with that key answers `Duplicate`
  (`effect/src/cluster/MessageStorage.ts:1143-1163`). The sender then gets the first request's saved reply, or joins it
  while it still runs, and the handler does not run again (`effect/src/cluster/Runners.ts:226-256`).
- Effect never compares values to drop a repeat. The message type's author says which fields make two messages the same.
  That fits [0121](../decisions/0121-flow-replaces-the-runtime-pipe.md)'s "no repeat dropping" in the runtime.
- For us: let an input declare a key, and build the inbox entry id from the tag and that key. The Ledger already keeps
  nothing new for the same id and body (`kalfa/ledger/GLOSSARY.md:21-26`). Today a send's id comes from the sender's
  step (`kalfa/program/src/internal/ledgerInbox.ts:39-62`), so the same push from two steps lands twice. About 75% sure
  of this fix; the open parts are under Top lessons.

**(c) Keep setup per wake and read-only, and make init the `started` message.** About 80% sure.

- Effect builds an entity's handlers (its setup) once per activation, not before each message
  (`effect/src/cluster/internal/entityManager.ts:251` and `360-365`). It builds them again after a defect restart
  (`entityManager.ts:555-560`, `586-599`) and after passivation, when the next message wakes it
  (`effect/src/cluster/internal/entityReaper.ts:40-47`, `63-65`). The prototype's "setup ran 8 of 8" comes from its thin
  layer, which runs setup inside each message's handler (`variant-a-program.ts:89-97`, my reading).
- Our Cloudflare runner keeps nothing in memory between wakes (`kalfa/program/GLOSSARY.md:405-415`), so for us every wake
  is a new activation. Setup must only read args and services. Its type should forbid State writes and Tool uses, which
  the prototype's `toLayer` type does not do yet.
- Effect has no init step for an entity. State made in setup lives in memory and is gone after passivation
  (`ai-docs/src/80_cluster/10_entities.ts:29-31`). Its durable "once per life" is a saved message with a fixed key: the
  workflow entity's `run` message has `primaryKey: () => ""` (`ClusterWorkflowEngine.ts:1201-1216`), and a second
  `execute` with the same id joins the first run (`WorkflowEngine.ts:893-919`).
- So `started` is right: a message the runtime sends once, with a fixed key, through the inbox. It is a step, so a Tool
  in it works and a confirmed step never runs twice. A second start that answers `already_started` sends no second one.

**(d) `Tool.deferred` is `DurableQueue.process`, not bare `DurableDeferred`.** About 80% sure.

- The same: a named wait for a typed later answer, success and error schemas, saved once it lands, and completed by
  `succeed` or `fail` with a token (`effect/src/workflow/DurableDeferred.ts:89-119`, `790-887`).
  [0052](../decisions/0052-outside-work-is-a-tool.md) already mirrors this.
- Different, the return path: `DurableDeferred.await` suspends the workflow. The answer wakes it, the body runs again
  from the top, and this time the await reads the answer (`DurableDeferred.ts:156-181`; `WorkflowEngine.ts:389-404`).
  Our answer is a new message, so a new step.
- Different, the hand-off: a `DurableDeferred` sends nothing. `DurableQueue.process` does what our deferred tool does: it
  makes a key, makes a token, offers the work with that key on every replay, and awaits
  (`effect/src/workflow/DurableQueue.ts:192-256`). Our deferred tool resends its hand-off on each wake the same way
  (`kalfa/program/GLOSSARY.md:152-157`).
- Copy: the first answer for a wait wins and later ones are dropped (`WorkflowEngine.ts:1005-1009`;
  `ClusterWorkflowEngine.ts:976-977`, `1109-1118`). Copy a fresh wait per retry attempt (`withActivityAttempt`,
  `DurableDeferred.ts:111-117`). Copy the durable first-wins race (`DurableDeferred.ts:431-456`).
- Do not copy: Effect's token is base64 JSON of three names with no sender check (`DurableDeferred.ts:503-520`), and a
  dead-lettered queue item leaves the workflow parked forever (`DurableQueue.ts:11-16`). 0052 checks the sender when
  the answer is saved; keep that.

## Top lessons

1. **Steal: a declared key on an input.** An input says which fields make two messages one, like Rpc's `primaryKey`.
   The key builds the inbox entry id, so the second push is never kept. Open: the Ledger refuses the same id with another
   body (`kalfa/ledger/GLOSSARY.md:23-25`), but Effect keeps the first and ignores the body. A refusal would reach the
   sender as a failure. Open too: a name restarted under a new start id keeps the same inbox stream, so the key may need
   the start id.
2. **Steal: the first answer wins.** A deferred tool's answer is keyed by its use's key, and a second answer is dropped.
   This also covers the prototype's repeated `pushed`, once a `pushed` carries the key of the `Write` use it answers.
3. **Steal: once per life is a keyed message.** `started` carries a fixed key, the way the workflow `run` message does.
4. **Keep: setup per wake, read-only by type.** Effect reruns setup on every activation and after every defect restart.
5. **Avoid: replay.** It forces deterministic code between saved results, and Effect lists the ways it breaks
   (`Activity.ts:174-183`). 0004 already chose saved states over replay.
6. **Steal for Call: every answer is a keyed message back.** Effect's Entity replies to a waiting fiber. To hear a child
   later, the workflow engine sends the parent a `resume` message keyed by child and attempt
   (`ClusterWorkflowEngine.ts:1152-1173`). Our Call, designed but not built (`kalfa/program/GLOSSARY.md:263`), should
   do the same.
7. **Steal for gates: a durable first-wins race.** `DurableDeferred.raceAll` saves the winner under a name, so a restart
   cannot pick another winner. The XState v6 notes on 3494 found no first-wins join there.
8. **Open: undo.** `Workflow.withCompensation` runs an undo for each finished top-level part when the whole run fails
   (`Workflow.ts:987-1046`). A stopped flow may need to close what it opened.
9. **Keep ours: a defect is no answer, and restarts run out.** Effect saves an activity's defect as its result by
   default (`Workflow.ts:1074-1079`, used at `768-770`) and restarts a failing entity forever
   (`effect/src/cluster/Entity.ts:158-167`).

## 1. Workflow, Activity, DurableDeferred, DurableClock and the engine

### Declaring a workflow

`Workflow.make(tag, { payload, idempotencyKey, success, error })` declares one (`effect/src/workflow/Workflow.ts:459-491`).
Payload, success and error are schemas; success is `Void` and error is `Never` when left out. `toLayer(execute)`
registers the body with the engine (`Workflow.ts:142-161`, `416-420`). The execution id is the first 32 hex characters
of SHA-256 over `tag length:tag:idempotencyKey(payload)` (`Workflow.ts:342-343`;
`effect/src/workflow/internal/crypto.ts:9-21`). `execute` returns the typed success or error, or only the id with
`discard: true` (`Workflow.ts:98-111`).

- **Steal:** a run's id comes from its name and a key the declaration picks from the payload. Starting the same flow
  twice is then the same run, which our `already_started` already means for a process name.
- **Avoid:** the body as code. Our flow is data (0029).

### Replay and suspension

A run's result is `Complete` with an `Exit`, or `Suspended` (`Workflow.ts:514`, `569-571`, `646-652`). To wait, the
body marks the instance suspended and interrupts its own fiber (`Workflow.ts:1056-1061`). On a wake the engine runs the
body again from the top with a fresh instance (`WorkflowEngine.ts:788-878`, line 828). An outside answer that lands
while the run is live interrupts it, and the replay reads the answer (`WorkflowEngine.ts:389-404`). Suspension waits for
running activities to finish first (`Workflow.ts:807-833`, `890-901`).

- **Avoid:** this whole model, as (a) says. Ours keeps states and reruns only an unconfirmed step.

### Activities: at most once, and retries

`Activity.make({ name, success, error, execute })` is an Effect the engine runs once and saves
(`Activity.ts:145-156`). In memory it is saved under `executionId/name/attempt` (`WorkflowEngine.ts:954-985`, the id at
956). On the cluster engine an activity is a saved message the workflow entity sends to itself, keyed `name/attempt`
(`ClusterWorkflowEngine.ts:918-924`, `1086-1107`). A success and a typed failure are saved; an interrupt-only exit is
not, so the activity runs again (`WorkflowEngine.ts:981`). An interrupted activity is retried up to 10 times with
backoff, then dies (`effect/src/workflow/internal/activity.ts:74-97`). `Activity.retry` with a schedule numbers each
attempt and sleeps on a durable clock between them (`Activity.ts:352-395`).

- **Keep ours:** a Tool's answer is keyed by its use number in the step (`kalfa/program/src/internal/tool.ts:53-58`,
  `75-87`), and a rerun that uses another tool at that number dies (`tool.ts:136-142`). Effect keys by name, so two
  activities with one name in one run share one saved result (my reading of `WorkflowEngine.ts:956-964`). Both work;
  ours catches drift.
- **Keep ours:** a defect keeps nothing and the step runs again (`tool.ts:107-108`). Effect saves defects by default
  (lesson 9).
- **Open:** a retry with numbered attempts, each its own saved use, for a deferred tool whose hand-off can be refused.

### Idempotency keys

`Activity.idempotencyKey(name, { includeAttempt })` hashes the execution id, the attempt when asked, and the name
(`Activity.ts:432-448`). `DurableQueue.process` builds its queue item id from it (`DurableQueue.ts:225`).

- **Same as ours:** a tool's key is built from the step's delivery id and the use number, the same on every rerun
  (`kalfa/program/GLOSSARY.md:146-150`).

### Waiting for an outside answer

`DurableDeferred.make(name, { success, error })` declares a wait (`DurableDeferred.ts:89-119`). `await` reads a saved
answer, or suspends the run (`DurableDeferred.ts:156-181`). `token` names the workflow, the execution and the wait,
as base64 JSON (`DurableDeferred.ts:503-520`, `583-592`); `succeed`, `fail` and `done` complete it from anywhere with
that token (`DurableDeferred.ts:719-887`). The first answer saved wins (`WorkflowEngine.ts:1005-1009`; the cluster's
`deferred` message is keyed by the wait's name, `ClusterWorkflowEngine.ts:1109-1118`, comment at 976-977).
`DurableClock.sleep` is a wait plus a scheduled answer (`effect/src/workflow/DurableClock.ts:93-138`); waits of 60
seconds or less run in memory (`DurableClock.ts:80-83`). `DurableQueue.process` offers work with a key and a token,
then awaits; a worker completes the token; delivery is at least once (`DurableQueue.ts:1-19`, `192-256`).

- **Steal:** first answer wins; a fresh wait per attempt; the durable race.
- **Avoid:** a token that proves nothing about the sender; a parked run with no answer for a dead letter.

### Child workflows

Inside a workflow, `execute` starts or joins a child and links it: interrupting the parent interrupts the child unless
it is `detached` (`WorkflowEngine.ts:566-575`). The parent suspends while the child is suspended
(`WorkflowEngine.ts:587-596`). A child's interrupt reaches the parent as a defect it can catch
(`WorkflowEngine.ts:597-600`). A run cannot await itself (`WorkflowEngine.ts:557-564`). On the cluster a finished child
wakes its parent with a `resume` message keyed by the child and attempt (`ClusterWorkflowEngine.ts:1152-1173`).

- **Same as ours:** links, and a parent hearing how a child ended (our Down message).
- **Steal:** a wake message keyed by who sent it and which attempt, so a repeat wake is one wake.

### Errors and interruptions

A workflow's typed error is a `Complete` failure the caller gets with its type (`Workflow.ts:98-111`). By default the
engine saves a defect as the result (`CaptureDefects`, `Workflow.ts:1074-1079`). With `SuspendOnFailure`, any failure parks the
run until someone calls `resume` (`Workflow.ts:1081-1102`). `interrupt` replays the run to run its finalizers and undo
steps (`WorkflowEngine.ts:934-950`; `Workflow.ts:947-965`, `987-1046`).

- **Same idea as ours:** a restart policy that runs out stops and waits for a person (`kalfa/program/GLOSSARY.md:85-90`).

## 2. Cluster Entity

### Declaring an entity

`Entity.make(type, [rpcs])` groups `Rpc.make(tag, { payload, success, error, primaryKey })` definitions into one
protocol (`effect/src/cluster/Entity.ts:529-541`; `Rpc.ts:984-1016`). `toLayer(build, options)` takes the handlers, or
an Effect that builds them, and `of` checks one handler per tag (`Entity.ts:136-179`, `262-266`). Setup may read the
entity's own address (`Entity.ts:553-556`). This is the shape the owner picked for programs, and the prototype proved
it type-checks without handlers.

- **Steal (done):** the declaration stands alone, and `of` catches a missing or extra handler.
- **Steal:** the input declaration carries its key and its annotations, the way an Rpc does.

### ClusterSchema annotations

- `Persisted`: save the message in storage; default `false` (`ClusterSchema.ts:36-49`).
- `WithTransaction`: run the handler inside the storage's transaction (`ClusterSchema.ts:51-88`).
- `Uninterruptible`: `true`, `"client"` or `"server"` (`ClusterSchema.ts:90-107`).
- `InterruptOnTermination`: interrupt a long request when the entity shuts down; a saved one resumes under the next
  owner (`ClusterSchema.ts:109-128`).
- `ShardGroup`, `ClientTracingEnabled` and `Dynamic` (per-request annotations) (`ClusterSchema.ts:187-230`).

Our inbox is always saved, so `Persisted` is always on for us. `WithTransaction` is close to our confirmed step, whose
writes are kept together.

### Keys and dedup

See answer (b). One more case: a request id already running or done on this runner answers `AlreadyProcessingMessage`
(`entityManager.ts:775-786`).

### Mailbox, order and `Rpc.fork`

One message at a time per entity by default (`entityManager.ts:372`). `Rpc.fork` lets one handler run beside the others
(`ai-docs/src/80_cluster/10_entities.ts:39-46`; `effect/src/rpc/RpcServer.ts:317-319`). A full mailbox answers
`MailboxFull` (`entityManager.ts:827-831`).

- **Same as ours:** one step at a time. **Open:** a forked handler breaks "one step at a time"; we have no need yet.

### Passivation and what reruns on wake

`maxIdleTime` stops an entity with no live requests after that long (`entityReaper.ts:63-65`); `keepAlive` holds it
(`Entity.ts:816-830`). The next message builds it again, setup included (answer (c)). The workflow engine uses 10
seconds, since all its state is saved (`ClusterWorkflowEngine.ts:1195-1199`).

### A handler's failure and the sender

The reply is the handler's `Exit`, typed by the Rpc's error schema, and a saved message's reply is saved
(`entityManager.ts:376-420`). A defect restarts the entity and replays its in-flight requests
(`entityManager.ts:333-342`, `555-560`), with backoff that never stops (`Entity.ts:158-167`); `disableFatalDefects` fails
only that request (`Entity.ts:153-157`).

- **Open, a known gap:** our `Process.send` answers only `NoProcess`, so a refusal at the reader's door never reaches
  the sender. Effect gives every message a typed reply.

### Sending to itself and to others

A handler gets a client for any entity with `Entity.client` (`Entity.ts:125-134`). A `discard` send does not wait, and a
saved one is acknowledged once saved (`effect/src/cluster/Sharding.ts:1710-1716`). The workflow entity sends messages
to itself: its `activity` handler forks, and the entity runs two at a time (`ClusterWorkflowEngine.ts:681-728`, `788`).
A self-send that waits for its reply under the default of one at a time would wait on itself (my reading, not tested).
There is no "reply comes later as a message": a reply goes to the waiting fiber, and a saved reply is read again by a
duplicate request (lesson 6).

## 3. Typed composition in Effect itself

I found none. `Graph` is a data structure with traversal and Mermaid output, and it runs nothing
(`effect/src/Graph.ts:1-11`, `5657`). `ExecutionPlan` is a list of fallback steps for one Effect
(`effect/src/ExecutionPlan.ts:1-11`). A search of `effect/src` for a state machine or statechart found nothing. In
Effect, workflows compose as code inside a body (`execute`, `Effect.all`, `DurableDeferred.raceAll`). The closest thing
to our layering is the cluster engine: a workflow runs as an entity whose messages are `run`, `activity`, `deferred`,
`resume` and `parent` (`ClusterWorkflowEngine.ts:1201-1222`). Our flow over programs is the same idea with data instead
of code.

## What this cannot tell us

- Nothing here ran. Every claim is from reading the source; the self-send wait and the same-name activity merge are my
  reading.
- The SQL storage and the Sharding code were read only where cited, not whole.
- `DurableClock.ts:72-74` names a Cloudflare Durable Object engine for workflows. It is not in this package, and it was
  not read.
- Whether a keyed inbox id works with the Ledger's admission, quotas and the live-name check needs a test.
- These modules are unstable and may change in the next Effect release.

## Sources

- effect 4.2.1, `src/workflow/`: `Workflow.ts`, `Activity.ts`, `DurableDeferred.ts`, `DurableClock.ts`,
  `DurableQueue.ts`, `WorkflowEngine.ts`, `internal/activity.ts`, `internal/crypto.ts`. Upstream:
  [Effect-TS/effect-smol](https://github.com/Effect-TS/effect-smol).
- effect 4.2.1, `src/cluster/`: `Entity.ts`, `ClusterSchema.ts`, `ClusterWorkflowEngine.ts`, `Envelope.ts`,
  `MessageStorage.ts`, `Runners.ts`, `Sharding.ts`, `internal/entityManager.ts`, `internal/entityReaper.ts`;
  `src/rpc/Rpc.ts`, `src/rpc/RpcServer.ts`; `ai-docs/src/80_cluster/10_entities.ts`.
- This repo: [`kalfa/program/GLOSSARY.md`](../../kalfa/program/GLOSSARY.md),
  [`kalfa/program/src/internal/tool.ts`](../../kalfa/program/src/internal/tool.ts),
  [`kalfa/program/src/internal/ledgerInbox.ts`](../../kalfa/program/src/internal/ledgerInbox.ts),
  [`kalfa/ledger/GLOSSARY.md`](../../kalfa/ledger/GLOSSARY.md), decisions
  [0004](../decisions/0004-tea-is-the-engine.md), [0029](../decisions/0029-agents-hand-over-flows.md),
  [0052](../decisions/0052-outside-work-is-a-tool.md),
  [0121](../decisions/0121-flow-replaces-the-runtime-pipe.md).
- The prototype at
  [`e7eaa0c37`](https://github.com/kamp-us/tea-fabrika/tree/e7eaa0c37093f747e6a9d7ae6c60ecf45dce08de/kalfa/program/prototype):
  `README.md`, `variant-a-program.ts`, `variant-a-build.ts`, `shared.ts`, `input.ts`.
