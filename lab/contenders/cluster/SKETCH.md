# Sketch: a Kalfa program is an upstream `Entity`

Written at minute 15, before anything ran. It is a sketch: names may move. What is checked so far is only that the
upstream pieces exist in `effect@4.2.2` source (file and line given). `README.md` and `REPORT.md` replace this.

## The idea in five lines

- A **program** is `Entity.make(type, [Rpc...])` from `effect/cluster`. An **input** is an `Rpc`. A **process** is an entity id.
- The **inbox** is upstream `MessageStorage` on SQLite. Delivery, retry and restart are `Sharding`'s job (`SingleRunner.layer`).
- A **step** is one Rpc handler run with two upstream annotations: `ClusterSchema.Persisted` (the message is stored before
  it is handled) and `ClusterSchema.WithTransaction` (handler writes and the stored reply commit in one SQL transaction,
  `ClusterSchema.ts:92`, `internal/entityManager.ts:987`).
- **Durable state** is a row in upstream `KeyValueStore.layerSql` (`persistence/KeyValueStore.ts:644`) on the same
  `SqlClient`, so every write joins the step's transaction. Kalfa owns only the key: `entity type / entity id / state name`.
- An **event** is a persisted, discarded send to the connected entity, done inside the step's transaction (an outbox for
  free). The Rpc's typed reply carries the same event back to whoever asked.

## Notes, in full

```ts
import { Effect, Schema } from "effect"
import { ClusterSchema, Entity } from "effect/cluster"
import { Rpc } from "effect/rpc"
import { Event, State } from "../kernel.ts"          // owned by Kalfa
import { Sequence } from "../libs/sequence.ts"       // an ordinary library
import { Undo } from "../libs/undo.ts"               // an ordinary library

export const Note = Schema.Struct({ id: Schema.Int, text: Schema.NonEmptyString, archived: Schema.Boolean })
export const Found = Schema.Struct({ text: Schema.String, notes: Schema.Array(Note) })
export class Missing extends Schema.TaggedError<Missing>()("Missing", { id: Schema.Int }) {}

// state: a name and a schema. The key is the name, never the position.
const notes = State.make("notes", { schema: Schema.Array(Note), defaultValue: () => [] })
const noteIds = Sequence.make("noteIds")

// events other programs can be connected to
export const saved = Event.make("saved", Note)
export const found = Event.make("found", Found)
export const archived = Event.make("archived", Note)

// inputs: plain Rpcs. `key` is the caller's message id: the same key twice is one step.
const key = Schema.String
const Save = Rpc.make("save", { payload: { key, text: Schema.NonEmptyString }, success: Note, primaryKey: (p) => p.key })
const Find = Rpc.make("find", { payload: { key, text: Schema.String }, success: Found, primaryKey: (p) => p.key })
const Archive = Rpc.make("archive", { payload: { key, id: Schema.Int }, success: Note, error: Missing, primaryKey: (p) => p.key })

export const Notes = Entity.make("Notes", [Save, Find, Archive, ...Undo.rpcs])
  .annotateRpcs(ClusterSchema.Persisted, true)        // upstream: stored before handled, survives restart
  .annotateRpcs(ClusterSchema.WithTransaction, true)  // upstream: writes + reply + sends commit together

export const NotesLive = Notes.toLayer(Notes.of({
  save: Undo.tracked(Effect.fn("Notes.save")(function* ({ payload }) {
    const note = { id: yield* noteIds.next, text: payload.text, archived: false }
    yield* notes.update((all) => [...all, note])
    yield* saved.say(note)
    return note
  })),
  find: Effect.fn("Notes.find")(function* ({ payload }) {
    const text = payload.text.toLowerCase()
    const held = (yield* notes.get).filter((n) => !n.archived && n.text.toLowerCase().includes(text))
    const result = { text: payload.text, notes: held }
    yield* found.say(result)
    return result
  }),
  archive: Undo.tracked(Effect.fn("Notes.archive")(function* ({ payload }) {
    const all = yield* notes.get
    const note = all.find((n) => n.id === payload.id && !n.archived)
    if (note === undefined) return yield* new Missing({ id: payload.id })   // the typed error is the `missing` event
    const done = { ...note, archived: true }
    yield* notes.set(all.map((n) => (n.id === done.id ? done : n)))
    yield* archived.say(done)
    return done
  })),
  ...Undo.handlers,
}))
```

Using it (all upstream):

```ts
const notes = (yield* Notes.client)("my-notes")           // a process is an entity id
const note = yield* notes.save({ key: "msg-1", text: "buy tea" })
```

## A connection

```ts
// notes.found -> brief.heard, written by a person outside both programs
Connection.make({ from: Notes, event: found, to: Brief, input: "heard" })
```

It is a `Layer`. `found.say(v)` looks up the connections for `(Notes, found)` and does
`Brief.client(id).heard(v, { discard: true })` inside the step's transaction. If Brief is down the message waits in the
SQL mailbox. **Guess, to verify:** the send joins the transaction (`MessageStorage.ts:267` says discarded sends saved in
a transaction notify after commit).

## The Undo library's public face

```ts
export const Undo: {
  /** Wrap a handler: every State write of the step, by any library, is recorded as one undo entry. */
  tracked: <P, A, E, R>(handler: (req: P) => Effect<A, E, R>) => (req: P) => Effect<A, E, R | State.Requirements>
  /** Add to the protocol: `undo` and `redo` inputs, each one atomic step. */
  rpcs: readonly [typeof UndoRpc, typeof RedoRpc]
  handlers: { undo: ..., redo: ... }
}
```

What the model lets a library see of a step's writes: `State.observe(effect)` returns the effect's result and the list
`{ key, before, after }` (encoded JSON) of every `State` write made inside it, whoever made it. `State.restore(key,
encoded)` writes one back. That pair is the whole seam. The undo stack is itself a `State`.

## What Kalfa would own

```
State.make(name, { schema, defaultValue })   get / set / update, keyed by entity address + name
State.observe(effect)                        the writes an effect made (for Undo and friends)
State.restore(key, encoded)                  put an observed value back
Event.make(name, schema)  +  .say(value)     an event, delivered to connections inside the step
Connection.make({ from, event, to, input })  the wiring, as a Layer
Kalfa.layer({ filename })                    SingleRunner + sqlite + KeyValueStore.layerSql, one line for a laptop
```

Everything else is upstream: identity (`EntityId`), inbox (`MessageStorage`), delivery and restart (`Sharding`), the step
transaction (`WithTransaction`), same-message-twice (`primaryKey`), typed inputs, replies and errors (`Rpc`, `Schema`),
timers (`DeliverAt`: Watch sends itself the next `tick`), requirements and wiring (`Layer`).

## Open risks I already see

- A host call inside `WithTransaction` holds the SQLite connection. Watch's scan must not run inside the transaction, so
  "the host's answer is recorded once" needs a second step that stores it.
- All of `effect/cluster` is marked `@stability unstable`.
- Two libraries that pick the same state name collide unless names are namespaced.
