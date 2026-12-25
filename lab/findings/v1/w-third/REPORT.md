# A third Program API (`Pact`): the report

**The answer.** It beats both designs on three of the six points, ties on two, and loses to the rival on one. It
does not beat the rival's step function: it runs on it, unchanged, so recovery and cost are the rival's.

- **Wins.** The contract is a value with no code, like candidate 2, and the handlers are pure, like the rival. And
  three things neither has: the model is typed from the libraries' slices, so the page reads `model.audit.full` with
  no cast; a library says what it needs of the model, and Search on a page with no `notes` does not compile; events
  and answers are typed from the contract. Six kinds of mistake are compile errors, each held by a test.
- **Ties.** Composition and recovery. The tests are the rival's, and they pass because the step function is the
  rival's. That is a control, not a finding.
- **Loses.** A library takes two places (one in the contract, one `.use`), against one in the rival. Jobs is not
  built: outside work has no typed door here. Undo is the rival's library, adopted, and its slice is `unknown` to the
  page. A native library cannot add an input yet, only outputs. The cost per step is the rival's: the whole model is
  marked at every step.
- **Could not beat.** The rival's "nothing is written before the answer is checked". I did not try to write a
  better step function in the time. I kept it, and put the types and the contract around it.

Everything runs from `lab/`: `npx vitest run findings/v1/w-third/` gives **16 of 16**, and
`npx tsc --noEmit -p findings/v1` is clean with nine `@ts-expect-error` lines, each one needed. The hypotheses were
written in [`LOG.md`](./LOG.md) before the runs.

## The design

- [`Contract.ts`](./Contract.ts), 80 lines: `Contract.make({ inputs, outputs, events })` and `Contract.merge`. Plain
  schemas. It imports types only.
- [`Pact.ts`](./Pact.ts), 227 lines: `Pact.program(name, contract).model(fields, init).use(lib)....handlers({ inputs,
  outputs })`. Each `.use` adds the library's slice to the type of the model, and takes the library's names off the
  list of handlers the author owes. `Pact.library<Needs>()(key, { slice, init, fold, outputs })` makes a library whose
  slice is typed by its schema. `Pact.adopt` takes a library written for the rival as it is.
- A handler is `(model, payload) => { model?, answer, events? }` or `Pact.fail(error)`. A read is
  `(model, argument) => value`. Both are pure. The contract's schemas are the authority: a library's own schemas give
  way to them when the program is made.
- [`contracts.ts`](./contracts.ts): the contracts of Notes, Bank, Undo, Audit and Search. [`libs.ts`](./libs.ts): the
  three libraries. [`pages.ts`](./pages.ts): Notes, a second Notes for the same contract, and Bank.

## The page of Notes, in full

The contract, in [`contracts.ts`](./contracts.ts) (27 lines with the schemas and failures):

```ts
export const NotesOwn = Contract.make({
  inputs: {
    save: {
      payload: { text: Schema.String },
      success: Note,
      error: Schema.Union([EmptyNote, TrailFull]),
    },
    archive: { payload: { id: Schema.Int }, success: Note, error: Missing },
    pin: { payload: { id: Schema.Int, pinned: Schema.Boolean }, success: Note, error: Missing },
  },
  outputs: { active: { schema: List } },
  events: { saved: Schema.Struct({ id: Schema.Int }), archived: Schema.Struct({ id: Schema.Int }) },
});
export const Notes = Contract.merge(Contract.merge(Contract.merge(NotesOwn, Undo), Audit), Search);
```

The page, in [`pages.ts`](./pages.ts) (38 lines, with the test's two faults and the `strict` option):

```ts
export const notes = ({
  auditLimit,
  strict = false,
}: { auditLimit?: number; strict?: boolean } = {}) =>
  Pact.program("notes", C.Notes)
    .model({ notes: C.List, next: Schema.Int }, () => ({ notes: [], next: 1 }))
    .use(undo(["notes"]))
    .use(audit(auditLimit === undefined ? {} : { limit: auditLimit }))
    .use(
      search<Note>({
        id: (note) => note.id,
        text: (note) => (note.archived ? undefined : note.text),
      }),
    )
    .handlers({
      inputs: {
        save: (model, { text }) => {
          if (text.trim() === "") return Pact.fail(new C.EmptyNote());
          // The page, and only the page, may let a library's quota refuse a step. The slice is typed.
          if (strict && model.audit.full) return Pact.fail(new C.TrailFull());
          if (text === "b" && fault.kind === "die") throw new Error("a bug");
          const note = { id: model.next, text, archived: false, pinned: false };
          return {
            model: { notes: [...model.notes, note], next: model.next + 1 },
            answer: text === "b" && fault.kind === "value" ? { ...note, id: note.id + 0.5 } : note,
            events: [["saved", { id: note.id }]],
          };
        },
        archive: (model, { id }) => {
          const next = change(model.notes, id, { archived: true });
          return next instanceof Pact.Failed ? next : { ...next, events: [["archived", { id }]] };
        },
        pin: (model, { id, pinned }) => change(model.notes, id, { pinned }),
      },
      outputs: { active: (model) => model.notes.filter((note) => !note.archived) },
    });
```

`change` is a nine line helper above it, the same as the rival's.

## The three designs, on the six points

Counts for candidate 2 and the rival are from [`../REPORT.md`](../REPORT.md), sections 7 and 8, and from their
tests. I did not rerun their counts by hand, except where a grep is named.

| Point                                                       | Candidate 2                                                                                                     | The rival                                                                                                                    | The third (`Pact`)                                                                                                                                                                                                                                                                                          |
| ----------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1. Author experience, Notes with Undo, Audit, Search        | 143 lines on the page (about 40 are folds). 4 places for Undo. 0 casts on the page. 0 payloads typed by hand    | 92 lines. 1 place for a library. 0 casts on the Notes page. 1 payload typed by hand on Bank (`transfer`, under its rule)     | 65 lines: 38 on the page, 27 of contract. **2 places** for a library (a merge, a `.use`). 0 casts and 0 payloads typed by hand, on Notes and on Bank (test "counts")                                                                                                                                        |
| 2. A contract with no code, that a second program satisfies | Yes, apart from its code (`Program.make` and upstream `RpcGroup`). A second implementation: not tested there    | No. The declaration is read off the program object                                                                           | Yes. The two contract files import `effect` only (test "a caller imports it"). Two programs with different models give the same answers, reads and events (test "a second program"). A mismatch is refused when made, by name (1 test, 3 cases)                                                             |
| 3. Composition                                              | Any order, the same record. A fold cannot veto or stop. `Step.after` still can (1 test). Away: the fold says so | Any order, the same record. No veto, no stop, away is told (4 tests)                                                         | The same 4 tests pass, on the rival's step. New: the page may refuse on a full trail by reading the typed slice, with a failure the contract declares (`strict`, 1 test)                                                                                                                                    |
| 4. Correctness by types                                     | A write in a read does not compile. An undeclared handler does not compile. `Fold.ts` has 1 cast                | A library's slice is `any` in its fold and cast in its reads (4 casts in `Others.ts`, 2 payloads typed by hand in `Undo.ts`) | A native library's slice is typed: 0 casts in `libs.ts`, 1 argument typed by hand (`find`'s word). 6 mistakes do not compile, 9 `@ts-expect-error` lines: undeclared handler, missing handler, write from a read, undeclared event or wrong answer, Search on Bank, a handler that writes a library's slice |
| 5. Recovery                                                 | `recover: "refuse"`: a bad answer and a dying handler fail one message                                          | The same, with no strategy to choose (2 tests)                                                                               | The same 2 tests pass. It is the rival's step function, so this is a control                                                                                                                                                                                                                                |
| 6. Not only Notes                                           | Bank and Jobs                                                                                                   | Bank and Jobs (2 tests)                                                                                                      | Bank only (1 test, the rival's case). The rule is 3 lines inside the handler, and `Broken` is in the contract. **Jobs is not built**                                                                                                                                                                        |

## Where it loses, by its own tests

Three smallest counterexamples, each a passing test under "where the third design loses":

1. **A contract is schemas, not behavior.** The two Notes programs satisfy one contract, and Audit's `trail` still
   differs: it names the keys of the model (`next, notes` against `notes`). A library's read can leak the model
   through a contract.
2. **An adopted library is not checked by the compiler.** A contract that narrows Undo's answer compiles. The undo
   then fails at run time as `Unanswerable`, and keeps nothing.
3. **The names given to `adopt` are trusted by the types.** A wrong list compiles, and is refused when the program is
   made, by name.

And without a test: the tests of order and of a library that is away go through `Pact.assemble` with a list
(`notesIn`), since a chain cannot be permuted by a loop. That path has no types. The typed page is one of the four
orders compared.

## What I would take from it

1. The builder that types the model from the slices. Fairly sure: it is 40 lines of types, it removed every cast
   from Audit and Search, and it is what makes `strict` one line. Cost: a chain, and error messages that print the
   whole model.
2. `Needs` on a library. Sure for a fixed key (`notes`). Not tried for a key the author names.
3. The contract as a value with `merge`, with pure handlers typed from it. Fairly sure. It costs one more place per
   library than the rival, and it is what a caller and a second program need.

## What this cannot tell us

- Whether it beats the rival's or candidate 2's runtime. It has none of its own.
- Anything about Jobs, outside work, or Undo of a step that asked. Not built.
- Whether a native library with inputs fits. `Pact.library` gives outputs only, so Undo could not be written in it
  in the time, and the claim "no `unknown` inside a library" holds for Audit and Search alone.
- Whether authors find a chain and a separate contract easier than one object. One writer, who knew the tests,
  wrote all three pages. The line counts are that writer's.
- Cost. No step was timed. The rival's measured cost applies: the whole model is marked at every step.
- Whether upstream `RpcGroup` could stand in for `Contract.make`. I chose plain records to keep the 30 minutes for
  the types. Candidate 2 shows the upstream route works for inputs.
- The compile errors were checked with one TypeScript version, the lab's.
