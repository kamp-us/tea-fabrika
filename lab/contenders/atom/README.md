# Contender "atom": a durable state is an Atom, a program is a small graph of atoms

The Notes program in full ([`programs/notes.ts`](./programs/notes.ts)). Only `Program.say`, `Program.input` and
`Program.make` are Kalfa's.

```ts
import { Effect, Schema } from "effect";
import { Atom } from "effect/reactivity";
import * as Program from "../kernel.ts"; // the only Kalfa import
import * as Sequence from "../lib/sequence.ts";

export const Note = Schema.Struct({ id: Schema.Int, text: Schema.String, archived: Schema.Boolean });
export const Saved = Schema.TaggedStruct("saved", { note: Note });
export const Found = Schema.TaggedStruct("found", { text: Schema.String, notes: Schema.Array(Note) });
export const Archived = Schema.TaggedStruct("archived", { note: Note });
export const Missing = Schema.TaggedStruct("missing", { id: Schema.Int });

// A durable state is an upstream atom with a key.
export const notes = Atom.make<ReadonlyArray<typeof Note.Type>>([]).pipe(
  Atom.serializable({ key: "notes", schema: Schema.Array(Note) }),
);
// A view is a derived atom with a read function. It has no `write`.
export const active = Atom.make((get) => get(notes).filter((note) => !note.archived));

export const ids = Sequence.make("notes/ids"); // a library's state, named by the caller

export const save = Effect.fnUntraced(function* ({ text }: { readonly text: string }) {
  const note = { id: yield* ids.next, text, archived: false };
  yield* Atom.update(notes, (all) => [...all, note]);
  yield* Program.say(Saved.make({ note }));
});

export const find = Effect.fnUntraced(function* ({ text }: { readonly text: string }) {
  const held = (yield* Atom.get(active)).filter((note) => note.text.includes(text));
  yield* Program.say(Found.make({ text, notes: held }));
});

export const archive = Effect.fnUntraced(function* ({ id }: { readonly id: number }) {
  const note = (yield* Atom.get(active)).find((each) => each.id === id);
  if (note === undefined) return yield* Program.say(Missing.make({ id }));
  const archived = { ...note, archived: true };
  yield* Atom.update(notes, (all) => all.map((each) => (each.id === id ? archived : each)));
  yield* Program.say(Archived.make({ note: archived }));
});

export const Notes = Program.make("notes", {
  events: Schema.Union([Saved, Found, Archived, Missing]),
  inputs: {
    save: Program.input(Schema.Struct({ text: Schema.String }), save),
    find: Program.input(Schema.Struct({ text: Schema.String }), find),
    archive: Program.input(Schema.Struct({ id: Schema.Int }), archive),
  },
});
```

Running it:

```ts
const process = yield* Process.open(Notes, "notes-1");       // needs KeyValueStore and a Scope
yield* process.send("save", { text: "tea" }, { id: "m1" });  // one step: all or nothing, one storage write
process.get(active);                                          // the committed view, now
process.changes(active);                                      // the same view as a Stream, for a page
yield* Process.connect(notes, "found", brief, "heard");      // a connection
```

## The thesis, and how far it went

Upstream `effect/reactivity` gives, with no code of ours: a state named by a string key with a codec
(`Atom.serializable`), one state per key made on demand (`Atom.family`), read-only derived values (`Atom.make(get => ...)`),
a holder of values per process (`AtomRegistry`), a way to read every keyed value out and put it back (`Hydration`), and
subscriptions as streams (`AtomRegistry.toStream`).

It does not give an all-or-nothing write, durability as one unit, or events. `Atom.batch` is not a transaction and
`Atom.kvs` saves each atom on its own. So Kalfa owns one mechanism, 222 lines in [`kernel.ts`](./kernel.ts):

- **A step is a draft registry.** A step's effect runs with a fresh `AtomRegistry` that is preloaded with the saved
  values. It needs only `AtomRegistry`, so it is an ordinary Effect with typed errors and requirements.
- **A commit is one record.** On success the kernel reads the changed keyed atoms out of the draft, adds the events,
  and writes `{ seq, id, changes, events }` under one store key. Then it puts the changes into the live registry inside
  one `Atom.batch`, so a page sees a whole step or nothing.
- **A process is the fold of its records** plus a live registry for reading. Steps of one process run one at a time.
- **`say` is an atom write** to an outbox atom in the draft. Events are dropped with the draft or saved with the state.
- **A connection is a fiber** that reads the sender's records and runs one step of the receiver per event. Its cursor is
  a keyed atom of the receiver, written in that same step.

## What is here

| Path | What |
| --- | --- |
| [`kernel.ts`](./kernel.ts) | what Kalfa would own |
| [`lib/sequence.ts`](./lib/sequence.ts), [`lib/undo.ts`](./lib/undo.ts), [`lib/every.ts`](./lib/every.ts) | ordinary libraries. Sequence and Undo import nothing from Kalfa |
| [`programs/`](./programs) | Notes, Watch, Brief |
| [`test/`](./test) | 34 tests, a type check file (`t10-types.ts`), a cost run (`cost.bench.ts`) |
| [`REPORT.md`](./REPORT.md) | the verdicts, the counts, the case against |
| [`SKETCH.md`](./SKETCH.md) | what was planned before the code ran |

Run from `lab/`: `npx vitest run contenders/atom`, `npx tsc --noEmit -p contenders/atom`,
`node contenders/atom/test/cost.bench.ts`.
