---
"@kalfa/agents": minor
---

What `make` in `@kalfa/agents/mac` and `makeTurns` in `@kalfa/agents/program` answer has two more reads, `outcome` and `origin`. `outcome(reference)` says how a private turn ended, from this computer's own book: `ended` with its reason, `malformed`, `stuck` or `refused`, and nothing while its end is not known. It also answers for a turn whose agent was stopped, which gets no reply. The project cannot say all of this, since it hears nothing of a turn that is refused before its first attempt. `origin(reference)` gives back what `issue` was given. `origin` and `outcome` ask for nobody's access, unlike `said`. A prompt that was refused before its session opened leaves that session open for the next one, also after a restart.
