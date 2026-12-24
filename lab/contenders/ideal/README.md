# Ideal: start from the author's page, then find the kernel

## Notes, in full

```ts
import { Array, Schema } from "effect";
import { Program, State } from "../kalfa/index.ts";
import * as Sequence from "../lib/Sequence.ts";
import * as Undo from "../lib/Undo.ts";

const Text = Schema.NonEmptyString;
export class Note extends Schema.Class<Note>("Note")({ id: Schema.Int, text: Text, archived: Schema.Boolean }) {}

export class Saved extends Schema.TaggedClass<Saved>()("saved", { note: Note }) {}
export class Found extends Schema.TaggedClass<Found>()("found", { text: Schema.String, notes: Schema.Array(Note) }) {}
export class Archived extends Schema.TaggedClass<Archived>()("archived", { note: Note }) {}
export class Missing extends Schema.TaggedClass<Missing>()("missing", { id: Schema.Int }) {}

export const notes = State.make("notes", { schema: Schema.Array(Note), initial: [] });
export const noteIds = Sequence.make("note-ids");

/** Keeps short notes. It says only what a person asks for. */
export const Notes = Program.make("notes", {
  save: Program.input(
    { payload: Schema.Struct({ text: Text }), says: [Saved], description: "Save a note." },
    function* ({ text }) {
      const note = new Note({ id: yield* Sequence.next(noteIds), text, archived: false });
      yield* State.update(notes, Array.append(note));
      return new Saved({ note });
    },
  ),
  find: Program.input(
    { payload: Schema.Struct({ text: Schema.String }), says: [Found], description: "Find active notes that hold some text." },
    function* ({ text }) {
      const held = (yield* State.get(notes)).filter(
        (note) => !note.archived && note.text.toLowerCase().includes(text.toLowerCase()),
      );
      return new Found({ text, notes: held });
    },
  ),
  archive: Program.input(
    { payload: Schema.Struct({ id: Schema.Int }), says: [Archived, Missing], description: "Put a note away." },
    function* ({ id }) {
      const before = yield* State.get(notes);
      const note = before.find((each) => each.id === id && !each.archived);
      if (note === undefined) return new Missing({ id });
      const archived = new Note({ ...note, archived: true });
      yield* State.set(notes, before.map((each) => (each.id === id ? archived : each)));
      return new Archived({ note: archived });
    },
  ),
  // Opt in to undo and redo. Ids are never reused, so the sequence is kept out of undo on purpose.
  ...Undo.inputs({ keep: [Sequence.state(noteIds)] }),
});
```

Running it is plain Effect:

```ts
const notes = yield* Process.make(Notes, { id: "notes-1" }); // needs a Journal layer, plus whatever the handlers need
const said = yield* notes.send.save({ text: "tea" }, { id: "m1" }); // one step, all or nothing; gives back [Saved]
yield* Process.connect(notes, brief, { found: "heard" }); // a typed connection, delivered by a scoped fiber
```

## The thesis

Write the programs first, as an Effect author would most like to read them, and only then find what must be owned
under them. The result: the author's page needs four owned ideas, and everything else on it is Effect as it ships.

## The concepts

| Concept | What it is | Whose |
| --- | --- | --- |
| **State** | A named, schema-carrying key: `State.make("notes", { schema, initial })`. Read and written like a `Ref`: `State.get`, `set`, `update`, `modify`. Its identity is its name. `State.family` gives one state per key. | owned |
| **Event** | A `Schema.TaggedClass` value. | Effect |
| **Input** | `Program.input({ payload, says }, function* (payload) { ... return event })`. The handler **returns** what it says. | owned |
| **Program** | A named record of inputs. A library adds inputs by exporting a record to spread in. | owned |
| **Process** | `Process.make(program, { id })`: one running copy with its own journal. `send.<input>(payload, { id })`, `query(readOnly)`, `Process.connect(from, to, routes)`. | owned |
| Host capability | A `Context.Service`. The need is the handler's `R`, so a missing layer does not compile. | Effect |
| Read-only code | Reads need `Step.Reads` in `R`, writes need `Step.Writes`. `query` provides only `Reads`. | Effect's `R` |
| Errors | The handler's own `E`, plus `StateError`, `InvalidInput`, `JournalError`. All `Schema.TaggedError`. | Effect |
| Time | A fiber sends `poll` on a `Schedule`. The step reads `Clock` and a saved state to see if a scan is due. | Effect |
| Evolution | Schema decoding (a default, a union with a transform), plus `renamedFrom` on a state and `version` on a program. | mostly Effect |
| Storage | `Journal`: `read(process)` and `append(process, seq, line)`. In memory, or one SQL table. | owned, two calls |

For library authors there is one more thing: `Step.history` gives every committed step as a value (`Commit`: input,
payload, message id, write set as JSON Patches, events), and `Step.revert(write)` and `Step.reapply(write)` take one
write back or make it again. Undo is 53 lines on top of that, with no hook in the kernel. `Step.once(key, schema)`
records an answer of the outside world so a second try of the same message does not ask again.

## What is owned and what Effect does

**Owned, 523 lines** (`kalfa/`, without comments and blanks; 34 more for the SQL journal): one rule. *One input is one
step, and one step is one appended line.* A process holds a lock, runs the handler against a draft, and on success
appends one record with the message id, the write set and the events. Memory changes after the append. Everything else
falls out of that one line: all or nothing (there is no second write to tear), the same message twice (the id is in the
line), delivery (the sender's journal is the outbox, the receiver's line holds its position), undo (the write set is in
the line), and restart (fold the lines).

**Effect's:** the type of everything (`R` for needs and for read-only, `E` for errors), `Schema` for every boundary and
for evolution, `Schema.toCodecJson` for the stored form, `JsonPatch` for the write set, `Semaphore`, `PubSub` and
`Stream` for the lock and for delivery, `Clock` and `Schedule` for time, `Layer` for wiring, `effect/sql` for a real
store. No durable upstream module is used (no `workflow`, `cluster`, `eventlog`, `persistence`), and nothing private.

## Files

- `kalfa/`: the kernel. `State.ts`, `Program.ts`, `Process.ts`, `Step.ts`, `Journal.ts`, `JournalSql.ts`.
- `programs/`: Notes, Watch, Brief. `lib/`: Sequence, Undo.
- `test/`: 41 tests. `test/types.ts` holds the mistakes that do not compile, and `test/COMPILE-ERRORS.txt` the
  compiler's words for them. `test/FACTS.txt` holds the timings.
- `SKETCH.md`: the first 20 minutes, with two rival renderings of Notes. `REPORT.md`: the verdicts.

```sh
cd lab && npx vitest run contenders/ideal && npx tsc --noEmit -p contenders/ideal
```
