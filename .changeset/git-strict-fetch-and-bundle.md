---
"@kalfa/git": minor
---

`fetch` takes `strict: true`: git then checks each object the fetch brings before any is added, and an object it refuses, such as a tree with a `.git` entry, fails `FetchFailed` and adds nothing. So does an object that git needs more than 256 MiB of memory at once for. A fetch without it asks for neither. The new entry point `@kalfa/git/Bundle` has `header`, which reads from a bundle's first bytes the one commit it needs and the commit of the one ref asked for, and refuses any other header with `BadHeader`. An adapter's own raw `fetch` is now given `strict`.
