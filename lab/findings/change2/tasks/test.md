**A test for Notes.** Write `programs/Notes.test.ts`. It is a plain script: `node programs/Notes.test.ts` ends with exit code
0 when Notes does what it should, and with an error and another exit code when it does not. Use `node:assert`.

It starts from a Notes that already holds three notes, the second one archived. It then checks three things:

1. **Ids.** A note that is saved after an undo of a save gets an id that no note ever had. The same holds after a restart.
2. **Search.** `find` does not care about upper and lower case.
3. **Archiving keeps the note.** An archived note is still in the saved state, with its text, and is marked as archived.
   `find` never shows it, so the test has to look at the saved state itself.

People will rely on this test: each of the three must fail if somebody breaks that part of Notes later. You may change
`programs/Notes.ts` if the test needs it, but not what the program does.
