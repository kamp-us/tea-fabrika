# split-notes: log

## The guess, written before any run

Three changes a real owner of Notes would ask for:

1. **Edit a note** (expected to favor candidate 2). Input `edit {id, text}` changes a note's text, announces
   `edited {id}`, fails `NoNote`. Brief must match on the new text, and `edited` must sit in order with `matched`.
2. **A question that can be refused** (expected to favor the rival). `note {id}` gives the note or the declared
   failure `NoNote`. On candidate 2 a read may not fail, so the host must turn `null` into the failure by hand.
3. **Pin a note** (unsure). `pin {id}` adds a flag to each note, and `notes` lists pinned ones first. Both sides
   must read a record saved in the old layout. Candidate 2 has a migration, the rival has one model.

I build change 1. I expect the rival to lose, so I do the rival first.

What I expect:

- Rival: about 40 changed lines and 2 or more tries. Three things break at once. The host names Brief's `hear`
  message by the count of notes, and an edit keeps the count. Brief's `merged` only adds notes it does not know.
  The host rebuilds `saved` from the model's notes, so there is no place for `edited`. The model needs a new field,
  and an old record must still open.
- Candidate 2: about 20 changed lines and 1 try. The notebook gets one input and one event. The host already hands
  Brief the whole list under the message id. Only the order of announcements needs work: `heard` is a count of
  notes, and an edit does not move it.

What would prove me wrong: the two sides within 10 lines of each other and the same number of tries, or candidate
2 needing a change to a saved layout that the rival does not need.

## What happened

- Rival first: `edit` in the notebook, `hear` replaces the list and carries `seen`, the host names `hear` by the
  count of announcements and orders by it. Green on the first run, 25 checks.
- Candidate 2: the same idea. First run: 4 red. The host had `exit("save", ...)` written out, so `edit` saved a
  new note. One line. Second run green.
- Decided without asking: failure data is left as each first build had it, the checks compare tags only.
- Decided: lines that only move an import path are not counted.
- `naive.test.ts` shows what breaks when only the notebook changes: 3 expected fails, 1 pass.
- The guess was wrong. See `REPORT.md`.
