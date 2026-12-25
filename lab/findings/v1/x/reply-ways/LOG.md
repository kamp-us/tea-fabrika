# LOG: reply-ways

## The guess, before any run (08:22 UTC)

Four kernel copies against the kernel as it is: `refuse` (at open), `saved` (raw), `named` (a declared failure), and a
fourth, `version` (a version number kept with each reply, and a migration, with the named failure as its floor).

1. `refuse` is the largest of the three (about 20 lines) and the worst to live with. A saved reply has no migration, so a
   changed type is a record that can never be opened again by that code. It makes an open read the whole record, where
   a snapshot skips it today: I guess over 200 ms more on 10,000 replies, and growing in a straight line.
2. `refuse` still leaks: an old copy that was taken over reads the reply that the newer copy wrote, and that is a
   `SchemaError` again, since no open looks at it.
3. `saved` is two lines and fails some of the kernel's own suite, because the first answer goes the same way as the
   second and a reply with a date in it, or a failure's class, is then plain JSON, with no change of version at all.
4. `named` is under 10 lines, costs nothing at open, and keeps 155 of 155. It does not mend a field taken out (cut) or
   a default (a value nobody computed).
5. `version` is about 25 lines, costs nothing at open, and is the only one that gives a right new-shaped reply.
6. I will choose `named`, and `version` only when an author asks for it.

Proved wrong by: a kernel test that fails on `named`; an open on `refuse` that costs under 50 ms at 10,000 replies; a
suite that stays green on `saved`; a mend that lets `refuse` open after a changed type.

## What happened

Six kernels, two more than planned: `saved-fit` and `look`. The kernel's suite ran on each and on the control. The
guesses are marked in [`REPORT.md`](./REPORT.md). The first draft of the scan listed each different misfit, which could
have been 10,000 lines in one message, so it names the first of each input and counts the rest.
