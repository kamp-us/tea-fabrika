# The lean toward candidate 2, with the rival's migration in place

**Most of the lean was the missing migration. With the 26 lines of [`../rival-migrate/`](../rival-migrate/REPORT.md)
the rival's second layout change is 47 changed lines, against 68 by hand and 39 on candidate 2. A gap of 8 lines
stays. On the first change the rival is now the shorter one, 31 against 33, and it has no part of the trick that
cost candidate 2 its second try.** All checks pass on the first run: 32 tests with the probe at the end, from `lab/`:
`npx vitest run findings/v1/x/lean/`.

[`../split-res/`](../split-res/REPORT.md) made two changes to the study's reservations builds. First: every hold
gets a number `seq`, and old holds get their place in the list. Second, on top: holds are saved by room. It found a
tie on the first and a lean toward candidate 2 on the second. Its rival kept every old layout by hand, since the
rival passed no migration through. This folder redoes the rival's two changes with migrations
([`rival-m/`](./rival-m/reservations.ts), [`rival-m2/`](./rival-m2/reservations.ts)) and judges them with
`split-res`' own checks ([`lean.test.ts`](./lean.test.ts)). Candidate 2's two versions from `split-res` run in the
same file as the control.

## The numbers

Lines that `diff` marks as added or removed in the program file, counted the same way for all six.

| Change                        | The rival, by hand (`split-res`) | The rival, with migrations  | Candidate 2 (`split-res`)   |
| ----------------------------- | -------------------------------- | --------------------------- | --------------------------- |
| First: a number on every hold | 35 added, 5 removed: 40          | 26 added, 5 removed: 31     | 31 added, 2 removed: 33     |
| Second: holds saved by room   | 46 added, 22 removed: 68         | 35 added, 12 removed: 47    | 28 added, 11 removed: 39    |
| Whole file after the second   | 140 lines                        | 130 lines                   | 137 lines                   |
| Old questions that change     | 3 and then 4, each rewritten     | 0 and then 4, one call each | 0 and then 4, one word each |
| The old key leaves the record | no, it is kept empty             | yes                         | yes                         |

`split-res` wrote 38 and 67 for the second change. My count of the same files is 39 and 68. The method differs by a
line, the picture does not.

## The smallest code that shows it

The rival's two migrations. One version covers the whole model, so the next number is set where the holds are
numbered:

```ts
migrations: {
  1: R.migration({ holds: Schema.Array(Hold) }, ({ holds }) => ({
    holds: holds.map((hold, at) => ({ ...hold, seq: at + 1 })),
    next: holds.length + 1,
  })),
  2: R.migration({ holds: Schema.Array(Numbered), next: Schema.Number }, ({ holds, next }) => ({
    byRoom: kept(holds),
    next,
  })),
},
```

Candidate 2 keeps the next number in a second state. A state's migration sees its own old value alone, so the
second state starts at 0 in an old folder and two handlers must mend it:

```ts
const seq = Math.max(yield * State.get(made), ...all.map((hold) => hold.seq)) + 1; // in `claim`
const top = Math.max(yield * State.get(made), held.seq); // in `cancel`: the second try of `split-res`
```

That is the case `rival-migrate` named and did not build: data that a change must move between two states has no
single home on candidate 2.

## Can candidate 2 give the moved data one home?

Yes, and it costs lines. [`c2-one/`](./c2-one/program.ts) makes the first change with the next number inside the
one state: `holds` becomes `{ list, next }` with one migration from the old list. It passes the same five checks on
the first run and has no `Math.max`. It is 39 lines added and 11 removed, 50 in all, against 33 for the two-state
version and 31 for the rival. Every read and both handlers now go through the wider state: five reads changed by a
word, and two updates grew.

```ts
const book =
  yield *
  State.make("holds", {
    schema: Book, // { list, next }
    defaultValue: () => ({ list: [], next: 1 }),
    migrations: {
      1: State.migration(Schema.Array(Hold), (old) => ({
        list: old.map((hold, at) => ({ ...hold, seq: at + 1 })),
        next: old.length + 1,
      })),
    },
  });
```

So the difference is not what the API can do. It is what the short way leads to. On candidate 2 the short way is a
new state beside the old one, and that way has the trap. On the rival the model is one value already, so the safe
way is also the short one. My guess said the one-state version would be within 3 lines of the rival's 31: wrong,
it is 19 more.

## Against my guess

- Within 10 lines of candidate 2 on the second change: **right**, 47 against 39.
- The key `holds` leaves the model: **right**.
- It passes on the first run: **right**, 25 of 25, then 27 with the way back.
- No old question changes: **wrong**. The four questions each read the list through one call, the same as on
  candidate 2. I saw it when I read my own file before the first run. The compiler would have said so.

## Control, counterexample, recovery

- **Control.** Candidate 2's two versions pass the same checks in the same file. The unchanged client plays across
  a switch at every one of its 41 points, from the first build to each change and from the first change to the
  second.
- **Recovery and repetition.** The same claim sent again around a reopen takes no new number (from `split-res`'
  checks). An old folder keeps its numbers after the first old hold is canceled.
- **Failure, the way back.** Older code on a folder that newer code wrote is refused at open, by version, and the
  newer code still opens it with the hold in place.
- **The smallest counterexample.** A folder written by `split-res`' hand-kept first change has no version, so the
  migrated second change cannot read it. A program that once kept layouts by hand cannot move to migrations for
  free. Not run: I say it from the two schemas.

## What this cannot tell us

I wrote the rival's versions after reading both of `split-res`' builds, so I knew the design, and I count no
tries against its 2. One change, one small program. The 26 lines of the pass-through live in a copy of the rival.
The lean is smaller now, and 8 lines in a file of 130 is not a result either way.
