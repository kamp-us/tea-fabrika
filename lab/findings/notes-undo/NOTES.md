# Program v1, the author’s page

**Design proposal, 25 December 2026.** A program declares its public contract. Its Layer constructs private
state and returns the handlers and read-only projections together. Each input runs as one durable step.
The shell can inspect the declaration without opening a notebook.

This is one complete author example. The proposed Kalfa imports stand for the design. The file has not been
typechecked against a combined implementation. Compare the [working reply prototype](https://github.com/kamp-us/tea-fabrika/blob/ce505716d7b3f81aa591cf95ebd38f39a6a8fcdd/lab/findings/construction/programs/NotesWithReplies.ts)
and the [replacement test](https://github.com/kamp-us/tea-fabrika/blob/8fd48bcd5090648b5cf427da754e7e68914bab08/lab/findings/replace/programs/Notes.ts).
They use different adapters. The main new choice here is returning projections alongside handlers so a missing
output can be a type error. No extra registration call or guessed output name.

```ts
import { Program, State } from "@kalfa/program";
import { Effect, Schema } from "effect";
import { Rpc, RpcGroup } from "effect/rpc";

const Note = Schema.Struct({
  id: Schema.Int,
  text: Schema.NonEmptyString,
  archived: Schema.Boolean,
});
const List = Schema.Array(Note);
type NotesList = typeof List.Type;

class Missing extends Schema.TaggedError<Missing>()("Missing", { id: Schema.Int }) {}

export const Notes = Program.make("notes", {
  inputs: RpcGroup.make(
    Rpc.make("save", { payload: { text: Schema.NonEmptyString }, success: Note }),
    Rpc.make("find", { payload: { text: Schema.String }, success: List }),
    Rpc.make("archive", { payload: { id: Schema.Int }, success: Note, error: Missing }),
    Rpc.make("undo", { payload: {}, success: Schema.Boolean }),
  ),
  events: { archived: Schema.Struct({ id: Schema.Int }) },
  outputs: { active: List },
});

// Ordinary library code. The stored value explicitly includes one previous version.
const History = Schema.Struct({ current: List, previous: Schema.NullOr(List) });
const makeUndoable = (name: string) =>
  Effect.gen(function* () {
    const history = yield* State.make(name, {
      schema: History,
      defaultValue: () => ({ current: [], previous: null }),
    });
    const get = Effect.map(State.get(history), (h) => h.current);
    const update = (f: (rows: NotesList) => NotesList) =>
      State.update(history, (h) => ({ current: f(h.current), previous: h.current }));
    const undo = State.modify(history, (h) =>
      h.previous === null
        ? ([false, h] as const)
        : ([true, { current: h.previous, previous: null }] as const),
    );
    return { get, update, undo };
  });

export const NotesLive = Notes.toLayer(
  Effect.gen(function* () {
    const rows = yield* makeUndoable("notes");
    const ids = yield* State.make("next-id", { schema: Schema.Int, defaultValue: () => 1 });
    const next = State.modify(ids, (n) => [n, n + 1] as const);
    const active = Effect.map(rows.get, (all) => all.filter((n) => !n.archived));

    return {
      outputs: { active },
      inputs: {
        save: Effect.fnUntraced(function* ({ text }: { text: string }) {
          const note = { id: yield* next, text, archived: false };
          yield* rows.update((all) => [...all, note]);
          return note;
        }),
        find: ({ text }: { text: string }) =>
          Effect.map(active, (all) =>
            all.filter((n) => n.text.toLowerCase().includes(text.toLowerCase())),
          ),
        archive: Effect.fnUntraced(function* ({ id }: { id: number }) {
          const note = (yield* active).find((n) => n.id === id);
          if (!note) return yield* new Missing({ id });
          const archived = { ...note, archived: true };
          yield* rows.update((all) => all.map((n) => (n.id === id ? archived : n)));
          yield* Notes.emit("archived", { id });
          return archived;
        }),
        undo: () => rows.undo,
      },
    };
  }),
);
```

## What this buys

- **Construction.** Opening a record resolves the two keys. A second helper instance takes a different key.
  The helper owns its schema. Moving the constructor does not move the data. Reusing a key is an error.
  State operations above are lazy Effects. Reading `next` twice advances twice. No number is taken at construction.
- **One transaction.** Failure after taking 7 but before saving rolls both writes back. Try again and get 7.
  Commit Save, then undo it, and the next ID is 8. The previous version belongs to the list alone.
  A private mutable counter behind a codec actually produced [1, 2, 1 on reopen](https://github.com/kamp-us/tea-fabrika/blob/8fd48bcd5090648b5cf427da754e7e68914bab08/lab/findings/edits/REPORT.md#4b-the-private-counter).
- **One authorized caller.** Successful Archive returns the row and publishes only the ID. Missing returns a typed
  failure and publishes nothing. A retry of that successful request after Undo still gets the archived row,
  with no new event. A fresh read of `active` includes the restored note. These are independent promises.
- **One boundary for external work.** Save and Archive compose local Effects. A Git read or a call to another
  process is requested as saved work. Its completion starts a later step. [Watch and Brief](./PROGRAM.md#watch-owns-the-git-question)
  exercise that separate part of the contract.

## What remains open

I recommend the explicit return of `{ inputs, outputs }`. It costs an extra level of nesting and makes it possible
to check both halves together. Require a missing output, a writing projection, an undeclared error and a wrong
reply to fail typechecking. Require the same program with two private histories in reverse construction order
to reopen correctly. Those are acceptance criteria for a combined implementation.

This short helper is deliberately one level deep. It copies a list and makes no promise across multiple states,
other processes, or a changed storage layout. The [two-history failure](./REPORT.md) needs a stronger library.
The [evidence](./CHECKS.md) covers individual mechanisms. Neither the combined author surface nor a live upgrade
has been verified.
