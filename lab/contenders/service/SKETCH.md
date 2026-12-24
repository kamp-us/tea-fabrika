# Sketch: a state is a named value, a step is a write buffer, the store is one append-only log

Written at minute 15, before the code ran. It may not compile yet. `README.md` and `REPORT.md` say what held.

Thesis: today's design is nearly right, distill it. No `Effect.tx`, no database transaction, no cluster, no workflow.
Only `Context`, `Layer`, `Scope`, `Schema`, `Queue` and a store with two calls: `append` and `read`.

## Notes, in full

```ts
import { Effect, Schema } from "effect";
import { Program, State } from "../kernel/index.ts"; // the only Kalfa import
import * as Sequence from "../lib/Sequence.ts";
import * as Undo from "../lib/Undo.ts";

const Note = Schema.Struct({ id: Schema.Int, text: Schema.NonEmptyString, archived: Schema.Boolean });
type Note = typeof Note.Type;

// A state: a name, a schema, a first value. Yield it to read. `set` and `update` to write.
const notes = State.make("notes", { schema: Schema.Array(Note), defaultValue: () => [] });
const ids = Sequence.make("notes/ids"); // a library's state, under a name the caller picks
const undo = Undo.make("notes/undo", { except: [ids.state] }); // ids are never reused, so undo leaves them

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

const active = Effect.map(notes.asEffect(), (all) => all.filter((note) => !note.archived)); // read-only: no `State.Write`

export const NotesLive = Program.implement(Notes, {
  around: undo.track, // every step of this program, whoever wrote the state, lands on the undo stack
  inputs: {
    save: Effect.fn(function* ({ text }) {
      const note: Note = { id: yield* ids.next, text, archived: false };
      yield* notes.update((all) => [...all, note]);
      yield* Notes.say("saved", note);
    }),
    find: Effect.fn(function* ({ text }) {
      const held = (yield* active).filter((note) => note.text.toLowerCase().includes(text.toLowerCase()));
      yield* Notes.say("found", { text, notes: held });
    }),
    archive: Effect.fn(function* ({ id }) {
      const note = (yield* active).find((each) => each.id === id);
      if (note === undefined) return yield* Notes.say("missing", { id });
      const archived = { ...note, archived: true };
      yield* notes.update((all) => all.map((each) => (each.id === id ? archived : each)));
      yield* Notes.say("archived", archived);
    }),
    undo: () => undo.undo,
    redo: () => undo.redo,
  },
});
```

Running it:

```ts
const process = yield* Process.make(NotesLive, "notes-1"); // needs Store and a Scope; folds the log, then takes inputs
yield* process.send("save", { text: "tea" }, { id: "m1" }); // durable once this returns; the same id twice is one input
const events = yield* process.call("find", { text: "" }); // send, then wait for the step: its events, or its typed error
const view = yield* process.read(active); // read-only code: an effect that needs `State.Write` does not compile here
```

## The two libraries, as a stranger writes them

```ts
// Sequence.ts: imports State only.
export const make = <const Name extends string>(name: Name) => {
  const state = State.make(`${name}/next`, { schema: Schema.Int, defaultValue: () => 1 });
  const next = Effect.gen(function* () {
    const id = yield* state;
    yield* state.set(id + 1);
    return id;
  });
  return { state, next };
};
```

Undo's public face:

```ts
export const make: (name: string, options?: { except?: ReadonlyArray<State.Any> }) => {
  track: <A, E, R>(step: Effect<A, E, R>) => Effect<A, E, R | State.Write>; // goes in `around`
  undo: Effect<void, never, State.Write>; // takes back the last step, says `undone`
  redo: Effect<void, never, State.Write>; // puts it back, says `redone`
};
export const events: { undone: Schema; redone: Schema };
```

It is built on the one hook the kernel gives a library: **the step's write set as a value.**

```ts
Step.changes: Effect<ReadonlyArray<Step.Change>, never, State.Write>; // { name, before, after } in saved (JSON) form
Step.restore: (name: string, saved: Option<Step.Saved>) => Effect<void, never, State.Write>; // a write by name
```

`track` runs after the handler, inside the same step: it reads `Step.changes`, drops its own states and the `except`
ones, and pushes the rest onto its own stack state. That push is part of the same atomic save. `undo` pops the stack and
calls `Step.restore` with each `before`. The events of the undone step stay said: an event is a fact. Undo says `undone`
with the step's id so a listener can react.

## The kernel idea

```ts
// One log per process. A record is one line of JSON. One step = one append.
type Record =
  | { _tag: "input"; id: string; name: string; payload: Json } // append 1: the input is durable
  | { _tag: "step"; input?: string; writes: { [state: string]: Saved | null }; events: Event[]; error?: Json }
  | { _tag: "answer"; input: string; key: string; value: Json }; // a host answer, recorded once (Step.once)

loop: wait for a pending input
  buffer = { writes: new Map(), events: [] }                    // the step's own view
  exit = handler(payload) |> around |> provide(Step.Buffer, buffer over the folded state)
  success or typed failure -> store.append({ step, writes | none, events | none, error })   // the one atomic save
  defect or interrupt      -> append nothing: the input is still pending and runs again after a restart
  fold the new record into memory: states, seen input ids, events with a sequence number
```

Identity: a state is stored under **(process id, state name)**. The name is a path the code writes
(`notes`, `notes/ids/next`). A library takes its instance name from its caller. Two different declarations under one
name in one process are refused at first touch. The program's name is not part of the key, so a renamed or rewritten
program opens the same process.

Evolution: a saved value carries a version. `State.make(name, { schema, version: 3, older: { 1: codecToNow, 2: ... },
formerly: ["old-name"] })`. A newer saved version than the code knows is a typed refusal, and the input stays pending.

Time and background work: `Process.Self` gives a library `run(effect)`, one more step in the same queue. A timer is a
library on top of it: a state that holds when it last fired, and a fiber that sleeps on the `Clock`.

Connections: `Connection.make({ from, event: "found", to, input: "heard" })` is a fiber that reads the sender's events in
order and sends each to the receiver under the id `sender/sequence`. The receiver drops an id it has seen.
