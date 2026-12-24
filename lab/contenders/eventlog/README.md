# eventlog: state is a fold over a log of typed events

## Notes, in full

```ts
import { Effect, Schema } from "effect";
import { emit, event, fold, program, read, step } from "../kernel.ts";
import * as Sequence from "../lib/sequence.ts";
import * as Undo from "../lib/undo.ts";

export const Note = Schema.Struct({ id: Schema.String, text: Schema.String });
export type Note = typeof Note.Type;

// Events: the only thing that is ever stored.
export const Saved = event("notes/saved", Note);
export const Archived = event(
  "notes/archived",
  Schema.Struct({ id: Schema.String }),
);
export const Missing = event(
  "notes/missing",
  Schema.Struct({ id: Schema.String }),
);
export const Found = event(
  "notes/found",
  Schema.Struct({ text: Schema.String, notes: Schema.Array(Note) }),
);

// State: a fold. Its shape is never stored, so it can change freely.
export const active = fold("notes/active", [] as ReadonlyArray<Note>)
  .on(Saved, (notes, note) => [...notes, note])
  .on(Archived, (notes, { id }) => notes.filter((note) => note.id !== id));

export const noteIds = Sequence.make("noteIds");
export const undo = Undo.make({ except: [Found, Missing] });

export const Notes = program("notes", {
  save: step(Schema.Struct({ text: Schema.String }), ({ text }) =>
    Effect.gen(function* () {
      const n = yield* noteIds.next;
      yield* emit(Saved({ id: `n${n}`, text }));
    }),
  ),
  find: step(Schema.Struct({ text: Schema.String }), ({ text }) =>
    Effect.gen(function* () {
      const notes = (yield* read(active)).filter((note) =>
        note.text.includes(text),
      );
      yield* emit(Found({ text, notes }));
    }),
  ),
  archive: step(Schema.Struct({ id: Schema.String }), ({ id }) =>
    Effect.gen(function* () {
      const notes = yield* read(active);
      yield* emit(
        notes.some((note) => note.id === id)
          ? Archived({ id })
          : Missing({ id }),
      );
    }),
  ),
  ...undo.steps,
});
```

Running it:

```ts
const notes = yield * spawn(Notes, "notes-1"); // needs a Journal
const said = yield * notes.send("save", { text: "tea" }, "msg-1"); // the events of this step
const list = yield * notes.query(read(active)); // read-only
```

## The thesis

State is what you get by folding a durable log of typed events. A step decides events from an input and the current
state. The events of one step are appended as one commit, in one storage call. Kalfa owns the log's shape and the fold.
Effect does the rest.

## The concepts

| Name                                | What it is                                                                                           |
| ----------------------------------- | ---------------------------------------------------------------------------------------------------- |
| `event(name, schema)`               | A typed, named fact. The name is its identity in the log. `{ was: [...] }` keeps old names readable. |
| `fold(name, initial).on(event, f)`  | State. Never stored. `{ whole: true }` makes it read retracted commits too.                          |
| `step(input, decide)`               | Reads folds, emits events. `{ gather, decide }` asks the host first, outside the process's turn.     |
| `read(fold)`, `emit(event(...))`    | What a step does. `read` needs a `Reader`, `emit` needs a `Tx`.                                      |
| `program(name, steps)`              | A record of steps.                                                                                   |
| `spawn(program, id)`                | One process: one log, one writer. `send`, `transact`, `query`, `stateAt`.                            |
| `Journal`                           | Two calls: read lines from a position, append a line at a position.                                  |
| `Retracted`, `Restored`             | The two events the kernel reads itself: take a commit out of the folds, put it back. Undo uses them. |
| `connect({from, event, to, input})` | A reader of one log that sends to another process. The message id is the log position.               |

## Who owns what

Kalfa owns `kernel.ts` (269 lines): the commit format, the fold with retraction, the one-writer turn, input ids, the
connection reader. Effect owns types and upcasting (`Schema`), requirements and host capabilities (`Context`, `Layer`),
failure, interruption and fibers, time (`Clock`, `Effect.sleep`, `TestClock`), and the durable store (`effect/sql`).
Nothing from `effect/eventlog` is used: [`probe/upstream.test.ts`](./probe/upstream.test.ts) shows why.

## Files

- [`kernel.ts`](./kernel.ts): all of the above. [`journals.ts`](./journals.ts): a test disk that can crash, and SQLite.
- [`lib/sequence.ts`](./lib/sequence.ts), [`lib/undo.ts`](./lib/undo.ts): the two libraries.
  [`lib/undo-inverse.ts`](./lib/undo-inverse.ts): Undo by compensating events, kept for comparison.
- [`programs/`](./programs): Notes, Watch, Brief.
- [`test/`](./test): T1 to T12 and the two saved-state laws. [`probe/`](./probe): upstream, and speed.
- [`REPORT.md`](./REPORT.md): the verdicts. [`SKETCH.md`](./SKETCH.md): the first-minutes sketch, kept as it was.

Run from `lab/`: `npx vitest run contenders/eventlog` and `npx tsc --noEmit -p contenders/eventlog`.
