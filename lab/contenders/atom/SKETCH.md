# Sketch: a durable state is an Atom, a program is a small graph of atoms

Written at minute 15, before the code ran. It may not compile yet. `README.md` and `REPORT.md` say what held.

## What I read first, and what it means

- `Atom.serializable({ key, schema })` gives an atom a **string key and a codec**. The registry stores such an atom
  under the key, not under the object (`AtomRegistry.ts` `atomKey`, `ensureNode`). That is identity by name, for free.
- `Hydration.dehydrate(registry)` gives every keyed atom's encoded value. `Hydration.hydrate(registry, values)` puts
  them back, also into atoms that are already built. That is save and load, for free.
- `Atom.batch` is **not** a transaction. Its own comment says: "what `f` changed before it failed is committed". It only
  holds back the listeners. It takes a plain function, so no Effect can run inside it. Its state is one module global.
- `Atom.kvs` writes each atom to the store on its own, after the fact, in a background fiber. Two atoms are two writes.

So the pure Atom story has names, families, derived values and subscriptions, and has **no all-or-nothing step**. The
smallest thing to add: run each step against a **draft registry**, and on success write the draft's changes and the
step's events to the store as **one record**.

## Notes, in full

```ts
import { Effect, Schema } from "effect";
import { Atom } from "effect/reactivity";
import { Program, say } from "../kernel.ts"; // the only Kalfa import
import * as Sequence from "../lib/sequence.ts";

const Note = Schema.Struct({ id: Schema.Int, text: Schema.String, archived: Schema.Boolean });
const Saved = Schema.TaggedStruct("saved", { note: Note });
const Found = Schema.TaggedStruct("found", { text: Schema.String, notes: Schema.Array(Note) });
const Archived = Schema.TaggedStruct("archived", { note: Note });
const Missing = Schema.TaggedStruct("missing", { id: Schema.Int });

// A durable state is an upstream atom with a key. Nothing of Kalfa here.
export const notes = Atom.make<ReadonlyArray<typeof Note.Type>>([]).pipe(
  Atom.serializable({ key: "notes", schema: Schema.Array(Note) }),
);
// A view is a derived atom. It has no `write`, so `Atom.set(active, ...)` does not compile.
export const active = Atom.map(notes, (all) => all.filter((note) => !note.archived));

const ids = Sequence.make("notes/ids"); // a library's state, named by the caller

export const Notes = Program.make("notes", {
  save: Program.input(Schema.Struct({ text: Schema.String }), function* ({ text }) {
    const note = { id: yield* ids.next, text, archived: false };
    yield* Atom.update(notes, (all) => [...all, note]);
    yield* say(Saved.make({ note }));
  }),
  find: Program.input(Schema.Struct({ text: Schema.String }), function* ({ text }) {
    const held = (yield* Atom.get(active)).filter((note) => note.text.includes(text));
    yield* say(Found.make({ text, notes: held }));
  }),
  archive: Program.input(Schema.Struct({ id: Schema.Int }), function* ({ id }) {
    const note = (yield* Atom.get(active)).find((each) => each.id === id);
    if (note === undefined) return yield* say(Missing.make({ id }));
    const archived = { ...note, archived: true };
    yield* Atom.update(notes, (all) => all.map((each) => (each.id === id ? archived : each)));
    yield* say(Archived.make({ note: archived }));
  }),
});
```

Running it:

```ts
const process = yield* Process.open(Notes, "notes-1"); // reads the store, needs KeyValueStore
yield* process.send("save", { text: "tea" }, { id: "m1" }); // one step: all or nothing, one store write
const view = Atom.toStream(active).pipe(Stream.provideService(AtomRegistry, process.registry)); // a page's view
```

## The two libraries

Sequence imports nothing from Kalfa at all:

```ts
export const make = (name: string) => {
  const state = Atom.make(1).pipe(Atom.serializable({ key: `${name}/next`, schema: Schema.Int }));
  return { state, next: Atom.modify(state, (n) => [n, n + 1] as const) };
};
```

Undo's public face. It reads what the step changed from the draft registry with upstream `Hydration.dehydrate`, keeps
the before and after values in its own keyed atom, and puts them back with `Hydration.hydrate`:

```ts
const undo = Undo.make("notes/undo");               // optional: { except: [ids.state] }
Program.make("notes", {
  save: Program.input(SaveInput, undo.track(save)), // opt in per input, or wrap them all
  undo: Program.input(Schema.Struct({}), undo.undo),
  redo: Program.input(Schema.Struct({}), undo.redo),
});
```

## What Kalfa would own

```ts
Program.make(name, { events, inputs })      // a name, the event schemas, a record of inputs
Program.input(schema, handler)              // handler: (input) => Effect<void, E, R | AtomRegistry>
say(event)                                  // an atom write too: appends to the step's outbox atom
Process.open(program, id)                   // load a process: Effect<Process, StoreError, KeyValueStore | Scope>
process.send(tag, input, { id })            // one step: draft registry, one store record, then the live registry
process.step(effect, { id })                // the same for any Effect (a library's background fiber, a connection)
process.get(atom) / process.changes(atom)   // read side: a value now, or a Stream of a view for a page
process.events(after)                       // the step records' events, in order, from a position
connect(from, "found", to, "heard")         // a fiber with a durable cursor, kept as an atom in the receiver
```

Names a program author learns: `Program.make`, `Program.input`, `say`, `Process.open`, `connect`, and the process's
five methods. States, views, families, reads and writes are all upstream `Atom`. The step needs only `AtomRegistry`.

## Decisions made at minute 15 (2nd worker)

- **A step is a draft registry.** The handler gets a fresh `AtomRegistry` that is preloaded with the process's saved
  values (`registry.setSerializable`, lazy: nothing is decoded until read). On success the kernel reads what changed
  (`Hydration.dehydrate(draft)`), writes **one record** `{ seq, input id, changes, events }` under one store key, then
  puts the changes into the live registry. A failure or an interrupt drops the draft. Nothing else is needed for T1.
- **The store is a log of step records.** One step is one `KeyValueStore.set`, so a crash is before it or after it.
  The process's state is the fold of its records. Events are in the same record, so they are said exactly when the
  state is saved.
- **The live registry is never handed out for writing.** `process.get` and `process.changes` read it. Every write goes
  through `process.step`, also a library's background fiber. Steps of one process run one at a time.
- **A persisted atom is identified by its key string**, never by the object and never by position. `Atom.family` gives
  one state per watched path: `Atom.family((path: string) => Atom.make(...).pipe(Atom.serializable({ key: "watch/told/" + path, ... })))`.
- **Undo reads the draft.** Before the wrapped handler it copies the draft's saved values, after it calls
  `Hydration.dehydrate`. It restores with `Hydration.hydrate`. It needs nothing from the kernel.
- **Time** is a durable atom `nextAt` and a plain fiber that sleeps until then and sends `tick` with id `tick/<nextAt>`.

## Still open

- Two libraries that pick the same key share one state, silently. Upstream has no check.
- Upstream drops a saved value it cannot decode and uses the atom's default. That is silent data loss on a server.
  The kernel will have to own that check.
- The draft registry costs one map copy per step, and each view is computed again in each draft.
