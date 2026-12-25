# ids: an id for a thing that survives a move, a copy and a preview

## The answer

Make the id from the id of the message that created the thing, plus a part number that the step counts. Of the
ways tried it is the only one with no clash and no change in every case: a resend, a reopen, a copy, a preview and
the original that both create, the preview's message played again on the original, and Undo then Redo.

The kernel does not give a step its message id today. It does not give the step's number either. A handler gets
its payload and nothing else. Four added lines in a copy of the kernel's `Process.ts` give both to a step as a
service (`cure.mjs`, `Message.ts`). Without the patch the host can put the message id in the payload, and then a
sender can lie about it.

The step's number would not serve. It is a counter: a preview and the original both gave step 2 to two different
things, and the same message played again on the original got step 3.

## The numbers

One program, `Things.ts`, names a thing in four ways on candidate 2 with the Undo library over its states.
20 tests pass on the kernel as it is (`ids.test.ts`). 21 pass on the patched copy (`kernel.test.ts` adds one).
`results/table.json` is written by the run.

| Case                                                        | counter in a state | `Sequence` | message id | random |
| ----------------------------------------------------------- | ------------------ | ---------- | ---------- | ------ |
| Control: two things with the same words get two ids         | yes                | yes        | yes        | yes    |
| The same message sent 3 times in all makes 1 thing, 1 id    | yes                | yes        | yes        | yes    |
| A reopen keeps every id                                     | yes                | yes        | yes        | yes    |
| A copy of the folder keeps the ids                          | yes                | yes        | yes        | yes    |
| A preview and the original both create: do the ids clash?   | **clash** (c2, c2) | **clash**  | no         | no     |
| The preview's message played on the original: the same id?  | **no** (c2, c3)    | **no**     | yes        | **no** |
| Undo then Redo gives the same id, also after a reopen       | yes                | yes        | yes        | yes    |
| Undo, then another creation: does it take the undone id?    | **yes**            | no         | no         | no     |
| A step that hands out an id and is then refused: id reused? | **yes**            | **yes**    | no         | no     |

So the counter fails 4 rows, `Sequence` fails 3, the random id fails 1 and the message id fails none.

The random id's one failure matters. Adoption in the two-futures study plays the preview's messages again on the
original. A random id is drawn again there, so every pointer the previewer held (a link, a pin by id) names
nothing after adoption. The message id is the only one of the four that is the same thing in both futures.

One row is the same for all four and is not about ids. Create a thing, undo it, send the creating message again:
the answer is the first answer, with an id that is no longer in the list. The saved reply outlives the Undo.

## The smallest code that shows it

On the kernel as it is, with the host's help (`Things.ts`):

```ts
message: (add: Add) => keep(Effect.succeed(`m:${add.key}/${add.part ?? 0}`), add),
export const send = (to, way, text, id) => to.ask(way, { text, key: id }, id);
```

On the patched copy, with no key in the payload (`kernel.test.ts`):

```ts
const message = yield * CurrentMessage;
const made = texts.map((text, part) => ({ id: `${message.id}/${part}`, step: message.at, text }));
```

The patch, 4 lines added in 3 places of `Process.ts` (run `node findings/v1/x/ids/cure.mjs`, then
`IDS_CURE=1 npx vitest run --config findings/v1/x/ids/cure.vitest.config.ts` from `lab/`):

```ts
let message: { readonly id: string; readonly at: number } | undefined; // beside the other module values
message = { id: entry.id, at }; // in recordFor
const context = message === undefined ? held : Context.add(held, CurrentMessage, message); // in runStep
```

It is a sketch. A module value is the shortcut `w-time` took too. A real patch would put the two fields on the
step's `About` record, which already carries `at`.

## The smallest inputs that break the message id

1. **A key in the payload is not the message id.** Two messages `m1` and `m2` that both carry `key: "k"` make two
   things with one id. Without the kernel patch the id is only as honest as the sender. The patch closes this.
2. **Two things from one message.** The message id alone names one thing. The step must count its parts
   (`/0`, `/1`). The patched test makes two twins from one message and gets `in:m1/0` and `in:m1/1`.
3. **Short message ids chosen by hand.** A preview and the original each got a message with the id `"1"` for two
   different things. Both things are `m:1/0`. The kernel's default message id is `crypto.randomUUID()`, and then
   this does not happen, but the lab's tests and the study's inputs use short ids like `a1`. The way is as good as
   the message ids are unique across all copies of the record.
4. **The same message id with another content.** The kernel treats it as a defect and the send dies. So an id
   made from a message id is tied to one content for good, which is what an id wants.

## My guesses that were wrong

- I guessed a random id changes under replay unless the drawn value is saved. On this kernel a reopen does not run
  a step again: it reads the kept record, and the drawn value is in the kept change. So the random id survived the
  resend and the reopen, 2 cases I expected it to fail. It changes only when the message is played on another
  record, which is the adoption case.
- I guessed the kernel already gives the step its message id. It does not. It costs 4 lines.
- I guessed `Sequence` fixes the counter's Undo trouble and nothing else. Right for Undo, but I had not expected
  both counters to hand a refused step's id to the next thing. A refusal that carries an id (`Refused { id }`)
  then names a thing that someone else made.

Right: both counters clash across a preview and the original, and the message id needs a part number.

## How sure

Sure of the table: each cell is an assertion in a passing test, on real folders with a real stop and reopen, and
the suite ran green twice, once on each kernel. `npx tsc --noEmit -p findings/v1` is clean.
Fairly sure the 4-line patch breaks nothing: the kernel's own tests pass on the copy, 155 passed and 2 skipped
(`npx vitest run --config findings/v1/x/ids/cure.kernel.vitest.config.ts`). Less sure it is the right shape. Answers to commands also set `message`, with the answer's entry id, and I did not test a
thing created in such a step.

## What this cannot tell us

- A move. Every id here stayed the same under a move because nothing here moves a thing: an id in a field is not
  touched by a change of place. I did not build a move, so the twin cases of `late/q3` and `late/q4` are not rerun.
- A merge. A preview is adopted by playing messages again, as in the two-futures study. Nothing here joins two
  records, so "the same id in both futures" was tested only through that replay.
- A step that dies after the draw and before its record is kept. I did not make the store fail at that point. The
  random id would be drawn again, and nobody could have seen the first one.
- A migration that changes the id's layout, a thing made by a watcher or by the answer to outside work, and two
  programs that pass ids to each other.
- The rival. All of this ran on candidate 2 alone.
- Whether people can read these ids. `in:8c1f…/0` is long. A short name for people can sit beside it as a plain
  field. I did not try that.
