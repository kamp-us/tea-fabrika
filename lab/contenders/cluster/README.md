# Contender "cluster": a Kalfa program is an upstream `Entity`

**Thesis.** Kalfa's process is `effect/cluster`'s Entity, and Kalfa owns almost nothing. It holds for the step, the
inbox, delivery, restart, timers and connections. It does not hold for durable state (upstream has none for an entity)
and it has one real cost: every step is a transaction on the one SQLite connection. [`REPORT.md`](./REPORT.md) has the
verdicts.

## Notes, in full (`programs/notes.ts`)

```ts
import { Effect, Schema } from "effect";
import { ClusterSchema, Entity } from "effect/cluster";
import { Rpc } from "effect/rpc";
import { event, inProcess, state } from "../kernel.ts";
import * as Sequence from "../libs/sequence.ts";
import * as Undo from "../libs/undo.ts";

export const Note = Schema.Struct({ id: Schema.Int, text: Schema.NonEmptyString, archived: Schema.Boolean });
export const Found = Schema.Struct({ text: Schema.String, notes: Schema.Array(Note) });
export class Missing extends Schema.TaggedError<Missing>()("Missing", { id: Schema.Int }) {}

// state: a name and a schema. The name is the identity.
const notes = state("notes", { schema: Schema.Array(Note), defaultValue: () => [] });
const noteIds = Sequence.make("noteIds");
const undo = Undo.make({ skip: [noteIds.name] }); // an undone save does not give its id back

// events other programs can be connected to
export const saved = event("saved", Note);
export const found = event("found", Found);
export const archived = event("archived", Note);

// inputs: plain Rpcs. `key` is the caller's message id: the same key twice is one step.
const key = Schema.String;
const Save = Rpc.make("save", { payload: { key, text: Schema.NonEmptyString }, success: Note, primaryKey: (p) => p.key });
const Find = Rpc.make("find", { payload: { key, text: Schema.String }, success: Found, primaryKey: (p) => p.key });
const Archive = Rpc.make("archive", {
  payload: { key, id: Schema.Int },
  success: Note,
  error: Missing,
  primaryKey: (p) => p.key,
});

export const Notes = Entity.make("Notes", [Save, Find, Archive, ...Undo.rpcs])
  .annotateRpcs(ClusterSchema.Persisted, true) // upstream: stored before handled, survives a restart
  .annotateRpcs(ClusterSchema.WithTransaction, true); // upstream: writes + reply + sends commit together

export const NotesLive = Notes.toLayer(
  Notes.of({
    save: ({ payload }) =>
      undo.tracked(
        Effect.gen(function* () {
          const note = { id: yield* noteIds.next, text: payload.text, archived: false };
          yield* notes.update((all) => [...all, note]);
          yield* saved.say(note);
          return note;
        }),
      ),
    find: Effect.fnUntraced(function* ({ payload }) {
      const text = payload.text.toLowerCase();
      const held = (yield* notes.get).filter((n) => !n.archived && n.text.toLowerCase().includes(text));
      const result = { text: payload.text, notes: held };
      yield* found.say(result);
      return result;
    }),
    archive: ({ payload }) =>
      undo.tracked(
        Effect.gen(function* () {
          const all = yield* notes.get;
          const note = all.find((n) => n.id === payload.id && !n.archived);
          if (note === undefined) return yield* new Missing({ id: payload.id }); // the typed error is `missing`
          const done = { ...note, archived: true };
          yield* notes.set(all.map((n) => (n.id === done.id ? done : n)));
          yield* archived.say(done);
          return done;
        }),
      ),
    undo: () => undo.undo,
    redo: () => undo.redo,
  }),
).pipe(inProcess);
```

Using it is all upstream: `(yield* Notes.client)("mine").save({ key: "msg-1", text: "buy tea" })`.

## A connection (`test/pack.ts`)

```ts
export const wiring = connections(
  connect({ from: [Notes, "mine"], event: found, to: [Brief, "brief"], input: "heard" }),
  connect({ from: [Watch, "repo"], event: changed, to: [Brief, "brief"], input: "changed" }),
);
const app = Layer.mergeAll(NotesLive, WatchLive, BriefLive).pipe(
  Layer.provide(wiring),
  Layer.provideMerge(layer({ filename: "kalfa.sqlite" })),
);
```

`found.say(v)` sends Brief a persisted, discarded Rpc inside the step's own transaction. So the event is stored with the
state it came from, or not at all, and upstream's storage poll delivers it.

## The concepts

| Kalfa's word | What it is here | Who owns it |
| --- | --- | --- |
| program | `Entity.make(type, [Rpc...])` and `.toLayer(handlers)` | upstream |
| process | an entity id: `Notes.client` then `("mine")` | upstream |
| input | an `Rpc` with a `key` in its payload and `primaryKey` | upstream, plus the `key` convention |
| step | one handler run under `Persisted` + `WithTransaction` | upstream |
| inbox, delivery, restart | `SqlMessageStorage`, `Sharding`, `SingleRunner` | upstream |
| timer | a message to itself with `DeliverAt` | upstream |
| requirement | a `Context.Service` in the handler's `R`, given by a `Layer` | upstream |
| durable state | `state(name, { schema, defaultValue })`: a row in upstream `KeyValueStore.layerSql` | **Kalfa** (the key and the codec) |
| a library's view of a step | `observe(effect)` and `restore(name, text)` | **Kalfa** |
| event | `event(name, schema)` and `.say(value)` | **Kalfa** |
| connection | `connect({...})`, `connections(...)` | **Kalfa** |
| the laptop setup | `layer({ filename })` | **Kalfa** (glue) |

## What Kalfa owns (`kernel.ts`, 147 lines of code)

```
state(name, { schema, defaultValue })   get / set / update. Key: entity type / entity id / name
Reads, Writes                           the two rights a piece of code can ask for in its requirements
observe(effect)                         the effect's result and every state write made inside it
restore(name, text)                     put one observed text back
event(name, schema)  .say(value)        an event, sent to its connections inside the step
connect({ from, event, to, input })     one connection, type checked against the receiver's inputs
connections(...)                        the wiring of an app, as a Layer
layer({ filename })                     SQLite + SingleRunner + the state table
inProcess                               a cast for an upstream type gap (see the report)
```

## Files

- `kernel.ts`: all of the above.
- `libs/sequence.ts` (8 lines), `libs/undo.ts` (61 lines): ordinary libraries on the kernel's public face.
- `programs/`: Notes, Watch, Brief.
- `test/`: `t02-crash` (kill at every SQLite call), `t-steps` (T1, T3, T4, T6, T8, T9, T11), `t07-evolution`,
  `pack.test` (Watch, Brief, connections, T5, T12), `types.ts` (T10, checked by `tsc`), `startup.test`.

Run from `lab/`: `npx vitest run contenders/cluster` (about a minute) and `npx tsc --noEmit -p contenders/cluster`.
