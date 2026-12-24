# Contender "workflow": a program is a durable workflow, a step is an Activity

The Notes program in full (`programs/notes.ts`, it runs):

```ts
import { Effect, Schema } from "effect"
import { program, state, step, view } from "../kernel.ts"
import * as Sequence from "../lib/sequence.ts"

export const Note = Schema.Struct({ id: Schema.Number, text: Schema.String, archived: Schema.Boolean })
export type Note = typeof Note.Type

export const notes = state("notes", Schema.Array(Note), () => [])
export const noteIds = Sequence.make("note-ids")

export const Notes = program("notes", {
  inputs: {
    save: Schema.Struct({ text: Schema.String }),
    find: Schema.Struct({ text: Schema.String }),
    archive: Schema.Struct({ id: Schema.Number })
  },
  events: {
    saved: Schema.Struct({ id: Schema.Number }),
    found: Schema.Struct({ notes: Schema.Array(Note) }),
    archived: Schema.Struct({ id: Schema.Number }),
    missing: Schema.Struct({ id: Schema.Number })
  }
})

export const handlers = {
  save: ({ text }: { readonly text: string }) =>
    step("save", Effect.gen(function*() {
      const id = yield* noteIds.next
      yield* notes.update((all) => [...all, { id, text, archived: false }])
      yield* Notes.say("saved", { id })
    })),

  find: ({ text }: { readonly text: string }) =>
    view("find", Effect.gen(function*() {
      const all = yield* notes.get
      yield* Notes.say("found", { notes: all.filter((n) => !n.archived && n.text.includes(text)) })
    })),

  archive: ({ id }: { readonly id: number }) =>
    step("archive", Effect.gen(function*() {
      const all = yield* notes.get
      if (!all.some((n) => n.id === id && !n.archived)) return yield* Notes.say("missing", { id })
      yield* notes.set(all.map((n) => n.id === id ? { ...n, archived: true } : n))
      yield* Notes.say("archived", { id })
    }))
}

export const NotesLive = Notes.toLayer(handlers)
```

Notes with undo is two inputs, two handlers and one layer more (`programs/notes-undo.ts`):

```ts
// Notes with undo. The opt-in is: two inputs, two handlers, one layer.
import { Effect, Layer, Schema } from "effect"
import { program, step } from "../kernel.ts"
import * as UndoLib from "../lib/undo.ts"
import { handlers, noteIds, Notes } from "./notes.ts"

export const NotesU = program("notes-undo", {
  inputs: { ...Notes.shape.inputs, undo: Schema.Struct({}), redo: Schema.Struct({}) },
  events: { ...Notes.shape.events, undone: Schema.Struct({}), redone: Schema.Struct({}), nothing: Schema.Struct({}) }
})

export const NotesULive = NotesU.toLayer({
  ...handlers,
  undo: () => step("undo", Effect.gen(function*() {
    const undo = yield* UndoLib.Undo
    yield* NotesU.say((yield* undo.undo) ? "undone" : "nothing", {})
  })),
  redo: () => step("redo", Effect.gen(function*() {
    const undo = yield* UndoLib.Undo
    yield* NotesU.say((yield* undo.redo) ? "redone" : "nothing", {})
  }))
}).pipe(
  // The sequence is left out on purpose: an id that was handed out is never handed out again, undo or not.
  Layer.provide(UndoLib.layer({ skip: (name) => name === noteIds.name }))
)
```

## Thesis

Hand the whole durable part to `effect/workflow` on `effect/cluster`'s `ClusterWorkflowEngine` with a `SingleRunner`
and one SQLite file. Kalfa owns named state rows, the transaction around a step, and the wiring of events.

Verdict in one line: **the thesis holds for a step and for time, and breaks for a long-lived process.** One workflow
per input over durable rows works. One workflow per process that loops over signals does not. See `REPORT.md`.

## Concepts

| Concept | What it is | Who does the work |
| --- | --- | --- |
| program | a name, its inputs, its events. One `Workflow` under that name. | Effect: `Workflow.make`, `toLayer` |
| process | an id. All its state rows carry it. | Kalfa: a column |
| input | one workflow execution, found by `(process, message id)`. The same id twice runs once. | Effect: execution id |
| step | one `Activity` annotated `ClusterSchema.WithTransaction`, plus a savepoint. Writes, events and the stored result commit together. | Effect, and 3 lines of Kalfa |
| state | a typed row keyed by `(process, name)`, read and written through the `Store` service. | Kalfa: `state`, `Store` |
| event | part of the step's stored result. After the step the workflow body hands it to the connections. | Kalfa: 15 lines |
| connection | `connect(from, to)`, a `Layer`. Delivery is `to.workflow.execute(..., { discard, detached })` with an id made from the step's id. | Effect delivers and dedupes |
| host call | a plain `Activity`: the answer is stored once, a replay reads it. | Effect |
| time | `DurableClock.sleep`, then the handler posts the next input to itself. | Effect |
| view | a step that cannot write (`Writing` is not provided, so a `set` does not compile). | Kalfa: types only |

## What is where

- `kernel.ts`: everything Kalfa would own. 223 lines of code.
- `lib/sequence.ts` (6 lines), `lib/undo.ts` (58 lines): the two ordinary libraries. They import `kernel.ts` only.
- `programs/`: Notes, Notes with undo, Watch, Brief.
- `test/`: 32 tests. `crash.test.ts` and `time.test.ts` kill a real Node process (`process.exit(9)`) and start a new
  one on the same file. `loop.test.ts` is the other shape, built to see it break.
- `probes/`: three small scripts that print what they find.
- `SKETCH.md`: written before anything ran. `REPORT.md`: what survived.

## Run

```sh
cd lab
npx vitest run contenders/workflow      # 32 tests, about a minute (most of it is child processes)
npx tsc --noEmit -p contenders/workflow # also checks test/types.ts, the T10 file
node --no-warnings contenders/workflow/probes/03-history-size.ts
```
