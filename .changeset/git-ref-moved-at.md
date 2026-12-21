---
"@kalfa/git": minor
---

`RefMoved` holds `at`, where the ref was when the move was refused, none when it was gone. Both adapters fill it. Code that makes a `RefMoved` must now give `at`.
