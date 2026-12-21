---
"@kalfa/codehost": minor
---

A close note is its own write: `Write.closeNote(id, note)`, the `CodeHost.CloseNoteWriter` service and `ChangeRequests.noteClose(id, note)` post a note on a change request and do nothing else, so a caller that closes, then notes, keeps the two outcomes apart. Over GitHub it is one issue comment post under the `close` action, with no read of the pull; a 404 is `NoSuchChangeRequest`. The memory host posts it on a held change request in any state. Its span, `codehost.closeNote`, keeps the repository and number, never the note. `ChangeRequests.close(id, note?)` is unchanged.
