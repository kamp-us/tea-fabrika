---
"@kalfa/agents": minor
"@kalfa/ci": minor
"@kalfa/os": patch
---

This project's own `kalfa` starts its agents process with `kalfa project serve agents`. For that, `@kalfa/agents/mac` exports `words`, the sentence for each reason a container did not start, and `@kalfa/ci/local` exports `reader`, which runs one program beside the project's repository for `Worktree.seed`.
