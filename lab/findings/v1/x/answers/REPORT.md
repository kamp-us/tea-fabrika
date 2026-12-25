# Answers kept as state and asked for by a question

**It tells the truth in each case where the kernel's saved reply did not, with no kernel line beyond the message
id and 8 lines in the program. With the kernel's state family, one saved state for each message id, a step costs
about 1 ms whether 100 or 10,000 answers are kept. What it costs is a second call for a caller that is not sure.**
11 tests, green on the first run of each form. From `lab/`: `npx vitest run findings/v1/x/answers/`.

## What a second agent found, after this was written

A worker built this as a library and attacked it ([`../answers-lib/`](../answers-lib/REPORT.md), 83 tests). **Its
verdict: the form built here, a plain state for each answer, should be dropped.** An open writes every migration as
one entry, and an entry holds about 2 MB. 700 kept answers of 3,000 characters stop every later version that
migrates them or renames the input. My answers were 40 characters each, so my 10,000 could not show it. Kept
answers can stand beside the kernel's saved reply and never in its place: the door still needs the kernel to wait
for the step and to say `died` or `refused`. The form that survives reads an old answer when somebody asks for it
(137 lines and about 11 kernel lines). Where the kernel may change, a version kept with each reply does most of
this in 37 lines for less. What stands from this report: the five stories, and the flat cost of a step.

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
const one =
  yield * State.family("answer", { schema: Schema.NullOr(Answer), defaultValue: () => null });
yield * Order.view("answerOf", (id: string) => State.get(one(id)));
// in the handler:
const { id } = yield * Step.CurrentMessage;
yield * State.set(one(id), answer);
```

It runs on the `join2` worker's kernel, which hands a step its message id (16 lines,
[`../join2/`](../join2/REPORT.md)). Nothing else of the kernel is changed. [`order.ts`](./order.ts) has two forms:
every answer in one map, and the family.

## The stories, the same in both forms

| Story                                                | What the old id says                                    | What the question says           | Work done |
| ---------------------------------------------------- | ------------------------------------------------------- | -------------------------------- | --------- |
| Ran well, then a reopen (control)                    | ok                                                      | the answer                       | once      |
| Died, nobody replayed it (control)                   | `refused: died`                                         | nothing, so the caller resends   | once      |
| A later version adds a field, no default             | the open is refused, by the state's name, with the mend | the first version still opens it | once      |
| A later version adds a field, with a default         | ok, and no reply to misread                             | the answer in the new shape      | once      |
| Died, a person replayed it well, also after a reopen | `refused: died`                                         | the answer                       | once      |

The same stories with the kernel's saved reply ended with 6 crates for 3 and with a thing made twice.

## The cost

| Answers kept | One step, one map | One step, the family |
| ------------ | ----------------- | -------------------- |
| 100          | 2.1 ms            | 1.1 ms               |
| 500          | 6.1 ms            | 1.0 ms               |
| 2,000        | 17.6 ms           | 1.0 ms               |
| 10,000       | not reached       | 0.9 ms               |

[`times.json`](./times.json), written by the run, 20 steps each, one box. The question for one answer takes 0.24 ms
from the map and 0.05 ms from the family. A reopen with one question takes 147 ms with 2,060 answers in the map and
82 ms with 10,030 in the family.

## Against my guess, and a claim I had to take back

No kernel line: right. Under 10 lines in the program: right, 8 with the family. Each story ends with the work done
once: right. The open refuses by the state's name with no default: right. More than 5 times slower at 10,000 than
at 100: **wrong for the form that matters.** It holds for one map, 8 times at 2,000, and the map did not reach
10,000 in 300 seconds. I first wrote here that the kernel has no state with one saved entry for each key. It has:
`State.family`. With it the cost is flat.

## What it would need to be real

- **The message id in a step**, which the lab's kernel does not hand out yet (16 lines in the worker's copy).
- **A rule for when an answer may go.** The kernel keeps every saved reply for good today, so this is no new debt,
  but here the author sees it. A family cannot be listed, so the page would have to keep the ids to clear them.
- **The question in the contract of every program**, or a library that adds the family, the question and the line
  in the handler. Not built.

## What this cannot tell us

- One program, one kind of change, one caller that I wrote. A caller that does not ask before it sends again is
  not helped: the old id still says `refused: died` after a good replay.
- A first answer still has to reach the first caller. Here that is a second call. An input could still answer as
  today and keep the answer too. Then the saved reply and its faults are back for a resend, unless the resend reads
  the state. Not built.
- A copy that is taken over while a caller waits was not run. The question reads the newest state, so I expect the
  truth, and I did not test it.
- A migration of the family's shape (not a default) was not run.
- The rival was not run. Its inputs are pure functions with no message id, so it would need the id handed in.
