---
"@kalfa/agents": patch
"@kalfa/os": patch
---

A person who asks an agent whose harness is not signed in reads why it did not answer: "@scout is not signed in, so it did not start. Nothing was paid." The agents process says that the question is not tried again, in place of the line for a failure that is tried again by itself. No saved row changes. The project keeps the reason in memory, so after `kalfa project serve` starts again the line reads "could not start", as before. A prompt on an older `kalfa` reads "could not start" too. A login that ends in the middle of a turn reads as before.
