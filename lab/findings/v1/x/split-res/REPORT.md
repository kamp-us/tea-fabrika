# split-res: a change that was meant to split the two APIs on reservations

## The answer

**The first change did not split them. A second layout change stacked on the first did, a little, toward candidate
2: 38 changed lines and 1 try against 67 changed lines and 2 tries.** I picked the change I was most sure would
favor candidate 2, a saved layout that changes. Once, it was a tie in lines, and the one failed try was on
candidate 2. The rival has no migration hook and did not need one: one small function that reads either layout
did the job. Twice, the rival's function reads three layouts, an old key cannot leave its one model, and every old
question had to be changed to go through that function. I missed those three questions on the first try. On
candidate 2 the second change was one more migration, and the old questions changed by one word each.

The split is small and it is one agent's run, with candidate 2 done second both times. I would call it a lean,
not a result.

## The change

Every hold carries a required number `seq`, the order it was made in. Numbers never repeat. A new question
`oldest {room}` answers `{ hour, who, seq }` of the hold made first in that room, or `null`. A hold saved before
the change gets its place in the old list as `seq`. The old inputs, replies and announcements stay as they were.

## The numbers

|                                                        | The rival (done first)               | Candidate 2                        |
| ------------------------------------------------------ | ------------------------------------ | ---------------------------------- |
| Lines in the program, comments counted                 | +33, -5                              | +30, -2                            |
| Lines in the host adapter                              | 0 (one import path, for my folder)   | 0 (one import path, for my folder) |
| Tries                                                  | 1                                    | 2                                  |
| The unchanged client, switch at each of 41 points      | passes                               | passes                             |
| New behavior, 3 tests (new folder, old folder, resend) | 3 of 3                               | 3 of 3 on try 2, 2 of 3 on try 1   |
| The plain way (required `seq` only) on an old folder   | refuses to open, names the key       | refuses to open, names the key     |
| The old code on a folder the new code wrote            | refuses: "no excess property `next`" | refuses: "`holds` is of version 1" |

34 tests in 2 files, all green, with the second change below counted in. From `lab/`: `npx vitest run findings/v1/x/split-res --maxWorkers=2`.
`npx tsc --noEmit -p findings/v1` is clean. The 41 points are 40 real switches and one round on the first build
alone, as `../../study/RESULTS.md` says of its own count.

## The smallest code that shows it

The rival ([`rival/reservations.ts`](./rival/reservations.ts)): the saved keys are optional, and every handler and
question starts from one function.

```ts
const current = (model: Model) => {
  const holds = model.holds.map((hold, at) => ({ ...hold, seq: hold.seq ?? at + 1 }));
  return { holds, next: model.next ?? holds.length + 1 };
};
```

Candidate 2 ([`c2/program.ts`](./c2/program.ts)): the migration is as short, and then the counter needs care in two
handlers.

```ts
migrations: {
  1: State.migration(Schema.Array(Hold), (old) => old.map((hold, at) => ({ ...hold, seq: at + 1 }))),
},
// ...
const made = yield* State.make("made", { schema: Schema.Number, defaultValue: () => 0 });
// claim:  seq = Math.max(made, ...all.map((hold) => hold.seq)) + 1
// cancel: made = Math.max(made, held.seq)      (try 2: without it a number is given twice)
```

The smallest input that broke candidate 2's first try: an old folder with holds, cancel them all with the new
code, claim once. The claim got `seq` 1. On the rival the same input passes, since the whole model is one value
and `next` is worked out from the old list in the same place as `seq`.

## The second change, on top of the first

Holds are saved by room, `{ [room]: [{ hour, who, seq }] }`. No new behavior. A folder from the first build and a
folder from the first change must both open. The second guess is in [`LOG.md`](./LOG.md), committed first.

|                                                  | The rival (done first)             | Candidate 2 |
| ------------------------------------------------ | ---------------------------------- | ----------- |
| Lines against the first change, comments counted | +45, -22                           | +27, -11    |
| Tries                                            | 2                                  | 1           |
| What the failed try was                          | 3 old questions still read `holds` | none        |
| Would the compiler have said so                  | yes, 3 errors                      | not needed  |
| The 5 tests, from the first build                | 5 of 5 on try 2                    | 5 of 5      |
| The 5 tests, from the first change               | 5 of 5 on try 2                    | 5 of 5      |

The rival ([`rival-2/reservations.ts`](./rival-2/reservations.ts)): the one model now holds all three layouts.

```ts
const R = Machine.model({
  holds: Schema.optionalKey(Schema.Array(Saved)), // the first two layouts. It cannot leave, so it is kept, empty
  byRoom: Schema.optionalKey(ByRoom),
  next: Schema.optionalKey(Schema.Number),
});
```

Candidate 2 ([`c2-2/program.ts`](./c2-2/program.ts)): one line joins the chain, and the type of the state is only
the newest layout.

```ts
2: State.migration(Schema.Array(Numbered), kept),
```

The rival's failed try was my fault and the compiler's to catch: I ran the tests before the type check. With the
type check first it would have been 1 try and 3 compile errors. `Machine.make` has a `retired` list for a
library's key. I did not try it for an author's own key.

## The first wrong assumption on each side

- **The rival:** none that a run caught. I assumed an optional key in the model and in a saved hold would be taken
  by `Machine.model`, and it was.
- **Candidate 2:** that the top number can be read from the holds that are left when the counter is new. It cannot
  once those holds are canceled. A migration sees one state, and a new state's first value sees none.

## My guesses that were wrong

- I expected the rival to need about 25 lines against 15. It was 33 against 30. Wrong.
- I expected the rival's first try to fail on an old folder in `playAcross`. It passed the first time. Wrong, and
  partly my own doing: I knew from the study that the rival has no hook, so I never wrote the plain way as a try.
  The plain way is a probe in [`attack.test.ts`](./attack.test.ts), and it fails the same on both APIs.
- I expected candidate 2 to take 1 try. It took 2. Wrong.
- I expected a split on the first change. There was none.
- On the second change I expected about 10 lines against 20 and a failed try on the rival. It was 38 against 67
  changed lines and a failed try on the rival. Right in direction, and the lines were three times my guess.

## What differs, though it did not show in the numbers

- On candidate 2 the old layout is named once, in the migration, and the rest of the code sees only the new one.
  On the rival every handler and question must call `current`. A handler that forgets it compiles only because
  `seq` is typed as optional, so the compiler does catch a use of `seq`, and does not catch a write of a list that
  was not numbered first. I did not make that mistake, so I cannot say how likely it is.
- On the rival the saved record keeps the old layout until the first step that writes. I did not read the saved
  record on either side, only the answers.
- Both refuse a switch back to the old code, so neither writes an old-shaped value over a new one.

## How sure

Sure of the counts: each is one run I repeated after formatting. Not sure of "tries" as a measure: one agent did
both sides, the rival first, and knew the study's results before it started. The second side had the first side's
tests ready, which helps the second side, and candidate 2 was second and still lost the try. The line counts
include comments, about 6 on each side.

## What this cannot tell us

- Nothing about the two changes I did not build: `swap` (I expected the rival to win) and a question that can
  refuse (unsure). The split may be there.
- Whether the lean grows with a third and fourth layout. Two points are not a trend.
- Whether the order made it: candidate 2 was second both times, with the tests and the helper `kept` ready.
- Nothing about a model too big to renumber on each read, or about what a stranger would do: one worker, one
  application, one change, 14 tests.
