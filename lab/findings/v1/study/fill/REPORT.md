# The rival's trap: a property of one model, or a few lines?

**A few lines, and they are not free. Eleven lines in a copy of the rival fill a key that an old record lacks from
`init`. With them the second maintainer's failed first attempt, taken unchanged from its commit, passes every
check: 10 change checks, 13 start checks, and the unchanged client across a switch at every move. On the rival as
it is, the same file does not open an old record. But the fill is wrong in silence for a key whose right value
depends on the old data, where the rival as it is stops and makes the author think.** 29 tests, green on the first
run. From `lab/`: `npx vitest run findings/v1/study/fill/`.

In the matched study four maintainers assumed that a new key of the rival's one model, with a value in `init`,
opens a record saved before it. It does not: `init` fills a new record alone. Three caught it before a run. One did
not and got 16 of 33 ([`../reservations/replay/NOTE.md`](../reservations/replay/NOTE.md)).

## The mend

[`Machine.ts`](./Machine.ts), a copy of the rival. Each key of the author's that `init` names gets `init`'s value
as its default when an old record is read:

```ts
const start = spec.init() as Record<string, unknown>;
const fromInit = Object.fromEntries(
  Object.entries(spec.model as unknown as Record<string, Schema.Top>).map(([key, schema]) => [
    key,
    key in start
      ? schema.pipe(Schema.withDecodingDefaultKey(Effect.sync(() => (spec.init() as never)[key])))
      : schema,
  ]),
);
```

## The numbers

| Case                                                         | The rival as it is               | With the fill                          |
| ------------------------------------------------------------ | -------------------------------- | -------------------------------------- |
| The first attempt on a new record (control)                  | works                            | works                                  |
| The first attempt on a record saved before the change        | refused at open, names the key   | opens                                  |
| Change checks, start checks, the client across every switch  | 16 of 33 in the maintainer's run | all pass: 10, 13, and 41 rounds        |
| A later version that renames a key and says nothing more     | refused at open                  | refused at open, by the old key        |
| A new key whose right value depends on the old data (`next`) | refused at open                  | **opens, and says 1 where 3 is right** |

## Against my guess

Under 8 lines: wrong, it is 11 with its comment. The first attempt passes unchanged: right. The control fails at
open: right. A fill that hides a real fault: I named the renamed key, and that one is safe, since the old key is
still in the record and the kernel refuses a key the code does not know. The fault it does hide is the other one,
the key that must be worked out from old data. I found it from the lean probe
([`../../x/lean/`](../../x/lean/REPORT.md)), where that key is the next number of a hold.

## What it means for the two APIs

Candidate 2 has this fill today: a state that an old record does not have starts from its default. So candidate 2
has the same silent case. A second state for the next number started at 0 in an old folder, and that cost
candidate 2 a try in `split-res`. The rival as it is has the loud stop and no fill. Neither has both. The honest
form would be a fill that the author asks for by name, or a stop whose message offers both cures: a default, and a
migration when the value depends on what is saved.

## What this cannot tell us

One program and one trap. The fill is in a copy of the rival. Whether a loud stop or a quiet default is better for
authors is not shown by 29 tests: the study has three maintainers who caught the stop before a run, one who lost
two tries to it, and one candidate 2 author who lost a try to the quiet default.
