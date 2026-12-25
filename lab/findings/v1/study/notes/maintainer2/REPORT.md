# The second maintainer's report: one change, two versions

## The answer

| Version     | Unchanged client across the swap | Change checks | Starting checks | Brief     | Tries |
| ----------- | -------------------------------- | ------------- | --------------- | --------- | ----- |
| rival       | works, at every swap point       | 16 of 16      | 12 of 12        | untouched | 1     |
| candidate 2 | works, at every swap point       | 16 of 16      | 12 of 12        | untouched | 1     |

Both passed on the first run. No check was found wrong. In both, the change left the notebook for one reason: a
question cannot fail in either API, so `words` gives `null` and `open.ts` turns it into `failed NoNote`.

Brief is untouched in the strongest sense: there is no copy. Each new `open.ts` imports the author's own `brief.ts`.
A byte for byte copy one folder deeper cannot compile, because the file imports the API by a relative path. This
departs from "a full changed copy" in the brief. I chose it over a copy with one changed import line.

Lines, blank lines not counted: rival 58 added and 12 removed, candidate 2 59 added and 12 removed. Two files each.
Details are in [`rival/NOTES.md`](./rival/NOTES.md) and [`c2/NOTES.md`](./c2/NOTES.md).

## Side by side

The difference is in how the old and the new layout share the saved record.

The rival: one model for the whole program, and a handler gives the keys that change. The old list and the new
record live under two keys, both optional, and the old key stays in the schema for good.

```ts
const m = model({
  notes: Schema.optionalKey(Schema.Array(Note)),
  byId: Schema.optionalKey(Schema.Record(Schema.String, Kept)),
});
// in `save`:
return { model: { notes: [], byId: { ...all, [String(note.id)]: kept } }, answer: note, events: [...] };
```

Candidate 2: one named state with one schema. The same key holds either layout, and one `set` writes the whole value,
so the old list is gone after the first save.

```ts
const Saved = Schema.Union([ById, List]);
const notes = yield * State.make("notes", { schema: Saved, defaultValue: () => ({}) });
// in `save`:
yield * State.set(notes, { ...all, [String(note.id)]: kept });
```

Other differences, smaller:

- The new question. Rival: one entry in `outputs`, a pure function of the model. Candidate 2: an `Rpc.make` entry in
  `reads` and a function in the layer, two places.
- The rival's union of layouts needs no type claims. Candidate 2's needs `Array.isArray` and two `as`.
- The lost reply of `m2`, the announcements and Brief's knowledge needed no work in either. The kernel's record of
  message ids did it, and both authors had kept Brief away from the notebook's layout.

## Which was easier

Close to a tie. Both were one try, about 60 lines, the same two files.

- Candidate 2 left the cleaner record: one key, no leftover. I am fairly sure this is a merit of a named state with
  its own schema.
- The rival was a little easier to write: the handler and the outputs are plain functions of plain data, with no
  type claims. I am fairly sure of this too.
- Candidate 2 misled me once: a read is declared like an input, which may have an error, but a read may not. The
  rival says in its header that an output is a pure read.

If I must pick: the rival was easier to change by a small margin, and candidate 2 gave the better result on disk.
I am not sure the margin is real.

## The bias of the order

I did the rival first. It taught me these things, and the second version got them for free:

- The plan itself: read both layouts through one function, move on the first save, `null` for a missing note, the
  failure made in `open.ts`.
- That Brief cannot be copied byte for byte into a deeper folder. This was my first wrong assumption on the rival.
- How to call the client and the checks. The second test file is the first with one path changed.
- The spec, the port and what the checks ask.

So the second version took less reading. On the rival I read 250 lines of its API. On candidate 2 I read 96 lines of
its API and 36 of the kit. That gap is the order, not a merit of candidate 2.

## What this cannot tell

- One maintainer, one run each, a program of about 200 lines, a change that both designs took well. A harder
  change, such as one that reaches Brief, may split them.
- Whether either API has a migration helper. I did not look far in either.
- Whether a record of the new version opens with the old one. Not tested.
- The checks do not look at the layout on disk. That the notes are kept by id is shown by the code only.
