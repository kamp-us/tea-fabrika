# A message that died, replayed well by a person, and the caller who sends the old id again

**The kernel with the stopped-process rule tells this caller `refused` for good, and a caller who believes it makes
the thing twice. 15 lines in a kernel copy make the old id answer with the replay that was kept, and the thing is
there once. The mend as I built it is too slow to ship: it reads the whole inbox, 385 ms for one resend after 3,000
messages against 2 ms.** 10 tests of mine, green on the first run, and the lab's suites on both kernels. From
`lab/`: `npx vitest run findings/v1/x/replayed/`.

The `join2` worker found the case and left the wish as a test that is expected to fail
([its report](../join2/REPORT.md), third counterexample). This is the second answer of the kernel in this window
that says something false about kept work. The first is `outdated` ([`../named-join/`](../named-join/REPORT.md)).

## The numbers

The caller wants one thing with the text "a". After `StepRefused` it believes that nothing is kept, as the kernel's
words say, and sends again under a new id.

| Case                                           | The worker's kernel                | With the mend                |
| ---------------------------------------------- | ---------------------------------- | ---------------------------- |
| The message ran well (control)                 | the first answer, 1 thing          | the same                     |
| It died, nobody replayed it (control)          | `refused: died`, 0 things          | the same                     |
| Its replay died too (control)                  | `refused: died`, 0 things          | the same                     |
| It died, a person replayed it well, the old id | `refused: died`, then **2 things** | the replay's answer, 1 thing |
| The same after a reopen                        | `refused: died`, 2 things          | the replay's answer, 1 thing |
| Two replays, the second one kept               | not run                            | the second replay's answer   |

| One resend of an old id that died and was never replayed | The worker's kernel | With the mend |
| -------------------------------------------------------- | ------------------- | ------------- |
| 1 message on record                                      | 1.5 ms              | 1.2 ms        |
| 3,001 messages on record                                 | 2.1 ms              | **385 ms**    |

The times are a mean of 20 resends on one box while another suite ran ([`times.json`](./times.json), written by
the run). The look for a replay reads the inbox from its start and finds none. It runs only for an old id whose
step died, so a healthy message pays nothing.

| The kernel's suite and five folders, 250 tests | Pass | Fail | Skip |
| ---------------------------------------------- | ---- | ---- | ---- |
| The worker's kernel                            | 234  | 14   | 2    |
| With the mend                                  | 233  | 15   | 2    |

One test changes its answer ([`suites.json`](./suites.json)): `w-doors/cost.test.ts`, "a replay, asked for by a
person runs the dead message once at a new place, and the old id keeps its answer". It pins the rule that the mend
changes. The rule was a choice of the `w-doors` worker, and its words are in the kernel's own comment.

## The mend

```ts
const replayedOf = (at: number, record: Store.Record) =>
  Effect.gen(function* () {
    if (record._tag !== "refused" || !record.reason.startsWith("died:")) return record;
    const replay = yield* store.placeOf(`replay:${at}`);
    if (replay === undefined || replay > log.cursor()) return record;
    return yield* replayedOf(replay, (yield* readable(store.outcomeOf(replay)))!);
  });
```

7 lines in the store for `placeOf`, 8 in the process, and one changed line in `send`. With two comment lines the
diff is 17 lines in and 1 out.

## Against my guess

Under 15 lines: wrong at the edge, it is 15 without comments and 17 with them. The careful caller makes two things
on the control and one with the mend: right. A replay that died too still says refused: right. Only tests that pin
"the old id keeps its answer" change: right, and it is one test. What I did not guess is the cost. I should have:
the store has no look by id, and I wrote one that reads everything.

## What a version to ship would need

The place of the replay kept where the old outcome can find it in one read: with the refused record, or in a small
saved map from a dead place to its replay. Then the resend costs one more read. Not built. The other way is the
`reply-ways` worker's: keep the answer as it is and name it honestly, a failure that says "this died, and a person
may replay it", so that a caller does not read it as "nothing will ever be kept".

## What this cannot tell us

- The caller is mine. A caller that never sends again after a refusal is not hurt.
- One program on one kernel copy, and candidate 2's side alone. The rival sits on the same kernel and was not run.
- The slow look also runs for a died message that nobody replayed, at every resend. That is the common case of
  the two.
- A caller that waits on the old id while a person replays it was not run: it has its first answer already.
- The suites ran once on each kernel, one after the other, on a busy box.
