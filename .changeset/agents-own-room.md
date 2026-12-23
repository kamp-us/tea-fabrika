---
"@kalfa/agents": minor
"@kalfa/os": minor
---

A summoned agent has its own room before it starts, at `/users/<person>/agents/<agent>`, and only its person may use it until they let others in. The project makes the room from the join that the person's own device signed. `make` in `@kalfa/agents/program` takes `home` in place of `caller`, and an optional `version`. A project's installer gets `home`, with the services to run the agent in the project itself, from `agents`. Under a person's folder only that person owns a room, and all of it is closed while they have left the project.
