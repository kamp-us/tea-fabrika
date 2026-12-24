# R2: what Effect 4.2.2 already gives for durable state, identity, messaging and time

## Verdict

**Upstream already has the hard half of a Kalfa process, if the store is SQL.** A cluster Entity with `Persisted` and
`WithTransaction`, its state in a row on the same `SqlClient`, and a workflow `Activity` around each piece of outside
work keeps both Kalfa laws here, under a real kill. It runs in one process on a SQLite file with no network. What
upstream does not have is the part that makes Kalfa an operating system: a declared named state, links, monitors,
supervisors, a ledger with named streams, and a rule for saved shapes that change. Every module in this report is
marked `@stability unstable`, and the Durable Object runtime is `experimental`.

So the owner's hypothesis holds for the step engine and fails for the process model. How sure: high for what was
probed on SQLite, low for Cloudflare, which was read and not run.

| Kalfa need | Best upstream fit | Gap Kalfa must own | Confidence |
| --- | --- | --- | --- |
| A named, typed protocol (inputs, outputs) | `Rpc.make` + `RpcGroup` / `Entity.make`; `Tool` + `Toolkit` for tools | `actions` lists, `needs` contracts, optional providers, `Program.inspect` shape | High (`protocol.test.ts`) |
| A process found again after a restart | Entity address `(type, id)`, created on first message | pids, names that move to another process, a new journal key per start | High for the address, medium for the gap |
| An inbox, one message per step, saved before and after | Entity, `Persisted`, concurrency 1: the message row is "before", the stored reply is "after" | Nothing on SQL. A non-SQL message store (the seam is `MessageStorage.makeEncoded`) | High (kill tests) |
| A safe resend of the same message | `primaryKey` on the Rpc: one handler run, the stored reply answers | Keeping replies long enough (`MessageRetention` deletes them, then the key runs again) | High |
| Named durable state | Nothing. A SQL row written by the handler (`Model`, `SqlSchema`), or `KeyValueStore.toSchemaStore` | `State.make(name, schema, default)`: the declaration, the per-process key, read and write inside the step | High that it is missing |
| State, sends and reply kept together per step | `WithTransaction` + persisted `discard` sends (an outbox) | Nothing on SQL. Everything on a store with no transaction | High (`cluster-messaging.test.ts`) |
| Outside work recorded once (law 2) | `Activity` in a workflow keyed by the message key | The wiring: a workflow engine beside the entity, the key rule | High (kill test) |
| Timers | A `DeliverAt` message to self, `DurableClock`, `ClusterCron` | Cancel. Precision is the poll interval (10 s default) | Medium |
| Links, monitors, supervisors, exit reasons | Nothing | All of it | Medium high (read, searched, no probe can prove absence) |
| The ledger: append-only named streams, writer-made entry id, expected revision, read after a revision, wait for growth | `EventJournal` is the nearest: an append log with typed handlers | Named streams, the writer's id, expected revision, cursors. Most of the ledger | Medium high |
| Two copies of one process: the newer wins | A shard lock with a time limit; final replies are checked against it | A fence counted by opens, as `Journal.TakenOver` does | Medium |
| A saved shape that changes | Nothing. The rule is "names are storage keys, old data must still decode" | The whole policy (version, refuse newer, wipe before release) | High |
| Memory, SQLite and Cloudflare homes | `TestRunner`, `SingleRunner`, `@effect/platform-cloudflare` | A check that the experimental Durable Object path holds the laws | Low for Cloudflare |
| A view of a process | `Atom` + `Reactivity` (runs with no UI) | Feeding it from the step's commit | Medium |
| Patches and undo of a state | `Schema.toDifferJsonPatch` (stable) | Storing them | High (`protocol.test.ts`) |

Both laws, with tests in `kalfa-fit.test.ts`: law 1 "law 1, entity + SQL state: stopping after every message gives the
same run as never stopping"; law 2 "law 2, the outside work is a workflow Activity named by the message key: the kill
does not repeat it", with its counterexample "law 2, entity handler does the outside work itself: a kill before the
reply repeats the work".

Facts about this folder: 10 test files, 53 tests, all pass; about 1,900 lines of probe code; no owned library code.
Nothing here is a design. Concepts a Kalfa built this way would still own are the right column above.

How to read the evidence: `effect/src/...` is `lab/node_modules/effect/src/...` (npm 4.2.2). `upstream/...` is the
clone at `/tmp/effect-upstream` (commit `dae59779`, also version 4.2.2, a few files newer than npm). A quoted test
name is a test in this folder. Run them from `lab/` with `npx vitest run upstream/durable`. Three helper agents read
source and wrote four of the probe files; I ran every test and checked the quotes I repeat here against the source.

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

## Event log (`effect/eventlog`)

All modules `@stability unstable`.

**What it is for.** Both things the brief asks about. It is an event log whose writes go through typed handlers (event
sourcing, with projections you keep yourself), and it is local-first sync: remotes are optional replicas with RPC
servers, encrypted or not (`effect/src/eventlog/EventLogRemote.ts`, `EventLogServer*.ts`).

**Core API, as run** (`eventlog.test.ts`):

```ts
const G = EventGroup.empty.add({ tag: "Added", primaryKey: (p) => p.id, payload: Added, success: Schema.Int });
const schema = EventLog.schema(G);
const H = EventLog.group(G, (h) => h.handle("Added", ({ payload, entry, conflicts }) => /* fold into a projection */));
const live = EventLog.layer(schema, H).pipe(
  Layer.provide(SqlEventJournal.layer()),
  Layer.provide(Layer.succeed(EventLog.Identity, { publicKey: "local", privateKey: Redacted.make(new Uint8Array(32)) })),
  Layer.provideMerge(SqliteClient.layer({ filename })));
const write = yield* EventLog.makeClient(schema);
yield* write({ event: "Added", payload });
const log = yield* EventLog.EventLog; // log.entries, log.writeMany, log.replay()
```

**What it persists, and where.** An entry is `{ id, event, primaryKey, payload bytes }`
(`effect/src/eventlog/EventJournal.ts:460`). Journals: memory (`EventJournal.ts:794`), IndexedDB (`:1240`), SQL
(`SqlEventJournal.ts:605`; sqlite, pg, mysql, mssql). No key-value journal. It needs no network and no crypto service
to run locally: a constant `Identity` is enough. Test: "eventlog: writes go through the handler, then into a SQLite
journal; no network or crypto needed".

**Identity.** An entry id is a UUID v7 the journal makes, ascending (`EventJournal.ts:377-386`). `primaryKey` is not a
unique key and not a dedupe key: it only pairs conflicts and groups compaction. Test: "eventlog: the same primaryKey
twice is NOT deduped: two entries, two handler runs, no conflict". A log is found again by its database and table
names and a store id that defaults to `"default"` (`EventLog.ts:580`). There is no registry of named logs.

**Delivery and atomicity, as the source states them.** "`write` encodes the event payload, runs the matching handler,
commits the entry only when the handler succeeds" (`EventLog.ts:102-104`). With the SQL journal the handler and the
entry share one transaction (`SqlEventJournal.ts:461-475`). Test: "eventlog: a failed handler commits no entry, and its
SQL writes on the journal's client roll back". With any other projection store: "the transaction commits before the
journal does, and the two commits are not atomic ... a local write is lost from the journal while its projection
changes remain" (`EventLog.ts:621-624`). A local write that fails "is not retried" (`:604`). "Replay handlers must
tolerate running more than once for the same entry" (`:620`).

**Restart.** Handlers do not run on restart. Test: "eventlog: after a restart the journal is read back, and handlers do
NOT run again by themselves". `log.replay()` or `{ replay: true }` runs every handler over the whole journal, and "the
projection must be empty first" (`EventLog.ts:151-152`). Test: "eventlog: `replay: true` (or log.replay()) runs every
handler again and rebuilds a projection" (a kept SQL total doubled from 5 to 10). There is no checkpoint per
projection, so no "replay only what I missed".

**Compaction.** `EventLog.groupCompaction` and `groupBatchCompaction` (`EventLog.ts:985`, `:908`) fold entries of one
key. They run on incoming remote batches, inside `replay`, and for a remote's history. Guess: the local journal is
never rewritten. We saw no code that does it.

**Schema evolution of events.** None built in. No version field. Test: "eventlog: there is no event version; an old
entry that no longer decodes makes replay die" (`SchemaError: Missing key at ["extra"]`). For a remote, such an entry
"stops sync from that remote until the app is updated" (`EventLog.ts:610-612`).

**Tie to reactivity.** `EventLog.groupReactivity(group, keys)` (`EventLog.ts:1071`) invalidates the `Reactivity` keys
of an entry's `primaryKey` after a write or a replay. That is the whole tie.

**Fit for Kalfa.** It is the closest upstream thing to Kalfa's ledger plus journal in one: append, handler and
projection in one SQL transaction. Misfits: one log per database (no named streams), no writer-made entry id so no
safe resend, no expected revision, no dedupe, no read "after revision N" for a projection, and the event is the whole
step (there is no "before and after" record, the handler either committed or did not). Not probed: remotes,
conflicts, compaction, IndexedDB, the servers, a kill between handler and commit.

## Reactivity (`effect/reactivity`)

All modules `@stability unstable`.

**What it is for.** `Atom` is a description of a piece of state or a derived value. An `AtomRegistry` holds the
values, the dependency graph and the fibers. `Reactivity` is a separate small service: keyed invalidation, in one
process, that caches nothing (`effect/src/reactivity/Reactivity.ts:2-4`).

**Core API, as run** (`reactivity.test.ts`):

```ts
const r = AtomRegistry.make();
const count = Atom.make(1).pipe(Atom.keepAlive);
const double = Atom.make((get) => get(count) * 2);
const byName = Atom.family((name: string) => Atom.make(0));
const rt = Atom.runtime(KeyValueStore.layerFileSystem(dir).pipe(Layer.provide(NodeFileSystem.layer), Layer.provide(NodePath.layer)));
const saved = Atom.kvs({ runtime: rt, key: "count", schema: Schema.Struct({ n: Schema.Int }), defaultValue: () => ({ n: 0 }) });
r.set(saved, { n: 41 });
yield* effect.pipe(Reactivity.mutation(["totals"])); // re-runs every Reactivity.query(["totals"])
```

**Does it run with no UI?** Yes, all of it, in plain Node. Only `windowFocusSignal` and `searchParam` touch `window`.
The UI bindings are separate packages (`upstream/packages/atom/{react,solid,vue}`).

**Identity and lifetime.** A value belongs to a registry, not to the atom (test: "atom: the value lives in the
registry, not in the atom; two registries do not share it"). `Atom.family` is a memo from argument to atom, compared
by `Equal`, held weakly (`effect/src/reactivity/Atom.ts:1604-1641`). Identity is the family function object plus the
argument, so nothing about it has a name that outlives the process. A node with no listener and no `keepAlive` is
dropped on the next task (test: "atom: with no listener and no keepAlive, a written value is dropped on the next
task").

**Persisted atom.** `Atom.kvs` (`Atom.ts:2844-2904`) is the only one, besides `searchParam`. It stores one key in any
`KeyValueStore` through your schema. Test: "atom.kvs: a value written to a file store is read back by a new registry
and a new layer". Three facts decide its fit:

- The write is fire and forget: `ctx.set(setAtom, value)` then `setSelf` (`Atom.ts:2899-2901`). In the test the file
  was still empty right after `set` returned.
- A stored value that no longer decodes is shown as the default, silently, and stays on disk (`Atom.ts:2886`; test:
  "atom.kvs: a stored value that no longer decodes is silently shown as the default, and stays on disk").
- One key per write. No transaction with anything else.

**Reactivity service.** `mutation`, `query`, `stream`, `invalidate`, `withBatch` (`Reactivity.ts:115-140`). Test:
"reactivity: a query runs again when a mutation invalidates its key". The same test holds a counterexample to "keyed":
an invalidation of `{ totals: ["b"] }` also re-runs a query on `{ totals: ["a"] }`, because both sides also register
the bare key (`Reactivity.ts:487-500`). `SqlClient.reactive` uses it, and invalidations inside `withTransaction` wait
for the commit (`effect/src/sql/SqlClient.ts:90-92`).

**Could "a named durable state" be an Atom outside a UI?** It runs, and it is the wrong tool. An Atom is a cache with
write-behind. Missing for a durable state: the write is not on disk when `set` returns, a store error goes to a result
nobody reads, a bad stored value is hidden, there is no transaction with the step or its messages, the state is
dropped unless mounted, and invalidation does not cross processes. Atoms fit the read side well: a view of a process
is "a derived atom over state, refreshed by a key", which is what Kalfa's views need. Not probed: AtomRpc, AtomRef,
Hydration.

## Persistence (`effect/persistence`)

All `@stability unstable`. CircuitBreaker is `experimental`.

**What each is for.**

- `KeyValueStore`: strings or bytes under a string key. `toSchemaStore(kvs, schema)` makes it typed
  (`effect/src/persistence/KeyValueStore.ts:963`).
- `Persistence`: a store of `Exit` values for `Persistable` requests, with a time to live per entry
  (`Persistence.ts:62`). `PersistedCache` puts a memory cache and a lookup in front of it.
- `Persistable`: `PrimaryKey` plus success and error schemas (`Persistable.ts:45`).
- `PersistedQueue`: a named work queue with attempts, delays and dedupe by id.
- `RateLimiter`, `CircuitBreaker`: memory and Redis only.

**Core API, as run** (`persistence.test.ts`):

```ts
const kvs = yield* KeyValueStore.KeyValueStore; // layerFileSystem(dir) + NodeFileSystem.layer + NodePath.layer
const notes = KeyValueStore.toSchemaStore(KeyValueStore.prefix(kvs, "note/"), Note);
yield* notes.set("a", note); const back = yield* notes.get("a"); // Option
const q = yield* PersistedQueue.make({ name: "jobs", schema: Job, maxAttempts: 2 });
yield* q.offer({ n: 1 }, { id: "a" });
yield* q.take((job, { id, attempts }) => work(job));
class GetQuote extends Persistable.Class<{ payload: { sku: string } }>()("GetQuote", { primaryKey, success, error }) {}
const cache = yield* PersistedCache.make(lookup, { storeId: "quotes", timeToLive: () => "1 hour" });
```

**Backends.**

| Module | memory | files | SQL | Redis | browser | Durable Object |
| --- | --- | --- | --- | --- | --- | --- |
| KeyValueStore | yes | yes | yes | no | yes (and IndexedDB in `@effect/platform-browser`) | no |
| Persistence | yes | through KVS | yes | yes | IndexedDB (platform-browser) | no |
| PersistedQueue | yes | no | yes | yes | no | yes (`@effect/platform-cloudflare`, experimental) |
| RateLimiter, CircuitBreaker | yes | no | no | yes | no | no |

**Is there a transaction or compare-and-set across keys?** No. Not across keys and not on one key. `modify` is a read
then a write (`KeyValueStore.ts:267-279`), the SQL layer does not wrap it, and there is no batch write. Test: "kvs:
two concurrent modify calls on one key lose an update (no compare-and-set)", on the real file store. `Persistence.set`
is last write wins. The only atomic multi-key writes are inside one backend call (one SQL statement, one Redis
script). This is the finding that rules out a Kalfa built on `KeyValueStore` alone.

**Identity.** A string key. `Persistence` uses store id plus `PrimaryKey.value(request)`. A queue item is its `id`.

**Guarantees, as the source states them** (PersistedQueue): "Delivery is at-least-once: a crash between handler
success and the acknowledgement redelivers the element, so handlers must be idempotent"
(`PersistedQueue.ts:11-12`). "If an element with the same id already exists in the queue, it will not be added again"
(`:88`). An attempt is counted when the item is claimed, so a process that dies still uses one (`:143`). After
`maxAttempts` the row is marked failed and stays. An offer made inside the caller's `sql.withTransaction` joins it.
Tests: "queue: same id offered twice is stored once; a failing handler is retried, then marked failed", "queue: an
offer inside a SQL transaction that rolls back is not enqueued", "queue: an item offered before a restart is taken
after it, from the same file", "queue: a worker that never settles loses the item when its lock expires
(at-least-once)". The last one uses a hung worker, not a killed process.

**Restart.** Tests: "kvs: a schema store on files survives a new layer on the same directory" and "cache: a PersistedCache result on SQLite survives
a restart; a stored failure does too".

**On a value that no longer decodes.** `KeyValueStore` schema store: `get` fails with `SchemaError`, nothing is
removed. `PersistedCache`: treated as a miss. `PersistedQueue`: the item is marked failed at once.

**Fit for Kalfa.** `PersistedQueue` is a good inbox for work handed between processes when one answer is enough and
order does not matter. It is not a process mailbox: no per-receiver order, no reply. `KeyValueStore` fits as the place
a `State` lives only when the step's atomicity comes from somewhere else.

## SQL (`effect/sql`)

All `@stability unstable`.

**Core API, as run** (`sql.test.ts`):

```ts
const sql = yield* SqlClient.SqlClient;                       // SqliteClient.layer({ filename })
yield* SqliteMigrator.run({ loader: Migrator.fromRecord({ "0001_create_teas": create }) });
yield* sql.withTransaction(Effect.gen(function* () { /* statements; a nested withTransaction is a savepoint */ }));
yield* sql.afterCommit(notify);
class Tea extends Model.Class<Tea>("Tea")({ id: Model.Field({ select: TeaId, update: TeaId, json: TeaId }), name: Schema.NonEmptyString }) {}
const repo = yield* SqlModel.makeRepository(Tea, { tableName: "teas", spanPrefix: "Teas", idColumn: "id" });
const all = SqlSchema.findAll({ Request: Schema.Void, Result: Tea, execute: () => sql`SELECT * FROM teas` });
```

**Transactions with fibers and interruption.** The transaction's connection rides in the fiber's context under a key
per client (`effect/src/sql/SqlClient.ts:874`). So:

- A nested `withTransaction` is a savepoint. Test: "withTransaction: a nested one is a savepoint; an inner failure that
  is caught undoes only the inner writes".
- A failure, a defect and an interruption all roll back (`SqlClient.ts:905-916`). Commit and rollback themselves cannot
  be interrupted. Test: "withTransaction: commits on success; rolls back on failure, on a defect and on interruption".
- A fiber forked inside shares the transaction. If it outlives it, its statements fail with a `SqlError` (`:110`).
  Test: "withTransaction: the connection rides in the fiber context, so a child fiber forked inside shares it".
- `afterCommit` runs after the outermost commit and never on rollback. "Callbacks are lost if the process exits before
  they run ... so work that must happen belongs in a table written in the same transaction" (`:207-209`). Test:
  "afterCommit: runs once the outermost transaction commits, and not at all on rollback".

**Model.** `Model.Class` now lives in `effect/schema`. It gives the select, insert, update and JSON variants of one
class. `SqlModel.makeRepository` gives insert, update, findById and delete. One snag we hit: with
`Model.GeneratedByDb` the id is not in the update variant, so `idColumn: "id"` does not type check.

**Migrator.** Migrations are named `<number>_<name>`, recorded in `effect_sql_migrations`, and the run is one
transaction. A migration runs only when its number is above the latest recorded one, so a lower number added later is
skipped without a word (read, not probed). Tests: "migrator: runs each migration once, records it, and a second run
does nothing", "migrator: a failing migration rolls back the whole run, its record included".

**SQLite drivers.**

| Driver | Engine | Transactions | Run here |
| --- | --- | --- | --- |
| `@effect/sql-sqlite-node` | `node:sqlite` `DatabaseSync`, WAL on, one connection | `BEGIN IMMEDIATE` | Yes |
| `@effect/sql-sqlite-do` | a Durable Object's SQLite | `storage.transaction()`, the async storage call, not transaction SQL (`upstream/packages/sql/sqlite-do/src/SqliteClient.ts:9`). It warns against timers inside a transaction | No |
| `@effect/sql-sqlite-wasm` | in memory, or a worker on OPFS | SQL | No |
| `@effect/sql-d1` | Cloudflare D1 | None: "Transactions, streaming queries, and `updateValues` are not supported" (`upstream/packages/sql/d1/src/D1Client.ts:8`) | No |

**Fit for Kalfa.** `withTransaction` is the one upstream thing that makes "the step's writes are kept together" true,
and cluster, the event log, the queue and the key-value SQL layer all join it. That is why every "almost entirely
upstream" build below needs a `SqlClient`. D1 cannot be that store.

## Declaring a protocol (`effect/rpc`, `effect/ai`)

Both `@stability unstable`.

- `Rpc.make(tag, { payload, success, error, stream, primaryKey })` (`effect/src/rpc/Rpc.ts:985-1035`) is one named
  request. `RpcGroup.make(...rpcs)` (`effect/src/rpc/RpcGroup.ts:419`) is a map by tag that can be read as data, given
  handlers with `toLayer`, and annotated with `annotate` and `annotateRpcs`. Annotations are a typed `Context`, which is
  how cluster hangs `Persisted` on a request. Middleware is a service.
- `Tool.make(name, { description, parameters, success, failure, failureMode, needsApproval })`
  (`effect/src/ai/Tool.ts:1583-1712`) and `Toolkit.make(...tools)`. Annotations `Readonly`, `Destructive`,
  `Idempotent`, `OpenWorld` are hints for the model side and change nothing when the tool runs. A Tool has no
  `primaryKey` and no stream option.
- Test: "rpc: an RpcGroup is a map of named requests, each with payload, success and error schemas" and "ai: a Toolkit
  is the same idea for tools, with parameters, success and failure schemas".

**Fit for Kalfa.** `Program.make(name, { args, inputs, events, outputs, startup, needs })` maps onto an `RpcGroup`
closely: inputs are Rpcs, outputs are success schemas, events could be a stream Rpc, `actions` could be an
annotation. `needs` (a service with a contract and optional members) has no upstream twin. This is a guess from
reading `kalfa/program/README.md`, not a port.

## Small parts

| Part | Stability | What it gives | Use for Kalfa |
| --- | --- | --- | --- |
| `PrimaryKey` | stable | `[symbol](): string` | The one shared idea of "this value's key" across Rpc, Persistable, events |
| `Schema.toDifferJsonPatch` | stable | A JSON patch between two typed values (`effect/src/Schema.ts:18868`) | Patches and undo. Test: "schema: toDifferJsonPatch gives a patch between two states, and the reverse diff is an undo" |
| `JsonPatch`, `Differ` | stable | add, remove, replace; no inverse function | Same |
| `LayerMap` | unstable | A key to a cached set of services, with idle release | "One runtime per process name" |
| `RcMap` | stable | Counted, scoped resources per key | Same, lower level |
| `ManagedRuntime` | stable | Build a layer once, run many effects | The host |
| `Reducer` | stable | A monoid fold, not a state reducer | None |
| `Optic` | stable | Lenses over immutable values | State updates, optional |
| `SubscriptionRef`, `TxRef`, `TxSubscriptionRef` | stable | Memory only. No persistence (searched the files for persist, KeyValue, FileSystem: nothing) | State inside one step |
| Schema versioning helper | none found | Searched `Schema.ts`, `schema/`, `SchemaTransformation.ts` for version, migrat, evolution | Kalfa owns it |

## Three ways Kalfa could be built almost entirely from upstream, and where each one breaks

### 1. The Entity is the process

A program is an `Entity`. Each input is a `Persisted`, `WithTransaction` Rpc with a `primaryKey`. State is a row per
entity on the same `SqlClient`. Outside work is an `Activity`. A timer is a `DeliverAt` message to self. A send to
another process is a `discard` send inside the step.

This is the one that works. It keeps law 1 and law 2 here. It breaks at:

- **SQL or nothing.** Without a `SqlClient` there is no real rollback, so no step. Kalfa's journal runs on a ledger
  that also lives in memory and in a Durable Object of its own. Upstream's answer on Cloudflare is a different shape
  (one Durable Object per entity) and is experimental.
- **No process model.** No link, monitor, supervisor, exit reason or "this instance started" event. Kalfa owns all of
  it, on top of an entity that upstream may passivate after a minute and build again.
- **State is not declared.** The handler writes SQL. A thin `State.make` over a row is small to own, and it is still
  owned.
- **Time is coarse.** Replays and timers wait for a poll (10 seconds by default; the probes set 100 to 200 ms). No
  cancel for a stored timer.
- **Changed code meets stored messages badly.** A payload that no longer decodes, or an entity type that is not
  registered within a minute, gets a failure written to disk as its reply. Kalfa's rule is to stop and say so, never
  to rewrite. Hot reload under stored messages needs care here.
- **Dedupe lasts as long as the reply row.** Without `MessageRetention` storage grows without bound; with it, an old
  key runs again.
- **Two copies.** With memory runner storage two processes on one file both run. With SQL runner storage the guard is
  a lock that times out, and upstream's own test shows a handler that runs twice when the reply is fenced late
  (`upstream/packages/platform/node/test/cluster-integration/Persistence.test.ts`; read by a helper, not run).
- **The journal is not yours to read.** `cluster_messages` and `cluster_replies` are internal tables. Kalfa's journal
  and ledger are also a record people and programs read.

### 2. The Workflow is the process

A program is one workflow run that loops: wait for message `i` on a `DurableDeferred`, apply it in an `Activity`.
State is the loop's local variables, rebuilt by replay.

It breaks at once, and by measurement:

- **Every message replays all earlier ones.** 20 messages: 21 body starts, 231 loop passes. Test: "a workflow used as
  an inbox loop replays the whole history for every new message (quadratic)". There is no "continue as new".
- **Identity by counter.** Each wait needs a unique name, so the names are `message/0`, `message/1`. That is state
  found by position in a run, which the lab rules out.
- **No state at rest.** Nothing to read, show or patch without running the body.
- **One answer per run.** A process has many inputs and outputs over its life.

Keep the workflow for what it is good at: one long job inside or beside a process, and the record of outside work.

### 3. The event log is the process

Each input is an event. The handler folds it into a projection row in the same SQL transaction. The journal is the
history. Remotes give sync between places for free.

It breaks at:

- **No safe resend.** The same key twice is two entries and two handler runs. Test: "eventlog: the same primaryKey
  twice is NOT deduped: two entries, two handler runs, no conflict". Kalfa would own dedupe.
- **One log per database.** No named streams, so no journal per process without a table per process or a filter on
  every read.
- **No mailbox, address, reply or timer.** It records what happened. It does not deliver.
- **Replay is all or nothing.** It needs an empty projection and has no cursor.
- **No record of outside work.** A handler that calls out and then fails has called out.
- **An old event that does not decode stops replay with a defect.**

It is the best upstream match for the read side and for sync, and the weakest for "one message per step".

### What the three have in common

Each one leans on `sql.withTransaction` for the step. Build 1 plus an `Activity` from build 2 covers the step engine.
None covers supervision, declared state, the ledger's stream rules or shape changes.

## What did not run, and the errors met on the way

- **Cloudflare, not attempted.** `@effect/platform-cloudflare`, `@effect/sql-sqlite-do` and D1 need workerd. It is not
  installed, and the lab's network limit is the npm registry for packages the folder declares. Read only.
- `Reactivity.query(keys, effect)` on the module threw `TypeError: Cannot read properties of undefined (reading
  'length')` at `effect/src/reactivity/Reactivity.ts:496`. The module function is `effect.pipe(Reactivity.query(keys))`.
  Only the service method takes the keys first.
- `Model.GeneratedByDb` for the id with `idColumn: "id"` did not type check (`Type '"id"' is not assignable ...`). The
  probe uses `Model.Field({ select, update, json })`.
- `DateTime.add(now, { millis: 1200 })` type checks as an error and at run time adds nothing, so the first timer probe
  fired at once. The key is `milliseconds`.
- `Toolkit` `handle` returns a `Stream` of results, not one result. The first probe read `.result` on it and got
  `undefined`.
- The earlier worker's probes ran but did not type check: `Type 'SqlError' is not assignable to type 'never'` on
  `Entity.toLayer` when the build effect can fail. Fixed with `Effect.orDie` on the table creation.

## What this cannot tell us

- **Nothing about Cloudflare was run.** `@effect/platform-cloudflare`, `@effect/sql-sqlite-do`, D1 and wasm were read
  in the clone, which is a few commits newer than npm 4.2.2. Whether the Durable Object entity runtime keeps the two
  laws is unknown. It is the first thing to probe next, with workerd.
- **No Redis, Postgres, MySQL or IndexedDB ran.** SQLite on `node:sqlite` only, one connection.
- **One machine.** Shard moves, two runners, lock expiry and fencing were read, not tried.
- **Absence is not proven.** "No link, no monitor, no continue-as-new, no schema versioning, no cancel for a stored
  message" come from searches and reading. I may have missed a name.
- **Kills were tried at one point each**: after the state write and before the reply (cluster), and after outside work
  and before the reply (entity with and without an Activity). Not during commit, not inside an activity, not in the
  queue or the event log.
- **Speed and size.** Nothing was measured but the replay count. The cost of a persisted message, of the poll, or of
  ten thousand entities on one SQLite file is unknown.
- **How stable "unstable" is.** The markers say the API may change. They do not say how often it has. The Cloudflare
  package is two patch releases old (`@since 4.1.3`).
- **The Kalfa side was skimmed.** I read `kalfa/program/README.md`, `Journal.ts`, the saved-state guideline and the
  ledger README. The fit column for links, monitors, supervisors, views and `needs` is a judgment from those, not
  from porting a program.
- **Three helper agents did part of the reading.** I checked the quotes I repeat and ran all the tests, but line
  numbers I did not open myself may be off by a few lines.
