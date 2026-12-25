# The change, made on both versions by one stranger

## The answer

| Version     | Unchanged client across the change | Change checks | Starting checks | Brief     | Tries | Lines    |
| ----------- | ---------------------------------- | ------------- | --------------- | --------- | ----- | -------- |
| Candidate 2 | works, 8 swap points               | 16 of 16      | 12 of 12        | untouched | 2     | +49, -11 |
| Rival       | works, 8 swap points               | 16 of 16      | 12 of 12        | untouched | 1     | +56, -12 |

- Both versions touch 2 files: `notebook.ts` and `open.ts`. Neither touches a library or the API.
- "Untouched" for Brief means more than asked: neither folder holds a copy. Each `open.ts` imports the author's
  own `brief.ts`. A byte for byte copy one folder deeper cannot find its API import, and I may write nowhere else.
- The compiler is clean with both in it. Details: [`c2/NOTES.md`](./c2/NOTES.md), [`rival/NOTES.md`](./rival/NOTES.md).

## Side by side

Reading the notes in either layout, the smallest piece that shows the difference.

Candidate 2: two named states, read inside an effect.

```ts
const old = yield * State.make("notes", { schema: List, defaultValue: () => [] });
const byId = yield * State.make("byId", { schema: ById, defaultValue: () => null });
const load = Effect.gen(function* () {
  const kept = yield* State.get(byId);
  if (kept !== null) return kept;
  const out: Record<string, Kept> = {};
  for (const note of yield* State.get(old))
    out[String(note.id)] = { text: note.text, words: wordsOf(note.text) };
  return out;
});
```

Rival: one model with two optional keys, read by a plain function.

```ts
const m = model({
  notes: Schema.optionalKey(Schema.Array(Note)),
  byId: Schema.optionalKey(Schema.Record(Schema.String, Kept)),
});
const load = (saved: Saved) =>
  saved.byId ??
  Object.fromEntries(
    (saved.notes ?? []).map(({ id, text }) => [String(id), { text, words: wordsOf(text) }]),
  );
```

The new question at the host. Candidate 2 goes through the author's copied `query` helper and its cast, the
rival through the author's `out`:

```ts
const words = await query(now.notebook, "words", argument); // candidate 2
const words = await book.out(name, argument); // rival
return words === null ? { failed: { tag: "NoNote", data: {} } } : { ok: words };
```

## What was the same

- Neither API has a way to move a saved state to a new layout. On both I kept the old layout readable and fell
  back to it by hand. On both the old list stays in the saved record. Missing feature, both.
- Neither API lets a question fail with a declared error. On both the notebook answers `null` and the host makes
  `NoNote`. Missing feature, both. This is the one place the change leaked out of the notebook.
- On both, the replies to message ids and the announcements belong to the kernel, not to the notebook's state. So
  the lost reply, "exactly two `saved`" and "nothing twice" needed no code. This is the main reason the change
  was small on both.
- On both, Brief hears the notes through the notebook's public `notes` answer, so it never saw the layout.
- No author's mistake and no wrong check on either.

## Which was easier, and why

The rival was a little easier, and most of that is the order, not the API.

- What is the rival's own merit: the handlers and outputs are plain functions of the model, so the fallback is one
  expression with no effect code, and the host reads a new output with no new wiring beyond its name.
- What is candidate 2's own merit: a new state sits beside the old one under its own name, with its own default.
  I did not have to think about what an old record lacks. On the rival I had to make keys optional, and I did not
  test whether that was needed.
- What is candidate 2's own cost: my one failed try. The `Rpc` shape of a read takes an `error` field, so a
  failing read looks allowed, and only the compiler says it is not. The rival's `output` takes no error at all, so
  the same limit is plain to see. That is an awkward API on candidate 2 on top of the shared missing feature.

## The bias of the order

I did candidate 2 first. What I carried into the second:

- The whole design: keep the old layout readable, a `load` that falls back, write the new layout at the first
  save. I wrote the rival's notebook by the same plan in a few minutes.
- That a question cannot fail, so `null` and a host line. On the rival I never tried a failing output, so I do
  not know from a run whether I would have made the same mistake there.
- That Brief cannot be copied one folder deeper. Half of my failed try on candidate 2 was that import path, which
  has nothing to do with either API.
- The test file, the `wordsOf` helper, and the knowledge of what the checks ask.

So "1 try against 2" is not a merit of the rival. Without the order, I would expect one failed try on either.

## What this cannot tell

- One maintainer, one change, two small programs, about 200 lines each. The line counts differ by 8 and mean little.
- How either API does on a change that must rewrite old data in place, or drop it. I did neither.
- How the second version would have gone first. Only a second maintainer in the other order can say.
- Crashes in the middle of the first save after the swap were not tested on either.
