**Brief follows the notes by itself.** Today Brief learns of notes only from a full `find`.

- Soon after a note is saved, Brief counts it: a `changed` for a path that the note is about lists it in `matched`.
- Soon after a note is archived, Brief no longer counts it.
- If Notes has `undo` and `redo` here, the same is true when those bring a note back or take one away.
- This happens by itself, through connections from Notes to Brief in `wiring.ts`, with no `find`. It still holds after a
  restart, and when many notes are saved and archived quickly one after the other.
- A full `find` works as today. Notes that people saved before this change may stay unknown to Brief until the next
  full `find`.
