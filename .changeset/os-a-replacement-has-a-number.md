---
"@kalfa/os": minor
---

A delivery that ends as `replaced` also says which patch set took the place of its commit: `change` and `patchSet`, beside `commit`. One push can take the place of several followed commits, and a commit that is put back is a new patch set, so the commit alone cannot tell two replacements apart.
