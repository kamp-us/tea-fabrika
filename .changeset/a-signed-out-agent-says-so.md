---
"@kalfa/agents": patch
"@kalfa/os": patch
---

A person who asks an agent whose harness is not signed in reads why it did not answer: "@scout is not signed in, so it did not start. Nothing was paid." The agents process says that an agent is not signed in to Claude, in place of the line for a failure that is tried again by itself.

No saved row changes. The project keeps the reason in memory, so after `kalfa project serve` starts again the line reads "could not start", as before. A prompt on an older `kalfa` reads "could not start" too: a prompt now says one new word to its project, `signedOut`, and only a prompt that says it is told. A login that ends in the middle of a turn reads as before.

The agents process and the project must run the same build, as before. This change makes a new build, so start both again after an update. A host that runs the agents in the project's own process hears the same refusal as before. The `SignedOut` error of `@kalfa/agents` has a new optional field, `beforeTurn`, and the `Host` of a program a new optional callback, `signedOut`.
