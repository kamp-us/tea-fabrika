---
"@kalfa/os": minor
---

A built `kalfa` carries each Markdown file of a pack in `Pack.documents`, with its path and its exact bytes. The new field is required, so code that makes a `Pack` itself adds `documents: []`. A script of a pack is now carried byte for byte too: before, a byte order mark at its start was lost.
