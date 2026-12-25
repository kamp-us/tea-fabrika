# The bridge

**Thesis.** The Ledger already gives the two things that are hard: one entry for one id, and a write that lands only where the
writer thinks the log ends. So a process can be two Ledger streams and a small runner, with no engine between.

The findings, the costs and the verdict are in [`REPORT.md`](./REPORT.md). The author's page is the one from
`lab/findings/reading/`, unchanged.

## How it works

| Stream           | One entry is                                                                  |
| ---------------- | ----------------------------------------------------------------------------- |
| `inbox/<id>`     | one message, under its own id. Once it is there, the sender may go            |
| `steps/<id>`     | one step: what it changed, what it said, and the last inbox entry it answered |
| `snapshots/<id>` | a piece of all the states at one step, so an open need not read every step    |

1. A message is appended to the inbox. A second one with the same id is the same entry.
2. The process takes the next message and runs the handler on a draft. Nothing is kept yet.
3. It appends one entry to `steps`, and names the revision it expects. That is the commit.
4. Only then does memory change and the sender hear.

A stop before 3 keeps nothing, and the next open runs that message again. A stop after 3 has kept everything. A second live copy
moves the end of the stream when it opens, so the first one's next append is refused.

## Words

- **Program, input, event, state, handler:** the reading study's. An author learns no word more.
- **Life:** one run of a process between an open and its end. A defect ends a life, and the next one starts from the Ledger.
- **Tool:** outside work in a step, whose answer is kept (`kalfa/Tool.ts`).
- **Later:** outside work that does not hold the process, and timers. An ordinary library (`lib/Later.ts`).
- **Refuse:** a host ends the whole step, and the program cannot catch it (`kalfa/Host.ts`).

## What is owned

793 lines: `Store.ts` 239, `Process.ts` 337, `Patch.ts` 86, and four small files. The page is 315 more. `node lines.mjs` counts them by
what they do. From the Ledger: ids, order, the expected revision, waiting, SQLite and memory. From Effect: schemas, JSON
patches, scopes, schedules, layers.

## Notes, in full

```ts
export class Note extends Schema.Class<Note>("Note")({
  id: Schema.Int,
  text: Schema.NonEmptyString,
  archived: Schema.Boolean,
}) {}

export const Notes = Program.make("notes", {
  inputs: {
    save: Schema.Struct({ text: Schema.NonEmptyString }).annotate({ description: "Save a note." }),
    find: Schema.Struct({ text: Schema.String }).annotate({
      description: "Find active notes that hold some text. Empty text finds them all.",
    }),
    archive: Schema.Struct({ id: Schema.Int }).annotate({ description: "Put a note away." }),
  },
  events: {
    saved: { note: Note },
    found: { text: Schema.String, notes: Schema.Array(Note) },
    archived: { note: Note },
    missing: { id: Schema.Int },
  },
}).pipe(Undo.undoable);

const notes = State.make("notes", { schema: Schema.Array(Note), defaultValue: () => [] });
const noteIds = Sequence.make("note-ids");

const active = Effect.map(
  State.get(notes),
  Array.filter((note) => !note.archived),
);

export const NotesLayer = Notes.toLayer({
  save: Effect.fnUntraced(function* ({ text }) {
    const note = new Note({ id: yield* Sequence.next(noteIds), text, archived: false });
    yield* State.update(notes, Array.append(note));
    yield* Notes.emit("saved", { note });
  }),
  find: Effect.fnUntraced(function* ({ text }) {
    const found = (yield* active).filter((note) =>
      note.text.toLowerCase().includes(text.toLowerCase()),
    );
    yield* Notes.emit("found", { text, notes: found });
  }),
  archive: Effect.fnUntraced(function* ({ id }) {
    const note = (yield* active).find((note) => note.id === id);
    if (note === undefined) return yield* Notes.emit("missing", { id });
    const archived = new Note({ ...note, archived: true });
    yield* State.update(
      notes,
      Array.map((note) => (note.id === id ? archived : note)),
    );
    yield* Notes.emit("archived", { note: archived });
  }),
}).pipe(Layer.provide(Undo.layer()));
```

## Run it

From the repo's root, `pnpm install --frozen-lockfile`. Then from `lab/`, after `npm install`:

```sh
node candidates/ledger/setup.mjs                 # links the repo's Ledger. With `published`: the one on npm
npx vitest run candidates/ledger/test/{guarantees,libraries,evolution,connections,patch,rows}   # seconds
npx vitest run candidates/ledger/test/kills      # minutes
sh candidates/ledger/run-conformance.sh /tmp     # C1 to C6, a minute and a half on 4 cores
REAL=1 npx vitest run candidates/ledger/real     # real processes and SIGKILL
node candidates/ledger/test/mutants.mjs          # broken copies, which the tests must catch
node candidates/ledger/bench/measure.ts plain 1000
```
