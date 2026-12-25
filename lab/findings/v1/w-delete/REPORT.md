# Trying to delete candidate 2

Asked in task 5 of <https://github.com/kamp-us/tea-fabrika/issues/4078#issuecomment-8058703863>. Revision
`e23b495`, 25 December 2026. Every number below is from a run in this folder. The log, with the predictions frozen
before each deletion, is [`LOG.md`](./LOG.md).

## The answer

**The smallest version I would teach is a program as two upstream `RpcGroup`s and its events:** `inputs` (each a step,
with a typed answer and a typed failure that drops the step), `reads` (each no step, with or without a payload) and
`events`. The code returns `{ inputs, reads }`. A library is a value: its contract joins by `RpcGroup.merge`, its code
by a spread. It runs in [`d5-smallest/`](./d5-smallest/), and candidate 2's own test file passes on it, 11 of 11, with
one test edited (the one that names `declaration.outputs`).

Against candidate 2 it cuts four things an author had to learn: `outputs` (an output is a read with no payload),
`State.family` and Undo's `family` option (Bank holds one record), the watcher for Search (Search is the read `find`
and keeps nothing), and Undo's `restores` option on the page (a default in the library). Notes goes from 143 lines to
103, Bank from 84 to 68. It needs no kernel change: 75 lines of wiring over candidate 2's stand-in.

**The deletion that surprised me: taking away `reads` broke Audit, not only Bank.** I predicted the loss of "ten reads,
no row". I did not predict that `find`, once it is a step, runs the watchers. Audit's fold saw the gap of its time away
at that `find`, wrote no line (the step changed nothing), set its marks, and the next save lost its `away`. So a read
that is no step is not only cheaper. It keeps questions out of every library's sight. That is the strongest case for
the part I was most ready to cut.

Three more things I did not expect:

- `outputs` goes for free. The same callers read `active` and `nextUndo` by the same names.
- Undo, Audit and Search can all be slices with no watcher hook, and candidate 2's control passes on them
  ([`d2-watcher/slices.test.ts`](./d2-watcher/slices.test.ts)). The hook is not needed to make Notes work. It is needed
  for what a wrap cannot see.
- Every part of Undo's special support is won back in the library. None of it is a reason for Kalfa to grow.

## The table

"Before" is the Notes part of `candidate2/pages.ts`, contract and code: 143 lines. "Library" and "Kalfa" say where the
loss can be won back. "Kalfa" means the kernel or the stand-in must change, and no library can do it.

| #   | Concept deleted                                    | First case the deletion loses                                                                                                                                                                                                                      | Won back by                                                                            | Notes lines                                       | A new author no longer learns                                                | Would I cut it                |
| --- | -------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- | ------------------------------------------------- | ---------------------------------------------------------------------------- | ----------------------------- |
| 1   | The `reads` group                                  | "ten reads, no row": `expected 12 to be 2`. Then Audit's `away` line is gone, eaten by a `find` that is now a step. And `find` is listed among the inputs.                                                                                         | Kalfa only (the 5-line view argument)                                                  | 143 to 139                                        | That a question can have a payload and still be no step                      | No                            |
| 2a  | The watcher for Search                             | Nothing. Search is a read over the list.                                                                                                                                                                                                           | Not needed                                                                             | 143 to 136 (with 2b)                              | `Fold`, `fresh`, a kept index                                                | Yes                           |
| 2b  | The watcher for Audit (a wrap around each handler) | The trail's `states`: `note-ids/next` is gone, since a wrap sees only the states it was given. A handler nobody wrapped leaves no line. Undo's handlers no longer join by one spread (13 places, not 12). `away`, `behind` and "no veto" are kept. | Kalfa only for the changed states and for steps no handler runs. Library for the rest. | same page                                         | Nothing: the author never wrote `Step.after`. The author now learns to wrap. | No                            |
| 2c  | The watcher for Undo too (all three as slices)     | The size of the record: the 30th save's step is 3647 bytes, against 871 with patches. Not run, by reading: a command's answer cannot be wrapped as an input, "asked" is unknown, a family has no members to list.                                  | Kalfa only (the step's patches and requests)                                           | 4 wraps on the page, in an order the author picks | Nothing                                                                      | No                            |
| 3a  | Undo's held button (the handler ignores `edit`)    | No copied test fails. A button read before a second save takes back the second save.                                                                                                                                                               | Library                                                                                | 143 to 143                                        | The `edit` payload                                                           | No                            |
| 3b  | The captured identity (`place`)                    | No copied test fails. Notebook A's button takes back notebook B's note.                                                                                                                                                                            | Library                                                                                | 143 to 143                                        | Nothing                                                                      | No                            |
| 3c  | Undo's `family`                                    | "Undo over a family": `Blocked, open` where `Ready, transfer` was. Bank has no Undo.                                                                                                                                                               | Library (20 lines), or cut `State.family` (4b)                                         | 143 to 143                                        | One option                                                                   | Yes, with 4b                  |
| 3d  | Undo's `asks`                                      | "Undo of a step that asked": `Ready` where `Blocked` was. The job is taken back while its fetch runs.                                                                                                                                              | Library (4 lines, reads the kernel's `step.requests`)                                  | 143 to 143                                        | Nothing: it is the default                                                   | No                            |
| 3e  | Undo's `restores`                                  | Nothing on these pages. Its case is a reversible state not named to Undo (`test/state.test.ts`, `test/shelf.test.ts`).                                                                                                                             | Library                                                                                | 143 to 143                                        | One option                                                                   | From the page, yes: a default |
| 3f  | Undo's `shared`                                    | Not run. No page here uses it.                                                                                                                                                                                                                     | Library                                                                                | 143 to 143                                        | Nothing                                                                      | Not judged                    |
| 4a  | Typed failures (an answer that is a union)         | "a rule over a step with a DECLARED failure": `expected 130 to be 100`. The answer is kept, so the step is kept, and the money is minted.                                                                                                          | Kalfa only (an answer that drops the step)                                             | 143 to 143                                        | `Schema.TaggedError`, `error:`                                               | No                            |
| 4b  | `State.family`                                     | Nothing: 11 of 11, Undo and Redo too. The cost was not measured: the whole record is one state.                                                                                                                                                    | Not needed here                                                                        | Bank 84 to 89 alone, 68 in the smallest           | The family, and Undo's `family`                                              | Yes                           |
| 4c  | `events`                                           | The control: `expected [] to deeply equal [{ saved: { id: 1 } }]`. A caller must poll a read and compare.                                                                                                                                          | Kalfa only                                                                             | 143 to 141                                        | `events`, `emit`                                                             | No, weakly                    |
| 4d  | `outputs` (each a read with no payload)            | On candidate 2 as it is: the same caller fails, `read("active")` must become `read:active`. With 20 lines of wiring that serve such a read by its plain name: nothing.                                                                             | Kalfa (the stand-in, no kernel change)                                                 | 143 to 103 in the smallest                        | The split of outputs and reads                                               | Yes                           |
| 4e  | Middleware                                         | Not run. By reading `test/guards.test.ts`: each input must declare `Denied` itself, and the one-word move is gone.                                                                                                                                 | Library                                                                                | not counted                                       | `RpcMiddleware`                                                              | Not on page one               |
| 4f  | The contract apart from the code                   | Not run. The test "is data, apart from the code" cannot be written.                                                                                                                                                                                | Kalfa only                                                                             | not counted                                       | Nothing                                                                      | No                            |

**What is Undo with none of its special parts?** "Take back the last step that touched my named states." It works for
one notebook, one reader, plain states and no outside work. `family` hurts first: a copied test fails at once and a
whole program loses Undo. The button losses are worse in kind, since the wrong edit is taken back with no error, but
no copied test sees them.

## The cuts I refuse, and why

- **`reads`.** It is the only cut that needs the kernel to win back, and its loss reaches into other libraries (row 1).
- **Typed failures.** A failure is how a handler says "drop this step". A union answer cannot say that (row 4a).
- **The watcher hook, for library writers.** The author never sees it. Without it a library cannot see a state it was
  not given, a step no handler runs, or the step's patches (rows 2b and 2c). It stays off the author's page.
- **The held button and its identity.** Silent wrong answers (rows 3a and 3b). It costs the author nothing.
- **The contract apart from the code**, and, weakly, **`events`**.

## The smallest version: the API in one page

```ts
// A program's contract: data, with nothing to open.
const Notes = Program.make("notes", {
  inputs: RpcGroup,   // each is a step: payload, success, error. A failure drops the step.
  reads: RpcGroup,    // each is no step and cannot write: payload or none, success. Read by its name.
  events: { name: Schema },
});
// Its code: a Layer that returns a handler for each input and a function for each read. One missing or one more is a type error.
Notes.toLayer(Effect.gen(function* () { ...; return { inputs: { ... }, reads: { ... } }; }));
Notes.emit("saved", { id });                    // inside a step
State.make(name, { schema, defaultValue });     // State.get, State.set, State.update
// A library is a value. Its contract joins by upstream's merge, its code by a spread.
RpcGroup.make(...).merge(UndoContract.inputs);   // and .merge(UndoContract.reads)
const edits = (yield* Undo.make("edits")).over([notes]);   // then ...edits.inputs and ...edits.reads
Command.make(name, { payload, success, run, onSuccess });  // outside work, when a program has any
```

The wiring is [`d5-smallest/kalfa.ts`](./d5-smallest/kalfa.ts) (75 lines over candidate 2's stand-in), the Undo
contract [`d5-smallest/UndoContract.ts`](./d5-smallest/UndoContract.ts), and the two library changes
[`d5-smallest/Undo.ts`](./d5-smallest/Undo.ts) (reads in place of outputs, a default for `restores`).

## Notes, in full (103 lines, from `d5-smallest/pages.ts`)

The `lines`, `auditLimit`, `retired` and `fault` parts are there for the tests of candidate 2, which switch libraries
on and off. A page that is taught would not have them.

```ts
// ---- Notes: the contract ----
const Note = Schema.Struct({ id: Schema.Int, text: Schema.String, archived: Schema.Boolean });
const List = Schema.Array(Note);
const Trail = Schema.Struct({
  full: Schema.Boolean,
  lines: Schema.Array(
    Schema.Struct({
      name: Schema.String,
      states: Schema.Array(Schema.String),
      away: Schema.optionalKey(Schema.Literal(true)),
    }),
  ),
});
export class Missing extends Schema.TaggedError<Missing>()("Missing", { id: Schema.Int }) {}

export const Notes = Program.make("notes", {
  inputs: RpcGroup.make(
    Rpc.make("save", { payload: { text: Schema.String }, success: Note }),
    Rpc.make("archive", { payload: { id: Schema.Int }, success: Note, error: Missing }),
  ).merge(UndoContract.inputs),
  reads: RpcGroup.make(
    Rpc.make("find", { payload: { word: Schema.String }, success: Schema.Array(Schema.Number) }),
    Rpc.make("active", { success: List }),
    Rpc.make("trail", { success: Trail }),
    Rpc.make("behind", { success: Schema.Array(Schema.String) }),
  ).merge(UndoContract.reads),
  events: { saved: Schema.Struct({ id: Schema.Int }) },
});

// ---- Notes: the code ----
/** A test sets this to make Audit's fold throw. */
export const fault = { die: false };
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
      for (const name of retired) if (name !== "search") yield* State.retire(name);
      // One line for each library. Search is not one: it is the read `find`, and it keeps nothing.
      const edits = lines.includes("undo") ? (yield* Undo.make("edits")).over([notes]) : Undo.none;
      const audit = lines.includes("audit")
        ? yield* Fold.make("audit", {
            schema: Trail,
            init: () => ({ full: false, lines: [] }),
            over: [notes],
            fold: (trail, step) => {
              if (fault.die) throw new Error("audit: a bug in the library");
              if (step.changed.length === 0) return trail;
              if (auditLimit !== undefined && trail.lines.length >= auditLimit)
                return { ...trail, full: true };
              const line = { name: step.name, states: step.changed.toSorted() };
              return {
                full: false,
                lines: [...trail.lines, step.away ? { ...line, away: true as const } : line],
              };
            },
          })
        : undefined;
      const active = Effect.map(State.get(notes), (all) => all.filter((note) => !note.archived));
      return {
        reads: {
          active: () => active,
          find: ({ word }) =>
            Effect.map(active, (all) =>
              all
                .filter((note) => note.text.toLowerCase().split(/\W+/).includes(word.toLowerCase()))
                .map((note) => note.id),
            ),
          trail: () => audit?.value ?? Effect.succeed({ full: false, lines: [] }),
          behind: () =>
            Effect.map(audit?.behind ?? Effect.succeed(false), (behind) =>
              behind ? ["audit"] : [],
            ),
          ...edits.reads,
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
          ...edits.inputs,
        },
      };
    }),
  );
```

## Bank, in full (68 lines, from `d5-smallest/pages.ts`)

```ts
// ---- Bank ----
export class Short extends Schema.TaggedError<Short>()("Short", { has: Schema.Int }) {}
export class NoAccount extends Schema.TaggedError<NoAccount>()("NoAccount", {
  id: Schema.String,
}) {}
export class Broken extends Schema.TaggedError<Broken>()("Broken", { rule: Schema.String }) {}
export const bankFault = { mints: false };
export const Bank = Program.make("bank", {
  inputs: RpcGroup.make(
    Rpc.make("open", { payload: { id: Schema.String, amount: Schema.Int }, success: Schema.Int }),
    Rpc.make("transfer", {
      payload: { from: Schema.String, to: Schema.String, amount: Schema.Int },
      success: Schema.Int,
      error: Schema.Union([Short, NoAccount, Broken]),
    }),
  ).merge(UndoContract.inputs),
  reads: RpcGroup.make(
    Rpc.make("balance", { payload: { id: Schema.String }, success: Schema.Int }),
    Rpc.make("total", { success: Schema.Int }),
  ).merge(UndoContract.reads),
});
export const BankLive = Bank.toLayer(
  Effect.gen(function* () {
    // One state that holds a record. There is no family.
    const accounts = yield* State.make("accounts", {
      schema: Schema.Record(Schema.String, Schema.Int),
      defaultValue: () => ({}),
    });
    const edits = (yield* Undo.make("edits")).over([accounts]);
    const total = Effect.map(State.get(accounts), (all) =>
      Object.values(all).reduce((sum, amount) => sum + amount, 0),
    );
    return {
      reads: {
        balance: ({ id }) => Effect.map(State.get(accounts), (all) => all[id] ?? 0),
        total: () => total,
        ...edits.reads,
      },
      inputs: {
        open: Effect.fnUntraced(function* ({ amount, id }) {
          yield* State.update(accounts, (all) => ({ ...all, [id]: amount }));
          return amount;
        }),
        transfer: Effect.fnUntraced(function* ({ amount, from, to }) {
          const was = yield* State.get(accounts);
          if (!(from in was)) return yield* new NoAccount({ id: from });
          if (!(to in was)) return yield* new NoAccount({ id: to });
          const has = was[from]!;
          if (has < amount) return yield* new Short({ has });
          yield* State.update(accounts, (all) => ({
            ...all,
            [from]: bankFault.mints ? has : has - amount,
            [to]: all[to]! + amount,
          }));
          // A rule over the step: a failure drops everything the step wrote.
          const [before, now] = [Object.values(was).reduce((a, b) => a + b, 0), yield* total];
          if (now !== before)
            return yield* new Broken({
              rule: `a transfer changed the total from ${before} to ${now}`,
            });
          return has - amount;
        }),
        ...edits.inputs,
      },
    };
  }),
);
```

Jobs is on the same page file, with its `Command`, and its test passes too.

## The pages after each deletion

- 1, no `reads`: [`d1-reads/pages.ts`](./d1-reads/pages.ts), on the stand-in before candidate 2 (`findings/author/kalfa.ts`).
- 2, no watcher: [`d2-watcher/pages.ts`](./d2-watcher/pages.ts) with [`Slice.ts`](./d2-watcher/Slice.ts) (Audit as a
  wrap, Undo still a watcher), and [`d2-watcher/slices.ts`](./d2-watcher/slices.ts) with
  [`UndoSlice.ts`](./d2-watcher/UndoSlice.ts) (no watcher at all).
- 3, Undo: [`d3-undo/pages.ts`](./d3-undo/pages.ts), with a `cut` switch. A stage runs by
  `CUT=button,family npx vitest run findings/v1/w-delete/d3-undo/c2.test.ts`. The lost cases are in
  [`d3-undo/extra.test.ts`](./d3-undo/extra.test.ts).
- 4, my own choices: [`d4-more/`](./d4-more/), one page for each cut (`pages-nofail.ts`, `pages-nofamily.ts`,
  `pages-noevents.ts`, `pages-nooutputs.ts`).

In each folder the copied test is edited only where the deletion loses a case. Each such place has a comment that
starts with `LOST`, and the test asserts what now happens, so the folder is green and the loss is on the page.

## What ran

```sh
npx vitest run findings/v1/w-delete findings/v1/test/candidate2.test.ts findings/v1/test/guards.test.ts
# 13 files, 118 tests pass. The healthy control (the last two files, undeleted) is 18 of 18.
npx tsc --noEmit -p findings/v1    # clean
```

## What this cannot tell us

- **The cost of one record in place of a family.** No test here has more than two accounts. Question 9 of the main
  report says a state that a step touches is read, checked and compared whole. A bank with many accounts may want the
  family back. That is a cut I would take for teaching and measure before shipping.
- **The smallest version did not run the wider tests.** `notes.test.ts`, `identity.test.ts`, `shelf.test.ts` and
  `programs.test.ts` stand on other pages (`Notes.ts`, `Shelf.ts`). `guards.test.ts` was not ported, so middleware over
  the smallest version is not shown. It should pass through, since the wiring hands `middleware` on, but that is a guess.
- **Rows 3f, 4e and 4f were not run.** They are read from the tests, not shown.
- **Row 2c's other losses** (a command's answer, "asked", a family) are from reading, not from a failing test. Only the
  record size was measured, once, at 30 saves.
- **A read with an empty payload object** is treated as a read with no payload. No test covers a read whose payload has
  only optional fields.
- **Whether a new author finds this easier.** Lines and concepts were counted. Nobody new wrote a page.
- The tests are the ones candidate 2 was built to pass. A deletion that loses nothing here may lose a case nobody has
  written yet.
