---
"@kalfa/fabsh": patch
"@kalfa/os": patch
---

The prompt of a room under `/users/` shows the room's path, such as `/users/a/agents/scout>`, and no longer a random id. The line `Posting in` in the history shows the same path. When it is too long it is cut as before, and the short mark in the middle comes from the room's id together with the path. Every other room keeps its id. A program that saves a project's rooms cannot rename one under `/users/`.
