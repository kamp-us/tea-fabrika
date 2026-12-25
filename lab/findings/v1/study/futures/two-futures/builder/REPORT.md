# Two futures of a live notebook: the builder's report

## The answer

Yes, two people can try two changes to a working notebook side by side while a third keeps using the original, with
candidate 2 as it is. A preview is a copy of the saved folder with the proposed code running on it. But adoption is
not a merge. The preview's record is thrown away, and its messages are played again on the original. That works for
the pin (1 message, same id, same result). It breaks in three places, each shown below: the preview handed out an id
the original also handed out, a replay can be refused because the original moved on, and the spell checker got 1
real request from a preview that was later rejected. Nothing in candidate 2 stops that request or takes it back.

How sure: the counts are from one run of one saved input with scripted actors. They show what the mechanism does,
not that people want it.

## The source and its real mechanism

Source: the Git manual page for `git worktree`, version 2.43.0 (the Git on this machine). The manual page is not
installed on this box, so it was read from Git's own repository:
<https://github.com/git/git/blob/v2.43.0/Documentation/git-worktree.txt>.

What it really has:

- "A git repository can support multiple working trees, allowing you to check out more than one branch at a time."
- A linked worktree shares "everything except per-worktree files such as `HEAD`, `index`, etc." One object store
  and one set of `refs/`, many folders of files.
- `add` refuses a branch that is "already checked out by another worktree". So two futures are two branches, kept
  apart by name.
- Joining two futures is not part of worktrees at all. It is `git merge`, a three-way merge of text files from a
  shared base commit.

What it does not have: a worktree forks files. It does not fork a running program, its saved record of messages, or
the ids that record has handed out. It knows nothing of work a program did outside.

## The leap beyond it

Each of these steps goes beyond what worktrees do:

1. **Forking the saved record, not the source.** `fork` in `futures.ts` copies the program's folder (its
   `ledger.db`). A worktree would give each person a copy of the code and no copy of the data.
2. **Running the proposed code on the fork while the original runs.** Three live programs on three folders.
3. **Adoption by restart and replay.** The original's folder is reopened under proposal A's code, then the messages
   sent to preview A are sent to it again under their own ids. Git has no like step: it merges file content.
4. **Rejection by deleting a folder.** Like `git worktree remove`, but it also has to answer for outside work.

One step falls short of the dream. The fork is not live: the original is stopped, the folder is copied, and the
original is started again. Candidate 2 has no way to snapshot a running program's record.

## The four answers, with counts

From `replay.out.txt` (written by the test):

1. **Does the third person's edit survive adoption? Yes, 2 of 2.** After adoption and restart the notebook reads
   `2:call the plumber (pinned)`, `3:water the plants`. Note 3 from m3 is there and note 1 from m4 stays archived.
   This is so because adoption never copies the preview's folder over the original's.
2. **Is the pin there after adoption? No, 0 pins. It must be done again.** Right after the restart under A's code
   the notebook has no pinned note. Replaying 1 message, `pin { id: 2 }` under its own id `a1`, pins it. Sending
   `a1` a second time gives the same answer and still 1 pinned note. If the pin had named note 1, which was
   archived in the original meanwhile, the replay is refused with `Missing { id: 1 }` (run under the id
   `a1-if-note-1`, a step that is not in the input).
3. **How many requests did the recorder see? 1 from preview B, 0 from anything after, 1 in all.** So yes, a preview
   sent real work. And acceptance would repeat it: adopting B by replay (tried on a fourth fork, not in the input)
   takes the count to 2 for one note.
4. **Is anything of B left after the restart? In the notebook, 0 notes and 0 fields.** No `pay rent`, no spelling
   answer. Outside the notebook, 1 request at the spell checker that nobody can take back. On disk, B's folder is
   still there until someone deletes it; the demo does not.

## Where the dream broke

Smallest cases, all from this input or one step from it:

- **An id handed out in both futures.** Note 3 is `pay rent` in preview B and `water the plants` in the original.
  Had B been adopted by replay, `pay rent` becomes note 4. Any message in the preview that named note 3 would then
  point at the wrong note. Needs: ids that are unique across forks (a fork gets its own id range or prefix), or a
  replay that maps old ids to new. Candidate 2 has neither. `Sequence` counts from the saved record, so both
  futures count on from 2.
- **Edits to the same note that cannot be merged.** Preview pins note 1, the original archives note 1. There is no
  merge of saved state at all. The only joining is replay, and the handler refuses (`Missing`). That is a clean
  refusal, not a silent loss, but the person who made the pin has to be told. Needs: a way to say, per input,
  whether a replay on a moved-on record is still what was meant (a base position on each message, checked at
  replay). Candidate 2 has message ids, and a repeated id did not change the result here, but it has no base
  position.
- **Outside work done in a preview.** 1 request left, 2 if adopted. Needs: outside work declared apart from the
  step, so a host can open a program with outside work held back or pointed at a stand-in, and can give it the same
  request key on replay so the outside dedupes. In this demo B calls the checker from inside its handler with
  `Effect.sync`. Candidate 2 did not stop it. The lab's own outside-work study (`lab/findings/v1/w-outside`) was
  not read for this report, so candidate 2 may have a better door than the one used here.
- **No live fork.** The original was stopped for the copy. Needs: a snapshot of the record at a known position
  while the program runs.

## What it needs from Program v1

1. A fork: open a second process on a snapshot of a running program's record, at a named position.
2. A different program on that record: here it worked because the new fields are optional keys. A proposal that
   changes the shape of saved state needs a migration, which this demo did not try.
3. Fork-safe ids, or id mapping at replay.
4. Outside work as a declared part the host can hold, fake or key, in a preview and at replay.
5. A replay that reports each message as applied, already applied or refused, so the proposer sees what was lost.

## What it cannot tell us

- Scripted actors cannot show that people prefer this to a plain copy and a diff. The skeptic's copy gets answers
  1 and 4 for free.
- The programs are copies of `Notes` without undo, audit and search. Their folds were not forked or replayed.
- Whether the second `a1` was dropped as a known message or ran as a second step with the same result was not
  measured. A pin is the same when done twice, so this input cannot tell the two apart.
- The folder was copied while the program was stopped. A copy of a live folder was not tried.
- One input, one run, 6 moves. No timing, no cost, no failure in the middle of an adoption.
- Smalltalk-80's image and change sets were not studied. Only the worktree source was read.
