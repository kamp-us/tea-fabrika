# What Effect 4.2.2 gives for each Kalfa semantic

**Answer first.** Effect 4.2.2 gives, whole or in large part, 8 of the 14 semantics below: durable step recovery, a
durable inbox with dedupe, durable timers, quick and deferred tools, atomic step writes on SQL, a single-owner lock, a
Cloudflare Durable Object runner, and the "replay never repeats outside work" law for recorded results. It gives
nothing for 4: links, monitors and exit signals, supervisors with durable restart limits, permission refusals, and
moving a live process across a code change. It gives part for 2: named persisted state (a typed key and value store,
but no state that belongs to a step) and views (in-process invalidation only).

The catch in the "gives" rows is the same each time. Effect's guarantee is **at least once with stored results**, and
it becomes exactly once only when the handler's own writes share the SQL transaction of the message store
(`ClusterSchema.WithTransaction`). State is the handler's own business. No module owns "the named states of a process".

How I know: paths are under `lab/node_modules/effect/src/` (version 4.2.2) unless they start with `upstream:`, which is
the clone of `Effect-TS/effect` at commit `dae5977` (Dec 24 2026, `packages/platform/cloudflare/package.json` says
4.2.2). The clone worked. "Probe" means the other worker's runnable tests in `lab/upstream/durable/`. I ran no tests
of my own.

## The table

| # | Semantic | Verdict | Module and file:line | What is missing or different |
| --- | --- | --- | --- | --- |
| 1 | A step is journaled before and after. A confirmed step never runs twice. A crashed step is recovered. | **Gives part** (gives it whole only with a SQL transaction) | `cluster/ClusterSchema.ts:47` `Persisted`, `:92` `WithTransaction`; `cluster/MessageStorage.ts:178-193` `unprocessedMessages`; `workflow/Activity.ts:151` `make` | Message stored before the handler, reply stored after. A crashed handler is replayed. Without `WithTransaction` the replay repeats the handler's writes ("Handlers must tolerate retries", `ClusterSchema.ts:69`). An `Activity` body that was cut mid-way runs again (`Activity.ts:136-139`). |
| 2 | All writes of one step (several states, messages out, events) commit together or not at all. | **Gives part** | `sql/SqlClient.ts:169` `withTransaction`; `cluster/MessageStorage.ts:272` `withTransaction`; `Effect.ts:27532` `tx` | Atomic only for writes that go through the one `SqlClient` of the message store. Stream chunks are saved even if the transaction rolls back (`ClusterSchema.ts:83-84`). `Effect.tx` and `TxRef` are memory only (`TxRef.ts:1-13`), nothing is saved. Messages sent to other entities inside the handler: I could not confirm they join the transaction. |
| 3 | Named persisted state with a schema and a default. Schema change of saved values. | **Gives part** | `persistence/KeyValueStore.ts:896` `SchemaStore`, `:963` `toSchemaStore`, `:644` `layerSql`; `persistence/Persistence.ts:62`; `reactivity/Atom.ts:2844` `kvs` | A typed key and value store, no more. No default at the store level except `Atom.kvs`. No tie to a step or an entity: an Entity has no state of its own (probe `cluster.test.ts:33`: "Nothing in Entity does this for it"). No migration of saved values: "Changed schemas must still decode results that are already stored" (`Activity.ts:143-145`). `sql/Migrator.ts` migrates tables, not values. |
| 4 | Single owner with fencing: the newest open owns the journal, an older holder's writes are refused. | **Gives part** | `cluster/RunnerStorage.ts:58-91` `acquire`, `refresh`, `release`; `cluster/SqlRunnerStorage.ts:232-237, 366-372`; `cluster/ShardingConfig.ts:81-95`; `cluster/Singleton.ts` | A shard lock with expiry, and advisory locks on PostgreSQL and MySQL. It is a lease, not a fence: `SqlMessageStorage.ts` has no owner, runner or epoch check on any write (a case-blind search for `owner`, `runner`, `fenc`, `epoch` finds only comments). The rule is "oldest holder keeps it until it expires", the reverse of Kalfa's "newest open wins". On Cloudflare the Durable Object itself is the single owner. |
| 5 | Durable inbox: ordered per process, dedupe by id, handled once, admission checks. | **Gives** (admission: schema only) | `cluster/MessageStorage.ts:289, 354-357` `SaveResult.Duplicate`; `cluster/SqlMessageStorage.ts:648-946` `ORDER BY rowid ASC`; `cluster/Entity.ts:737` `concurrency ?? 1`; `rpc` `primaryKey` | Dedupe by `primaryKey` returns the stored reply and does not run the handler again (probe `cluster.test.ts:87-97`, also after restart `:114-132`). One message at a time per entity by default. Admission is the payload schema and nothing else: no "who may send" check. |
| 6 | Process identity: names, pids, a registry, start and stop, links, monitors, exit signals with reasons. | **Does not give** (address only) | `cluster/EntityAddress.ts`, `cluster/EntityId.ts`, `cluster/Entity.ts:553` `CurrentAddress` | An entity is found by type plus id and is built on first message. No registry to list, no pid apart from the address, no explicit start or stop, no links, no monitors, no exit signal. A search for `monitor` and `link(` in `cluster/` and `workflow/` finds only metrics and internals. A workflow has parent and child executions and `interrupt` (`workflow/WorkflowEngine.ts:139`), which is the nearest thing. `Fiber` and `Supervisor.ts` are memory only. |
| 7 | Supervisors with restart strategies and restart limits that survive restarts. | **Does not give** | `cluster/Entity.ts:157-167` `disableFatalDefects`, `defectRetryPolicy` | One entity is restarted after a defect with a backoff, and "restarts never stop". The backoff is in memory and resets when a request completes. No supervisor tree, no one-for-all, no restart limit, nothing saved. |
| 8 | Durable timers. | **Gives** | `workflow/DurableClock.ts:103` `sleep`; `cluster/DeliverAt.ts`; `cluster/ClusterCron.ts`; `cluster/ClusterWorkflowEngine.ts:1260` `ClockEntity` | A sleep shorter than `InMemoryThreshold` (`DurableClock.ts:85, 133`) is not durable by default. `DurableClock` works only inside a workflow. For an entity, a timer is a persisted message to itself with `DeliverAt`. No cancel by name that I found. |
| 9 | Tools: a quick call recorded once and replayed. A deferred answer that arrives later from an agent or person. | **Gives** | `workflow/Activity.ts:151` `make`; `workflow/DurableDeferred.ts:96` `make`, `:590` `token`, `:726` `done`, `:797` `succeed`; `workflow/DurableQueue.ts` | Only inside a workflow. The recorded result is replayed, but a call cut before its result was saved runs again (at least once). `DurableDeferred` with a token is a close match for a deferred tool: a string token, completed from outside, typed result. |
| 10 | Views: a read projection of one process's state that a page follows live. | **Gives part** | `reactivity/Reactivity.ts:1-11`; `reactivity/Atom.ts`; `reactivity/AtomRpc.ts`; `eventlog/EventJournal.ts:162` `changes`; `rpc` streams | `Reactivity` is "process-local invalidation" and "does not cache values itself". No projection of an entity's state, no saved cursor, no replay of missed entries for a page. `eventlog` has a change feed and sync, but it is a separate offline-first model with its own journal, not the entity's. |
| 11 | Versions: a live process survives a code change, a program version is pinned, a service change is carried. | **Does not give** | `workflow/Activity.ts:140-145` (a warning, no mechanism) | Nothing named version in `workflow/` or `cluster/Entity.ts`. The advice is "use a new workflow tag and keep the old workflow registered until its executions finish". That is the same rule as Kalfa's "give the changed program a new name". |
| 12 | A permission refusal rolls back the step's writes. | **Does not give** (the rollback part comes from row 2) | `cluster/ClusterSchema.ts:65-66` | No permission concept. A typed failure under `WithTransaction` rolls back and stores the failure reply (probe `cluster.test.ts:99-112`). Who is blamed, and what a refusal looks like to the sender, are Kalfa's. |
| 13 | Runs on Cloudflare Durable Objects and sleeps between wakes. | **Gives** (in a separate package, marked experimental) | `upstream:packages/platform/cloudflare/src/CloudflareCluster.ts`, `CloudflareWorkflowEngine.ts`, `CloudflareDurableObjects.ts`, `CloudflareDurableObjectPrograms.ts`; `upstream:packages/sql/sqlite-do` | `@effect/platform-cloudflare@4.2.2` is on npm with these files (I listed the tarball). Not installed in the lab. One entity or one workflow execution is one Durable Object, state on its SQLite, one alarm. Since 4.1.3, `@stability experimental`. I did not run it. |
| 14a | Law: a stop at any step is the same run as no stop. | **Gives part** | `cluster` `Persisted` + `WithTransaction`; `workflow` replay | Holds for what is in the SQL transaction or in stored activity results. Does not hold for memory inside the entity (probe `cluster.test.ts:114-132`: "entity memory does not" survive) or for writes outside the transaction (probe `cluster-crash.test.ts:24-33`: total 10, not 5). The author must put all state in SQL. Nothing checks it. |
| 14b | Law: a replay never repeats work only the outside world can do. | **Gives part** | `workflow/Activity.ts:151`; `workflow/DurableDeferred.ts`; `Activity.ts:385` `idempotencyKey` | A finished activity is never run again, and a deferred answer is recorded once. An activity cut before its result was saved does run again. Upstream says to make it idempotent and hands out a key for that (`Activity.ts:136-139, 385`). `PersistedQueue` and `DurableQueue` say "at-least-once" in their headers. |

## Notes per row

**1. Step recovery.** `Persisted` (`cluster/ClusterSchema.ts:47`) stores the request in `MessageStorage` before it
runs. The reply is stored after. On start, a runner reads `unprocessedMessages` for its shards
(`cluster/MessageStorage.ts:178-193`) and runs them. With `WithTransaction` (`ClusterSchema.ts:52-90`) "Persisted
requests save success replies in the transaction and failure replies after rollback". So the handler's SQL writes and
the "this step is done" mark land together. That is Kalfa's "confirmed step never runs twice" for SQL state. The probe
with a real `kill -9` shows both sides: with the transaction, total 5 and one replay
(`lab/upstream/durable/cluster-crash.test.ts:12-22`); without it, total 10 (`:24-33`). The workflow path stores each
activity as a persisted RPC keyed by name and attempt (`cluster/ClusterWorkflowEngine.ts:1086-1100`). The workflow body
itself is run again from the top on every wake and reads stored results. That is replay of code, not a saved state
buffer. There is no "before" entry distinct from the stored message: the stored message is the "before".

**2. Atomic commit.** `Effect.tx` (`Effect.ts:27532`) is software transactional memory over `TxRef` and the other
`Tx*` modules. It is not a storage transaction. The durable atomic unit is `SqlClient.withTransaction`
(`sql/SqlClient.ts:169`), with savepoints for nested calls (`:82-87`). `MessageStorage.withTransaction`
(`MessageStorage.ts:272`) is what the entity manager wraps the handler in. The memory and noop stores make it
`identity` (`MessageStorage.ts:1014`), so the guarantee exists only on SQL. Gotcha stated upstream: "Stream chunks are
saved and delivered immediately, even if the transaction later rolls back. A handler returning a `Deferred` commits
before its reply is saved" (`ClusterSchema.ts:83-85`).

**3. Named state.** `KeyValueStore.toSchemaStore` (`persistence/KeyValueStore.ts:963`) gives a typed view over string
keys. `Persistence` (`persistence/Persistence.ts:62`) stores the `Exit` of a `Persistable` request with a time to live:
it is a result cache, not state. `Atom.kvs` (`reactivity/Atom.ts:2844`) is the one place with key, schema and default
together, and it is a client-side atom. None of these is committed with a step unless the author uses the same
`SqlClient` by hand. `PersistedCache`, `RateLimiter` and `CircuitBreaker` are other users of the same stores.

**4. Owner.** Shard locks: `acquire` takes a shard if no row exists, or the same address holds it, or
`acquired_at` is older than the expiry (`cluster/SqlRunnerStorage.ts:366-372`). `refresh` keeps it. A runner whose
refreshes fail for `shardLockExpiration` "unregisters itself" (`cluster/ShardingConfig.ts:84-86`). That is the old
holder stepping down on its own clock. A frozen old holder that wakes up can still write a reply, since reply writes
carry no owner check. Kalfa's takeover (newest open wins, older writes refused at the store) is a stronger and
different rule. Upstream leans on advisory locks tied to a database session to cover the gap on PostgreSQL and MySQL
(`ShardingConfig.ts:88-93`). SQLite has none.

**5. Inbox.** Strong. Requests get a Snowflake id, are saved, and are read back in `rowid` order
(`cluster/SqlMessageStorage.ts:648, 673, 706`). A request with the same `primaryKey` as an earlier one is a
`Duplicate` and gets the earlier reply (`MessageStorage.ts:354-357`, probe `cluster.test.ts:87-97`).
`MessageRetention.ts` prunes old rows. `DeliverAt` delays delivery. What is not there: a check on the sender, a
readable "unread" list for the program, and a reply-less send that the receiver can refuse with a reason.

**6 and 7. Processes and supervisors.** The cluster model is "virtual actors": an entity always exists, is built on
demand and is dropped after `maxIdleTime`. So there is no start, no exit, and nothing for a link or monitor to watch.
Erlang-style process semantics are not in Effect in durable form. `Supervisor.ts` at the root watches fibers in
memory. This is the largest block of Kalfa semantics with no upstream match.

**8. Timers.** `DurableClock.sleep` (`workflow/DurableClock.ts:103-143`) calls `engine.scheduleClock`, which on the
cluster engine sends a persisted `DeliverAt` message to a clock entity (`ClusterWorkflowEngine.ts:1251-1272`) that
then completes a `DurableDeferred`. `ClusterCron` gives recurring runs that "never overlap and are caught up in order".
On Cloudflare "every `DurableClock` is durable" (`upstream:.../CloudflareWorkflowEngine.ts` header).

**9. Tools.** `Activity.make` is the quick tool: name, success schema, error schema, result stored by the engine.
`Activity.retry` replays "with recorded attempt times and seeded randomness" (`Activity.ts:174`). `DurableDeferred`
is the deferred tool: `token` makes a string that names workflow, execution and deferred (`DurableDeferred.ts:503-590`),
and `done`, `succeed`, `fail` complete it from anywhere (`:726-851`). Both need `WorkflowEngine` and
`WorkflowInstance` in context (`Activity.ts:48-56`), so they do not work inside a plain entity handler.

**10. Views.** `EventJournal.changes` (`eventlog/EventJournal.ts:162`) is a live feed of journal entries, and
`EventLog` ties handlers, journal and `Reactivity` keys together (`eventlog/EventLog.ts:1-7, 234`). It could carry a
view, but only if the process's state lived in the event log, which is a second durability model beside cluster.
RPC streams (`effect/rpc`) carry a live stream to a page. The projection and the "page catches up after a gap" part
are not given.

**11. Versions.** Upstream's stance is written in `Activity.ts:140-145`: keep names stable, keep schemas able to
decode old values, and for an incompatible change "use a new workflow tag and keep the old workflow registered until
its executions finish". No pinning, no upgrade hook, no service change.

**13. Cloudflare.** This one changes the picture. `@effect/platform-cloudflare` has `CloudflareCluster` (entities as
Durable Objects, a keep-alive alarm that "rebuilds a kept-alive entity and replays an interrupted request after a
restart or deploy"), `CloudflareWorkflowEngine` ("one workflow execution is one Durable Object", activity results,
deferred exits and the clock table "live on the object's SQLite storage behind its single alarm"),
`CloudflarePersistedQueue`, and an Alchemy integration (`AlchemyCloudflareCluster.ts`). `@effect/sql-sqlite-do` and
`@effect/sql-d1` are on npm at 4.2.2 too.

**14. The two laws.** No upstream module keeps the first law by construction, because entity state is free-form. It
holds exactly when all state is in the transaction. The second law is kept for finished activities and deferreds, and
is explicitly not kept for an activity cut mid-way.

## What I could not check

- I ran nothing. Every "gives" is from reading source and the other worker's probes, not from a test of mine.
- Whether a persisted message sent to another entity from inside a `WithTransaction` handler joins that transaction
  (an outbox). I did not trace `Sharding.send` under a transaction. Row 2 depends on it for "messages out".
- Whether a stale runner can really write a reply after losing its lock on SQLite. The source has no check, but I did
  not build the race.
- `@effect/platform-cloudflare` is not installed in the lab and is marked experimental. I read headers only, not the
  storage code, and did not check sleep between wakes beyond the alarm wording.
- The upstream clone is the head of the main branch, not a 4.2.2 tag. Its package says 4.2.2, but single lines may
  differ from the published files. I checked the tarball's file list, not each line.
- `eventlog` is large (about 13,000 lines). I read headers and service shapes only.
- Cancel of a durable timer, and timers for a plain entity, I did not find; I did not prove they are absent.
