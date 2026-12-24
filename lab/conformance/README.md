# Conformance: one black-box suite for every contender

Each builder tests its own model. This suite is the second opinion: the same drawn cases, run from outside, against
every contender, by a worker who did not build it.

- [`driver.ts`](./driver.ts): the small Promise interface a contender is driven through, and the canonical events.
- [`model.ts`](./model.ts): the reference, as plain data and functions, and the seeded generator of operations.
- [`run.ts`](./run.ts): runs operations against a driver and the reference side by side, with kills and repeats.
- [`suite.ts`](./suite.ts): the six properties. An adapter calls `conformance(driver)` from its own test file.
- [`reference/`](./reference): a driver in plain TypeScript with no Effect, and broken variants of it. The suite's own
  test shows that the reference passes and that each broken variant fails the property meant to catch it.

```sh
cd lab && npx vitest run conformance
```

## The properties

| | Property | SPEC row |
| --- | --- | --- |
| C1 | With no kill, every process says what the reference says, in order. | T1 |
| C2 | A stop after any step is the same run as no stop: kill and start again after every operation. | T2, T5 |
| C3 | The same input twice, at once or several steps later, is one step. | T6 |
| C4 | A kill at storage call 1, 2, 3 or 4 inside a step, then the same input again, is the same run. | T2, T3 |
| C5 | A hundred saves at once are a hundred notes with a hundred ids. Two Notes processes share nothing. | T4 |
| C6 | A note id is never given twice, undo included. A fact to report, since the SPEC lets a model choose. | T8, T9 |
| C7 | Two processes whose visible notes are the same, ids and texts, undo and redo differently, also after a reopen. So the saved record of the steps decides, not what can be seen. Three fixed cases in `twins`, each with no kill, a reopen right before the undo, and a kill after every operation. | T2, T9 |

Every case comes from a seed, and a failure names its seed.

## What the adapter must settle

The SPEC fixes behavior loosely on purpose. The suite needs these made exact, so an adapter maps a contender onto them
and writes down, as a finding, each place where the contender chose otherwise:

- **Events are a durable, ordered record for each process.** `said(process)` returns what a restart would find.
  "Exactly once" is judged there.
- **Brief keeps only a full list:** a `found` with empty text. A `found` for a search is delivered and ignored.
- **Brief says `repeated`** when the change and the notes about the path are both the same as the last time it spoke
  of that path, as today's `brief.fab.ts` does.
- **Watch's `poll`** is one round of "every so often", sent as an input. Real timers are the builder's own test (T12).
- **Undo is a linear history:** undo steps back, redo steps forward, a new change drops what could be redone. Undo
  with nothing to take back does nothing. The suite draws undo and redo only inside a row of saves, so it does not
  decide whether a `find` is a step to undo.
- **Search is plain `includes`**, and the drawn texts are lower case.

## What this suite cannot tell us

- Anything about how a program reads, or what its types catch.
- Evolution of saved data (T7), which needs two versions of a program and is tested by hand for each contender.
- Real timers, real process death by signal, and storage that tears a single write.
- A kill inside a step is only as fine as the adapter's count of storage calls. An adapter that counts one call where
  the store really makes three hides two windows.
