# What sending an old message id again costs

**On the lab's kernel as it is, about 2 ms, whatever is on record. On the joined kernel the newest id sent again
costs 3 ms with 100 messages on record, 21 ms with 1,000 and 143 ms with 10,000. The cause is the patch that saves
the time with each message: a resend then has another body than the first send, and the kernel reads its inbox from
the start to compare.** 3 tests. From `lab/`: `npx vitest run findings/v1/x/resend/` (about 40 seconds).

A resend under the same id is the recovery path that every design of this night leans on. The `answers-lib` worker
saw 0.2 s for the newest of 10,000 ids and put it down to the kernel ([its report](../answers-lib/REPORT.md)).

## The numbers

Milliseconds for one call, the mean of 10 ([`times.json`](./times.json), written by the run, one box).

| Kernel                             | On record | A new message | The oldest id again | The newest id again |
| ---------------------------------- | --------- | ------------- | ------------------- | ------------------- |
| The lab's, as it is                | 100       | 1.6           | 3.0                 | 2.4                 |
|                                    | 1,000     | 1.7           | 1.8                 | 1.9                 |
|                                    | 10,000    | 1.1           | 2.7                 | 2.1                 |
| The joined kernel, `x/join/kernel` | 100       | 1.0           | 2.1                 | 3.1                 |
|                                    | 1,000     | 1.3           | 2.0                 | **20.7**            |
|                                    | 10,000    | 0.8           | 1.6                 | **143.2**           |
| With the message id, `x/join2`     | 100       | 0.9           | 1.2                 | 2.4                 |
|                                    | 1,000     | 0.8           | 1.4                 | **16.8**            |
|                                    | 10,000    | 0.9           | 1.7                 | **167.9**           |

About 15 microseconds for each message on record before the one that is sent again.

## The cause, by reading

The lab's kernel takes a message in with its input and payload. The same id with the same body is answered by the
ledger at once. The joined kernel takes it in with the time too (`time: yield* Clock.currentTimeMillis`, from the
`w-time` patch). A resend has a later time, so its body differs, the ledger says the id was used, and the kernel
reads the inbox from its start to find the first one and compare (`Store.ts`, `accept`). I read both lines and did
not build the mend.

## Against my guess

I guessed that the lab's kernel as it is has this cost. Wrong: it is flat. The cost is the joined kernel's, and it
comes from one of its four patches. That the newest is slow and the oldest is not: right, on the joined kernel.

## What a mend would be

Keep the time out of what the ledger compares, or look the first message up by its id and not by a read from the
start. Either is a few lines. Not built, so I do not know what else it touches.

## What this cannot tell us

- One program, small messages, one box, SQLite on a local disk. On a store across a network a read from the start
  costs more.
- Whether the same read happens for a resend with another payload on the lab's kernel: it should, since the body
  differs. Not timed.
- The `w-time` patch alone was not timed. I read that the line is its own.
