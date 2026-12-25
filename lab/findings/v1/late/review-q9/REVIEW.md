# Review of question 9: a held Undo over an upgrade

Expected before reading: at least one probe's expected value was copied from what the code did, and the director's
row claims more than the three probes show.

## Answer

The row stands in its main claim, but change two things: "it fails safe" and "nothing is undone" are not proven by
any assertion, and the control cell should say the control used none of the lab's code.

## Each probe

**Example (`q9-example/undo.test.ts`): weak.** The input asks the question: a button held, the program killed, the
upgrade opened, the button sent (lines 21 to 36). The expected result is the wanted one, `undone`, so it was not
copied from the code. But the upgrade case is `it.fails` (line 50). That passes on any failure at all, a thrown
`start` included. Nothing asserts `changed`, and nothing asserts the active notes are `[2]`. The row's "`changed`,
and nothing is undone" for a changed layout rests on the table in `NOTE.md`, read off a `console.log` (line 52), and
on `w-replace/`. The baseline (lines 41 to 48) is sound.

**Control (`q9-control/control.test.ts`): sound, but small.** A JSON undo log written by version 1 and undone by
version 2 (lines 51 to 62). It follows from the test's own code, and the note says it imports no lab code. Version 2
keeps the same log shape (line 26), so it is the easy case only. The row's "holds" is right if read as "the plain
way works", not as a word about the lab's Undo.

**Counter (`q9-counter/rename.test.ts`): the finding is sound, "fails safe" is weak.** The rename is truly the only
change: same schema, `renamedFrom: ["notes"]` (lines 21 to 25). The same-name case (line 88) is a good pair for it.
Three weak points:

1. All three expected values are inline snapshots written on the first run, as the note says. They are what the code
   did. That is fair for a counter hunt, but they pin behavior, not a spec.
2. "Fails safe" reads `active: "[]"` (line 99). With one note, archived, an empty list also fits a rename that lost
   the data. The test cannot tell "the note stays archived" from "the notes are gone". A second, unarchived note
   would settle it, as the example has.
3. The cause is not found, and the note says so. `Scoped.ts` gives `changed` for two different things: another edit
   is next, or the log is empty (line 331), and it lets the whole log go when a state's mark differs (lines 36 to 38,
   268). If the rename empties the log, every earlier Undo is lost, not just this button. The test never reads
   `nextUndo` after the upgrade, so it cannot say. That would be a larger loss than the row's "fails safe".

## Does the row say more than the probes show

Yes, in two places. "Nothing is undone" and "it fails safe" are not asserted in a way that rules out data loss or a
dropped log. "Same state name and layout: `undone`" rests on one case with one note and with `audit` and `search`
retired in the new code (lines 27, 28), which the row does not say.

## What I ran

Not run. Seven minutes were not enough for the install and the four setup scripts. All of the above is from reading.

## What this review cannot show

It cannot show whether the tests pass today, why the rename gives `changed`, or whether the notes and the older
Undo steps survive the rename.
