# rival-migrate: the rival with the kernel's migration

## The answer

Yes, the rival can have the kernel's migration, for 26 lines in a copy of `Machine.ts`. With it the Notes storage
change on the rival is 39 lines added, against 50 for the stranger's hand-kept layout and 45 for candidate 2's probe.
So the gap the study saw was the missing pass-through, not the one-model design. With the pass-through the two
read the same for one migration, and the same for a second one on top. Neither is better here.

One real difference stays, and it is small. On the rival the old layout is declared as the author's old fields,
and the wrapper adds the libraries' slices and the counters. So one migration version covers the whole model. On
candidate 2 each state has its own version. A change that moves data between two states is one migration on the
rival and has no single home on candidate 2. This task did not build that case.

## The numbers

| What                                                       | Added | Removed |
| ---------------------------------------------------------- | ----- | ------- |
| `Machine.ts`, the pass-through (import path not counted)   | 26    | 3       |
| of which the typed helper `m.migration`                    | 5     | 0       |
| Rival notebook, first change, kept by hand (the study)     | 50    | 8       |
| Rival notebook, first change, with the migration (`one/`)  | 39    | 8       |
| Candidate 2 notebook, first change, the probe              | 45    | 8       |
| Rival notebook, second migration on top (`two/`)           | 18    | 20      |
| Candidate 2 notebook, second migration on top (`c2-two/`)  | 19    | 18      |
| Host `open.ts`, each side, first change (the `words` read) | 4     | 0       |
| Host `open.ts`, each side, second change                   | 0     | 0       |

Counts are lines of `diff`, formatted with oxfmt. Whole files: rival 36, then 67, then 65 lines. Candidate 2: 45,
then 82, then 83.

Tests: 172 pass and 7 are `it.fails`, in 2 files. `npx tsc --noEmit -p findings/v1` is clean.

- The unchanged client across the swap at 8 points each: candidate 2 with one migration (the control), the rival
  with one, the rival from version 0 to 2 and from 1 to 2, candidate 2 from 0 to 2 and from 1 to 2. All pass.
- The tester's change checks and start checks, on the rival with one and with two migrations and on candidate 2
  with two. All pass.
- Seven attacks on a small machine with a library in it (`attack.test.ts`). All pass as written now.
- Tries: the rival's first change passed on the first run. So did both second migrations.

## The smallest code that shows it

In `Machine.ts`, the author gives the old fields and a pure function. The wrapper keeps every key that is not the
author's old key:

```ts
State.migration(Schema.Struct({ ...from, ...rest }) as never, (old: Model) => ({
  ...Object.fromEntries(Object.entries(old).filter(([key]) => !(key in from))),
  ...(to(old) as Model),
}));
```

In the notebook, the whole storage change is this, and `load` and the optional keys of the hand-kept version go:

```ts
migrations: {
  1: m.migration({ notes: Schema.Array(Note) }, ({ notes }) => ({
    byId: Object.fromEntries(notes.map(({ id, text }) => [String(id), { text, words: wordsOf(text) }])),
  })),
},
```

`renamedFrom` is one line: it goes to the program, since the rival's one state is always named `model`. A renamed
program with a migration reads the old record and answers a resent message id with the old answer.

## What the attacks found

- **A record written by the hand-kept layout cannot take the migration.** The stranger's version wrote `byId` at
  version 0. The migration says version 0 had `notes`. The kernel refuses to open: `the saved value of "model"
  does not fit the schema that version 0 had`. Nothing is lost, the old code still reads the record. But a team
  that kept a layout by hand once has closed the easy road. Seven `it.fails` tests state the wanted behavior. The
  likely mend is a `from` with both keys optional. It was not tried.
- A library's slice and the step counter pass through a migration untouched (`seen: 2`, `$steps: 2` before and
  after).
- A migration that throws: the program does not open, and the old code still opens the record.
- A migration that gives a wrong shape: the program does not open. This is found at open, not at compile time,
  on both APIs. The result of `to` is typed `unknown` on the rival and free on candidate 2.
- Old code on a migrated record: refused, `is of version 1, and this code knows 0`.
- In a chain, only the first `from` is checked against the saved value. The second migration is given what the
  first returned, unchecked. This is the kernel's behavior and is the same on both sides.

## Guesses that were wrong

- I guessed under 15 lines for the pass-through. It is 21 without the typed helper and 26 with it. Not over the 30
  that I said would prove me wrong.
- I guessed a second migration would read worse on the rival, since each step rebuilds the whole model. Wrong. The
  wrapper passes the rest of the model through, so the author writes only the keys that move: 18 lines against 19.
- I guessed a migration that returns a key of the old layout too would be refused. Wrong. It opens, and the extra
  key is dropped when the value is saved. A reopen shows the key gone. That is quiet, and a typo in a key name
  would be a refusal only because the right key would then be missing.
- Right: the rival's change came within 10 lines of candidate 2's (39 against 45).

## How sure

Sure that the pass-through works and that the line counts are close: the same client and the same checks ran on
both, and the first run was green. Less sure that "they read the same" holds for others: one reader, who wrote
both, judged it. The rival's version is 6 lines shorter mostly because its reads were shorter before the change.

## What this cannot tell us

- Nothing about a migration that moves data between two candidate 2 states, where one model should win. Not built.
- Nothing about a library whose own slice changes layout. The author's `from` cannot name a library's key today
  without also taking it over, and a `Use` has no migration of its own.
- Nothing about a stranger. The study's finding was that a stranger did not find a way. Here the worker who wrote
  the pass-through also used it.
- Nothing about Undo or outside work held across a migration, or about a record too big for one migration entry.
- Both notebooks are small. A model with ten keys and three libraries may read differently.
