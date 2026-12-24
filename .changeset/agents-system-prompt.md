---
"@kalfa/agents": minor
---

A session can start with a text of its own, before any prompt. `open` and `reopen` take `systemPrompt`, and the harness gets it as the protocol's `systemPrompt`, behind its own instructions. A session saves only the text's SHA-256, as `systemPromptHash`.

- A harness that does not offer `systemPrompt` is refused with `SystemPromptUnsupported` before its session opens. Without a text it works as before.
- The harness does not keep the text, so each `reopen` gives it again. Another text, or none where there was one, is refused with `SystemPromptDiffers`. An empty text fails the start.
- `Host.systemPrompt` is new and required: what a job's session is told, or `null`. It is asked at each start, before the harness runs. While it fails with `AgentsUnavailable` the prompt waits. `NoSession` refuses it.
- A person whose agent's harness cannot take the text reads that in a sentence of its own.
