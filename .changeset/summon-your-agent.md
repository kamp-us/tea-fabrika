---
"@kalfa/agents": minor
"@kalfa/os": minor
---

A person on a joined laptop can type `summon agent --harness <harness> --model <model> --effort <effort> as scout` at any room prompt. Their agent starts in its own room and the prompt says that it runs, also the second time. `stop @scout` ends it. A `stop` or `kill` reaches an agent only when the room has no job of that name, and asks first if it had one. The laptop signs both changes with its own device key, and the project checks them. A project gets its agents from the new `agents` of `ProjectPrograms`. Without it, a summon says that the project has none. `settingsOf` in `@kalfa/agents/program` reads what a summoned agent was started with. `from /bin use ci` now works in an agent's own room. A person who may not run in the room their agent would get is refused, and nothing is saved.
