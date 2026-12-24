**Done notes.** Today a note is either active or archived. From now on a note has a `state`: `"active"`, `"done"` or
`"archived"`. It takes the place of `archived: true` or `false`, or of whatever this model keeps for that.

- A new note is `"active"`. In `found`, each note shows its `state`.
- A new input `finish`: `{ id }` turns an active note into a done one and says `finished`, which carries at least the
  note's `id`. When there is no active note with that id, it says `missing`.
- `find` lists the active and the done notes, in the order in which they were saved, and never the archived ones.
- `archive` works for active and for done notes, and says `archived` or `missing` as today.
- Of the notes that people already have, the archived ones are `"archived"` and all others are `"active"`.
- Brief still hears every `found`, and lists active and done notes in `matched`.
