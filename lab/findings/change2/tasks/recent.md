**Recent searches.** People want to see what they looked for lately.

- Notes gets a new input `recent`, with no fields. It says `recalled`, which carries `texts`: the texts of the last five
  searches, the newest first. A `find` with an empty text is not a search.
- The list is saved: it is still there after a restart.
- If Notes has `undo` here, it takes back changes to notes and never a search. After a save and then three searches, one
  `undo` takes back the save, and the list of searches stays as it is.
