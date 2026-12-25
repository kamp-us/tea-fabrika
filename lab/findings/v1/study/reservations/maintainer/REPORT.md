# The waiting list on both versions: the maintainer's report

## The answer

| Version     | Unchanged client across the change | Change checks | Start checks on the new version | Tries |
| ----------- | ---------------------------------- | ------------- | ------------------------------- | ----- |
| Rival       | works, at all 41 switch points     | 10 of 10      | 13 of 13                        | 1     |
| Candidate 2 | works, at all 41 switch points     | 10 of 10      | 13 of 13                        | 1     |

Both were green on the first run, before any fix. `npx tsc --noEmit -p findings/v1` is clean with both in it. No
check looked wrong. Run from `lab/`: `npx vitest run findings/v1/study/reservations/maintainer/` (48 tests).

| Version     | Lines added | Lines removed | Files changed in substance | Outside the program          |
| ----------- | ----------- | ------------- | -------------------------- | ---------------------------- |
| Rival       | 51          | 6             | `reservations.ts`          | nothing                      |
| Candidate 2 | 44          | 6             | `program.ts`, `open.ts`    | two names added in `open.ts` |

The counts are from each `change.diff` and include 3 lines each way of import paths in each version.

## Side by side

The promotion inside `cancel`, the heart of the change.

Rival: one returned value. The new model keys, the answer and both announcements leave the handler together.

```ts
if (next !== undefined)
  return {
    model: {
      holds: holds.map((hold) => (hold === held ? next : hold)),
      waits: (waits ?? []).filter((wait) => wait !== next),
    },
    answer: slot,
    events: [
      ["freed", slot],
      ["promoted", next],
    ],
  };
```

Candidate 2: effects in order.

```ts
yield *
  State.update(holds, (all) =>
    all.flatMap((hold) => (same(room, hour)(hold) ? (next === undefined ? [] : [next]) : [hold])),
  );
yield * Reservations.emit("freed", { room, hour });
if (next !== undefined) {
  yield * State.update(waits, (all) => all.filter((wait) => wait !== next));
  yield * Reservations.emit("promoted", next);
}
```

The new saved data, the other place where they differ.

Rival: a new key in the one model. I made it optional so that the old record still fits, and each reader says
`waits ?? []`.

```ts
const R = Machine.model({
  holds: Schema.Array(Hold),
  waits: Schema.optionalKey(Schema.Array(Hold)),
});
```

Candidate 2: a new state with its own default. The old record needs nothing.

```ts
const waits = yield * State.make("waits", { schema: Schema.Array(Hold), defaultValue: () => [] });
```

## Which was easier

They were close: one try each, a few minutes each, about fifty lines each. My call, with low confidence:

- The rival was easier to get right. A step is one value, so "one promotion for each cancel that worked" and
  "`freed` then `promoted`" are visible in the code and I did not have to trust anything about how effects are
  saved. Its adapter needed no change.
- Candidate 2 was easier on the saved record. A new state with a default is the natural way to add data, where the
  rival made me look in the API for how an old record meets a new key, and I settled on an optional key.
- Candidate 2 cost one change outside the program, the list of failure names in `open.ts`. That is the author's
  choice of adapter, not a lack in the API that I can show: I did not read the API.

## The bias of the order

I did the rival first. What that gave candidate 2, and is no merit of candidate 2:

- I knew the task, the port, the client runner and how to call the checks. I read none of them again.
- I had the design already: a list of waits oldest first, the first in line swapped into the hold in place, a
  repeat `wait` answered from the line with no write. I typed it again in the other dialect.
- I knew that the checks pass with `Free` and `Yours` and that the test file works, so I copied it with one word
  changed.
- I did not open candidate 2's API at all, and I did open the rival's. Part of that is the author's program showing
  every call. Part is that by then I only needed to map known steps onto it.

So the time and the reading for candidate 2 are too low by an amount I cannot measure.

## What this cannot tell

- Nothing about a harder change. This one fit one new list and one handler in both versions.
- Nothing about a crash in the middle of a step on candidate 2, or about a plain required new key on the rival.
  Neither was tried.
- One maintainer, one run, a clock of under fifteen minutes.
