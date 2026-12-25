# The Notes client: report

**The answer first.** The script has 38 moves. It uses every input, question, announcement and declared failure of
`../SPEC.md`. It passes on my own small implementation, also when the program is closed and opened again on the same
folder before any move. Three broken copies each fail at the move named below.

## What the script covers

- Inputs: `save` (4 notes, 2 before `connect`, 2 after), `connect` (late, after 2 notes), `changed` (6, one before
  `connect`).
- Questions: `search` (4, between other moves), `notes` (3), `about` (6, with `null`, a full answer and an empty one).
- Announcements: `events` asked 4 times: `saved` and `matched`, in order of happening.
- Declared failures: `Empty` for only spaces and for empty text, `NotConnected`.
- 3 `reopen`s (moves 8, 20, 31) and 6 `resend`s (moves 7, 10, 21, 22, 29, 33). Five resends come after a `reopen`.
  They resend a worked `save`, a failed `save`, a failed `changed`, a worked `changed` and `connect`.
- A search leaves no trace: every `events` list after a search holds no sign of it.
- A resend of an older `changed` (move 22) must not move the last answer back (move 23).

## The three broken copies

| Fault                                        | Fails at move |
| -------------------------------------------- | ------------- |
| a resend runs the input again                | 7             |
| a search adds an announcement                | 4             |
| a late `connect` forgets the notes before it | 11            |

## Details the spec leaves open, and what the script does

1. **The fields of a failure.** The spec names `Empty` and `NotConnected` and gives them no fields. The script
   compares only the name (`only: "tag"`).
2. **Does a failed `save` use up an id?** Not said. No note is saved after the two failed saves, so it is not pinned.
3. **What "holds" means.** Not said if case counts or if a word must be whole. Every search and path in the script
   matches in the same case and would match either way.
4. **Spaces around a text.** Not said if the saved text is trimmed. No text in the script starts or ends with a space.
5. **`about` before `connect`.** The spec gives `about` no failure, so the script expects `null` (move 6). A program
   that refuses here would differ.
6. **A second `connect` under a new id.** Not said. The script connects once.
7. **A resend with a different payload, an unknown input, an unknown question.** Not said. Not used.
8. **Extra fields.** The script reads `{ id, text }`, `{ heard }`, `{ path, notes }` and `{ id }` as the whole value.
   A reply with one more field fails. This is the strictest choice I made; the spec's tables read as whole shapes.
9. **A resend's reply** is compared with the first reply that really came, whole, fields of a failure too.

## Where a second implementation could force the client to change

- **A failure's fields or name.** `NotConnected` or `Empty` under another name fails moves 5, 27 or 28. Fields are free.
- **Extra fields** on a note, an answer or an announcement (a time, a version, who announced it) fail the first
  move that reads one. This is the most likely break after a change.
- **Order of announcements** when the notebook and Brief are two programs with two records: `saved(3)` must come
  before the `matched` that follows it (move 19). An implementation that lists one program's announcements first fails.
- **New announcements.** `connect` announces nothing in the spec. A `connected` announcement fails move 19.
- **`about` for a path never asked** must be `null`, not a failure and not `{ path, notes: [] }`.
- **`heard`** counts all notes Brief knows after connecting (2 at move 11, also on the resend at move 21, though
  3 notes exist by then).

## What this cannot tell us

It was run only on my own implementation, so an error I made in reading the spec is in both. `tsc` and the format
check were clean when this was pushed. It does not test two callers at once,
a crash in the middle of a `send`, or very many notes.
