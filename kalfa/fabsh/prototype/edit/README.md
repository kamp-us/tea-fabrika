# Can I trust this proposal after the file changes?

Open [review.html](./review.html) locally. The dark pane is a private proposal in fabsh. The controls outside it run
sample events. Pick a case to reset it, use the blue button for each step or try the keys yourself. Reloading the page
clears the simulation. This is a throwaway [editing study](https://github.com/kamp-us/tea-fabrika/issues/3780).

## One number can hide a change of authority

Ada has imported `land` in one prompt. Scout offers to keep the import in her profile and change her personal
workflow from two automatic review fixes to four. Noor's running job keeps its own copy.

1. In **Clean merge**, choose **Edit** and press Enter. Change the four to three. Enter keeps the correction on this
   laptop. Escape returns to review.
2. Under **Try another event**, remove the approval question from a second prompt. Choose **Review again**.
3. The difference against the current file shows only the number. Look above it. Approval now goes straight to
   Delivery. The first offer asked before queueing. Decide again with both effects visible.
4. Accept to update the two files together. Nothing starts. No agent is called to carry over a correction.

Try **Same line** and choose the current wording. Only the profile needs a write. Try **New file**. The old file
has been removed. A matching path and matching bytes cannot give its successor the old approval. This trial starts
the new edit on the replacement without copying back any removed text.

## What to try next

- **First files** starts with neither file. Inspect both complete files. Enter a correction and check the other
  prompt before and after accepting.
- **Broken line** keeps an entered `max` with no number, then loses the next unsubmitted keystrokes. Reopen from
  **My requests**. Only fixing the error enables acceptance. An ordinary file save can still hold broken text.
- **Tab & arrows** starts on line 23. Press Down to reach 24. Change the fallback to `then -> stopped!`. Try
  receiving a question while a line is selected. Tab visits each change once, Shift+Tab goes back. Restoring the
  old fallback removes that stop. Enter on **Restore** cancels a proposed deletion in the draft.
- **Lost reply** changes the script again after a successful save. Check **My requests** twice on the same laptop.
  The original save still succeeded. Only the profile is current.
- **Access** withdraws access before acceptance. Restoring it leaves the old proposal closed.

## Repeat the experiments

From the root of this checkout with Node 26 and Git, run each command separately.

```sh
node kalfa/fabsh/prototype/edit/merge.mjs
node kalfa/fabsh/prototype/edit/pair.mjs
node kalfa/fabsh/prototype/edit/adapter.mjs
```

- [The merge](./merge.mjs) calls Git on three copies of the [language example](../../../../.kalfa/guidelines/programs/fabsh.md#the-land-script).
  Ada's [personal variant](https://github.com/kamp-us/tea-fabrika/issues/3636#issuecomment-7882382952) adds a release input
  and a question. All four scripts parse. The merged script has three fixes and sends approval directly.
- [The two-file save](./pair.mjs) opens one SQLite database from four successive processes. Two prompts see one
  proposal. Stale edits and acceptances fail. An exception after the first file write rolls back both. The next process
  saves both files but returns no reply. A later change leaves the original result intact. Lookup and exact retry
  both write zero rows. Final draft row count is zero.
- [The later editor](./adapter.mjs) uses real disk replacement and a different SQLite example. An open file descriptor
  kept reading the old bytes. Reading the path found the new draft. A pending request, a newer local correction and an
  identical replacement on the owning computer were three different things. See [the editor comparison](../../../../.kalfa/research/editing-a-proposal.md).

## Limits

The page embeds [the shared JavaScript reader](https://github.com/kamp-us/tea-fabrika/blob/9227e84e7dcec2d418bc2b97e4f1fb5510a85ad7/kalfa/fabsh/prototype/parser/reader.mjs).
It checks the syntax of both files. Only the example's review count, fallback and profile choices have a working
effect summary. It models access and recovery in memory. The separate SQLite trials use sample checks and identities.
They cover sequential competing snapshots, a rollback and a lost reply. No real agent, production kernel, permission
service, abrupt power loss, Mac editor, mount, screen reader or three-computer rehearsal was tested.
