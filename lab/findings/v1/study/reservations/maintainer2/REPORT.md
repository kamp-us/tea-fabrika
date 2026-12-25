# The waiting list on both versions: second maintainer's report

## The answer

| Version     | Unchanged client across the change | Change checks | Start checks | Tries | First run |
| ----------- | ---------------------------------- | ------------- | ------------ | ----- | --------- |
| candidate 2 | works, 10 of 10 values of `n`      | 10 of 10      | 13 of 13     | 1     | 33 of 33  |
| rival       | works, 10 of 10 values of `n`      | 10 of 10      | 13 of 13     | 3     | 16 of 33  |

The values of `n` are 0, 1, 5, 10, 15, 20, 25, 30, 35 and 40. `npx tsc --noEmit -p findings/v1` is clean. No check
looks wrong to me. Nothing outside `maintainer2/` was changed.

Lines in `change.diff`: candidate 2, 40 added and 6 removed. Rival, 54 added and 12 removed. Both counts include
import paths that changed only because my folder is one level deeper.

## Side by side

The whole difference is where the line of waiting people is saved, and what an old record says about it.

Candidate 2: a second state next to the first. The old record opens as it is.

```ts
const lines =
  yield *
  State.make("lines", {
    schema: Schema.Array(Hold),
    defaultValue: () => [],
  });
```

Rival: a new field in the one model. The old record does not open until the field has a decoding default, and the
other handlers must carry the field.

```ts
const R = Machine.model({
  holds: Schema.Array(Hold),
  lines: Schema.Array(Hold).pipe(Schema.withDecodingDefaultKey(Effect.succeed([]))),
});
// in `claim`, which the change is not about:
return { model: { holds: [...holds, hold], lines }, answer: hold, events: [["claimed", hold]] };
```

The promotion itself reads better on the rival, as one returned value:

```ts
return {
  model: { holds: [...rest, next], lines: lines.filter((one) => one !== next) },
  answer: slot,
  events: [
    ["freed", slot],
    ["promoted", next],
  ],
};
```

On candidate 2 it is four statements in a row (two `State.update`, two `emit`), and I trust the kernel that they land
together.

The other difference is the failure names. Candidate 2's `open.ts` holds a list of names that I had to extend (the
author's notes warned me). The rival's `open.ts` takes any tagged failure and needed no edit.

## Which was easier

Candidate 2, by a small margin, and I am fairly sure but not very: it passed on the first run and the rival took
three tries. Both extra tries on the rival have one cause: a new field of the saved model breaks old records by
default. The error message named the fix, so the cost was two short tries, a few minutes. With no such message it
would have been the hard part of the whole task. In lines and in reading time the two were close.

## The bias of the order

I did candidate 2 first. What I carried to the rival, which is not a merit of the rival:

- The design: one list of `{ room, hour, who }` for all slots, the position counted inside a slot, the promoted
  person removed from that slot's line only. On the rival I only typed it again.
- The reading of the brief, the spec, the client runner and the checks. For the rival I read nothing outside the
  author's folder.
- The test file, copied with one path changed.
- That the kernel keeps the reply of each message id, also across the change. I did not check it again.

One thing went the other way: candidate 2 opened the old record with no work, so I expected the same on the rival.
That made my first wrong assumption on the rival more likely, not less.

## What this cannot tell us

- One maintainer, one change, about three minutes of work on each version. The margin is small.
- The checks passed, but I tested nothing of my own: no kill in the middle of a cancel with a promotion, no two
  processes on one folder.
- I did not read either API's folder. I cannot say if candidate 2 would refuse an old record when an existing state
  changes its shape, or if the rival accepts a part of the model from a handler.
- The tries do not measure the authors: I found no mistake of either author.
