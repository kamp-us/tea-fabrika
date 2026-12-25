# A copy of a record that is safe for late messages

**The answer.** Copy the **whole record, below the program**: its states, its inbox with the message ids, the saved
answers and the history, as the store holds them. The host owns it, not the contract and not a library. On the
5-message trace and on the whole week (all six orders) it gives no wrong answer: the retry of the lost `archive` gets
its first answer, no step runs, note ids stay, and it does not matter how the new code would answer an old input.
In this lab it is one line of harness (`cpSync` of the stopped store folder) and 0 kernel lines. A copy of one record
inside a live store is not built: my guess is 25 to 40 lines in `Store.ts`. Fairly sure of the choice on this
evidence. Not sure of the line guesses.

**What a record says to a message it cannot place.** With a whole copy there is no such message: the copy can place
all that the old one could. A copy that drops the inbox cannot tell an old message id from a new one, so it cannot
refuse by itself. The refusal works only when the caller says which record it believes it talks to (a generation),
and it helps the caller only when the ids the program handed out (note 1, note 2) were kept.

**The command**, from `lab/` after the setup in [`../REPORT.md`](../REPORT.md):

```sh
npx vitest run findings/v1/w-copy/
```

52 tests pass: 16 in [`copy.test.ts`](./copy.test.ts) (the 5-message trace) and 36 in [`week.test.ts`](./week.test.ts)
(the week, six orders, six ways). The week's own 28 tests still pass. `npx tsc --noEmit -p findings/v1` is clean. The
trace of each week is in [`results/`](./results/). Hypotheses were written in [`LOG.md`](./LOG.md) before the runs.
Run on the lab branch at `4f64a80` plus this folder.

## The ways, on the six orders and on the 5-message trace

"Right" means no wrong answer and no wrong state. Week names are the ways in [`week.gen.ts`](./week.gen.ts).

| Way                                            | Week name      | Six orders  | 5-message trace                               |
| ---------------------------------------------- | -------------- | ----------- | --------------------------------------------- |
| in place (healthy control)                     | `inplace`      | right, 6    | right                                         |
| (a) from what is shown (failing control)       | `shown`        | wrong, 6    | wrong: the retry archives eggs                |
| (b) old inputs under their ids, layout B       | (w-week)       | right, 6    | right                                         |
| (b) old inputs under their ids, layout C       | not run        | not run     | wrong: another answer for one message id      |
| (c) the whole record, same code, layout B or C | `clone`        | right, 6    | right, no step runs, also after a kill        |
| (d) refusal, note ids handed out anew          | `shown-refuse` | no wrong, 6 | safe at first, then the caller cannot recover |
| (d) refusal, note ids kept                     | `clone-refuse` | no wrong, 6 | right: refused, one read, the caller stops    |
| (e) a new address, the old record still lives  | `address`      | no wrong, 6 | the old one answers, the new one never hears  |
| (e) a new address, the old record is gone      | not run        | not run     | `Missing`, a typed failure                    |

Row (b) layout B on the week is the week's own `copy-fixed`, run there and not again here.

## Each experiment

**1. Controls.** Both came as the week's worker found. In place: the retry answers milk and eggs stays. From what is
shown: the retry archives eggs.

**2b. Replayed inputs break when the new code answers differently.** Smallest case: one message.
[`layoutC.ts`](./layoutC.ts) is layout B with one change, it trims the text. The old code answered `save " milk"`
with `"text":" milk"`. The record filled by replay under layout C answers the retry of that same message id with
`"text":"milk"`. The caller holds two answers for one message. A new rule that refuses an old input would be worse,
since every later note id would move. That second case is a guess, not run. A replay also needs every input since
the first day, and it does the outside work again unless that is held back. Not measured.

**2c. The whole record.** The copy holds the answer table, so the new code is never asked about an old message. This
is the same thing as an upgrade in place on another disk. It passed under three codes, and again after a kill and a
second retry. The week's held scan answer also came through the copy in all six orders.

**2d. Refusal.** Three findings. First, the new record holds no trace of `m3`, so it has nothing to refuse by. The
test models the missing part as a gate of 6 lines before the record: the caller says "generation 1", the record is
generation 2, the answer is the declared failure "not known here". Second, what the caller does next is read. With
note ids kept, it sees note 1 is gone and stops: right. With note ids handed out anew, it sees `1:eggs`, cannot
know if its archive landed, and a fresh `archive 1` archives eggs. So a refusal moves the wrong answer one message
later, it does not remove it. Third, a caller that never says its generation gets no protection at all.

**2e. A new address.** It is honest, since nothing wrong is answered. It breaks two things. While the old record
lives, the retry is answered there from the saved answer and the new record never hears of it: that is a fork. Once
the old one is gone, the caller gets `Missing` and is back at (d) with new note ids and no map.

**3. Who can copy.**

| Owner                               | What the kernel must give                                             | Lines (guess)         |
| ----------------------------------- | --------------------------------------------------------------------- | --------------------- |
| the host, below the program         | nothing for a stopped store; a copy of one record's streams otherwise | 0, or 25 to 40        |
| the contract (an export, an import) | an import that says the id, and a way to take in answered message ids | 40 and more, plus     |
|                                     | with their answers, which no input can say today                      | lines in each program |
| a library                           | the same two things as the contract, behind one name                  | the same              |

Must an import be able to say the id? Yes, if the copy is made above the program. Every (a) and (d) failure here
comes from ids handed out anew. And an import that says ids is still not enough, since the answer table is kernel
data and not program data. That is why the copy belongs to the host. Two implementations of one contract with
different state names cannot hand over this way: that case needs the upgrade in place (new code reads the old
states), which the week showed right. None of this table is built. It is reasoning from the tests above.

**4. Replay or new.** No concept needed, as far as I can find. A lost request and a lost reply give the caller the
same bytes and the same state on retry, and the caller wants the same thing in both. A flag would not have caught
the week's wrong answer either: a retry that runs fresh is normal when the request was lost. I found no case where a
caller needs the flag and cannot work around it with a read. Fairly sure, on one program.

**5. The Undo button.** A whole-record copy keeps the history. Under the same code the held button answers `undone`
and milk stays alone. Under layout B it answers `changed`, the same as in place, because layout B keeps its edits
in a new state. So the copy can keep the button, and it should, since it costs nothing. Whether it works after a
layout change is the upgrade's question, not the copy's.

**6. A fork.** Two whole copies answer `m3` the same way until they go apart. After one saves tea and the other
jam, `archive 3` under one message id archives tea in one and jam in the other, and `m4` runs as new in the copy
that never saw it. Neither record can see anything wrong. The honest contract: a copy is a **move**. The old record
is closed and refuses every message with a declared "moved". A copy that is meant to live beside the old one is a
new record with a new identity, and callers must be told. One more thing, read in the source and not run: a copied
record keeps its `born` value, and the kernel builds the id of outside work from it
(`../../../candidates/joined/kalfa/Process.ts`, line 479). Two forks would give the outside world the same id for
two different requests.

## What changed, in lines

No kernel, wiring or library file was changed or copied. The copy is 1 line of harness. The gate is 6 lines in the
test. [`layoutC.ts`](./layoutC.ts) is layout B with 1 line changed. [`week.gen.ts`](./week.gen.ts) is the week's
harness with 12 replacements, made by [`make-week.mjs`](./make-week.mjs) and then formatted.

## What this cannot tell us

- The copy was made while everything was stopped. A copy of a live record, or of one record out of a shared store,
  is not built and not tested.
- The gate is in the test, not in the kernel. Nothing here shows where the generation would live or how a caller
  learns it.
- "Closed, moved" for the old record is a proposal. No test closes a record.
- The `born` finding for forks is read from the source. No test sends outside work from two forks.
- One program (Notes), one store (a SQLite file), two changed layouts. A program whose new code cannot read the old
  states at all is not covered.
- The cost of a replay of all inputs, and its outside work, was not measured.
- The line counts for the kernel are guesses. Nothing was built to check them.
- Experiment 4 found no case. That is not proof that none exists.
