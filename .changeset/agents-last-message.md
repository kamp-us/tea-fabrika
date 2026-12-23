---
"@kalfa/agents": minor
---

The host of paid turns can read a turn's last message. `said(reference)`, from `make` in `@kalfa/agents/mac` and `makeTurns` in `@kalfa/agents/program`, says nothing while the turn has not ended. After it ended it gives the stop reason, the agent's text after its last tool call, with a paragraph break between two messages, and `whole`. `whole` is false when the private book could not hold an update of that turn, and for a turn from before this version. An end that is `malformed`, `stuck` or `refused` carries no text.
