# Sketch: a program is a durable workflow, a step is an Activity

Written in the first 15 minutes, before anything ran. It may not compile. `REPORT.md` says what survived.

What changed since: `State.make` became `state`, events are the step's stored result (no outbox row), the step needs a
savepoint as well as `WithTransaction`, Undo is `Undo.layer({ skip })` plus an `Undo` service, and the ledger of guess 1
was never needed. Guesses 2, 3 and 4 held. The code that runs is in `README.md`.

## What I already know from the source (Effect 4.2.2)

- An Activity is found again on replay **by its name** (plus the attempt number), inside one workflow execution
  (`workflow/internal/activity.ts`, `Activity.idempotencyKey`). Not by position. Two activities with one name in one
  execution share one stored result, so a loop must put the loop key in the name.
- A workflow execution is found by `hash(tag + idempotencyKey(payload))`. The same input twice is one execution.
- `effect/workflow` stores activity **results** and nothing else. It has no durable variable. So durable state has two
  possible homes, and that is the main fork of this contender:
  - **Shape A, the loop**: one workflow per process that never ends. State is a local variable, rebuilt by replay.
  - **Shape B, one workflow per input**: state lives in SQL rows. A step is one Activity that runs one SQL transaction.

I expect B to win and A to break on history growth and code change. Both get built far enough to show it.

## Notes, shape B (the one I expect to keep)

```ts
import { Effect, Schema } from "effect"
import { Program, State, step } from "../kernel.ts"
import * as Sequence from "../lib/sequence.ts"

const Note = Schema.Struct({ id: Schema.Number, text: Schema.String, archived: Schema.Boolean })

const notes = State.make("notes", Schema.Array(Note), () => [])   // a named, typed, durable cell
const noteIds = Sequence.make("note-ids")                          // a library's state, named by the caller

export const Notes = Program.make("notes", {
  inputs: {
    save: { text: Schema.String },
    find: { text: Schema.String },
    archive: { id: Schema.Number }
  },
  events: {
    saved: { id: Schema.Number },
    found: { notes: Schema.Array(Note) },
    archived: { id: Schema.Number },
    missing: { id: Schema.Number }
  }
})

export const NotesLive = Notes.toLayer({
  // each handler body is a Workflow body: `Workflow.make("notes/save", { idempotencyKey: process + message id })`
  save: ({ text }) =>
    step("save", Effect.gen(function*() {             // one Activity = one SQL transaction
      const id = yield* noteIds.next
      yield* State.update(notes, (all) => [...all, { id, text, archived: false }])
      yield* Notes.say("saved", { id })                // an outbox row in the same transaction
    })),

  find: ({ text }) =>
    step("find", Effect.gen(function*() {
      const all = yield* State.get(notes)
      yield* Notes.say("found", { notes: all.filter((n) => !n.archived && n.text.includes(text)) })
    })),

  archive: ({ id }) =>
    step("archive", Effect.gen(function*() {
      const all = yield* State.get(notes)
      if (!all.some((n) => n.id === id && !n.archived)) return yield* Notes.say("missing", { id })
      yield* State.set(notes, all.map((n) => n.id === id ? { ...n, archived: true } : n))
      yield* Notes.say("archived", { id })
    }))
})
```

Watch is where the workflow part earns its keep:

```ts
scan: ({ folder }) => Effect.gen(function*() {
  const changes = yield* Activity.make({                // the host call: stored once, never asked again on replay
    name: "host.changedFiles", success: Changes, execute: Host.use((h) => h.changedFiles(folder))
  })
  yield* step("tell", Effect.gen(function*() { /* diff against State `told`, say `changed` once each */ }))
}),
tick: ({ n }) => Effect.gen(function*() {               // "every so often", across a restart
  yield* DurableClock.sleep({ name: "wait", duration: "5 minutes" })
  yield* Watch.send("scan", {})
  yield* Watch.send("tick", { n: n + 1 })               // the next workflow, not a loop: no history growth
})
```

## Notes, shape A (the loop, built to see it break)

```ts
const NotesLoop = Workflow.make("notes-loop", { payload: { process: Schema.String }, idempotencyKey: (p) => p.process })
NotesLoop.toLayer(Effect.fnUntraced(function*() {
  let notes: Array<Note> = [], nextId = 1               // state is a local, replay rebuilds it
  for (let n = 0;; n++) {
    const input = yield* DurableDeferred.await(DurableDeferred.make(`input/${n}`, { success: Input }))
    ...                                                  // `n` in the name: this is positional identity by another door
  }
}))
```

## Undo's public face

```ts
import * as Undo from "../lib/undo.ts"

const history = Undo.make("history")                    // a library used by name, like Sequence
Notes.toLayer({ ...handlers, undo: () => step("undo", history.undo), redo: () => step("redo", history.redo) })
  .pipe(Layer.provide(history.layer))                   // opt in: one layer that wraps the store every step writes to
```

Undo is a **decorator of the `Store` service**: every `State.set` in a step goes through `Store`, whoever owns the state.
Undo's layer records the before and after bytes of each write into its own state, in the same transaction. It needs no
private access. Guess: this is the whole reason the store must be a service and not a module of functions.

## What Kalfa would own

```ts
State.make(name, schema, initial)   // a durable typed cell, keyed by (process, name); get / set / update
step(name, effect)                  // an Activity whose state writes, said events and its own idempotency key
                                    //   commit in ONE SQL transaction (exactly-once effect of an at-least-once Activity)
Store                               // the service `State` writes through: get(key), set(key, bytes). Libraries may wrap it.
Program.make(name, { inputs, events })  // inputs become one Workflow each, keyed by (process, message id)
Program.say(event, payload)         // an outbox row, in the step's transaction
connect(A.event, B.input)           // deliver = `B.execute(payload, { discard: true })` with an id made from the outbox row
```

Everything else is Effect's: delivery and dedupe (`Workflow` execution ids), retry, host-call memo (`Activity`), timers
(`DurableClock`), waiting for the outside (`DurableDeferred`), storage (`effect/sql`), wiring (`Layer`).

## Found after the sketch, before the first run (22:35 UTC)

Upstream already has the one-transaction step. An Activity annotated `ClusterSchema.WithTransaction` runs inside the
message store's SQL transaction, and its stored result commits with it (`cluster/ClusterWorkflowEngine.ts`, the
`activity` handler and `ActivityRpc`'s `Dynamic` annotation). So `step(name, effect)` is likely just
`Activity.make({ name, execute }).annotate(ClusterSchema.WithTransaction, true)`, and the ledger of guess 1 is not
needed. To be shown with a real kill.

## Guesses to test first

1. The engine's stored activity result and my state transaction are two separate writes. A crash between them replays the
   activity. The ledger row keyed by `Activity.idempotencyKey` must make the second run a no-op. (T2, T5)
2. Only `ClusterWorkflowEngine` over SQL storage survives a process death. `WorkflowEngine.layerMemory` keeps Maps.
3. Shape A cannot take an input without the sender knowing a counter.
4. Kalfa's two saved-state laws (a stop at any step equals no stop; a replay never repeats outside work) are exactly what
   Activity memo plus the ledger give. To be shown by test.
