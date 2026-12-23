---
"@kalfa/os": minor
---

A project's installer can ask whether a job is a person's own typed line. The host that `openWith` gives it has `typedBy`,
next to `jobOf`. For a saved request it answers the job and its person when one person sent that line to the room from
their own laptop. For a job that a script, an agent, the start file or the project's own key started it answers `not typed`.
An agent with a shell on that laptop can send the same line.
