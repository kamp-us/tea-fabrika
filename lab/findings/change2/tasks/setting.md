**Recent searches, for the teams that want them.** `settings.ts` holds the settings of one team. `world.ts` starts the
programs with them: `open(folder, { recent: true })`. Nothing reads the setting `recent` yet.

- Notes gets a new input `recent`, with no fields. It says `recalled`, which carries `texts`.
- For a team with the setting `recent` on, `texts` are the texts of the last five searches, the newest first. A `find` with
  an empty text is not a search. The list is saved: it is still there after a restart.
- For a team with the setting off, `texts` is empty, and searches are not kept.
- A team may turn the setting on, off and on again, each time with a restart. Notes and its saved notes work all the time.
  When it is on again, the searches from the last time it was on are still in the list.
