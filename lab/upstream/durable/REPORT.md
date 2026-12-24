# R2: what Effect 4.2.2 already gives for durable state, identity, messaging and time

Status: in progress. The cluster and workflow sections are done. The other families are being filled in.

How to read the evidence: `effect/src/...` is `lab/node_modules/effect/src/...` (npm 4.2.2). `upstream/...` is the
clone at `/tmp/effect-upstream` (commit `dae59779`, also version 4.2.2, a few files newer than npm). A test name is a
test in this folder. Run them from `lab/` with `npx vitest run upstream/durable`.

## Cluster (`effect/cluster`)

All modules `@stability unstable`, `@since 4.0.0` (MessageRetention 4.1.3).

**What it is for.** Named, typed, addressable handlers ("entities") that are created when the first message for
`(entity type, entity id)` arrives, take messages from a mailbox, and can be moved between machines. Messages can be
saved before they are handled.

**Core API, as run** (`cluster.test.ts`, `kalfa-fit.test.ts`):

```ts
const Add = Rpc.make("Add", { payload: { id: Schema.String, n: Schema.Int }, success: Schema.Int, primaryKey: ({ id }) => id });
const Counter = Entity.make("Counter", [Add])
  .annotateRpcs(ClusterSchema.Persisted, true)        // the message is saved before it is handled
  .annotateRpcs(ClusterSchema.WithTransaction, true); // handler + reply in one storage transaction
const CounterLive = Counter.toLayer(Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;             // the state is yours: a table on the same client
  const { entityId } = yield* Entity.CurrentAddress;
  return Counter.of({ Add: ({ payload }) => /* read row, write row, return */ });
}));
const cluster = CounterLive.pipe(
  Layer.provideMerge(SingleRunner.layer({ runnerStorage: "memory" })), // one process, no network
  Layer.provideMerge(SqliteClient.layer({ filename })),
  Layer.provide(NodeCrypto.layerDigest));
const total = yield* (yield* Counter.client)("a").Add({ id: "m1", n: 2 });
```

**The four questions.**

1. *Does an Entity have built-in durable state?* No. It has a durable mailbox and stored replies, nothing else. The
   only per-entity state in the source is in-memory bookkeeping (`effect/src/cluster/internal/entityManager.ts:108-135`),
   and the upstream guide says "Entity handlers can keep in-memory state while the entity is active"
   (`upstream/ai-docs/src/80_cluster/10_entities.ts:29`). Test: "cluster: restart. SQL state and stored replies survive,
   entity memory does not".
2. *What happens to an in-flight message on restart?* A Persisted message with no stored reply is read again from
   storage and handled again. On start the runner takes its shards and clears the read claims
   (`effect/src/cluster/Sharding.ts:666`), so the replay is at once, then on every `entityMessagePollInterval` (default
   10 seconds, `effect/src/cluster/ShardingConfig.ts:259`). Tests (real kill, child process): "cluster crash,
   WithTransaction: the killed step leaves nothing, the runner replays the stored message once" and "cluster crash, no
   WithTransaction: the state write is kept and the replay adds it again (at least once)". A message that is not
   Persisted is lost.
3. *One process, SQLite, no network?* Yes. `SingleRunner.layer` needs only `SqlClient` and `Digest`
   (`effect/src/cluster/SingleRunner.ts:61-79`). Every test here runs that way on `node:sqlite` through
   `@effect/sql-sqlite-node`.
4. *No SQL at all?* Yes, with `TestRunner.layer` (memory messages, memory runner storage), and then nothing is on disk
   and a transaction is only a flag (`effect/src/cluster/MessageStorage.ts:1357`). Test: "cluster: TestRunner runs
   without SQL at all, but then nothing is on disk". There is no key-value or Redis message storage in `effect`.
   `MessageStorage.makeEncoded` (`effect/src/cluster/MessageStorage.ts:769`) is the seam for writing one.

**What it persists, and where.** Two tables, `cluster_messages` and `cluster_replies`
(`effect/src/cluster/SqlMessageStorage.ts:1216-1236`, `:1334-1343`), plus its own migrations table. Dialects: sqlite,
pg, mysql, mssql. Runner storage (who runs, who holds which shard) is memory or SQL. A third home exists outside
`effect`: `@effect/platform-cloudflare` 4.2.2 (`@stability experimental`, `@since 4.1.3`) runs one entity per Durable
Object with the object's SQLite as "the system of record" (`upstream/packages/platform/cloudflare/src/CloudflareCluster.ts`
header; tables in `src/internal/entityStorage.ts:38-56`). I read it. I could not run it here.

**Identity.** `(entity type, entity id)`, both strings. Nothing registers an instance. The shard is a hash of the id
(`effect/src/cluster/Sharding.ts:352`). A message is deduplicated by `entityType/entityId/tag/primaryKey`
(`effect/src/cluster/Envelope.ts:487-494`). Without a `primaryKey` there is no dedupe. Test: "cluster: the same primary
key twice runs the handler once and returns the stored reply".

**Delivery and atomicity, as the source states them.** The cluster source never says "at least once" or "exactly
once". What it says for `WithTransaction` (`effect/src/cluster/ClusterSchema.ts:62-87`): "Persisted requests save
success replies in the transaction and failure replies after rollback ... Handlers must tolerate retries." Also:
"Stream chunks are saved and delivered immediately, even if the transaction later rolls back." So: the handler can run
more than once, one final reply is stored, and state kept in the same SQL client lands once with it. Default
concurrency per entity is 1 (`effect/src/cluster/internal/entityManager.ts:391`). A handler that dies with a defect
restarts the entity and replays, forever by default (`Entity.ts:127-162`, option `defectRetryPolicy`), so a poison
message blocks its entity unless `disableFatalDefects` is set (the last clause is my reading).

**Messaging and time.**

- A handler sends to another entity with `Other.client`. A Persisted `{ discard: true }` send made inside a
  `WithTransaction` handler is saved in that transaction and announced after commit
  (`effect/src/cluster/Runners.ts:185-196`). Test: "cluster: a send inside a WithTransaction step is kept with the step
  and dropped with it". This is a transactional outbox for free.
- A payload with `[DeliverAt.symbol]()` is stored with a due time and delivered at the first poll after it, never
  early (`effect/src/cluster/DeliverAt.ts:25-37`). Test: "cluster: a DeliverAt message is a durable timer that survives
  a restart". Precision is the poll interval. I found no call that cancels one stored message.
- `ClusterCron.make` chains DeliverAt messages. A failed run "is logged and not retried"
  (`effect/src/cluster/ClusterCron.ts:83`). `Singleton.make` runs one effect on whoever owns a shard.
- `Entity.keepAlive` and `EntityResource` keep an entity resident. `EntityProxy` turns an Entity into an `RpcGroup` or
  an `HttpApi` group.

**Not there.** No link, no monitor, no supervisor tree, no hook on activation or passivation (the build effect runs on
each activation, its scope closes on passivation), no stream of "this instance started". `getRegistrationEvents`
reports entity types, not instances. No fencing of a state write by an "open count" as Kalfa's journal does: the guard
is a shard lock with a time limit (35 seconds, `effect/src/cluster/internal/shardLock.ts`), and with
`runnerStorage: "memory"` two processes on one file do not exclude each other
(`effect/src/cluster/RunnerStorage.ts:238-241`).

**Two traps that write a failure to disk.** A message for an entity type that is not registered within one minute gets
a stored defect reply (`effect/src/cluster/Sharding.ts:902-909`). A stored payload that no longer decodes gets a stored
`MalformedMessage` defect (`effect/src/cluster/internal/entityManager.ts:1077-1091`). Both matter for code that changes
under stored messages.

**Fit for "process with durable state, one message per step".** Close. Entity + Persisted + WithTransaction + one SQL
row per entity is that model, and it passes law 1 here (test: "law 1, entity + SQL state: stopping after every message
gives the same run as never stopping"). The misfit is that the state is not a declared, named, typed thing: it is
whatever SQL the handler writes.

## Workflow (`effect/workflow`)

All modules `@stability unstable`, `@since 4.0.0`.

**What it is for.** One long function per run, written as straight code, that can stop at named points and be run
again from the top later, with the results of finished named steps read back instead of done again.

**Core API, as run** (`workflow.test.ts`):

```ts
const Order = Workflow.make("Order", {
  payload: { id: Schema.String, amount: Schema.Int }, success: Schema.String,
  idempotencyKey: ({ id }) => id });                       // names one run
const Approval = DurableDeferred.make("approval", { success: Schema.String });
const OrderLive = Order.toLayer(Effect.fnUntraced(function* (payload, executionId) {
  const receipt = yield* Activity.make({ name: "charge", success: Schema.String, execute: charge(payload) });
  const by = yield* DurableDeferred.await(Approval);       // parks the run
  yield* DurableClock.sleep({ name: "cool-off", duration: "2 days" });
  return `${receipt}:${by}`;
}));
const executionId = yield* Order.execute({ id: "o-1", amount: 3 }, { discard: true });
const token = DurableDeferred.tokenFromExecutionId(Approval, { workflow: Order, executionId });
yield* DurableDeferred.succeed(Approval, { token, value: "ada" }); // from anywhere, later
```

**Engines.** Three, not one:

| Engine | Where | Keeps |
| --- | --- | --- |
| `WorkflowEngine.layerMemory` | `effect/src/workflow/WorkflowEngine.ts:742` | nothing on disk ("not suitable for production workflows that require durability") |
| `ClusterWorkflowEngine.layer` | `effect/src/cluster/ClusterWorkflowEngine.ts:1308` | everything as persisted cluster messages and replies, so any SQL the cluster supports |
| `CloudflareWorkflowEngine.layer` | `upstream/packages/platform/cloudflare/src/CloudflareWorkflowEngine.ts:236` | one Durable Object per run, on its SQLite, behind one alarm. Experimental. Not run here |

`WorkflowEngine.makeUnsafe` (`effect/src/workflow/WorkflowEngine.ts:516`) is the seam for a fourth.

**Replay model.** A run that parks stores a `Suspended` result. A wake runs the body again from the first line. Each
`Activity` looks up its stored result by `(execution id, activity name, attempt)` and returns it without running.
Tests: "workflow, memory engine: a parked run replays its body but not its finished activity" and "workflow, cluster
engine on a SQLite file: restart while parked, then answer. The charge is not repeated" (counts after the restart:
body 1, charge 0, ship 1). Only finished activities are kept: "If the activity suspends while awaiting child workflows
or a durable clock, its body runs again" (`effect/src/workflow/Activity.ts:133-137`). A kill in the middle of an
activity runs that activity again (my reading of `ClusterWorkflowEngine.ts:688-691`, `:932-941`; not probed with a
kill).

**Identity and idempotency keys.** Execution id = hash of `tag` and `idempotencyKey(payload)`
(`effect/src/workflow/Workflow.ts:341-342`). Executing the same payload again joins the same run. Inside a run,
activities, deferreds and clocks are found by their `name` string. `Activity.idempotencyKey(name)`
(`effect/src/workflow/Activity.ts:438`) gives a stable key to hand to an outside system.

**What "evolution" means here.** There is no version number and no upgrade step. The source's rule is: names are
storage keys. "Treat it like a database column name: refactor the code around it, but keep the string"
(`Activity.ts:138-140`). A renamed activity runs again, a renamed clock waits its full time again
(`DurableClock.ts:44-47`), a renamed deferred waits for a new answer (`DurableDeferred.ts:86-90`), a renamed workflow
tag orphans its runs (`Workflow.ts:455-460`). "Changed schemas must still decode results that are already stored. For
incompatible changes, use a new workflow tag and keep the old workflow registered until its executions finish"
(`Activity.ts:141-143`). Code between the named points may change freely, as long as it asks for the same names.

**Durable time.** `DurableClock.sleep` is in memory at or below 60 seconds by default and stored above it
(`effect/src/workflow/DurableClock.ts:85-87`, `:133-138`). On the cluster engine a stored clock is a DeliverAt message
to a clock entity (`ClusterWorkflowEngine.ts:1243-1272`). Test: "workflow: a durable clock longer than the threshold
survives a restart of the engine".

**DurableQueue.** A workflow hands an item to a `PersistedQueue` and parks until a worker answers through a deferred
token. "Delivery is at-least-once ... handlers must be idempotent." An item that runs out of attempts leaves the
workflow parked for good until someone requeues it (`effect/src/workflow/DurableQueue.ts:11-18`).

**Fit for Kalfa.** Two different answers.

- *As the process itself: misfit.* A process is an open-ended stream of messages. A workflow is one run with one
  result. Modeled as a loop with one named wait per message, every new message replays all the earlier ones. Test: "a
  workflow used as an inbox loop replays the whole history for every new message (quadratic)": 20 messages cost 21
  body starts and 231 loop passes. There is no "continue as new" in the source to cut the history (searched
  `effect/src/workflow` for it; not found).
- *As the record of outside work inside one step: good fit.* This is Kalfa's second law. Test pair (real kill): "law 2,
  entity handler does the outside work itself: a kill before the reply repeats the work" (2 calls) and "law 2, the
  outside work is a workflow Activity named by the message key: the kill does not repeat it" (1 call). Same job as
  `kalfa/program/src/Tool.ts`.
