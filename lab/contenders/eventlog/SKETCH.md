# Sketch: state is a fold over a log of typed events

Written in the first minutes, before anything compiled. Kept as it was. What was built differs in small ways (a fold is built with `.on(...)`, not a list). [`README.md`](./README.md) has the real code.

## What I found upstream first (read, not yet run)

`effect/eventlog` is not a fold. An `Event` there is a typed message with a `primaryKey`, a `success` and an `error`
schema, and a **handler** that is an Effect (`EventLog.group(group, h => h.handle("tag", ({payload, entry, conflicts}) =>
...))`). State is whatever the handler writes somewhere else (SQL tables in the examples). The journal appends the entry and
runs the handler in one go (`EventJournal.writeMany({entries, effect})`, with `SqlEventJournal` inside
`sql.withTransaction`). It needs an `Identity` (key pair), it stores binary payloads, it orders by UUID v7 and it
carries `conflicts`, remotes, compaction and encryption: it is built for local-first sync between devices. I will probe
it by running it, and use it as a store if it fits. The fold itself has to be ours.

## Notes, in full

```ts
import { Effect, Schema } from "effect"
import { event, fold, on, program, step, read, emit } from "../kernel.ts"
import * as Sequence from "../lib/sequence.ts"
import * as Undo from "../lib/undo.ts"

const Note = Schema.Struct({ id: Schema.String, text: Schema.String })

// Events: the only thing that is ever stored.
export const Saved = event("notes/saved", Note)
export const Archived = event("notes/archived", Schema.Struct({ id: Schema.String }))
export const Missing = event("notes/missing", Schema.Struct({ id: Schema.String }))
export const Found = event("notes/found", Schema.Struct({ text: Schema.String, notes: Schema.Array(Note) }))

// State: a fold. Its shape is never stored, so it can change freely.
const active = fold("notes/active", [] as ReadonlyArray<typeof Note.Type>, [
  on(Saved, (notes, note) => [...notes, note]),
  on(Archived, (notes, { id }) => notes.filter((n) => n.id !== id)),
])

const noteIds = Sequence.make("noteIds")       // a library's own fold and events
const undo = Undo.make({ except: [Found, Missing] })

export const Notes = program("notes", {
  save: step(Schema.Struct({ text: Schema.String }), ({ text }) =>
    Effect.gen(function*() {
      const n = yield* noteIds.next                       // emits sequence/noteIds/took
      yield* emit(Saved({ id: `n${n}`, text }))
    })),
  find: step(Schema.Struct({ text: Schema.String }), ({ text }) =>
    Effect.gen(function*() {
      const notes = (yield* read(active)).filter((n) => n.text.includes(text))
      yield* emit(Found({ text, notes }))
    })),
  archive: step(Schema.Struct({ id: Schema.String }), ({ id }) =>
    Effect.gen(function*() {
      const notes = yield* read(active)
      yield* emit(notes.some((n) => n.id === id) ? Archived({ id }) : Missing({ id }))
    })),
  ...undo.steps,                                          // undo, redo
})

// Running it
const notes = yield* spawn(Notes, "notes-1")              // needs a Journal; folds the log lazily
const said = yield* notes.send("save", { text: "tea" }, "msg-1")   // -> [took, saved]; same id twice = same answer
```

A step's events go to the log as **one commit in one storage call**. Inside a step `read` sees the step's own events.

## The Undo library's public face

```ts
export const make: (options?: { except?: ReadonlyArray<EventDef> }) => {
  readonly steps: { undo: Step; redo: Step }          // spread into a program
  readonly stack: Fold<{ done: number[]; undone: number[] }>   // commit numbers, a fold like any other
}
```

Undo knows nothing of Notes. `undo` appends one commit that **retracts** the last commit that is not its own.
A retracted commit stays in the log but folds skip it. `redo` restores it. A fold may say it reads the whole log
(`whole: true`): Sequence does, so ids are never reused, and Undo's own stack does. The other road, compensating
events, needs every author to write an inverse for every event. I will build the retract road first and measure the
inverse road against it.

## What Kalfa would own

1. `Journal`: append one line at an expected position, read lines from a position. Text in, text out.
2. `event(name, schema)`: a typed, named fact. The name is the identity. Old names and old shapes are upcast on read.
3. `fold(name, initial, cases)`: state. Never stored.
4. `step(input schema, decide)`: reads folds, emits events. All of them commit together or not at all.
5. `spawn(program, id)` and `send(input, payload, id)`: one log per process, one writer, an input id is handled once.
6. `retract` / `restore` of a commit: the one thing Undo needs from the kernel.
7. `connect(a, event, b, input)`: a reader of a's log that sends to b with an id made from the log position.

Effect does the rest: Schema (types, upcasting), Context and Layer (requirements, host capabilities), fibers,
interruption, Schedule and Clock (Watch's timer), `effect/sql` (the durable journal).
