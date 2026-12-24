# Reading: Kalfa programs as an Effect library author would write them

This is what the study would ship for an author to read. [`REPORT.md`](./REPORT.md) has the verdict, the review of the
eight prototypes and the reasons. [`STYLE.md`](./STYLE.md) has the rules for library authors.

It is a lab kernel (523 lines) that shows the surface can work. It is not a product kernel: `REPORT.md` lists what it
does not do.

## Notes, in full

```ts
import { Array, Effect, Layer, Schema } from "effect"
import { Program, State } from "../kalfa/index.ts"
import * as Sequence from "../lib/Sequence.ts"
import * as Undo from "../lib/Undo.ts"

export class Note extends Schema.Class<Note>("Note")({
  id: Schema.Int,
  text: Schema.NonEmptyString,
  archived: Schema.Boolean
}) {}

/** Keeps short notes. */
export const Notes = Program.make("notes", {
  inputs: {
    save: Schema.Struct({ text: Schema.NonEmptyString }).annotate({ description: "Save a note." }),
    find: Schema.Struct({ text: Schema.String }).annotate({
      description: "Find active notes that hold some text. Empty text finds them all."
    }),
    archive: Schema.Struct({ id: Schema.Int }).annotate({ description: "Put a note away." })
  },
  events: {
    saved: { note: Note },
    found: { text: Schema.String, notes: Schema.Array(Note) },
    archived: { note: Note },
    missing: { id: Schema.Int }
  }
}).pipe(Undo.undoable)

const notes = State.make("notes", { schema: Schema.Array(Note), defaultValue: () => [] })
const noteIds = Sequence.make("note-ids")

const active = Effect.map(State.get(notes), Array.filter((note) => !note.archived))

export const NotesLayer = Notes.toLayer({
  save: Effect.fnUntraced(function*({ text }) {
    const note = new Note({ id: yield* Sequence.next(noteIds), text, archived: false })
    yield* State.update(notes, Array.append(note))
    yield* Notes.emit("saved", { note })
  }),
  find: Effect.fnUntraced(function*({ text }) {
    const found = (yield* active).filter((note) => note.text.toLowerCase().includes(text.toLowerCase()))
    yield* Notes.emit("found", { text, notes: found })
  }),
  archive: Effect.fnUntraced(function*({ id }) {
    const note = (yield* active).find((note) => note.id === id)
    if (note === undefined) return yield* Notes.emit("missing", { id })
    const archived = new Note({ ...note, archived: true })
    yield* State.update(notes, Array.map((note) => (note.id === id ? archived : note)))
    yield* Notes.emit("archived", { note: archived })
  })
}).pipe(Layer.provide(Undo.layer()))
```

Running it:

```ts
const notes = yield* Process.make(Notes, { id: "mine" })
yield* notes.send("save", { text: "Buy oat milk" }, { id: "m1" })  // the same id twice is handled once
yield* notes.send("undo", {})
```

## What an author has to know

| Word | What it is | The Effect thing it is like |
| --- | --- | --- |
| `State` | One named, saved value of a process | A `Context.Reference` to declare, a `Ref` to use |
| `Program` | The messages a program takes and the events it emits, then its handlers as a layer | `Entity`, `RpcGroup`, `Component` |
| step | Handling one message: all of it is kept, or none | A transaction that is also saved |
| `Process` | One running copy of a program, with its own states | An entity |
| `Connection` | One program's event becomes another's message | `onEmit` in `effect/ui` |

A library author also uses `Middleware` (wrap every step), `Step.changes`, `Step.invert`, `Step.apply` (what a step
changed) and `Step.run` (a step from background work).

## Watch, in full

```ts
import { Context, Effect, Schema } from "effect"
import { Program, State, Step } from "../kalfa/index.ts"
import * as Every from "../lib/Every.ts"

export const Change = Schema.Struct({ path: Schema.NonEmptyString, change: Schema.NonEmptyString })
export type Change = typeof Change.Type

export class WorktreeError extends Schema.TaggedError<WorktreeError>()("WorktreeError", {
  message: Schema.String
}) {}

/** What Watch asks its host: which files of a folder changed. */
export class Worktree extends Context.Service<Worktree, {
  readonly changes: (folder: string) => Effect.Effect<ReadonlyArray<Change>, WorktreeError>
}>()("@kalfa/watch/Worktree") {}

/** Tells each new change in one folder, by itself every five minutes and when asked. */
export const Watch = Program.make("watch", {
  args: { folder: Schema.NonEmptyString },
  inputs: {
    scan: Schema.Struct({}).annotate({ description: "Look once, and say everything that differs." })
  },
  events: {
    scanned: { changes: Schema.Array(Change) },
    changed: Change
  },
  error: WorktreeError
})

/** The last change told of each path. */
const told = State.family((path: string) =>
  State.make(`told/${path}`, { schema: Schema.String, defaultValue: () => "" })
)

const tell = Effect.fnUntraced(function*({ change, path }: Change) {
  if ((yield* State.get(told(path))) === change) return
  yield* State.set(told(path), change)
  yield* Watch.emit("changed", { path, change })
})

export const WatchLayer = Watch.toLayer(Effect.gen(function*() {
  const worktree = yield* Worktree
  const { folder } = yield* Watch.args

  yield* Every.make("scan", "5 minutes", Effect.gen(function*() {
    const changes = yield* worktree.changes(folder)
    yield* Step.run(Effect.forEach(changes, tell, { discard: true }))
  }))

  return Watch.of({
    scan: Effect.fnUntraced(function*() {
      yield* Watch.emit("scanned", { changes: yield* worktree.changes(folder) })
    })
  })
}))
```

## Brief, in full

```ts
import { Effect, Schema } from "effect"
import { Program, State } from "../kalfa/index.ts"
import { Note, Notes } from "./Notes.ts"
import { Watch } from "./Watch.ts"

/** Puts a changed path beside the notes about it. */
export const Brief = Program.make("brief", {
  inputs: {
    heard: Notes.events.found.annotate({ description: "Take the full list of active notes. A search is left out." }),
    changed: Watch.events.changed.annotate({ description: "Say that a path changed, and in which change." })
  },
  events: {
    matched: { path: Schema.String, notes: Schema.Array(Note) },
    unmatched: { path: Schema.String },
    repeated: { path: Schema.String }
  }
})

/** Every active note, as of the last full list. */
const notes = State.make("notes", { schema: Schema.Array(Note), defaultValue: () => [] })

/** What was told last about each path: the change, and the ids of its notes. */
const told = State.family((path: string) =>
  State.make(`told/${path}`, { schema: Schema.String, defaultValue: () => "" })
)

export const BriefLayer = Brief.toLayer({
  heard: ({ notes: all, text }) => (text === "" ? State.set(notes, all) : Effect.void),
  changed: Effect.fnUntraced(function*({ change, path }) {
    const about = (yield* State.get(notes)).filter((note) => note.text.includes(path))
    const telling = JSON.stringify([change, about.map((note) => note.id)])
    if ((yield* State.get(told(path))) === telling) return yield* Brief.emit("repeated", { path })
    yield* State.set(told(path), telling)
    if (about.length === 0) return yield* Brief.emit("unmatched", { path })
    yield* Brief.emit("matched", { path, notes: about })
  })
})
```

```ts
yield* Connection.make({ from: notes, event: "found", to: brief, input: "heard" })
yield* Connection.make({ from: watch, event: "changed", to: brief, input: "changed" })
```

## Sequence, in full

```ts
/**
 * Hands out whole numbers that are never given twice, also across restarts.
 *
 * @stability experimental
 * @since 0.1.0
 */
import { type Effect, Schema } from "effect"
import { State, type Step } from "../kalfa/index.ts"

const TypeId = "~@kalfa/sequence/Sequence"

/**
 * A saved sequence of whole numbers.
 *
 * @stability experimental
 * @category models
 * @since 0.1.0
 */
export interface Sequence {
  readonly [TypeId]: { readonly next: State.State<number> }
}

/**
 * Declares a sequence that starts at 1.
 *
 * **Details**
 *
 * The caller names it. Two names are two sequences, and each process counts on its own.
 *
 * It only moves forward: a library that takes steps back leaves it alone, so an undone step does not give its number
 * back.
 *
 * **Example** (Two sequences in one program)
 *
 * ```ts
 * const noteIds = Sequence.make("note-ids")
 * const listIds = Sequence.make("list-ids")
 * ```
 *
 * @stability experimental
 * @category constructors
 * @since 0.1.0
 */
export const make = (key: string): Sequence => ({
  [TypeId]: {
    next: State.make(`${key}/next`, { schema: Schema.Int, defaultValue: () => 1 }).annotate(State.Reversible, false)
  }
})

/**
 * Takes the next number. The number is used up when the step is kept, so a step that fails skips none.
 *
 * @stability experimental
 * @category operations
 * @since 0.1.0
 */
export const next = (self: Sequence): Effect.Effect<number, never, Step.CurrentStep> =>
  State.modify(self[TypeId].next, (n) => [n, n + 1])
```

## Undo, in full

```ts
/**
 * Undo and redo for any program.
 *
 * Add it to the declaration with {@link undoable} and provide {@link layer}. The program then takes two more messages,
 * `undo` and `redo`. Each takes back or puts back everything one step changed, in every state the step touched,
 * whichever library owns the state.
 *
 * **Example** (Notes with undo)
 *
 * ```ts
 * const Notes = Program.make("notes", { inputs: { save: { text: Schema.String } } }).pipe(Undo.undoable)
 *
 * const NotesLayer = Notes.toLayer({ save }).pipe(Layer.provide(Undo.layer()))
 * ```
 *
 * @stability experimental
 * @since 0.1.0
 */
import { Array, Context, Effect, Layer, Schema } from "effect"
import { Middleware, Program, State, Step } from "../kalfa/index.ts"

/**
 * The messages and events that {@link undoable} adds to a program.
 *
 * **Details**
 *
 * The events of a step that is taken back stay emitted: they said what was true then. `undone` and `redone` name the
 * states that changed.
 *
 * @stability experimental
 * @category models
 * @since 0.1.0
 */
export const Undo = Program.make("undo", {
  inputs: {
    undo: Schema.Struct({}).annotate({ description: "Take back what the last step changed." }),
    redo: Schema.Struct({}).annotate({ description: "Put back what the last undo took." })
  },
  events: {
    undone: { states: Schema.Array(Schema.String) },
    redone: { states: Schema.Array(Schema.String) },
    nothingToUndo: {},
    nothingToRedo: {}
  }
})

/**
 * The middleware that remembers what each step changed. {@link undoable} adds it.
 *
 * @stability experimental
 * @category middleware
 * @since 0.1.0
 */
export class Remember extends Middleware.Service<Remember>()("@kalfa/undo/Undo/Remember") {}

/**
 * Makes every step of the inputs declared so far one that `undo` can take back, and adds `undo` and `redo`.
 *
 * @stability experimental
 * @category combinators
 * @since 0.1.0
 */
export const undoable = <const P extends Program.Any>(self: P) =>
  self.pipe(Program.middleware(Remember), Program.merge(Undo))

const Changes = Schema.Array(Step.Change)
const stacks = State.make("@kalfa/undo/stacks", {
  schema: Schema.Struct({ done: Schema.Array(Changes), undone: Schema.Array(Changes) }),
  defaultValue: () => ({ done: [], undone: [] })
}).annotate(State.Reversible, false)

/**
 * Implements undo.
 *
 * **Details**
 *
 * `depth` is how many steps it remembers, 100 when left out. A state annotated `State.Reversible` as `false` is left
 * as it is.
 *
 * @stability experimental
 * @category layers
 * @since 0.1.0
 */
export const layer = (options?: {
  readonly depth?: number | undefined
}): Layer.Layer<Remember | Program.Implementation<"undo">> => {
  const depth = options?.depth ?? 100

  const remember = Effect.gen(function*() {
    const changes = Array.filter(yield* Step.changes, ({ annotations }) => Context.get(annotations, State.Reversible))
    if (changes.length === 0) return
    yield* State.update(stacks, ({ done }) => ({ done: Array.takeRight([...done, changes], depth), undone: [] }))
  })

  return Layer.merge(
    Layer.succeed(Remember, (step) => Effect.tap(step, () => remember)),
    Undo.toLayer({
      undo: Effect.fnUntraced(function*() {
        const changes = yield* State.modify(stacks, ({ done, undone }) => {
          const last = done.at(-1)
          return last === undefined
            ? [undefined, { done, undone }]
            : [last, { done: done.slice(0, -1), undone: [...undone, last] }]
        })
        if (changes === undefined) return yield* Undo.emit("nothingToUndo", {})
        yield* Step.apply(changes.map(Step.invert))
        yield* Undo.emit("undone", { states: changes.map(({ state }) => state) })
      }),
      redo: Effect.fnUntraced(function*() {
        const changes = yield* State.modify(stacks, ({ done, undone }) => {
          const last = undone.at(-1)
          return last === undefined
            ? [undefined, { done, undone }]
            : [last, { done: [...done, last], undone: undone.slice(0, -1) }]
        })
        if (changes === undefined) return yield* Undo.emit("nothingToRedo", {})
        yield* Step.apply(changes)
        yield* Undo.emit("redone", { states: changes.map(({ state }) => state) })
      })
    })
  )
}
```

## Where things are

| Path | What |
| --- | --- |
| `kalfa/` | The kernel, with its doc comments |
| `lib/` | Sequence, Undo, Every, Audit, RateLimit |
| `programs/` | Notes, Watch, Brief |
| `probes/` | The rival reading: the same programs as real `effect/ui` components |
| `composition/` | Notes with four libraries, in three prototypes and in this API |
| `errors/` | The likely mistakes and the compiler's words for them |
| `evidence/` | What Effect's own checker says of every prototype |
| `test/` | The lab's conformance suite, and the tests of composition |

From `lab/`: `npx vitest run findings/reading` and `npx tsc --noEmit -p findings/reading`.
