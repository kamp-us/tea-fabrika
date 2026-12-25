# Candidate 3: the mends in one place

**Answer.** All six mends are in, and they fit together: 69 tests pass in 8 files and the type check is clean. Two
mends fought, and both fights were settled. Six things are still broken after all of them. I would put candidate 3
in front of authors, with the six written on the first page, and not call it v1 yet.

- **In:** the fold typed by key and told when it is late (1), a duplicate input name refused (2), a typed client (3,
  our own, not upstream's `RpcClient`), a read that may fail (4), a middleware given its payload typed (5), a handler
  that runs at most once in a step (6).
- **Not in:** upstream's `RpcClient` and `RpcGroup.HandlersFrom` as the handler types (`../w-rpc/` shows they work; they
  were not joined here), a fold over a family, and better places for the four compile errors at the `toLayer(` line.
- **Still broken:**
  1. A middleware can swallow. It can turn the handler's declared failure into a success (G3, G3b), and it can catch
     the once guard's own defect and answer anything (A1: the caller sees `7`, one write is kept).
  2. A page that calls `RpcGroup.merge` itself is not checked. Only a LIST of groups is (A2).
  3. An output named `read:find` next to a read `find` is not refused, the read is served, and the author's output is
     lost with no word (A3, A9).
  4. A step that changed nothing still puts each folded state's first value on record (F5).
  5. An answer type that changes replays as a defect (M2). Nothing here touched it.
  6. `late` is told from a mark of the value, so a state that was changed and put back to its first value hides a
     late fold: `fresh` says true, and a fold that counts steps says 1 after 3 (A5).
- **Where two mends fought:**
  - A read that may fail against every caller with no client. The kernel's view has no failure channel, so the answer
    is carried as `Ok` or `Failed`. A caller that reads the view raw now sees the wrapper: 6 of candidate 2's 18 tests
    and 4 of the attack's failed until their helper unwrapped it. With this mend the typed client stops being a nicety.
  - A typed middleware payload against a middleware that covers some inputs. The payload over all inputs did not
    narrow. Upstream's `Rpc.Middleware<R>` settled it: a guard is told only the inputs it was put on.
  - The fold by key against Undo by list did not fight, but a page now names its states two ways: `over: { notes }`
    for a fold and `over([notes])` for Undo.

Run from `lab/`: `npx vitest run findings/v1/w-candidate3/` and `npx tsc --noEmit -p findings/v1`. The kernel was not
changed: 0 lines, no patch. Everything stands on candidate 2's five-line view patch, as before.

## The page of Notes, in full

From `pages.ts`. Undo, Audit and Search are one line each in the `for` loop.

```ts
// ---- Notes: the contract ----
const Note = Schema.Struct({ id: Schema.Int, text: Schema.String, archived: Schema.Boolean });
const List = Schema.Array(Note);
const Line = Schema.Struct({
  name: Schema.String,
  states: Schema.Array(Schema.String),
  away: Schema.optionalKey(Schema.Literal(true)),
  late: Schema.optionalKey(Schema.Literal(true)),
});
const Trail = Schema.Struct({ full: Schema.Boolean, lines: Schema.Array(Line) });
export class Missing extends Schema.TaggedError<Missing>()("Missing", { id: Schema.Int }) {}

export const Notes = Program.make("notes", {
  inputs: [
    RpcGroup.make(
      Rpc.make("save", { payload: { text: Schema.String }, success: Note }),
      Rpc.make("archive", { payload: { id: Schema.Int }, success: Note, error: Missing }),
    ),
    UndoContract.inputs,
  ],
  reads: RpcGroup.make(
    Rpc.make("find", { payload: { word: Schema.String }, success: Schema.Array(Schema.Number) }),
    // A read that may fail with its declared error.
    Rpc.make("get", { payload: { id: Schema.Int }, success: Note, error: Missing }),
  ),
  events: { saved: Schema.Struct({ id: Schema.Int }) },
  outputs: {
    active: List,
    trail: Trail,
    behind: Schema.Array(Schema.String),
    ...UndoContract.outputs,
  },
});

// ---- Notes: the code ----
/** A test sets this to make Audit's fold throw. */
export const fault = { die: false };
const wordsOf = (text: string) => [
  ...new Set(
    text
      .toLowerCase()
      .split(/\W+/)
      .filter((word) => word !== ""),
  ),
];
const Index = Schema.Record(Schema.String, Schema.Array(Schema.Number));
const index = (all: ReadonlyArray<typeof Note.Type>) => {
  const words: Record<string, Array<number>> = {};
  for (const note of all)
    if (!note.archived) for (const word of wordsOf(note.text)) (words[word] ??= []).push(note.id);
  return words;
};
export type Line = "undo" | "audit" | "search";
export const notesLayer = (
  lines: ReadonlyArray<Line> = ["undo", "audit", "search"],
  {
    auditLimit,
    retired = [],
  }: { readonly auditLimit?: number; readonly retired?: ReadonlyArray<string> } = {},
) =>
  Notes.toLayer(
    Effect.gen(function* () {
      const notes = yield* State.make("notes", { schema: List, defaultValue: () => [] });
      const ids = yield* Sequence.make("note-ids");
      for (const name of retired) yield* State.retire(name);
      let edits: ReturnType<Effect.Success<ReturnType<typeof Undo.make>>["over"]> | undefined;
      let audit: Fold.Handle<typeof Trail.Type> | undefined;
      let search: Fold.Handle<typeof Index.Type> | undefined;
      for (const line of lines) {
        // One line for each library.
        if (line === "undo") edits = (yield* Undo.make("edits")).over([notes], { restores: [] });
        if (line === "audit")
          audit = yield* Fold.make("audit", {
            schema: Trail,
            init: () => ({ full: false, lines: [] }),
            over: { notes },
            fold: (trail, step) => {
              if (fault.die) throw new Error("audit: a bug in the library");
              if (step.changed.length === 0) return trail;
              if (auditLimit !== undefined && trail.lines.length >= auditLimit)
                return { ...trail, full: true };
              return {
                full: false,
                lines: [
                  ...trail.lines,
                  {
                    name: step.name,
                    states: step.changed.toSorted(),
                    ...(step.away ? { away: true as const } : {}),
                    ...(step.late ? { late: true as const } : {}),
                  },
                ],
              };
            },
          });
        if (line === "search")
          search = yield* Fold.make("search", {
            schema: Index,
            init: () => ({}),
            over: { notes },
            fold: (_, step) => index(step.after.notes),
          });
      }
      const active = Effect.map(State.get(notes), (all) => all.filter((note) => !note.archived));
      const none = Effect.succeed({ _tag: "Empty" as const });
      return {
        outputs: {
          active,
          trail: audit?.value ?? Effect.succeed({ full: false, lines: [] }),
          behind: Effect.map(audit?.behind ?? Effect.succeed(false), (behind) =>
            behind ? ["audit"] : [],
          ),
          // Undo's two outputs and two handlers, by a spread each.
          ...(edits?.outputs ?? { nextUndo: none, nextRedo: none }),
        },
        reads: {
          get: ({ id }) =>
            Effect.flatMap(State.get(notes), (all) => {
              const note = all.find((each) => each.id === id);
              return note === undefined ? Effect.fail(new Missing({ id })) : Effect.succeed(note);
            }),
          // An index that is not up to date is not trusted: the read looks at the list itself.
          find: ({ word }) =>
            Effect.gen(function* () {
              const words =
                search !== undefined && (yield* search.fresh)
                  ? yield* search.value
                  : index(yield* State.get(notes));
              return words[word.toLowerCase()] ?? [];
            }),
        },
        inputs: {
          save: Effect.fnUntraced(function* ({ text }) {
            const note = { id: yield* ids.next, text, archived: false };
            yield* State.update(notes, (all) => [...all, note]);
            yield* Notes.emit("saved", { id: note.id });
            return note;
          }),
          archive: Effect.fnUntraced(function* ({ id }) {
            const note = (yield* active).find((note) => note.id === id);
            if (note === undefined) return yield* new Missing({ id });
            yield* State.update(notes, (all) =>
              all.map((each) => (each.id === id ? { ...each, archived: true } : each)),
            );
            return { ...note, archived: true };
          }),
          ...(edits?.inputs ?? {
            undo: () => Effect.succeed("blocked" as const),
            redo: () => Effect.succeed("blocked" as const),
          }),
        },
      };
    }),
  );
```

A caller:

```ts
const notes = client(Notes, await open(dir, Notes, notesLayer()));
const note = await notes.ask("save", { text: "buy milk" }); // typed: note.id is a number
await notes.query("find", { word: "milk" }); // typed: a list of numbers
await notes.query("get", { id: 9 }); // throws ReadFailed, and its error is a Missing
await notes.read("active"); // typed: a list of notes
```

## The mends

| #   | Mend                                         | Lines                                 | Owned by                                             | The attack it cures                                            | The test                                                               |
| --- | -------------------------------------------- | ------------------------------------- | ---------------------------------------------------- | -------------------------------------------------------------- | ---------------------------------------------------------------------- |
| 1a  | The second fold as the fold                  | `Fold3.ts`, 194 (154 are Fold2's own) | us                                                   | F1, F2 cured. F4 cured in part: `fresh` no longer lies         | `test/attack.test.ts` F1, F2, F4                                       |
| 1b  | States given to the fold typed by key        | about 20 of the 40 new lines          | us                                                   | the author's `unknown` and string names (2 casts gone)         | `pages.ts` and `probe.ts` compile with no cast at a fold               |
| 1c  | A fold told it is late on a record with data | about 10 of the 40 new lines          | us                                                   | `w-replace`: a new fold said it was fresh                      | `test/candidate3.test.ts` A4                                           |
| 2   | A duplicate input name is refused at make    | 9 in `kalfa.ts`                       | us (upstream's `merge` stays silent)                 | M1, for a list of groups only                                  | `test/candidate3.test.ts` "a duplicate input name"                     |
| 3   | A typed client                               | `client.ts`, 49                       | us here. Upstream could own it (`w-rpc/client.ts`)   | the three `as any` reads in every author's test                | `test/candidate3.test.ts` "the typed client", A6                       |
| 4   | A read that may fail                         | about 25 in `kalfa.ts`                | us (the wrapper), upstream (the `error:` on the Rpc) | `w-author-c2`: a contract could promise a failure no code gave | `test/candidate3.test.ts` "a read that may fail", `authors/` Inventory |
| 5   | A middleware given its payload typed         | 20 in `kalfa.ts` (`guard`, `Under`)   | us, on upstream's `Rpc.Middleware<R>`                | the hand-typed payload and 3 `as never`                        | `authors/Room.ts`, `authors/Inventory.ts`, the Gate in the test        |
| 6   | A handler runs at most once in a step        | 14 in `kalfa.ts`                      | us                                                   | G2 cured. G3 is not                                            | `test/attack.test.ts` G2, `test/candidate3.test.ts` "the once guard"   |

`kalfa.ts` is 176 lines after `oxfmt`, on top of candidate 2's 96 and the author wiring's 244.

## The old tests and the old attacks

- Candidate 2's own tests, repointed: `test/candidate2.test.ts` 11 of 11 and `test/guards.test.ts` 7 of 7. Two edits
  were needed: the read helper goes through the client, and the list of reads now has `get`.
- The attack, repointed (`test/attack.test.ts`, 23 tests, with `probe.ts`):

| Row                                     | On candidate 2 | On candidate 3                                                                   |
| --------------------------------------- | -------------- | -------------------------------------------------------------------------------- |
| F1 a removed key says `away`            | BROKE          | cured                                                                            |
| F2 `before` in saved form               | BROKE          | cured                                                                            |
| F4 a fold that throws, `fresh` lies     | BROKE          | cured in part: `fresh` is false. A fold that ignores `away` is still wrong after |
| F5 a read becomes a write               | BROKE          | stands                                                                           |
| G2 a middleware runs the handler twice  | BROKE          | cured: the step dies, nothing is kept                                            |
| G3, G3b a middleware swallows a failure | BROKE          | stands                                                                           |
| M1 two libraries both give `undo`       | BROKE          | cured for a list of groups. A page's own `merge` stands                          |
| M2 an answer type that changes          | a defect       | stands                                                                           |

The F9 rows of `attack2.test.ts` (a state whose type is not JSON) and the `mend.test.ts` cases were not run again.

## The authors' programs, before and after

`authors/`: Calendar, Inventory and Room of `../w-author-c2/`, on candidate 3. 15 of 15 tests pass.

| What                                         | Before | After                                              |
| -------------------------------------------- | -----: | -------------------------------------------------- |
| Casts in the three pages                     |      5 | 0                                                  |
| Payloads typed by hand                       |      1 | 0                                                  |
| `as any` to ask a read, in the tests         |      3 | 0                                                  |
| `as any` to look at a contract's middlewares |      2 | 2 (no mend was aimed at it)                        |
| A read that fails with a typed failure       |      0 | 1 (Inventory's `stock`), with 1 NEW cast, see next |

One new cast came in: a test that catches `ReadFailed` reads its `.error` through a cast, because a thrown value has
no type. The client should give a failed read as a typed value. That is a flaw of my client, not of the mend.

## My own attack

Hypotheses are in `LOG.md`, written first. The mends were made knowing the old attacks, so those are only a control.

| Case                                                             | Guess     | Seen                                                                                  |
| ---------------------------------------------------------------- | --------- | ------------------------------------------------------------------------------------- |
| A1 a middleware catches the once guard's defect                  | breaks    | BROKE: the caller sees success `7`, one write kept                                    |
| A2 a page merges the groups itself                               | stands    | STANDS: no error                                                                      |
| A3 an output named `read:find` next to a read `find`             | stands    | STANDS: not refused at make. What is served was not looked at                         |
| A4 a search fold and an audit fold added to a record with notes  | holds     | HELD: `find` is right at once, the first audit line is `late`                         |
| A5 a state put back to its first value hides a late fold         | breaks    | BROKE: `fresh` is true, `late` is false, the count is 1 after 3 steps                 |
| A6 the client refuses a wrong payload and three undeclared names | holds     | HELD: four compile errors                                                             |
| A7 a failed read leaves no row                                   | holds     | HELD                                                                                  |
| A8 a record made by candidate 2's Notes, opened by candidate 3's | fails     | WRONG GUESS: it opens and every read is right. One false `away` on the first new line |
| A9 the A3 clash, served                                          | read wins | the read is served, the author's output is lost                                       |

A1 to A7 are in `test/candidate3.test.ts`. A5, A8 and A9 are in `test/attack3.test.ts`, with what was seen kept as
snapshots.

## What this cannot tell us

- Whether a NEW author finds it better. The authors' programs were rewritten by a worker that knew both candidates.
- Whether the mends hold under upstream's `RpcClient` and `HandlersFrom`. Mend 3 is our own client, 49 lines, and it
  stands on the test kit's `open`, not on a transport.
- Anything about a fold over a family, or about the compile errors at the `toLayer(` line. Neither was touched.
- Whether `late` is right for a state that went back to its first value (A5), or for a family.
- Whether the once guard holds if a handler is called from another handler, or under a streaming Rpc. Not tried.
- A8 moved one small record from candidate 2 to candidate 3. A record with a fold that was behind, or an Undo button
  held across the move, was not tried.
- Cost and speed. Nothing was measured.
- The line counts for each mend inside `kalfa.ts` and `Fold3.ts` were read off the diff by eye, not counted by a tool.
- The whole build took one short sitting. My own attack was two short rounds, about 10 minutes in all.
