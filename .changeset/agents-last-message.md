---
"@kalfa/agents": minor
---

The host of paid turns can read a turn's last message. `said(reference)`, from `make` in `@kalfa/agents/mac` and `makeTurns` in `@kalfa/agents/program`, says nothing while the turn has not ended. After it ended it gives the stop reason, the agent's text after its last tool call, with a paragraph break between two messages, and `whole`. `whole` is false when the private book could not hold an update of that turn, when a file was put inside the last message, and for a turn from before this version. An end that is `malformed`, `stuck` or `refused` carries no text.

It fails with `NoSession`, which is final, or with `AgentsUnavailable`, which means look again. It sends nobody a message, however often it is asked. Every host now gives a `look` for it, next to `authorize`. On the Mac, `current` and `mayUse` may fail with `AgentsUnavailable` for trouble that can pass.

A prompt whose access is gone before the agent's step hands it over is now refused for good, and the step hears it. Before, it was dropped without a word.
