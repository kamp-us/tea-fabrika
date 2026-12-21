---
"@kalfa/github": patch
---

An interrupted call, page, list read or webhook check ends its span interrupted, with no fiber id and no annotation. Before,
it ended as a plain failure, or a list read as a success. The caller's outcome is unchanged.
