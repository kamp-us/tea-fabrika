# Sketch: a step is an `Effect.tx`

Written at minute 12, before the code ran. It may not compile yet. `README.md` and `REPORT.md` say what held.

## The idea

- A durable state is a **Cell**: a name and a schema. Inside a process a cell resolves to a real upstream `TxRef`, so
  every `TxRef` operator and `Effect.tx` itself work on it with no wrapper.
- A **step** is one `Effect.tx`. The kernel adds one thing at the end of the transaction body: it reads the journal
  (`Effect.Transaction`), takes the durable cells that were written, and stores them with the events and the input id as
  **one record, in one storage call**.
- Events are not special. `Process.say` pushes onto a `TxRef` that the step empties, so a failed or rerun body takes its
  events back the same way it takes its writes back.
- "This input was already handled" is not special either. It is a cell that the step writes in the same transaction.

## Notes, in full

```ts
import { Effect, Schema, TxRef } from "effect";
import { Cell, Process, Program } from "../kernel/index.ts"; // the only Kalfa import
import * as Sequence from "../lib/Sequence.ts";

const Note = Schema.Struct({ id: Schema.Int, text: Schema.String, archived: Schema.Boolean });
const Saved = Schema.TaggedStruct("saved", { note: Note });
const Found = Schema.TaggedStruct("found", { text: Schema.String, notes: Schema.Array(Note) });
const Archived = Schema.TaggedStruct("archived", { note: Note });
const Missing = Schema.TaggedStruct("missing", { id: Schema.Int });

// A durable state: a name, a schema, a first value. Identity is the name, nothing else.
export const notes = Cell.make("notes", { schema: Schema.Array(Note), initial: [] });
const ids = Sequence.make("notes/ids"); // a library's state, named by the caller

const active = Effect.map(Cell.get(notes), (all) => all.filter((note) => !note.archived));

export const Notes = Program.make("notes", {
  events: [Saved, Found, Archived, Missing],
  inputs: {
    save: Program.input(Schema.Struct({ text: Schema.String }), Effect.fnUntraced(function* ({ text }) {
      const note = { id: yield* ids.next, text, archived: false };
      yield* Cell.update(notes, (all) => [...all, note]);
      yield* Process.say(Saved.make({ note }));
    })),
    find: Program.input(Schema.Struct({ text: Schema.String }), Effect.fnUntraced(function* ({ text }) {
      const held = (yield* active).filter((note) => note.text.includes(text));
      yield* Process.say(Found.make({ text, notes: held }));
    })),
    archive: Program.input(Schema.Struct({ id: Schema.Int }), Effect.fnUntraced(function* ({ id }) {
      const note = (yield* active).find((each) => each.id === id);
      if (note === undefined) return yield* Process.say(Missing.make({ id }));
      const archived = { ...note, archived: true };
      yield* Cell.update(notes, (all) => all.map((each) => (each.id === id ? archived : each)));
      yield* Process.say(Archived.make({ note: archived }));
    })),
  },
});
```

`Cell.get / set / update / modify` are `TxRef`'s own four, after one lookup. `yield* Cell.ref(notes)` hands out the
`TxRef` itself for anything else upstream offers.

Running it:

```ts
const process = yield* Process.open(Notes, "notes-1");       // scoped, needs KeyValueStore (upstream)
yield* process.send("save", { text: "tea" }, { id: "m1" });   // one step: one Effect.tx, one storage write
yield* process.transact(Cell.get(notes));                     // any Effect can be a step
```

## Sequence: imports `Cell` and nothing else

```ts
export const make = (name: string) => {
  const next = Cell.make(`${name}/next`, { schema: Schema.Int, initial: 1 });
  return { next: Cell.modify(next, (n) => [n, n + 1]) };
};
```

## Undo: public face

```ts
// opt in: wrap the steps that can be undone, and add two inputs
export const tracked: <A, E, R>(step: Effect<A, E, R>) => Effect<A, E, R | Process.Current>;
export const undo: Effect<boolean, never, Process.Current>;   // false when there is nothing to undo
export const redo: Effect<boolean, never, Process.Current>;
export const layer: (options?: { skip?: ReadonlyArray<Cell.Any> }) => ...; // cells left out, e.g. a sequence
```

`tracked` runs the step, then reads `Effect.Transaction`'s journal: for each written durable cell it has the value
before (`ref.value`, still the committed one) and after (`entry.value`). It pushes that pair list onto its own durable
cell `undo/past`. `undo` pops it and sets the old values back, in the same transaction as its own bookkeeping. It never
learns what Notes is.

## The kernel, in 14 lines

```ts
const transact = (step) =>
  lock.withPermit(                                    // one durable writer per process at a time
    Effect.tx(Effect.gen(function* () {
      yield* TxRef.set(said, []);                      // events of this attempt
      const result = yield* step;                      // ordinary transactional code, any libraries
      const tx = yield* Effect.Transaction;
      const writes = durableWritesOf(tx.journal);      // name -> encoded value, through each cell's schema
      const events = yield* TxRef.get(said);
      if (writes.length + events.length > 0)
        yield* store.set(`${id}/log/${seq}`, encode({ writes, events }));   // the one storage call
      return result;
    })).pipe(Effect.tap(() => Effect.sync(() => seq++)))
  );
// open: read `${id}/log/0..n`, fold the writes into a map, resolve cells from it lazily by name.
```

## The hard points, as I see them before testing

1. **Persist happens inside the body, commit happens after it.** If the process dies between the two, the store has the
   step and memory does not, which is fine: memory is gone anyway. The store is the truth.
2. **The body can rerun after it persisted** (a conflict on a `TxRef` some fiber outside the lock wrote). The record is
   written again under the same `seq`, so the store never holds both. To be shown by test.
3. **The store write fails or is interrupted after the bytes landed.** Then memory rolls back and the store went
   forward. This is the real window. The smallest fix I can see: on any non-success exit after a storage call started,
   reload the touched cells from the store. To be shown by test.
4. **A host call inside the body runs again when the body reruns.** `Effect.tx` cannot know. To be shown by test, with
   the cost of each fix.
