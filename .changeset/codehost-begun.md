---
"@kalfa/codehost": minor
---

`Queue.begun(change, commit)` of the local host says whether a merge of that very commit has begun that landed or can still land. An entry that only waits has not begun.

`Queue.merge` looks at the change request once more after it saved its merge and before it moves the target branch. A push that is there by then stops the merge, and the entry waits again, or is out if that was asked meanwhile.
