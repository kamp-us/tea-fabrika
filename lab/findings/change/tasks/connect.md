**Brief hears about archived notes.** Today Brief learns of notes only from a full `find`.

- When a note is archived in Notes, Brief says a new event `closed`, which carries the note's `id`.
- From then on Brief no longer counts that note: a later `changed` does not list it in `matched`, and says `unmatched`
  when no other note is about the path.
- This happens by itself, through a new connection from Notes to Brief in `wiring.ts`, with no new `find`.
