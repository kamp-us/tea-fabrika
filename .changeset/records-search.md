---
"@kalfa/records": minor
---

`kalfa records search <wording>...` finds the records whose path or text holds a wording, by kind, then the deleted records whose path holds one, read from git. A person's private kinds for a repo (`records.repos` in their own file) are searched too. `kalfa records list <kind>` prints a kind's record lines without its prompt. New settings: `records.repos`, `search.deleted`, `search.left-out` and `search.lines`. New entries: `@kalfa/records/Search` and `@kalfa/records/History`. A kind may no longer be named `list` or `search`.
