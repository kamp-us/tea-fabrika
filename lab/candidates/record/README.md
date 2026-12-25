# record: a program whose every input is one kept step

You write a program as **inputs, states and events**. Each input is handled as one **step**. A step happens whole or not
at all, and it is kept as one **record**. Stop the program at any moment, start it again, and it goes on as if nothing
had happened.

It is a set of small libraries on Effect 4.2.2. The report, with what breaks and what it cost, is [`REPORT.md`](./REPORT.md).

```sh
cd lab && npm install
node --no-warnings candidates/record/programs/main.ts "look at src/a.ts"   # run it twice: the notes are still there
npx vitest run candidates/record                                          # every test, about 40 s
npx tsc --noEmit -p candidates/record                                     # the types, and the mistakes that must not compile
```

Import from [`state/index.ts`](./state/index.ts) (`State`, `Step`, `Journal`, `Store`), [`program/index.ts`](./program/index.ts) (`Program`, `Process`,
`Command`, `Connection`) and each library's own file in [`lib/`](./lib/), as `import * as Undo from "../lib/Undo.ts"`.

## A whole program

This is [`programs/Notes.ts`](./programs/Notes.ts), without its imports.

```ts
export class Note extends Schema.Class<Note>("Note")({
  id: Schema.Int,
  text: Schema.NonEmptyString,
  archived: Schema.Boolean,
}) {}

export class Saved extends Schema.TaggedClass<Saved>()("saved", { note: Note }) {}
export class Found extends Schema.TaggedClass<Found>()("found", { text: Schema.String, notes: Schema.Array(Note) }) {}
export class Archived extends Schema.TaggedClass<Archived>()("archived", { note: Note }) {}
export class Missing extends Schema.TaggedClass<Missing>()("missing", { id: Schema.Int }) {}

/** Keeps short notes. This is all a sender, a page or a connection needs to import. */
export const Notes = Program.make("notes", {
  inputs: {
    save: { text: Schema.NonEmptyString },
    find: { text: Schema.String },
    archive: { id: Schema.Int },
  },
  events: [Saved, Found, Archived, Missing],
}).pipe(Program.include(Undo.Protocol));

export const notes = State.family("notes", { key: Schema.Int, schema: Note });
const ids = Sequence.make("note-ids");
const undo = Undo.make("notes");

const active = Effect.map(State.entries(notes), (all) => all.map(([, note]) => note).filter((note) => !note.archived));

export const NotesImpl = Program.implement(Notes, {
  uses: [notes, ids, undo],
  handlers: {
    save: Effect.fnUntraced(function* ({ text }) {
      const note = new Note({ id: yield* Sequence.next(ids), text, archived: false });
      yield* State.set(notes(note.id), note);
      return new Saved({ note });
    }),
    find: Effect.fnUntraced(function* ({ text }) {
      const held = (yield* active).filter((note) => note.text.toLowerCase().includes(text.toLowerCase()));
      return new Found({ text, notes: held });
    }),
    archive: Effect.fnUntraced(function* ({ id }) {
      const note = yield* State.get(notes(id));
      if (note === undefined || note.archived) return new Missing({ id });
      const archived = new Note({ ...note, archived: true });
      yield* State.set(notes(id), archived);
      return new Archived({ note: archived });
    }),
    ...undo.handlers,
  },
});
```

- **`Program.make` declares.** It holds no code. `include` adds the inputs and events that a library brings.
- **`Program.implement` gives the handlers.** `uses` lists every state, command and library instance they touch, in any
  order. One that is not listed does not compile. Two with one name throw when the file loads.
- **A handler is an Effect that returns what it says**: one event, a list, or `[]`. Forgetting the `return` does not compile.
- **A handler that fails keeps nothing.** Declare its typed errors with `error:` on the program, and the sender gets them. An
  error that you catch inside the handler is over, and what was written before it stays: wrap that part in `Step.attempt` to
  take its writes back.

Run it:

```ts
const notes = yield* Process.make(NotesImpl, { id: "notes" });      // needs a Store and a Scope
yield* notes.send("save", { text: "tea" }, { id: "message-1" });    // [Saved]. The same id again is not a second step
yield* notes.query(State.get(...));                                 // reads. Code that writes does not compile here
yield* Stream.runCollect(notes.events());                           // [{ seq, index, at, name, event }]. `follow()` goes on
```

The host may have the last word: `Process.make(NotesImpl, { id: "notes", permit: ({ name, requests, events }) => ... })`. Return a
reason, and the whole step is refused as `Denied`. The program cannot catch it.

A handler's typed failure is as if the message was never sent: the same id may be tried again. A refusal that must stand is an event.

A process has an `id`, and that id is where its data is. Another id is another process of the same program.

## States

A state is a named, saved value. **Its name is its storage key.** You read and write it as you would a `Ref`.

```ts
const count = State.make("count", { schema: Schema.Int, defaultValue: () => 0 });
const told = State.family("told", { schema: Schema.String });   // one state for each key: told("src/a.ts")

yield* State.get(count);   yield* State.set(count, 1);   yield* State.update(count, (n) => n + 1);
yield* State.modify(count, (n) => [n, n + 1]);           yield* State.entries(told);   yield* State.remove(told("a"));
```

Use a family for many things: writing one costs the same however many there are. A state that holds a list is read and
compared whole at each write, which is fine for a hundred items and slow for ten thousand (about 25 ms a save).

## Work in the outside world

**A step never waits.** A promise, a sleep or a lock in a handler is refused when it runs, and a host service in a
handler does not compile. Ask for the work with a command. The request is kept with the step, the work runs outside it,
and the answer is handled in a step of its own.

```ts
const look = Command.make("look", {
  payload: { tell: Schema.Literals(["all", "new"]) },
  success: Schema.Array(Change),
  error: WorktreeError,
  run: ({ tell }, request) => Worktree.use((worktree) => worktree.changes("src")),   // any Effect: it may wait and retry
  onSuccess: (changes, { tell }) => Effect.succeed(new Scanned({ changes })),        // a step
  onFailure: ({ message }) => Effect.succeed(new Failed({ message })),               // a step
});

handlers: { scan: () => Effect.as(Command.request(look, { tell: "all" }), []) }
```

- List `look` in `uses`. What its `run` needs (`Worktree`) is then needed by `Process.make`.
- An answer that was kept is never asked for again. **If the program is killed after the world has acted and before the
  answer is kept, the work runs again.** `request.id` is the same both times: give it to the bank, the mail service or
  whoever must not act twice.
- Requests of one command run one at a time, in order. `mode: "concurrent"` runs them side by side.
- One request that hangs holds up the later ones of that command. Give `run` a timeout. One that dies is logged and tried again, ever more seldom,
  and lets the others go first. `process.requests` lists what waits, and `process.abandon(id)` gives one up.
- Need one thing at one time? Request a command that sleeps until then, or keep the time in a state and look with `Every`.
- `send` returns after the first step. `ask` also waits for the answers, and returns every event said on the way.

`Every.make("poll", "10 seconds", step)` in `uses` takes a step every so often, over restarts too. The step's
errors must be handled in it. A step that changes and says nothing leaves no record. **But a timer that asks for outside work writes two
records each time, the request and the answer:** about 1.1 KB, so one look every 10 seconds is 3.6 GB a year.

## Connecting programs

```ts
yield* Connection.make(watch, brief, { changed: "changed" });   // Watch's event `changed` becomes Brief's input `changed`
```

The event itself is the payload, so the input needs the event's fields (`noted: { note: Note }` for `saved`). An event that
does not fit does not compile. Each event is handled once, in order. A receiver that is down
hears the rest when it is back, and a new wire hears everything from the start. A message that the receiver refuses with
a typed error is kept in the receiver's journal with the reason, and the next one goes on.

## Changing a program that has saved data

At its start a process looks at every saved value. **If this code would lose or misread one, it stops with `Refused`,
says which and what to write, and changes nothing.**

| You want to | Do this |
| --- | --- |
| Add a field to a saved value, an event or an input | `pinned: Schema.Boolean.pipe(Schema.withDecodingDefaultKey(Effect.succeed(false)))` |
| Add an input field that senders may leave out | `size: Schema.optionalKey(Schema.Int)`. A default alone helps old messages, and the type still asks senders for it |
| Rename a state, a command, or a library's instance | `renamed: { "notes": "cards", "Sequence/ids": "Sequence/note-ids" }` on `implement`. Undo and redo go on over it: do nothing else |
| Change the shape of a value | Decode the old shape in the schema (`Schema.decodeTo`), or use a union of both |
| Drop a field on purpose, or change what a value means | `migrate: [(euros) => euros * 100]` on the state: from the saved JSON of one version to the next. Add one for each change and never take one away. Older code then stops, and undo goes on over it |
| Remove a state or a command | List its name in `retired: ["old"]` on `implement`. The data stays |
| Rename an input | `renamedInputs: { save: "keep" }` on `Program.make`. Wires and repeated ids go on over it. A wire that ran under a name nobody claims stops the start |
| Remove an input or an event that a wire used | `retired: ["old"]` on `Program.make` |
| Change the key of a family | Give the new family a name of its own, and move the entries in `start`. A key that would read as another is refused |
| Rename an event (checked only where a wire used it: else, unsaid, old ones read as `UnreadableEvent`) | `renamedEvents: { saved: "kept" }` on `Program.make` |
| Move data from one state to another | `start:` on `implement` is a step that runs **at every start**. Write it so that a second run changes nothing: take the old value away as you move it |

Opening saved data changes nothing. Older code is stopped once the new code has kept its first step, also if it is running.

## Undo

`Undo.Protocol` adds the inputs `undo` and `redo`, and the events `undone`, `redone`, `nothing-to-undo`, `nothing-to-redo` and
`cannot-undo`. One undo takes back the last input, whoever sent it, with every step its answers made. An answer that came
after a later input had changed the same state, or after an undo, is taken back by itself: it is what happened last. A message from a connection is an
input too. A timer's step is not. What the other end of a connection did with an event stays.

It never writes over a later change. If something changed the same state since, it answers `cannot-undo` with the input, the state and
the reason (`overtaken`, `unreadable` or `unknown`), changes nothing, and the next undo goes on to the input before. It does not call back outside work
that is still waiting.

## Tests

`Store.layerMemory` is a store in memory. To model a restart, keep a `new Store.Disk()` and give each life `Store.makeMemory(disk)` in a scope of its own,
as [`test/kit.ts`](./test/kit.ts) does. Time is Effect's, so `TestClock` drives `Every` and the retries. To wait for outside work, use `ask`, or
repeat until `process.waiting` is empty.

## The libraries

```text
state/       State, Step, Journal, Store     needs only effect. A script can use it with no program at all
store-sql/   a Store on any effect/sql client   needs state/Store
program/     Program, Process, Command, Connection   needs state
lib/         Sequence, RateLimit              need state
             Undo, Every, Audit               need state and program
```

A script with saved, all-or-nothing steps and no program:

```ts
const journal = yield* Journal.open("import", { states: [ids, rows] });
yield* journal.step(Effect.gen(function* () { ... }));          // whole, or not at all
yield* journal.once("2024-12-24", Schema.Int, work);            // once for this id, over restarts too
```

| Library | In one line |
| --- | --- |
| `Sequence.make(name)`, `Sequence.next(ids)` | Whole numbers that are never given twice |
| `RateLimit.make(name, { limit, window })`, `RateLimit.guard(limit, handler)` | At most so many uses, or a typed `RateLimited` |
| `Undo.make(name)`, `Undo.Protocol` | Takes back one input with everything it set off, and puts it back |
| `Every.make(name, interval, step)` | A step every so often |
| `Audit.trail(process)` | Who changed what and when. A view of the records: the program does nothing for it |

A library with a saved state shows in saved data under its own word: `Sequence/note-ids`, `Undo/notes`, `Every/poll`.

### Writing one

A library is a value that brings `states`, and may bring `commands`, a `start` step, and `renamed` for old names of its own. All of `Sequence`:

```ts
export const make = <const Name extends string>(name: Name): Sequence<Name> => ({
  states: [State.make(`Sequence/${name}`, { schema: Schema.Int, defaultValue: () => 1 }).annotate(State.ForwardOnly, true)],
});
export const next = (self) => State.modify(self.states[0], (n) => [n, n + 1]);
```

1. Let the caller name the instance, and put your own word before it.
2. Mark a state `ForwardOnly` if it must never be turned back: an id counter, a used allowance, a due time. Undo then
   leaves it alone, and the program's author does not have to know.
3. Fail with a typed error of your own. It reaches the sender if the program lists it: `error: RateLimit.RateLimited`.
4. `Step.info` gives `{ seq, at, id, name, root }`: the step, its time in milliseconds, the message id, the input, and the step that set it off. `Step.history` gives what earlier steps changed, as data: the last 1,000 that
   changed something that can be undone (`remember` on `Process.make`).
   `Step.revert` and `Step.reapply` move one change back and forth, or fail with `CannotMove`. `Step.attempt` runs a part
   that may fail alone.

## Storage

Kalfa needs five calls ([`state/Store.ts`](./state/Store.ts)): `append` one record **at a place it names, and answer `false`
if the place or the id is taken**, `read`, `find` by id, and `loadSnapshot` and `saveSnapshot`. The records alone decide what happened. A snapshot is a copy, checked against them. Everything rests on that
`false`: it makes a repeated message one step, and two live copies of a process safe. [`state/laws.ts`](./state/laws.ts) checks a new store.
There is one in memory and one on SQL. Upstream's `KeyValueStore` cannot be one, because it has no "write only if absent".

## Errors

| Error | Means |
| --- | --- |
| your program's `error` | The handler refused. Nothing was kept |
| `InvalidInput` | The payload does not fit the schema |
| `Denied` | The host's `permit` refused the step. Nothing was kept |
| `IdReused` | This message id was used for another message |
| `StoreError` | The store is away. **You do not know if the step was kept**: send again with the same id |
| `Refused` | This code does not fit the saved data. The message says what to write |
| `StepWaited` (a defect) | A handler tried to wait. Use a command |
| `StateMistake` (a defect) | Two states with one name, or a value that does not fit its schema |

## What to know before you rely on it

- A side effect that is over at once, such as `console.log` or a file written with `writeFileSync` in a handler, is not
  caught by anything. It may happen twice, or for a step that fails.
- The same holds for a synchronous database client, a `PubSub`, and work started with `forkDetach`: it runs also for a step that then fails.
- `ask` waits until the work is done, however long. Put a timeout on it if you must.
- Journals only grow. There is no cleaning up yet. A save takes about 640 bytes here.
- Two live copies of one process are safe, and both do its outside work. The first answer stands.
- Spreading a `Schema.Class` (`{ ...note, archived: true }`) compiles, and dies when it is saved. Write `new Note({ ...note, ... })`.
