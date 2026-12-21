---
"@kalfa/codehost": patch
---

A commit write and a comment write now hand their adapter a frozen ask, as every other write already did: the commit, its branch, the comment, its target and the target's id. An adapter can no longer change what a write asks after it was made.
