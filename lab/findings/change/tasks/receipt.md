**A receipt for each archived note.** Each time a note is archived it gets a receipt number.

- The event `archived` also carries `receipt`, a whole number: 1 for the first note archived after this change, then
  2, 3 and so on.
- Receipt numbers are a count of their own: they have nothing to do with note ids, and saving a note uses none up.
- A receipt number is never used twice: not after a restart, and not after an undo of the archiving.
- Asking to archive a note that is not there says `missing`, as today, and uses no receipt number.
