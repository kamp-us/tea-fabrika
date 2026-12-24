# Sketch: start from the author's page, then find the kernel

Written at minute 18, before any of it ran. `README.md` and `REPORT.md` say what held. Three things changed once it
ran: Undo takes writes back with `Step.revert(write)` (write sets became JSON Patches, not before and after values), an
input that lists events must return (`[]` to say nothing), and `Schema.TaggedError` is the upstream name.

The page an Effect author would like to read has four ideas and no more: a **State** is a named, schema-carrying key
(read like `Ref`), an **event** is a `Schema.TaggedClass`, an **input** is a payload schema plus a generator that
**returns** the events it says, and a **program** is a record of inputs. A library is the same things: it exports states
and inputs. Everything else on the page is plain Effect (`Context.Service` for the host, `Layer`, `Clock`, `Schedule`).

## Notes, in full (the rendering I chose)

```ts
import { Array, Schema } from "effect";
import { Program, State } from "../kalfa/index.ts"; // the whole owned surface
import * as Sequence from "../lib/Sequence.ts";
import * as Undo from "../lib/Undo.ts";

const Text = Schema.NonEmptyString;
export class Note extends Schema.Class<Note>("Note")({ id: Schema.Int, text: Text, archived: Schema.Boolean }) {}

export class Saved extends Schema.TaggedClass<Saved>()("saved", { note: Note }) {}
export class Found extends Schema.TaggedClass<Found>()("found", { text: Schema.String, notes: Schema.Array(Note) }) {}
export class Archived extends Schema.TaggedClass<Archived>()("archived", { note: Note }) {}
export class Missing extends Schema.TaggedClass<Missing>()("missing", { id: Schema.Int }) {}

const notes = State.make("notes", { schema: Schema.Array(Note), initial: [] });
const noteIds = Sequence.make("note-ids");

export const Notes = Program.make("notes", {
  save: Program.input({ payload: Schema.Struct({ text: Text }), says: [Saved] }, function* ({ text }) {
    const note = new Note({ id: yield* Sequence.next(noteIds), text, archived: false });
    yield* State.update(notes, Array.append(note));
    return new Saved({ note });
  }),
  find: Program.input({ payload: Schema.Struct({ text: Schema.String }), says: [Found] }, function* ({ text }) {
    const held = (yield* State.get(notes)).filter(
      (note) => !note.archived && note.text.toLowerCase().includes(text.toLowerCase()),
    );
    return new Found({ text, notes: held });
  }),
  archive: Program.input({ payload: Schema.Struct({ id: Schema.Int }), says: [Archived, Missing] }, function* ({ id }) {
    const before = yield* State.get(notes);
    const note = before.find((each) => each.id === id && !each.archived);
    if (note === undefined) return new Missing({ id });
    const archived = new Note({ ...note, archived: true });
    yield* State.set(notes, before.map((each) => (each.id === id ? archived : each)));
    return new Archived({ note: archived });
  }),
  ...Undo.inputs({ keep: [Sequence.state(noteIds)] }), // opt in: two more inputs, `undo` and `redo`
});
```

Running it is plain Effect:

```ts
const notes = yield* Process.make(Notes, { id: "notes-1" }); // needs Journal, plus whatever the handlers need
const said = yield* notes.send.save({ text: "tea" }, { id: "m1" }); // one step, all or nothing; returns [Saved]
```

## Watch

```ts
export class Change extends Schema.Class<Change>("Change")({ path: Schema.NonEmptyString, change: Schema.NonEmptyString }) {}
export class WorktreeError extends Schema.TaggedErrorClass<WorktreeError>()("WorktreeError", { message: Schema.String }) {}

/** The host capability. A plain service: the requirement shows up in the program's `R`. */
export class Worktree extends Context.Service<Worktree, {
  readonly changes: (folder: string) => Effect.Effect<ReadonlyArray<Change>, WorktreeError>;
}>()("lab/ideal/Worktree") {}

export class Scanned extends Schema.TaggedClass<Scanned>()("scanned", { changes: Schema.Array(Change) }) {}
export class Changed extends Schema.TaggedClass<Changed>()("changed", Change.fields) {}

const told = State.make("watch/told", { schema: Schema.Record(Schema.String, Schema.String), initial: {} });
const dueAt = State.make("watch/due-at", { schema: Schema.Number, initial: 0 });

export const make = (options: { readonly folder: string; readonly every: Duration.Duration }) =>
  Program.make("watch", {
    scan: Program.input({ payload: Schema.Struct({}), says: [Scanned] }, function* () {
      const worktree = yield* Worktree;
      return new Scanned({ changes: yield* worktree.changes(options.folder) });
    }),
    /** Safe to send as often as you like: the step itself decides whether a scan is due. */
    poll: Program.input({ payload: Schema.Struct({}), says: [Changed] }, function* () {
      const now = yield* Clock.currentTimeMillis;
      if (now < (yield* State.get(dueAt))) return [];
      const worktree = yield* Worktree;
      const changes = yield* worktree.changes(options.folder);
      const before = yield* State.get(told);
      yield* State.set(told, Object.fromEntries(changes.map((each) => [each.path, each.change])));
      yield* State.set(dueAt, now + Duration.toMillis(options.every));
      return changes.filter((each) => before[each.path] !== each.change).map((each) => new Changed(each));
    }),
  });

// "Every so often" is a fiber, not a kernel feature:
yield* watch.send.poll({}).pipe(Effect.repeat(Schedule.spaced("5 seconds")), Effect.forkScoped);
```

## Brief

```ts
export class Matched extends Schema.TaggedClass<Matched>()("matched", { path: Path, notes: Schema.Array(Note) }) {}
export class Unmatched extends Schema.TaggedClass<Unmatched>()("unmatched", { path: Path }) {}
export class Repeated extends Schema.TaggedClass<Repeated>()("repeated", { path: Path }) {}

const Told = Schema.Struct({ change: Schema.String, notes: Schema.Array(Schema.Int) });
const notes = State.make("brief/notes", { schema: Schema.Array(Note), initial: [] });
const told = State.make("brief/told", { schema: Schema.Record(Schema.String, Told), initial: {} });

export const Brief = Program.make("brief", {
  heard: Program.input({ payload: Found, says: [] }, function* (found) {
    if (found.text === "") yield* State.set(notes, found.notes);
  }),
  changed: Program.input({ payload: Changed, says: [Matched, Unmatched, Repeated] }, function* ({ path, change }) {
    const about = (yield* State.get(notes)).filter((note) => note.text.includes(path));
    const ids = about.map((note) => note.id);
    const last = (yield* State.get(told))[path];
    yield* State.update(told, (all) => ({ ...all, [path]: { change, notes: ids } }));
    if (last?.change === change && last.notes.join() === ids.join()) return new Repeated({ path });
    return about.length === 0 ? new Unmatched({ path }) : new Matched({ path, notes: about });
  }),
});

// Connections: typed by the event class and the input's payload. A scoped fiber per pair of processes delivers.
yield* Process.connect(notes, brief, { found: "heard" });
yield* Process.connect(watch, brief, { changed: "changed" });
```

## Sequence (a stranger's library)

```ts
import { Schema } from "effect";
import { State } from "../kalfa/index.ts";

export interface Sequence { readonly next: State.State<number> }
/** The caller names the instance. Two sequences are two names. */
export const make = (name: string): Sequence => ({
  next: State.make(`Sequence/${name}`, { schema: Schema.Int, initial: 1 }),
});
export const state = (self: Sequence) => self.next;
export const next = (self: Sequence) => State.modify(self.next, (n) => [n, n + 1] as const);
```

## Undo (a stranger's library)

```ts
import { Schema } from "effect";
import { Program, State, Step } from "../kalfa/index.ts";

export class Undone extends Schema.TaggedClass<Undone>()("undone", { step: Schema.Int }) {}
export class Redone extends Schema.TaggedClass<Redone>()("redone", { step: Schema.Int }) {}
export class NothingToUndo extends Schema.TaggedClass<NothingToUndo>()("nothing-to-undo", {}) {}

// which steps are taken back (never undone again), which can be redone, and the last step Undo saw
const stacks = State.make("Undo/stacks", {
  schema: Schema.Struct({ undone: Schema.Array(Schema.Int), redo: Schema.Array(Schema.Int), seen: Schema.Int }),
  initial: { undone: [], redo: [], seen: 0 },
});

export const inputs = (options: { readonly keep?: ReadonlyArray<State.Any> } = {}) => ({
  undo: Program.input({ payload: Schema.Struct({}), says: [Undone, NothingToUndo] }, function* () {
    const history = yield* Step.history; // every committed step: its input, its write set, its events
    const mine = yield* State.get(stacks);
    const target = history.findLast((step) => !touches(step, stacks) && !mine.undone.includes(step.seq) && ...);
    if (target === undefined) return new NothingToUndo();
    for (const write of target.writes) if (!kept(write.state)) yield* Step.restore(write.state, write.before);
    yield* State.set(stacks, { ... });
    return new Undone({ step: target.seq });
  }),
  redo: /* the mirror: Step.restore(write.state, write.after) */,
});
```

## The kernel underneath (found after the page, not before)

- **One append is one step.** A process is a mutex, a map of decoded states and an append-only journal. A step runs the
  handler against a draft. On success it appends **one** record: the input's id, the write set (state name, before,
  after, all encoded) and the events. Memory is swapped after the append. A crash before the append leaves nothing, a
  crash after it leaves all of it. There is no second write to tear.
- **The write set is a value.** Undo, audit and delivery all read the same `Step.history`. Undo needs no hook in the
  kernel.
- **The journal is the outbox.** A connection reads the sender's journal after the receiver's last seen position, which
  the receiver records in the same append as the step it caused. A receiver that is down loses nothing.
- **Storage is two calls:** `Journal.read(id)` and `Journal.append(id, seq, line)`. The test layer can die before or
  after any call.

## Each choice, why, and what it costs

| Choice | Why | Cost |
| --- | --- | --- |
| A state's identity is its name, a string the author writes | No order, no position; survives a move, a reorder, a branch, a loop | Two libraries can pick one name. Caught at run time (two declarations of one name in one process fail), by convention before that (`Library/instance`) |
| `State.get/set/update/modify` as module functions, data-last too | Reads like `Ref` and `TxRef`; nothing new | One more word than `yield* notes` |
| Reads need `State.Reads` in `R`, writes need `State.Writes` | Read-only code that writes does not compile, using the channel Effect already has | Two service names show up in hover types |
| Events are `Schema.TaggedClass` values, declared per input in `says` | An event is data with a name; Brief imports `Found` and needs nothing else of Notes | The program's event set is the union of its inputs' `says`, not one visible list |
| A handler **returns** what it says | "Nothing is said unless the step commits" is plain to see; tests read `expect(yield* send.save(..))` | A helper deep in a library cannot say an event by itself; it returns it to the handler |
| One piece: `Program.input(schemas, handler)` | One place to change when an input changes; no declaration and implementation to keep in step | A sender that wants only the types still imports the handler code |
| `needs` is the handler's `R` | Effect already checks it: `Process.make` does not compile without the layer | The host call has no schema, so its answer is not recorded by the kernel (see `Step.once`, if it lands) |
| A program is a record, a library exports inputs to spread | Composition is object spread; "opt in to Undo" is one line | Two libraries with one input name collide silently in the spread (TypeScript keeps the last) |
| Args are a plain function argument (`Watch.make({ folder })`) | Nothing to learn | Args are not saved, so nothing checks that a restart used the same folder |
| Time is a fiber that sends `poll`; the step decides if it is due from `Clock` and a saved state | No timer in the kernel, and a restart cannot double-fire | The author writes the "is it due" line |
| One process runs one step at a time | Serializable with no retry, so a host call in a step runs once per try | A slow host call blocks the process (T11) |
| Storage is an append-only journal of steps | One atomic call per step; the write set and the outbox come free | The journal grows; snapshots are not built tonight |
| Evolution is Schema decoding, plus `renamedFrom` on a state and a `version` on a program | (a), (c) are a schema with a default or a union; a rename needs one word | Old code on new data needs the version number to refuse; without it Schema drops the unknown field silently |

## Two rival renderings of Notes

### Rival A: declaration and implementation apart, events said with `say` (the upstream `RpcGroup` shape)

```ts
export class Notes extends Program.Tag<Notes>()("notes", {
  inputs: { save: Schema.Struct({ text: Text }), find: Schema.Struct({ text: Schema.String }), archive: Schema.Struct({ id: Schema.Int }) },
  events: [Saved, Found, Archived, Missing],
}) {}

export const NotesLive = Notes.toLayer({
  save: Effect.fn("Notes.save")(function* ({ text }) {
    const note = new Note({ id: yield* Sequence.next(noteIds), text, archived: false });
    yield* State.update(notes, Array.append(note));
    yield* Notes.say(new Saved({ note }));
  }),
  find: /* ... */,
  archive: /* ... */,
});
```

For it: a sender or a connection imports `Notes` with no handler code, the whole event list is one line, and it is the
shape `RpcGroup`, `HttpApi` and `Entity` already taught. Against it: every input lives in two places, `say` in the
middle of a handler makes a reader ask "is it said if the next line fails?", and Undo cannot be spread in (a library
would have to add to both halves).

### Rival B: no program object at all, a process is a plain service you write by hand

```ts
export class Notes extends Context.Service<Notes, {
  readonly save: (text: string) => Effect.Effect<Saved, Process.StepError>;
  readonly find: (text: string) => Effect.Effect<Found, Process.StepError>;
}>()("lab/ideal/Notes") {
  static readonly layer = (id: string) => Layer.effect(Notes, Effect.gen(function* () {
    const step = yield* Process.open(id); // step: <A, E, R>(name: string, body: Effect<A, E, R | Reads | Writes>) => Effect<A, E | StepError, R>
    return Notes.of({
      save: (text) => step("save", Effect.gen(function* () {
        const note = new Note({ id: yield* Sequence.next(noteIds), text, archived: false });
        yield* State.update(notes, Array.append(note));
        return new Saved({ note });
      })),
      find: /* ... */,
    });
  }));
}
```

For it: the owned surface shrinks to `State` and `Process.open`; a program and a library are both just services and
composition is `Layer` composition. Against it: an input has no schema and no name the outside can see, so a person
cannot connect an event to it, a message cannot arrive from another machine, the same message twice cannot be told
apart, and Undo has nowhere to add its inputs. It is the right shape for a **library with private state**, and the
wrong one for a thing a person wires up.

### Which I pick

The chosen rendering (one piece, returned events). It keeps Rival B's best property, that a handler is an ordinary
generator over ordinary services, and keeps what B loses: inputs and events stay data that a connection, a person and a
test can name. It costs one owned noun more than B (`Program`). If remote senders must not import handler code, Rival A
is the fallback, and the kernel under all three is the same.
