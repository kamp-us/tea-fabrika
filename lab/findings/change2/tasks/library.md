**A small library that counts.** Write `lib/Tally.ts`, a library that any program can use to count how often something
happens.

- Whoever uses it gives it a name, so that one program can have several tallies. What it saves is its own business: the
  program that uses it does not declare that state, and does not write to it directly.
- A count only goes up. It survives a restart, and an undo does not turn it back.
- Use it twice in Notes: how many searches were made (each `find` that arrives, also one with an empty text), and how many
  notes were archived. A `missing` counts for nothing.
- Notes gets a new input `counts`, with no fields. It says `counted`, which carries `searches` and `archives`.
- If Notes has `undo` here, it goes on taking back changes to notes: after a save and then a `find`, one `undo` takes back
  the save.
