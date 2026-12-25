# Which Undo should restore a saved draft?

**25 December 2026 · Isolated research · [Try the two notebooks](./notebooks.html) · [Reproduce the runs](./README.md) · [Program API sketch](./CALLER.md)**

**One Save can belong to Notes and still have to restore the scratchpad.** Keep one record for that edit.
Let Notes initiate its reversal only when that edit is the latest one on both sides. Leave a newer draft alone.
This is a tested library policy for one editor. The program API is still open.

The most useful failure was a successful Undo. We omitted one registration, saved `milk`, then undid the save.
The note disappeared and the draft stayed empty. Undo returned `ok`. With the draft registered it returned the
same `ok` and restored `milk`. Both runs kept 8 as the next ID. The only intervention was whether Undo knew
about the draft. [Runnable pair](./observed/omission.mjs) · [Output](./evidence/probes.txt)

## The smallest caller difference

[Both functions](./writers/Notes.mts#L93-L102) read the same draft. Only Save clears it.

```ts
const copyFromScratchpad = Effect.fnUntraced(function* () {
  return yield* save({ text: yield* text })
})

const saveFromScratchpad = Effect.fnUntraced(function* () {
  const note = yield* copyFromScratchpad()
  yield* clear()
  return note
})
```

[The exported operations](./writers/Notes.mts#L109-L124) choose which edit the person can undo.

```ts
copyFromScratchpad: edits.record(copyFromScratchpad),
saveFromScratchpad: edits.with(draft).record(saveFromScratchpad),
type: draft.record(type),
clear: draft.record(clear),
```

Calling the local functions together records one edit. The tests use a new pinned note with ID 7.
An uncaught failure before commit leaves 7 available. Undo after a successful Save removes the note and pin,
returns its text to the draft and leaves 8 as the next ID. Redo brings back the original note with ID 7.
A **new** note must never reuse an ID. Another program might already know it.

## Two equal screens with different answers

Start with an empty notebook. Type `milk`, Save, type `bread`. Split the run into two copies.
A undoes the typing. B clears the draft. Pass only the JSON to another Node process.
Both reopen with note 7 pinned and the scratchpad empty.

| Action | A, typing undone | B, draft cleared |
| --- | --- | --- |
| Undo in Notes | Removes 7, restores `milk` | Refuses, changes neither side |
| Why | Save is on top of both histories | Clear and typing are both still applied |
| How to reach the same result in B | Already there | Undo Clear, undo typing, undo Save in Notes |

The two drafts compare equal. That cannot decide whether overwriting one would be safe. A count of every write
would reject both. [The history check](./writers/Undo.mts#L127-L156) looks at later edits on the affected targets.
A scratchpad Undo at the shared boundary directs the caller to Notes. It cannot silently delete a saved note.
This last rule is a UX choice. The need to account for both halves of the edit survives a different choice of button.

The [VS Code multi-file check](https://github.com/microsoft/vscode/blob/f5b2b95fc58245ca7c5f0b3f99eca15ae33e18fe/src/vs/platform/undoRedo/common/undoRedoService.ts#L853-L869)
asks whether the same edit is next on every affected stack. These examples keep one serializable record per edit
and look up the latest entry for each target. [Redo](./writers/Undo.mts#L55-L66) drops later changes that rely
on an abandoned shared redo. Independent redos remain available.

## Results and corrections

| Claim | Evidence and verdict |
| --- | --- |
| A library can restore two private histories using Effect alone. | **Holds here.** [Two collections](./probes/private-history.mts) both display an empty array. In a second process Undo recovers `tea` and `coffee` independently. Redo reproduces the input. A failure escaping the transaction rolls back. |
| One flag per stored value suffices to say what Undo may restore. | **Breaks on a single record.** [The lens](./probes/fields.mts) restores notes and pins while preserving the current next ID. Undoing the whole record would reuse 7. Excluding the record would leave the note in place. This result depends on the chosen representation. |
| Looking at every target is harmless. | **Breaks under a forced interleaving.** [Three controlled runs](./probes/retries.mts) pause typing, write the notebook, resume typing. Draft alone took 1 attempt. Reading the notebook too took 2, with a conflict. Looking up its write flag in the transaction took 1. The final draft was `b` in all three. These are attempt counts, not timings or an estimate of conflict frequency. |
| Recording the same operation always restores the draft. | **Breaks.** [Observation alone](./observed/Notes.mts) relies on registering every relevant target. The omitted registration loses the draft. |
| A missing writer can fail where the public operation is returned. | **Holds in two controlled edits.** [Remove the writer](./probes/Omitted.patch) from Save or [insert a clear](./probes/Surprise.patch) into Copy. Both produced TS2322 on the affected export with `Scratchpad` still required. [Diagnostics](./evidence/types.txt). |
| Changing how targets are selected changes the two examples above. | **No difference observed.** Both implementations read each other's starting snapshots. Each produced [the same 36 transitions](./evidence/states.json) from 9 reachable snapshots × 4 commands. 14 applied, 5 blocked, 4 referred to the other owner and 13 found nothing. Every applied move had an exact inverse after reopening. Every other move preserved the snapshot. |
| A read makes Copy responsible for undoing later typing. | **Breaks.** [Copy, clear, then type](./writers/check.mts#L127-L151) leaves `bread` in place when Undo removes the note. Redo restores the original `milk` and 7, even though the draft contains different text. This extra case is outside the 36. |

The transition table covers **only** Undo and Redo reachable from A and B. Both programs use closely related
history code. Matching outputs check for a regression. They do not provide an independent proof.
The [other checks](./evidence/tests.txt) cover failure after recording, archive and pin restoration, new edits after Undo,
a visibly stale value and an unreadable history entry. Only the A/B boundary and the private pair use separate
processes. Other reopens construct new handles in the same process.

## What changed our recommendation

The [first version](./observed/Undo.mts) sees every registered target. The [second](./writers/Undo.mts)
provides the selected Effect services and compares only their reversible views. It keeps the references private
during construction. Typing alone leaves the notebook out of its Effect transaction. Both versions still write
one shared history and copy entire before and after values. Costs grow with data and retained edits.

The compiler help comes from [two explicit writer services and a check on the returned operations](./writers/Notes.mts#L30-L39).
TypeScript carries a service requirement through an ordinary function call. A reference captured directly or
a service supplied inside a helper can bypass that discipline. The check says nothing about a forgotten field
inside a view. A writer outside the history that changes a value and changes it back can also escape a value check.
A failure caught inside the outer transaction is a different case. Nested transactions have no independent savepoint.

**Recommendation, provisional.** Keep Undo policy in a library. Let a library choose the part of its value that
can be restored. The [joined candidate](https://github.com/kamp-us/tea-fabrika/blob/08c7efff979687744a771934f53e04de768ecc43/lab/candidates/joined/lib/Undo.ts#L60-L82)
uses `Step.after` and a `reversible` flag. It can see changes a caller forgot to list, and handles late answers
our example never exercised. Our one-record example challenges the granularity of that flag. It does not rule
out general change tracking or prove that every author should declare writer services.

[Independent comparison requested](https://github.com/kamp-us/tea-fabrika/issues/4078#issuecomment-8052305199).
Try two live notebooks with identical field names. Deliberately pass one writer to the other. Reopen in reverse
order. Record the first place the mistake becomes visible. Preserve a smaller caller if it survives both controls.
No result for this comparison is included here.

## Where this stops

[Effect transactions, tea and Undo](./CALLER.md#three-kinds-of-history) each answer a different question.
These programs explicitly serialize snapshots. They do not establish atomic disk commit, restart after a crash,
multi-writer ownership, schema migration, event delivery, installed fabsh behavior or usability for other authors.
There is no product change or API decision in this record.
