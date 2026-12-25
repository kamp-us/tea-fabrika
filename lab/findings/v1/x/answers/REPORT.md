# Answers kept as state and asked for by a question

**It tells the truth in each case where the kernel's saved reply did not, with no kernel line and 6 lines in the
program. It is not free: the caller makes a second call, and with the kernel's states as they are a step gets
slower in a straight line with the answers kept, 2 ms at 100 and 23 ms at 2,000.** 6 tests, the five stories green
on the first run. From `lab/`: `npx vitest run findings/v1/x/answers/`.

## Why ask this

Every false answer found in this window sits in one place: the kernel reads a saved reply back for an old message
id ([`../named-join/`](../named-join/REPORT.md), [`../replayed/`](../replayed/REPORT.md),
[`../reply-ways/`](../reply-ways/REPORT.md)). Today's product has no such place. Its `send`
(`kalfa/program/src/Process.ts`) hands a message over and answers nothing. I read that and did not run it. So the
faults came in with the reply to the caller, which the Program v1 candidates add.

The competing design: an input answers nothing. The program keeps each answer in a state, under the id of the
message that made it. A caller that is not sure asks a question before it sends again. A state already has every
rule that the saved reply lacks: a look at open, a default and a migration.

```ts
const kept =
  yield *
  State.make("answers", {
    schema: Schema.Record(Schema.String, Answer),
    defaultValue: () => ({}),
  });
yield * Order.view("answers", State.get(kept));
// in the handler:
const { id } = yield * Step.CurrentMessage;
yield * State.update(kept, (all) => ({ ...all, [id]: answer }));
```

It runs on the `join2` worker's kernel, which hands a step its message id (16 lines, [`../join2/`](../join2/REPORT.md)).
Nothing else of the kernel is changed.

## The stories

| Story                                                | What the old id says                                    | What the question says             | Work done |
| ---------------------------------------------------- | ------------------------------------------------------- | ---------------------------------- | --------- |
| Ran well, then a reopen (control)                    | ok                                                      | the answer                         | once      |
| Died, nobody replayed it (control)                   | `refused: died`                                         | nothing, so the caller resends     | once      |
| A later version adds a field, no default             | the open is refused, by the state's name, with the mend | (the first version still opens it) | once      |
| A later version adds a field, with a default         | ok, and no reply to misread                             | the answer in the new shape        | once      |
| Died, a person replayed it well, also after a reopen | `refused: died`                                         | the answer                         | once      |

The same stories with the kernel's saved reply ended with 6 crates for 3 and with a thing made twice.

## The cost

| Answers kept | One step |
| ------------ | -------- |
| 100          | 2.1 ms   |
| 500          | 5.8 ms   |
| 2,000        | 22.7 ms  |

[`times.json`](./times.json), written by the run, 20 steps each, one box. About 10 microseconds for each kept
answer at every step. The first form of the test asked for 10,000 and did not fill them in 300 seconds. The cause
is the state, not the idea: one state holds the whole map, and a step that adds one entry handles all of it. The
question for all 2,000 answers takes 3.7 ms.

## Against my guess

No kernel line: right. Under 10 lines in the program: right, 6. Each story ends with the work done once: right. The
open refuses by the state's name with no default: right. More than 5 times slower at 10,000 than at 100: right in
direction and not measured, since 10,000 was not reached. From 100 to 2,000 it is 11 times.

## What it would need to be real

- **A state with one saved entry for each key**, so that a step that adds an answer handles one entry. The kernel
  has none. Without it this design is for short records only.
- **A rule for when an answer may go.** The kernel keeps every saved reply for good today, so this is no new debt,
  but here the author sees it.
- **The question in the contract of every program**, or a library that adds the state, the question and the line in
  the handler. Not built.

## What this cannot tell us

- One program, one kind of change, one caller that I wrote. A caller that does not ask before it sends again is
  not helped: the old id still says `refused: died` after a good replay.
- A first answer still has to reach the first caller. Here it takes a second call. What that costs in a user
  interface was not looked at.
- A copy that is taken over while a caller waits was not run. The question reads the newest state, so I expect the
  truth, and I did not test it.
- The rival was not run. Its inputs are pure functions with no message id, so it would need the id handed in.
