---
"@kalfa/codehost": patch
---

A commit write and a comment write now hand their adapter a frozen ask, as the other writes already did. Frozen are the commit and the branch it names, and the comment, its target and the target's id. A commit's `changes` map and its file bytes are not frozen yet: an adapter can still set an entry on the map, and a caller can still change its own bytes after the write is made. A follow-up ticket covers that.
