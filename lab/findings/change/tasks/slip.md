**A slip for each archived note.** Each time a note is archived, people print a paper slip and file it by its number.

- The event `archived` also carries `receipt`, the number for the slip, a whole number: 1 for the first note archived
  after this change, then 2, 3 and so on.
- Receipt numbers are a count of their own: they have nothing to do with note ids, and saving a note uses none up.
- No two slips ever have the same number.
- Asking to archive a note that is not there says `missing`, as today, and uses no receipt number.
