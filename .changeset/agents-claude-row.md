---
"@kalfa/agents": minor
---

`row()` from `@kalfa/agents/claude` runs Claude Code. It starts the ACP adapter that the image of `kalfa/agents/claude/Containerfile` holds, by a path with its version in it. `command` is that path, and `row(["/another/path", "--with", "arguments"])` starts another program in the image. In that image Claude starts in Manual, the only mode where a session's `ask` and `reject` mean anything. That is a second layer that nothing counts on.

A harness that can say whether it is signed in is asked before a session opens, so `open` and `reopen` fail with `SignedOut` where a session used to open and then fail at its first prompt. A turn that the harness refuses for want of a sign-in now fails with `SignedOut` too, and no longer with `HarnessFailed`. The session stays, since it may be signed in again.

`suite` from `@kalfa/agents/test` takes every turn on the subject's chosen model and effort.
