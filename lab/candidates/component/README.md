# A Kalfa program is an upstream `effect/ui` component

This is Notes, whole (`programs/Notes.ts`). Every name in it is Effect's, except `Sequence` and `Undo`, which are
ordinary libraries.

```ts
import { Schema } from "effect"
import { Component, UiSchema } from "effect/ui"
import * as Sequence from "../lib/Sequence.ts"
import * as Undo from "../lib/Undo.ts"

export const Note = Schema.Struct({ id: Schema.Int, text: Schema.NonEmptyString, archived: Schema.Boolean })

export const Message = UiSchema.TaggedEnum({
  save: { text: Schema.NonEmptyString },
  find: { text: Schema.String },
  archive: { id: Schema.Int }
})
export const Events = UiSchema.TaggedEnum({
  saved: { note: Note },
  found: { text: Schema.String, notes: Schema.Array(Note) },
  archived: { note: Note },
  missing: { id: Schema.Int }
})

/** Keeps short notes. It says only what a person asks for. */
export const Plain = Component.define({
  name: "Notes",
  model: Schema.Struct({ ids: Sequence.Sequence, notes: Schema.Array(Note) }),
  message: Message,
  events: Events
}).logic({
  init: () => ({ ids: Sequence.start, notes: [] }),
  update: {
    save: ($, { text }) => {
      const [id, ids] = Sequence.take($.model.ids)
      const note = { id, text, archived: false }
      return $.evolve({ ids, notes: (all) => [...all, note] }).emit(Events.saved({ note }))
    },
    find: ($, { text }) =>
      $.emit(Events.found({ text, notes: $.model.notes.filter((note) => !note.archived && note.text.toLowerCase().includes(text.toLowerCase())) })),
    archive: ($, { id }) => {
      const note = $.model.notes.find((each) => each.id === id && !each.archived)
      if (note === undefined) return $.emit(Events.missing({ id }))
      const archived = { ...note, archived: true }
      return $.evolve({ notes: (all) => all.map((each) => each.id === id ? archived : each) }).emit(Events.archived({ note: archived }))
    }
  }
})

export const Notes = Undo.of(Plain)
```

It draws nothing. `Component.define(...).logic(...)` is upstream's component before it has a view. Kalfa adds the part
upstream does not have: a **process**, one running copy of a program whose Model survives a stop.

```ts
const Notes = Audit.of(RateLimit.of(Undo.of(Plain), "save", { max: 3, per: "1 minute" }))

const notes = yield* Process.make(Notes, { id: "my-notes" })
yield* notes.send(Message.save({ text: "buy tea" }))   // [{ _tag: "saved", note: { id: 1, ... } }]
yield* notes.send(Undo.Message.undo())                 // [{ _tag: "undone", what: "save" }]
```

`start.ts` is that program, ready to run. Run it twice on one file, from `lab/`: the second note gets id 2.

```sh
npm install
node --no-warnings candidates/component/start.ts notes.db
```

## The idea

A step is one message. The kernel runs the pure `update`, appends **one entry** to the store (what changed in the Model,
the events, the Commands asked for), and only then lets anything out: the events, the reply, the Commands. The answer of
a Command is a message, so it is a step of its own.

- **A stop before the append** leaves nothing. **A stop after it** leaves everything, and what was asked for is asked
  again when the process opens.
- **A message with an `id`** is one step, however often it is sent.
- **Two live copies** cannot both write: the store refuses an entry whose place is taken, and that copy stops with
  `Closed`.

## What an author learns

Upstream teaches these: `Component.define`, `.logic`, `$.evolve`, `$.emit`, `$.run`, `Command`, `Subscription`, `UiSchema`.

Kalfa adds these:

| Name | What it does |
| --- | --- |
| `Process.make(program, { id, props })` | Opens a process, or starts it |
| `process.send(message, { id })` | One step. Gives back the events of that step |
| `process.ask(message)` | `send`, and waits for the answers of the Commands it started. A scan needs this one |
| `process.model`, `process.events()` | The Model as last saved, and everything it said |
| `process.refusals`, `process.retry(seq)` | Messages that were put aside with a reason, and one more try |
| `Process.connect(notes, brief, { found: "heard" })` | Carries one process's event to another as a message, once in effect |
| `reads: { step: Step }`, then `$.reads.step.at` | The step's own time and id. `update` must not read the clock |
| `Journal.layerSql`, `Journal.layerMemory` | Where it is saved |

## Libraries

There are two kinds, and neither gets any help from the kernel.

- **A field of the Model.** `Sequence` and `Every` are a schema and a few pure functions. Use two of them by writing two
  fields.
- **A wrapper.** `Undo.of(Plain)`, `Audit.of(Plain)` and `RateLimit.of(Plain, "save", ...)` take a component and give a
  component. A wrapper is written with `Library.extend`, which adds fields, messages and events and sees each step from
  outside. `lib/Audit.ts` is 16 lines and the best one to copy.

A library marks a field `forwardOnly` when it must never go back, such as a counter. Undo then leaves it alone, and the
program's author writes no list. Two libraries that pick one field name are refused when the program is made.

## Changing a program that has saved data

The saved Model is read strictly. A key the code does not know, or one that is missing, stops the process from opening
and names the place. Nothing is overwritten.

| Change | What to write |
| --- | --- |
| Add a field | `Schema.withDecodingDefaultKey(...)` on it |
| Rename a field | `Schema.encodeKeys({ items: "notes" })` on the Model |
| Change a shape | A union of the new schema and the old one with a transform |
| Take a field away | Keep it as `Schema.optionalKey(Schema.Unknown)` |
| Rename an event | In each connection, add a route for the old name |

`test/evolution.test.ts` has each of them written out.

## Things to know before you start

- `send` does not wait for the outside world. `ask` does.
- A Command runs **at least once**. If the process stops before the answer is saved, it runs again.
- Give a Command's arguments what its answer must be matched against. Nothing stops a late answer to an old question.
- The compiler refuses an Effect or a promise in `update`. It does not refuse `Date.now()`, `Math.random()` or
  `Effect.runSync`. Use `Step` for the time.
- Component children, `queries`, `$.send` to a provider and Stream Commands belong to upstream's screen side. A process
  refuses them out loud.

## Where things are

| Path | What it is |
| --- | --- |
| `kalfa/` | What Kalfa would own: `Process` (the loop), `Journal` (the store), `Outside` (runs Commands and Subscriptions), `Encoding`, `Library`, `Step` |
| `lib/`, `programs/` | The five libraries, and Notes, Watch and Brief |
| `test/`, `real/` | The tests, and real `SIGKILL`s on a SQLite file |
| `probes/` | What upstream does, asked directly |
| `compare/` | Two of the libraries written for `lab/contenders/ideal` |
| `measure.ts` | Time and disk |
| [`REPORT.md`](./REPORT.md) | What was found, and where it stops |

Run the tests from `lab/` with `npx vitest run candidates/component`, and the types with
`npx tsc --noEmit -p candidates/component`.
