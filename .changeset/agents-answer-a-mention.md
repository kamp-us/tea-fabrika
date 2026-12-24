---
"@kalfa/agents": minor
---

An agent takes a mention: its program has a `mention` input beside `prompt`. The turn runs in one session for each person and room, under the mention's own id, so the same mail again starts nothing new. `Agent.withMentions` puts the project's three answers behind the agent's step: whose turn it is, the words of the post, and where the answer goes. `Mac.make` and `Mac.makeApart` give two new calls, `mention` and `reply`, and a host may give `words`: without it no mention starts. The words of the post reach the harness and are never saved in the private book.
