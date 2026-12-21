---
"@kalfa/codehost": minor
---

An adapter's `AccessGrant.Answer` now lists each repository as `{ path, id }`, the path with the host's own number, and has no `repositoryId` beside the list. A grant's `given` is now an `AccessGrant.Fresh`: a `Given` whose `repositoryId` is required. `Given` keeps the id optional, so a record made before the id was kept still reads. A refusal's `answered.repositories` keeps each listed path with its id. The memory host numbers repositories from 1 in install order.
