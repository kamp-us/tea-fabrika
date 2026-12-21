---
"@kalfa/codehost": minor
---

`ChangeRequests.close(id, note?)` is now `ChangeRequests.close(id)`, and `Write.close(id, note?)` is now `Write.close(id)`: a close posts nothing. Post a note with `ChangeRequests.noteClose(id, note)` (`Write.closeNote`), its own write. The combined call could close a pull again if someone reopened it between the two steps, and its one result hid which step failed. Over GitHub a close is a read of the pull, then an update only for a Draft or Open pull; the memory host's close writer no longer reads the clock.
