# Today: the product itself, on the same bench

The ninth contender is not a prototype. It is `@kalfa/program` from this repository, on its own SQLite ledger, driven by
the same suite as the others. Nothing in a product file was changed.

```ts
/** Notes as `notes.fab.ts` has it, with ids from Sequence and with Undo. */
import { Program, State } from "@kalfa/program";

import * as Sequence from "../libs/sequence.ts";
import * as Undo from "../libs/undo.ts";

const { Schema } = Program;
const Text = Schema.NonEmptyString;
const Note = Schema.Struct({ id: Schema.Int, text: Text, archived: Schema.Boolean });
type Note = typeof Note.Type;
const notes = State.make("notes", { schema: Schema.Array(Note), defaultValue: () => [] });
const ids = Sequence.make(State.make("notes/ids", Sequence.last));
// The sequence is left out on purpose: an undone note's id is never given to another note.
const past = Undo.make(State.make("notes/undo", Undo.history), { states: [notes], keep: 20 });

const events = {
  saved: Note,
  found: Schema.Struct({ text: Schema.String, notes: Schema.Array(Note) }),
  archived: Note,
  missing: Schema.Struct({ id: Schema.Int }),
};
export const declaration = Program.make("notes", {
  args: {},
  events,
  outputs: {},
  startup: { actions: [] },
  inputs: {
    save: Schema.Struct({ text: Text }).annotate({
      actions: ["save"],
      description: "Save a note.",
    }),
    find: Schema.Struct({ text: Schema.String }).annotate({
      actions: ["find"],
      description: "Find active notes that hold some text.",
    }),
    archive: Schema.Struct({ id: Schema.Int }).annotate({
      actions: ["archive"],
      description: "Put a note away.",
    }),
    undo: Schema.Struct({}).annotate({
      actions: ["undo"],
      description: "Take back the last change.",
    }),
    redo: Schema.Struct({}).annotate({
      actions: ["redo"],
      description: "Put back what was undone.",
    }),
  },
  needs: [],
});
export const implementation = Program.implement(declaration, {
  inputs: {
    save: ({ text }) =>
      past.step(
        Program.gen(function* () {
          const note: Note = { id: yield* ids.next, text, archived: false };
          yield* notes.update((all) => [...all, note]);
          yield* Program.emit(declaration, "saved", note);
        }),
      ),
    find: ({ text }) =>
      Program.gen(function* () {
        const held = (yield* notes).filter(
          (note) => !note.archived && note.text.toLowerCase().includes(text.toLowerCase()),
        );
        yield* Program.emit(declaration, "found", { text, notes: held });
      }),
    archive: ({ id }) =>
      past.step(
        Program.gen(function* () {
          const note = (yield* notes).find((each) => each.id === id && !each.archived);
          if (note === undefined) return yield* Program.emit(declaration, "missing", { id });
          const archived = { ...note, archived: true };
          yield* notes.update((all) => all.map((each) => (each.id === id ? archived : each)));
          yield* Program.emit(declaration, "archived", archived);
        }),
      ),
    undo: () => past.undo,
    redo: () => past.redo,
  },
});
```

## The model in ten lines

- A **program** is a declaration (inputs, events, needs, each with a schema) and an implementation (one handler for each
  input). A **process** is one running copy, under a name.
- A **state** is declared once, with a name, a schema and a first value. A handler reads it with `yield*` and writes it with
  `set` or `update`. Its name is its identity.
- One input is one **step**. Its writes, events and timers are saved together when it ends well, and dropped when it fails.
- A **typed error** drops the step and the process goes on. A **defect** ends that life, and a restart runs the step again.
- The **journal** keeps each step. A copy that starts again goes on from the last one. The newest open owns the journal.
- A **tool** is outside work whose answer the journal keeps. A **timer** is saved with the step that started it.

## The thesis it stands for

Kalfa owns the whole model, and Effect is the language it is written in. Effect gives schemas, fibers, layers and
services. The engine under it, `@demlik/tea`, gives the log, the work still owed after a crash, and the fenced append.
Kalfa gives named states, steps, events, timers, tools, names, links, limits and refusals.

## What is in the folder

| Path                                                | What it is                                                                                                   |
| --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `programs/notes.fab.ts`, `notes2`, `brief`, `watch` | Today's examples, copied without a change                                                                    |
| `programs/notes-undo.fab.ts`, `watch-full.fab.ts`   | Notes with both libraries, and the complete Watch                                                            |
| `libs/`                                             | Sequence and Undo, on the public surface alone                                                               |
| `host/`                                             | A small host: a SQLite ledger that can be killed, processes, and connections (the lab's own, see the report) |
| `proposal/`                                         | The smallest product change that lets Undo see every write. **Not today's product**                          |
| `elm/`                                              | Notes, Undo and Watch written straight on tea, to show what its shape gives                                  |
| `errors/OUTPUT.md`                                  | What `tsc` says for seven likely mistakes                                                                    |
| `test/`, `real/`, `measure.ts`                      | The evidence                                                                                                 |

## Run it

```sh
pnpm install --frozen-lockfile          # at the repository root
cd lab && npm install
node contenders/today/setup.mjs         # links the real packages into this folder
npx vitest run contenders/today --exclude '**/{conformance,kills}.test.ts'
sh contenders/today/run-conformance.sh /tmp/today-logs   # make that folder first; about four minutes on 4 cores
REAL=1 npx vitest run contenders/today/real   # real processes and SIGKILL, on a machine where that is fine
node contenders/today/measure.ts plain 400
```

The verdicts are in [REPORT.md](./REPORT.md).
