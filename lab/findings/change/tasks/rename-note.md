**Change a note's text.** Notes gets a new input `rename`: `{ id, text }`.

- It gives the active note with that id the new text and says the event `renamed`, which carries at least the note's
  `id` and its new `text` (in the same form in which `saved` carries a note, if you like).
- When there is no active note with that id, it says `missing`, as `archive` does.
- From then on `find` finds the note by its new text and not by its old one. The note keeps its id and its place.
