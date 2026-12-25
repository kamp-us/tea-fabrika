# What time a replay reads: the time of the replay, built

**Two changed lines give a replay the time it was asked at. Both of the worker's counterexamples go away: saved
times do not go back, and a budget by time lets a late replay through. A replay that is killed and runs again reads
the same replay time. No test of the kernel's suite and five folders changes. The cost is one sentence: a replay no
longer reads what the first try read.** 8 tests, green on the first run. From `lab/`:
`npx vitest run findings/v1/x/replay-time/`.

The `join2` worker found the break and left the choice open ([its report](../join2/REPORT.md), first and second
counterexamples). With the stopped-process rule and the saved step time in one kernel, a person replays a message
that died, and it reads the time of its first try. The choice is the engineering chief's. This is one option built,
so that it can be judged on a run and not on a guess.

## The numbers

`dead` dies, 150 ms pass, `later` runs, a person replays `dead`.

| What is asked                                              | The time of then (the worker's kernel) | The time of the replay                  |
| ---------------------------------------------------------- | -------------------------------------- | --------------------------------------- |
| A message that runs well reads its own time (control)      | yes                                    | yes                                     |
| The replay's time against the later message's              | **before it**                          | at or after it                          |
| The replay's time against the first try's                  | the same                               | later                                   |
| The message id the replay sees                             | the first message's                    | the first message's                     |
| A budget of one spend for each 100 ms, replay after 150 ms | **no**, however late                   | yes                                     |
| The same budget, replay at once                            | not run                                | no, as it should                        |
| The replay asked a second time                             | not run here                           | runs nothing, the first replay's record |
| A replay killed in the middle, run again at the open       | the first try's time again             | the same replay time again              |

| The kernel's suite and five folders, 250 tests | Pass | Fail | Skip |
| ---------------------------------------------- | ---- | ---- | ---- |
| The time of then                               | 234  | 14   | 2    |
| The time of the replay                         | 234  | 14   | 2    |

No test changes its answer ([`suites.json`](./suites.json)). The 14 are the tests that state a rule from before a
patch.

## The change

```ts
// the replay's own message carries the time it was asked at
store.accept(`replay:${of}`, "replay", { of, time: yield * Clock.currentTimeMillis }, () => true);
// and the replayed step reads that
recordFor({
  ...old,
  revision: entry.revision,
  body: { ...old.body, time: entry.body.time ?? old.body.time },
});
```

The time is saved with the replay's message, so it is read again after a kill and a reopen. That is why the second
run of a killed replay sees the same time.

## Against my guess

3 changed lines: right, 2 and a comment. Both counterexamples go away: right. A killed replay reads the same replay
time: right. No test of the suites changes: right.

## What it costs, and what stays open

- A replay is no longer "the first try, run again". A thing whose content comes from the time (a stamp, a
  deadline) differs from what the first try would have made. The message id stays, so an id made from it does not.
- An answer from outside that died has two mends, `replay` and `retry`, and the worker showed that they give two
  ids and two times. This change does not touch `retry`.
- The step time is still held in the process, as the worker moved it. Nothing here is in the lab's kernel.

## What this cannot tell us

- Which choice people expect. A replay asked for a day later that books "yesterday" or "today" is a product
  question. I built one side.
- One program for each story, one machine, the suites run once.
- A clock that is wrong at the moment of the replay was not run. The first window's work on a clock a year ahead
  (`w-time`) was about steps, not replays.
