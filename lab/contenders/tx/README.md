# tx: a step is an `Effect.tx`

## Notes, in full

```ts
import { Effect, Schema } from "effect";
import { Cell, Process, Program } from "../kernel/index.ts"; // the only Kalfa import
import * as Sequence from "../lib/Sequence.ts";
import * as Undo from "../lib/Undo.ts";

export const Note = Schema.Struct({ id: Schema.Int, text: Schema.String, archived: Schema.Boolean });
export const Saved = Schema.TaggedStruct("saved", { note: Note });
export const Found = Schema.TaggedStruct("found", { text: Schema.String, notes: Schema.Array(Note) });
export const Archived = Schema.TaggedStruct("archived", { note: Note });
export const Missing = Schema.TaggedStruct("missing", { id: Schema.Int });

// A durable state: a name, a schema, a first value. Its identity is the name and nothing else.
export const notes = Cell.make("notes", { schema: Schema.Array(Note), initial: [] });
export const ids = Sequence.make("notes/ids"); // a library's state, named by the caller
const undo = Undo.make("notes/undo", { except: [ids.cell] }); // an id handed out stays handed out

const active = Effect.map(Cell.get(notes), (all) => all.filter((note) => !note.archived));

export const Notes = Program.make("notes", {
  inputs: {
    save: Program.input(Schema.Struct({ text: Schema.String }), ({ text }) =>
      Effect.gen(function* () {
        const note = { id: yield* ids.next, text, archived: false };
        yield* Cell.update(notes, (all) => [...all, note]);
        yield* Process.say(Saved, { note });
      }).pipe(undo.tracked),
    ),
    find: Program.input(Schema.Struct({ text: Schema.String }), ({ text }) =>
      Effect.gen(function* () {
        const held = (yield* active).filter((note) => note.text.includes(text));
        yield* Process.say(Found, { text, notes: held });
      }),
    ),
    archive: Program.input(Schema.Struct({ id: Schema.Int }), ({ id }) =>
      Effect.gen(function* () {
        const note = (yield* active).find((each) => each.id === id);
        if (note === undefined) return yield* Process.say(Missing, { id });
        const archived = { ...note, archived: true };
        yield* Cell.update(notes, (all) => all.map((each) => (each.id === id ? archived : each)));
        yield* Process.say(Archived, { note: archived });
      }).pipe(undo.tracked),
    ),
    undo: Program.input(Schema.Struct({}), () => Effect.asVoid(undo.undo)),
    redo: Program.input(Schema.Struct({}), () => Effect.asVoid(undo.redo)),
  },
});
```

Running it:

```ts
const process = yield* Process.open(Notes, "notes-1");        // scoped, needs upstream KeyValueStore
yield* process.send("save", { text: "tea" }, { id: "m1" });    // one step: one Effect.tx, one storage write
yield* process.transact(Cell.get(notes));                      // any Effect can be a step
yield* Effect.forkScoped(Connection.run({ from: notes, event: "found", to: brief, input: "heard" }));
```

## The thesis

A durable state is a **cell**: a name, a schema, a first value. Inside a process a cell is a real upstream `TxRef`. A
**step** is one `Effect.tx`. Libraries compose the way transactional Effect code composes: they read and write their own
cells inside the caller's transaction, and know nothing of each other. Undo is such a library. It reads the
transaction's journal.

The verdict, short: **it holds for state, atomicity, identity, undo and evolution, and it costs one inversion and three
rules.** `REPORT.md` has the table and the counter-argument.

## The concepts

| Concept | What it is | Whose |
| --- | --- | --- |
| Cell | `Cell.make(name, { schema, initial })`. Identity is the name. `Cell.at(cell, key)` is one cell per key. | Kalfa |
| Step | `process.transact(effect)`: all of the effect's cell writes and events, or none, in memory and on disk. | Kalfa, on `Effect.tx` |
| Event | `Process.say(schema, value)`: stored with the step's writes, taken back with them. | Kalfa, on a `TxRef` |
| Program, input | Named inputs with a schema and a step body. Sugar over `transact`. | Kalfa |
| Message id | `send(..., { id })`: handled once, ever. It is a cell the step writes. | Kalfa, as plain step code |
| Connection | Reads one process's events, steps another. The receiver's cursor is a cell of the receiver. | Kalfa, 21 lines |
| Read, write, retry, rollback, conflict, journal | `TxRef`, `Effect.tx`, `Effect.txRetry`, `Effect.Transaction` | Effect |
| Encoding, defaults for old data | `Schema`, `Schema.toCodecJson`, `Schema.withDecodingDefault` | Effect |
| Storage | `KeyValueStore`: memory, files, SQL | Effect |
| Requirements, errors, scope, time, fibers, interruption | `Context.Service`, typed errors, `Scope`, `Clock`, `TestClock` | Effect |

## What the kernel does

1. **Names cells.** A registry per process maps a name to a `TxRef`. The first `Cell.get` in a life loads the stored
   value through the schema. Nothing is positional and nothing has to be declared up front, so a cell in a branch or in
   a loop is the same as any other.
2. **Stores the write set.** As the last action inside the transaction body, the step reads `Effect.Transaction`'s
   journal, encodes each written cell, and stores cells and events as one record under the next sequence number, in one
   storage call. **The store write is the commit point.** The in-memory commit that `Effect.tx` does afterwards only
   lets memory catch up.
3. **Closes the windows that leaves** (`kernel/Process.ts`):
   - one durable writer per process at a time, a `Semaphore`,
   - a body that reruns stores its record again under the same number, so the store never holds two attempts,
   - a step that fails after a record was stored takes the record out. If that fails too, the process refuses every
     later step (`Process.Broken`) and a restart reads the truth from the store.

## Files

- `kernel/`: `Cell.ts`, `Process.ts`, `Program.ts`, `Connection.ts`. 367 lines without comments.
- `lib/Sequence.ts` (6 lines), `lib/Undo.ts` (47 lines): they import `kernel/index.ts` and nothing private.
- `programs/`: Notes, Watch, Brief.
- `test/`: `Disk.ts` is a disk that outlives a process and can kill it at any storage call. `real.test.ts` kills a real
  Node process on SQLite with SIGKILL. `types.ts` is checked by `tsc`.
- `SKETCH.md`: written before the code. Two things changed since: `Process.say` takes the event's schema, and events
  sit on one `TxRef` per process instead of a per-step buffer.

```sh
cd lab && npx vitest run contenders/tx && npx tsc --noEmit -p contenders/tx
```
