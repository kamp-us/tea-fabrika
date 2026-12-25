# Programs whose every message is one saved step

You write a program as **inputs, states and events**. Each input is handled as one **step**. A step happens whole or not
at all, and it is saved as one entry. Stop the program at any moment, start it again, and it goes on as if nothing had
happened. It is a small set of libraries on Effect 4.

## A whole program

This is `programs/Notes.ts`, without its imports.

```ts
{{notes}}
```

- **`Program.make` declares** the inputs a program takes and the events it emits. It holds no code, so a page, a connection
  or another program can import it.
- **`toLayer` gives the handlers**, one for each input.
<!-- construct -->
  It takes an effect that makes the program's states and returns the handlers. That effect runs each time a process starts,
  as the body of a `Layer.effect` does. This is called construction.
<!-- end -->
- **A handler is one step.** What it writes and what it emits is saved together when it succeeds, and dropped when it fails.
- **`Notes.emit("saved", { note })`** says an event.

## States

A state is one named, saved value. **Its name is the name it is saved under**, and it is not tied to the name of the constant.

<!-- construct -->
```ts
Notes.toLayer(Effect.gen(function*() {
  const count = yield* State.make("count", Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0))))
  const told = yield* State.family("told", Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed(""))))  // one for each key: told("a.ts")
  return { ... }  // the handlers, which use the two values above
}))
```

A state is made in construction and nowhere else: `State.make` at the top of the file or in a handler does not work. The
value it returns is the only way to the state. `withConstructorDefault` says what a new process starts with.
<!-- end -->
<!-- beside -->
```ts
const count = State.make("count", { schema: Schema.Int, defaultValue: () => 0 })
const told = State.family((path: string) =>                                       // one for each key: told("a.ts")
  State.make(`told/${path}`, { schema: Schema.String, defaultValue: () => "" }))
```

A state is declared once, beside the program, and any handler uses it. `defaultValue` is what a new process starts with.
<!-- end -->
<!-- owner -->
```ts
const count = State.make(Notes, "count", Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0))))
const told = State.family(Notes, "told", Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed(""))))  // one for each key: told("a.ts")
```

A state is declared once, beside the program, through the program that owns it. `withConstructorDefault` says what a new
process starts with.
<!-- end -->

```ts
yield* State.get(count)
yield* State.set(count, 1)
yield* State.update(count, (n) => n + 1)
yield* State.modify(count, (n) => [n, n + 1])   // returns the first, saves the second
```

<!-- construct owner -->
Options, after the schema:

- `reversible: false` for a value that only moves forward, such as a counter. Undo leaves it alone.
- `renamedFrom: ["old"]` lists names it was saved under before.
<!-- end -->
<!-- beside -->
Options:

- `.annotate(State.Reversible, false)` for a value that only moves forward, such as a counter. Undo leaves it alone.
- `renamedFrom: ["old"]`, beside `schema`, lists names it was saved under before.
<!-- end -->

<!-- construct owner -->
## When a start is refused

Before a process takes its first message, its states are held against what is saved. It is refused with `NotOpened`, and
nothing is written, when:

- two states have one name,
- a saved name belongs to no state,
- a saved value does not fit its schema, or has a field that the schema does not know.

<!-- end -->
<!-- construct -->
`yield* State.retire("old")` in construction says that a saved name is no longer used on purpose. Its value stays where it is
and nobody reads it.

<!-- end -->
<!-- owner -->
`State.retire(Notes, "old")` beside the program says that a saved name is no longer used on purpose. Its value stays where it
is and nobody reads it.

<!-- end -->
<!-- beside -->
## When saved data does not fit

A saved value that does not fit its state's schema, or has a field that the schema does not know, stops the process at the
first step that reads it, before anything is written.

<!-- end -->
## Libraries

- `lib/Sequence.ts` hands out whole numbers that are never given twice.
- `lib/Undo.ts` adds the inputs `undo` and `redo`. One undo takes back everything the last step changed.
- `lib/Every.ts` runs work every so often.

A library is an ordinary file that makes its own states. All of Sequence:

<!-- construct -->
```ts
const Next = Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(1)))

export const make = (name: string) =>
  Effect.map(State.make(`${name}/next`, Next, { reversible: false }), (next) => ({
    next: State.modify(next, (n) => [n, n + 1])
  }))
```

A program makes it in construction, `const ids = yield* Sequence.make("note-ids")`, and takes a number with `yield* ids.next`.
<!-- end -->
<!-- beside -->
```ts
export const make = (name: string) => ({
  next: State.make(`${name}/next`, { schema: Schema.Int, defaultValue: () => 1 }).annotate(State.Reversible, false)
})
export const next = (self: Sequence) => State.modify(self.next, (n) => [n, n + 1])
```

A program declares it beside itself, `const ids = Sequence.make("note-ids")`, and takes a number with `yield* Sequence.next(ids)`.
<!-- end -->
<!-- owner -->
```ts
const Next = Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(1)))

export const make = (owner: { readonly name: string }, name: string) => ({
  next: State.make(owner, `${name}/next`, Next, { reversible: false })
})
export const next = (self: Sequence) => State.modify(self.next, (n) => [n, n + 1])
```

A program declares it beside itself, `const ids = Sequence.make(Notes, "note-ids")`, and takes a number with
`yield* Sequence.next(ids)`.
<!-- end -->

## Processes and connections

```ts
const notes = yield* Process.make(Notes, { id: "notes" })             // needs NotesLayer and a ledger
yield* notes.send("save", { text: "tea" })                            // waits for the step, returns its events
yield* notes.query(State.get(count))                                  // reads. Code that writes does not compile here
yield* Connection.make({ from: notes, event: "found", to: brief, input: "heard" })
```

A process's data is saved under its `id`. A connection carries every event of one kind to an input that takes the same fields.
Each event is handled once, in order, over restarts too.
