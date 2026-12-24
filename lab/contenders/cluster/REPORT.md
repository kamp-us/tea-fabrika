# Report: contender "cluster"

**Verdict.** The thesis holds further than expected and then stops at three named places. Upstream `effect/cluster`
on one SQLite file gives a durable inbox, exactly-once steps, an outbox for events, replay after a kill, same-message
dedup and timers, with no owned code. It gives an entity **no durable state**: that is the one thing Kalfa must add
(a keyed row in the same database). The price is that a step is one transaction on one SQLite connection, so a slow or
stuck step stops every process on the laptop. A program that calls a slow host inside a step is the normal Kalfa
program, so this cost is at the center, not the edge.

Everything below marked **finding** has a test or a source line. Everything marked **guess** does not.
All tests: `npx vitest run contenders/cluster` from `lab/`, 22 tests pass, plus `npx tsc --noEmit -p contenders/cluster`.

## The questions

| | Verdict | Test | What it showed |
| --- | --- | --- | --- |
| T1 | **holds** | `t-steps` "T1" and "T1b" | A failing step leaves no state, no event. The failure is the stored reply: the same key again does not run the step. Without `WithTransaction` the same step leaves both writes and the event (T1b). |
| T2 | **holds** | `t02-crash` | Real kill (`process.exit`) before each of 52 SQLite calls of a `save` and of the receiver's step. The step is whole or absent at every point. The event is heard exactly once. The input is lost only at points 1 to 4, before the commit that accepts it, when the caller was never told it was taken. After that the runner replays it with no new send. |
| T3 | **holds**, with a cost | `t-steps` "T3", "T3b", `pack.test` "T5" | A persisted input does not belong to its caller: interrupting the caller between the writes leaves the step to finish whole (`internal/entityManager.ts:924`). A clean shutdown waits for the step in flight. A step stuck at the host held the shutdown for 30.6 s, then was replayed whole after the restart. |
| T4 | **holds** for steps, **cannot say** for the background fiber | `t-steps` "T4", "T4c" | 100 saves at once: 100 ids, 676 ms. Two processes do not share notes. A library's own fiber wrote the same state as 50 steps and no update was lost in this run, with bare writes and with its own transaction. Bare `get` then `set` outside a step is two statements, so that it is always safe is a **guess**. |
| T5 | **holds** as at-least-once | `pack.test` "T5" | The host is asked again after the restart, because nothing of the killed step was kept. The change is told once. Safe only when asking the host twice is safe. |
| T6 | **holds** | `t-steps` "T6" | Same key twice, in a row or at once: one step, the same reply. The key is scoped to the input. Same key with another payload gets the first reply, silently. |
| T7 | **mixed** | `t07-evolution` | (a) optional field: holds. Required field: old data fails to decode, the step dies and upstream restarts the entity in a loop, no reply in 3 s. (b) new name: **breaks**, the state looks new and empty, a hand-written step must move it. (c) list to map: holds with a `Schema.Union` of both shapes and a fold in code. (d) removed: the row stays for good. (e) old code meets new data: it reads, and its next write drops the unknown field silently. (f) no copy step is needed while the entity type name stays the same (a and c show it). What old stored inputs do when an Rpc payload changes: **not tested**. |
| T8 | **holds**, one **break** | `t-steps` "T8" | Identity is the name. Used twice, reordered, in a branch, one per key in a loop: all hold. Two libraries that pick the same bare name share one row and the second reads the first one's value with no error. Only a naming habit (`sequence/<name>`, `undo/<name>`) prevents it. |
| T9 | **holds** | `t-steps` "T9", "T9b" | Undo and redo across a sequence and a list of two libraries, after a restart, twice, then `NothingToUndo`. Undo is a step like any other, so undo delivered twice undoes once. Events of an undone step stay said. |
| T10 | **holds** | `test/types.ts` | See the errors below. |
| T11 | **breaks** | `t-steps` "T11" | Another process's save took 510 ms beside a 600 ms transactional step and 7 ms beside the same step without a transaction. The same process always waits: an entity's mailbox is one at a time unless a handler is marked `Rpc.fork`. |
| T12 | **holds** | `pack.test` "T12" | The next tick is a stored message with `DeliverAt`. After 1 s down with a 300 ms period, the one overdue tick fired at once and the rhythm went on. Missed periods are not made up. Nothing was told twice. |

**The two laws.** Law 1, a stop at any step is the same run: **holds**, `t07-evolution` "Law 1" (a new runner for every
message gives the same state). Law 2, a replay never repeats outside work: **holds between steps, breaks inside one**.
A reply is stored once and never recomputed (T6). But a host answer inside a step is not recorded until the step
commits, so a kill during or after the host call asks the host again (T5). To keep law 2 for one host call, the call
must be a step of its own, or go through upstream's `Activity`, which this contender did not build.

## Main results

1. **Finding: upstream gives the step for free.** `ClusterSchema.Persisted` and `WithTransaction` wrap the handler,
   its SQL writes, the stored reply and any persisted send it makes in one SQL transaction
   (`cluster/internal/entityManager.ts:987`, `cluster/Runners.ts:186`). The 52 statement trace is in the `log` field
   of `node test/crash/run.ts <file> send 0`.
2. **Finding: upstream gives an Entity no durable state.** `EntityResource` is a resource kept alive across restarts
   of the entity inside one runner (`cluster/EntityResource.ts`), not state. `effect/persistence` has
   `KeyValueStore.layerSql`, which runs on the same `SqlClient` and so joins the step's transaction. The smallest
   owned addition is the key (`type/id/name`), a JSON codec from a `Schema`, and a default. About 40 lines.
3. **Finding: a connection is an Rpc call to the other entity's client with `{ discard: true }`, made inside the
   step.** It guarantees: stored with the step or not at all, delivered at least once by the storage poll, run once by
   the receiver because the event's key is its `primaryKey`. Order between two senders is not promised. PubSub and
   stream Rpcs were not used: neither is stored. `PersistedQueue` would add a second store beside the mailbox.
4. **Finding, against the thesis: a receiver whose program is not registered blocks the sender.** `pack.test`
   "the receiver's program is not on this runner at all": `find` got no reply, and a later `save` to the same Notes
   got none either. With Brief back, both went through. A receiver that is registered but slow is fine: the message
   waits in `cluster_messages`.
5. **Finding: what a library sees of a step.** `observe(effect)` returns every state write made inside the effect, by
   any library, as `{ name, before, after }` in stored text. `restore(name, text)` writes one back. Undo is 61 lines
   on that seam and knows nothing about Notes or Sequence. It cannot see or take back an event.
6. **Finding: undo and monotonic state do not mix.** In the first run Undo took back the kernel's own event counter.
   The next event then reused a key and the receiver dropped it as a duplicate. The kernel now writes that counter
   past the journal. A sequence has the same nature, so Notes leaves it out (`Undo.make({ skip: [noteIds.name] })`):
   an undone save does not give its id back. Leaving it in is one line and T9 shows that too.
7. **Finding: two wiring layers do not add up.** `connections(a)` merged with `connections(b)` keeps one of them and
   says nothing. An app must have one `connections(...)`.

## Owned lines and concepts

- **Owned lines:** `kernel.ts`, 147 lines without comments and blanks. Sequence is 8 lines, Undo 61, Notes 70,
  Watch 68, Brief 47.
- **Owned concepts, 10 public names:** `state`, `Reads`, `Writes`, `observe`, `restore`, `event` (with `say`),
  `connect`, `connections`, `layer`, `inProcess`. Plus one convention: an input carries `key` and names it as
  `primaryKey`.
- **Upstream concepts the author must learn instead:** `Entity.make`, `toLayer`, `of`, `client`, `Rpc.make`,
  `primaryKey`, the annotations `Persisted` and `WithTransaction`, `DeliverAt` for timers, `Entity.CurrentAddress`.
  That is more to learn than the owned list. The model is small to own and not small to learn.

## What a one-laptop user drags in

- **Finding, cost to start** (`startup.test`): first reply on a new file 210 ms, 283 ms with build and close. On an
  old file 204 ms. A later save takes 8 ms. Four tables: `cluster_messages`, `cluster_replies`,
  `cluster_migrations`, `kalfa_state`.
- **Machinery:** Sharding with 300 shards by default for one process, a runner address, runner storage (in memory
  here), a storage poll, snowflake ids, a `Digest` service from `@effect/platform-node`. None of it is visible in a
  program, all of it runs.
- **Defaults that bite:** the storage poll is 10 s by default (`ShardingConfig.ts:259`). The tests set 100 ms. With
  the default, a replay after a kill or a missed wake-up can wait up to 10 s. Entity termination waits 15 s.
- One save is about 20 SQLite calls (trace in T2).

## Upstream modules and their stability

Every one is marked `@stability unstable` in 4.2.2: `effect/cluster` (Entity, ClusterSchema, SingleRunner,
SqlMessageStorage, Sharding, DeliverAt), `effect/rpc` (Rpc), `effect/persistence` (KeyValueStore), `effect/sql`
(SqlClient), `@effect/sql-sqlite-node` (on Node's own experimental `node:sqlite`). `Layer` and `Context` are stable.
`Schema` is mostly stable. The two behaviors this model stands on, the transaction around a handler and the
after-commit wake-up for sends, are read from `internal/` files.

## What an Effect author would find surprising

- State is reached through free functions that read `Entity.CurrentAddress`, not through a service made in the
  entity's build effect. Upstream's own example keeps state in a `Ref` made in `toLayer(Effect.gen(...))`.
- `inProcess` is a cast. Upstream puts `CurrentAddress` in a handler's context at run time
  (`internal/entityManager.ts:369`) but `toLayer` removes it only from the build effect's requirements, so a handler
  that uses it leaks it into the layer's type.
- The wiring is a `Context.Reference` filled by a Layer. It works because the entity manager captures the context at
  registration. That is reliance on an unstated behavior.
- A decode failure of stored state is a defect (`orDie`), and upstream answers a defect by restarting the entity and
  trying the message again, forever by default.
- `Reads` and `Writes` are two tags over the same store. "Read-only" is what the author writes in a type, nothing
  enforces that `find` is declared so.

## T10: the errors a newcomer sees

- No runner or store under Notes: `Type 'Reads | Sharding | Writes' is not assignable to type 'never'.`
- A write in code declared read-only: `Type 'Writes' is not assignable to type 'CurrentAddress | Reads'.` It lands
  on the declaration, not on the line that writes.
- A connection to a wrong input: `Type '"herd"' is not assignable to type '"heard"'.`
- A connection whose event does not fit the input: `Type 'string' is not assignable to type 'never'.` This one does
  not say why.
- A wrong payload: `Property 'text' is missing in type '{ key: string; }'`.

## The strongest argument against this model, as its critic would write it

"You did not find a small model, you rented a large one. A note-taking program on a laptop now runs a sharding
system built for fleets, on modules that are all marked unstable, and your two best properties come from files under
`internal/`. Your atomic step is a database transaction, and Kalfa's programs exist to call agents and hosts that take
minutes. Either the call is inside the step, and then one waiting program freezes every other program and even the
shutdown, or it is outside, and then you are building the record-the-answer-once machinery yourself, which is what
`effect/workflow` already is. A process cannot say an event to someone who asked without also being wired to them. A
missing receiver hangs the sender. A bad stored value loops forever. State names are global strings with no owner.
And a program author has to learn Entity, Rpc, annotations, primary keys and delivery times to write `save`. Small to
own is not small."

What stands against that: the crash result is real and cost 0 owned lines, and no other route gets an outbox, dedup,
replay and timers from upstream in one piece.

## What this cannot tell us

- Whether a second SQLite connection, or another database, removes the T11 freeze while keeping T2. Not tried.
- Whether upstream `Activity` inside an entity keeps law 2 for a host call. Not tried.
- Behavior with two runners, shard moves, or a full mailbox. Only `SingleRunner` ran.
- What stored inputs and replies do when an Rpc's payload schema changes (T7 for the inbox). Not tested.
- Whether a lost update can happen between a step and a library's bare background writes. The test did not show one.
- How the defect loop ends. Later messages were still served in the T7 run and I did not find out why.
- Cost at size: every state is one JSON row read and written whole. 100 notes were fine, 100,000 were not tried.
- Whether these `internal/` behaviors survive the next Effect release.
