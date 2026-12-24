# service: a state is a named value, a step is a write buffer, the store is one log

The control group. Thesis: **today's design is nearly right, distill it.** No `Effect.tx`, no cluster, no workflow, no
SQL. A fresh kernel of 792 lines on `Context`, `Layer`, `Scope`, `Schema`, `Queue`, `Deferred` and `Clock`.
[`REPORT.md`](./REPORT.md) has the verdicts. [`SKETCH.md`](./SKETCH.md) is what was written at minute 15.

## Notes, in full

`programs/notes.ts`, as it runs:

```ts
import { Effect, Schema } from "effect";

import { Program, State } from "../kernel/index.ts";
import * as Sequence from "../lib/Sequence.ts";
import * as Undo from "../lib/Undo.ts";

export const Note = Schema.Struct({
  id: Schema.Int,
  text: Schema.NonEmptyString,
  archived: Schema.Boolean,
});
export type Note = typeof Note.Type;

export const notes = State.make("notes", { schema: Schema.Array(Note), defaultValue: () => [] });
export const ids = Sequence.make("notes/ids");
const undo = Undo.make("notes/undo", { except: [ids.state] }); // an id is never reused, so undo leaves the counter

export const Notes = Program.make("notes", {
  inputs: {
    save: Schema.Struct({ text: Schema.NonEmptyString }),
    find: Schema.Struct({ text: Schema.String }),
    archive: Schema.Struct({ id: Schema.Int }),
    undo: Schema.Struct({}),
    redo: Schema.Struct({}),
  },
  events: {
    saved: Note,
    found: Schema.Struct({ text: Schema.String, notes: Schema.Array(Note) }),
    archived: Note,
    missing: Schema.Struct({ id: Schema.Int }),
    ...Undo.events,
  },
});

/** Read-only: it needs `notes` and not `State.Write`. */
export const active = Effect.map(notes, (all) => all.filter((note) => !note.archived));

export const NotesLive = Program.implement(Notes, {
  around: undo.track,
  inputs: {
    save: Effect.fnUntraced(function* ({ text }) {
      const note: Note = { id: yield* ids.next, text, archived: false };
      yield* notes.update((all) => [...all, note]);
      yield* Notes.say("saved", note);
    }),
    find: Effect.fnUntraced(function* ({ text }) {
      const held = (yield* active).filter((note) =>
        note.text.toLowerCase().includes(text.toLowerCase()),
      );
      yield* Notes.say("found", { text, notes: held });
    }),
    archive: Effect.fnUntraced(function* ({ id }) {
      const note = (yield* active).find((each) => each.id === id);
      if (note === undefined) return yield* Notes.say("missing", { id });
      const archived = { ...note, archived: true };
      yield* notes.update((all) => all.map((each) => (each.id === id ? archived : each)));
      yield* Notes.say("archived", archived);
    }),
    undo: () =>
      Effect.flatMap(undo.undo, (out) => (out ? Notes.say("undone", out) : Notes.say("nothing", {}))),
    redo: () =>
      Effect.flatMap(undo.redo, (out) => (out ? Notes.say("redone", out) : Notes.say("nothing", {}))),
  },
});
```

Running it:

```ts
const process = yield* Process.make(NotesLive, "notes-1"); // needs Store and a Scope: folds the log, then takes inputs
yield* process.send("save", { text: "tea" }, { id: "m1" }); // durable once it returns. The same id twice is one input
const events = yield* process.call("find", { text: "" }); // send, then wait for the step: its events or its typed error
const view = yield* process.read(active); // read-only code. An effect that needs `State.Write` does not compile here
```

## The concepts

| Concept | What it is | Where |
| --- | --- | --- |
| **State** | A name, a schema and a first value. Yield it to read. `set`, `update`, `modify`, `clear` write. It is its own requirement, and writing also needs `State.Write`. | `kernel/State.ts` |
| **Step** | One handler run. Its reads see its own writes. It ends in one append to the log, or in none. | `kernel/Process.ts`, `kernel/internal/buffer.ts` |
| **Program** | Named inputs and events with schemas, an optional typed error, one handler per input. | `kernel/Program.ts` |
| **Process** | One running copy with its own log. One fiber, one step at a time. | `kernel/Process.ts` |
| **Store** | An append-only log of text records per process. Two calls: `append`, `read`. | `kernel/Store.ts` |
| **Connection** | A fiber that reads one log's events and posts them as another log's inputs. | `kernel/Connection.ts` |

What a library may use beyond that:

- `Step.changes`: the step's write set as a value, `{ name, before, after }` in saved JSON form.
- `Step.restore(name, saved)`: a write by name.
- `Step.input`: the id of the input the step consumes. `Step.once(key, schema, effect)`: an outside answer, recorded once.
- `around` on `Program.implement`: wraps every step of the program, inside the step.
- `background` and `Process.Self.run(effect)`: a library's own fiber, and one more step in the same queue as the inputs.

Undo (`lib/Undo.ts`, 53 lines) is `around` + `Step.changes` + `Step.restore` + one state. Sequence (`lib/Sequence.ts`,
6 lines) is one state. Every (`lib/Every.ts`, 20 lines) is one state, the `Clock` and `Process.Self`: the kernel has no
timer.

## The kernel, in one screen

```text
log of process P:   process{program}  input{id,name,payload}  step{key,base,input?,writes,events,failure?}  answer{input,key,value}

open:   read the log, fold it: states by name, pending inputs, seen ids, events, answers
loop:   take the first pending input (or a task a library queued)
        buffer = the stored states + this step's writes and events
        run the handler, wrapped in `around`, with the buffer in its context
        ends well or with its typed error -> ONE append of a step record. That append is the commit.
        dies or is interrupted             -> no append. The input is still pending after a restart.
fold:   a step counts only if no other step landed since its `base`. So two runners cannot both win.
```

- **Identity.** A state is stored under (process id, state name). The name is a path the code writes: `notes`,
  `notes/ids/next`. A library takes its instance name from its caller. Two declarations with one name are one state if
  their saved shape is the same, and a refusal if not. Nothing depends on the order of calls or declarations.
  The program's name is not in the key.
- **Evolution.** A saved value carries the version of its shape. `State.make(name, { schema, version: 2, older: { 1:
  codec }, formerly: ["old-name"] })`. `Program.make(name, { formerly, retired })`. A saved version newer than the code
  knows is a refusal: nothing is saved and the input waits.
- **Delivery.** An input is a record in the receiver's log, so a receiver that is down still gets it. An event is in the
  sender's step record, so it is said once. A connection redelivers after a restart and the receiver drops ids it has
  seen.

## What is owned and what Effect does

Owned: the log format and its fold, the step buffer, the process loop, the phantom requirement types, the four small
evolution rules. Effect does: the requirement tracking (`R`), services for host capabilities, scopes and interruption
for a process's life, every codec (`Schema`, `Schema.toCodecJson`, `Schema.fromJsonString`), typed errors, the queue,
the clock and the test clock.

## Run

```sh
cd lab && npx vitest run contenders/service && npx tsc --noEmit -p contenders/service
```
