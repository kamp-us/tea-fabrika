---
"@kalfa/agents": patch
---

When an agent's harness is not signed in, the agents process now says "An agent is not signed in to Claude, and it did not answer." in place of the line for any failure. A login that ends in the middle of a turn, a change of settings and every other trouble read as before. The `SignedOut` error has a new optional field for this, `beforeTurn`: the prompt was never sent. The line under a post does not change.
