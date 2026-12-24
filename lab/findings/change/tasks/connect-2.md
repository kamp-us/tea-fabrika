**Brief hears about archived notes.** Today Brief learns of notes only from a full `find`.

- When a note is archived in Notes, the program Brief says a new event `closed`, which carries the note's `id`.
  It is an event of Brief, like `matched`. Notes already says `archived`, and that is how Brief can know.
- From then on Brief no longer counts that note: a later `changed` does not list it in `matched`, and says `unmatched`
  when no other note is about the path.
- This happens by itself, through a new connection from Notes to Brief in `wiring.ts`, with no new `find`.
