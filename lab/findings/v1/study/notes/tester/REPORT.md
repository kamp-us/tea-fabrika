# Tester report: Notes with a brief

**The answer first.** There are 12 checks of the starting behavior and 16 checks of the withheld change (4 of its
own, plus the 12 starting checks run again on the new version, each with a `reopen` where the spec asks for one).
Five planted faults, five caught, none missed. The checks come from `SPEC.md`, `../../port.ts` and the withheld
change alone. No implementation was read.

## Which check catches which fault

| Planted fault (`wrong.ts`)                             | Caught by                                                     |
| ------------------------------------------------------ | ------------------------------------------------------------- |
| `replaySavesAgain`: a replayed id saves a second note  | "replay: the same message id gives the first reply ..."       |
| `reopenLosesBrief`: `reopen` loses what Brief knows    | "reopen: notes, what Brief knows, the last answers ..."       |
| `lateConnectMisses`: late Brief misses earlier notes   | "connect late: Brief knows the notes saved before it"         |
| `searchAnnounces`: a search adds an announcement       | "search leaves no trace ..."                                  |
| `swapDropsReplies`: after the swap `m2` makes a note 3 | "change: the lost reply of m2 is given again, two notes, ..." |

`controls.test.ts` runs `startChecks` on `good.ts`, `changeChecks` on `good.ts` then `goodChanged.ts`, and for each
fault runs every check body and expects the named check to reject.

## Files

- `checks.ts`: `startChecks`, `changeChecks`, and the same checks as lists (`startList`, `changeList`) for controls.
- `good.ts`: the control, plain TypeScript, saved as `notebook.json` and `brief.json` in the folder.
- `goodChanged.ts`: the change. The notebook moves to `notebook2/notes.json` (with words) and `notebook2/log.json`.
  It reads `notebook.json` on first open. `brief.json` is not changed.
- `wrong.ts`: the five faults. Each is one flag on the good control.

## Details the spec leaves open, so not checked

- `data` on a failure (`Empty`, `NotConnected`, `NoNote`): only the `tag` is checked.
- Whether `holds` in `search` and `changed` cares about letter case, or matches inside a longer word. The checks
  use lower case words that match either way.
- `search` with an empty word, and `changed` or `about` with an empty path.
- A `save` whose payload has no `text`, or text of a wrong type.
- Whether text is trimmed when saved. Checks of the reply use text with no outer spaces.
- An input or a question with an unknown name.
- The same message id sent again with a different input or payload. The checks replay the same input and payload.
- A second `connect` under a new message id.
- Whether a failed input uses up a note id. The checks do ask that the next note after a failed `save` gets the
  next id in line, since ids "count up from 1" and a failed input changes nothing. This is a reading, noted here.
- Whether a replayed failed input must fail again: checked for `Empty` (same id, same reply), as the port says.
- What `close` does to the files, and any use after `close`.
- For the change: `words` on text with tabs or line ends (the change says split on spaces only), and whether
  `words` leaves no trace is checked only through announcements, notes and `about`.

## Decisions made alone

- The checks compare replies with `toEqual`, so an extra field in an `ok` value fails. The spec gives the shapes
  exactly, so this was kept.
- Announcements are compared whole and in order, with tags `saved` and `matched` only.

## What this cannot tell us

- The controls share one small code base, so they show the checks can fail, not that they catch every fault.
- No check runs two calls at once, kills the program in the middle of a write, or looks at the files on disk.
- "Brief imports none of the notebook's code" cannot be checked through the port.
- The time limit was 9 minutes from start to push. See the last lines of this file for what was run.
