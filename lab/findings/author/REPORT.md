# The author's page, compiled and run

Run by the research director, alone, for
[the author API test](https://github.com/kamp-us/tea-fabrika/issues/4078#issuecomment-8055250524). 10 tests and 11
expected type errors, all as pinned, two runs in a row. Nothing outside `lab/` changed.

## The answer

**Yes. An Effect RPC group, a Layer that returns handlers and read-only outputs, and an ordinary userland history live
together with no cast on the author's page.** [`Notes.ts`](./Notes.ts) is the page from
[`NOTES.md` at `4647ddf1`](https://github.com/kamp-us/tea-fabrika/blob/4647ddf19e14970cf681f6599fa3e12c7315bfd4/lab/findings/notes-undo/NOTES.md)
with one line changed, the import. It compiles and runs on the joined kernel through a stand-in of 127 lines,
[`kalfa.ts`](./kalfa.ts). The casts are in the stand-in.

1. **All four edits the page asks to be type errors are type errors**: a missing output, an output that writes, a wrong
   reply and an undeclared failure. So are six more.
2. **The first bad edit that slips through is a reply of the right type and a wrong value.** `id: 1.5` where the reply
   says a whole number. It compiles. At run time the answer cannot be saved, the process stops, and it stops again at
   every open, because the message is still there.
3. **Returning beats registering, with one addition.** Returning makes a missing output a compile error. Registering
   finds it when the program opens. But a plain return type lets an undeclared handler or output through, where a
   registering call refuses the name. One helper type in the stand-in closes that.
4. **Everything the page promises at run time held**: a happy save, a failure after the id is taken, undo, a reopen, and
   an archive sent again after undo.
5. **The same pure transition runs on a `TxRef` and on durable State and leaves the same book**, with one thing to
   know: its pair must be a plain tuple.

How sure: high on what the compiler and the tests pin. The stand-in is mine and was written in an hour. It is evidence
that the shape can be typed, not a design for the package.

## The smallest compiling caller

The control in [`types.ts`](./types.ts), case 0:

```ts
export const good = Pad.toLayer(
  Effect.gen(function* () {
    const { active, archive, save } = yield* parts;
    return { outputs: { active }, inputs: { save, archive } };
  }),
);
```

## What the compiler says of each bad edit

Each is one edit to that control. `tsc --noEmit -p findings/author` checks them: a refusal that went away would fail the
check.

| Edit                                              | Compiler             | Why                                                        |
| ------------------------------------------------- | -------------------- | ---------------------------------------------------------- |
| 1. A missing output                               | refused              | `active` is missing in `outputs`                           |
| 2. An output that writes                          | refused              | a write needs the step, and an output is given only a read |
| 3. A wrong reply                                  | refused              | the handler's answer is not the `Rpc`'s `success`          |
| 4. An undeclared failure                          | refused              | the handler's failure is not the `Rpc`'s `error`           |
| 5. A missing handler                              | refused              |                                                            |
| 6. A handler that needs a service nobody gives    | refused              |                                                            |
| 7. An output that can fail                        | refused              |                                                            |
| 8. An undeclared event, or a wrong field in one   | refused              |                                                            |
| 9. A handler for an input that was never declared | refused, by `NoMore` | a plain return type lets it through                        |
| 10. An output that was never declared             | refused, by `NoMore` | the same                                                   |
| A. A reply of the right type and a wrong value    | **compiles**         | the type is `number`, the schema says whole                |
| B. A reply with a field more                      | compiles             | harmless: the field is not in the answer or on record      |
| C. A failure that is not typed                    | compiles             |                                                            |
| D. An output that reads the wrong thing           | compiles             | no type knows what "active" means                          |

**A is the first that slips through, and it is the worst.** One message stops the notebook until the code is mended.
The same happens with C. A typed failure keeps the process alive. So does a reply that is checked before the step is
kept and turned into a refusal, which the kernel does not do today.

## Returning the outputs, or registering them

|                      | Returning `{ inputs, outputs }`                                | Registering, `yield* Notes.view("active", read)`        |
| -------------------- | -------------------------------------------------------------- | ------------------------------------------------------- |
| A missing output     | compile error                                                  | compiles. Refused when the program opens, with the name |
| An undeclared output | compiles with a plain return type. Compile error with `NoMore` | compile error at the call                               |
| A writing output     | compile error                                                  | not tried here                                          |
| The author's page    | one more level of nesting                                      | one more line for each output                           |

A generator's return value gets no check for fields that are not asked for. So the returned form needs the helper type,
5 lines in the stand-in, or a check when the program opens. The stand-in has both.

## What ran

- **A happy save** answers with the note, and the output shows it.
- **Undo** takes the save back. The next save gets id 3, not 2. After a reopen the notes, the one earlier version and the
  next id are there.
- **A typed failure after the id is taken** keeps nothing: the next save gets 7, also after a reopen.
- **A failure that is not typed** keeps nothing either, and stops the process. The message runs again at every open.
- **An archive sent again after undo** gets its first answer, with no second event, and the output has the note back.
  A missing note is a typed failure and says nothing to listeners.
- **Two histories from one helper**, made in the other order, reopen with their own contents. The same key twice is
  refused when the program opens.

## One transition, two places

[`transition.ts`](./transition.ts) has `save` and `undo` as plain functions from a book to an answer and a book. The
test gives them to `TxRef.modify` inside `Effect.tx`, and to `State.modify` inside a step. Five inputs, one of them a
save that fails after its write: both leave the same book, and the failed save keeps nothing in either.

The one difference is in the types. `State.modify` takes a `readonly` pair, as the page's `[n, n + 1] as const`.
`TxRef.modify` does not. A transition written with `as const` compiles on State alone.

## Run it

From `lab/`:

```sh
node candidates/joined/setup.mjs && node findings/author/setup.mjs
npx tsc --noEmit -p findings/author      # the page, and the eleven expected errors
npx vitest run findings/author/          # 10 tests, about 2 seconds
```

## What this cannot tell us

- **Tea's composition example.** It is in another repository, outside what this session may read, and I asked for no
  new access. The comparison of a `TxRef` with State was written without it.
- **Whether the stand-in is the package.** It maps the page onto the joined kernel. A reply is the kernel's own, a
  failure is one union for the whole program under the per-input types, and nothing here was built for the product.
- **A caller.** Nobody called these inputs through upstream's own `Rpc` client. An earlier lab folder did that for
  another page.
- **Error messages.** The compiler's refusals are long. I read them, and I did not ask whether an author can.
- **A writing output under registering, a live upgrade, permissions.**
