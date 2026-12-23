---
"@kalfa/agents": minor
"@kalfa/os": minor
---

A project says who is behind an agent's turn from its own rows. The first sender of a request is the one who asked for it, where it was the last one before. `Mac.projectSide` answers a request that has no name yet from the agent and its owner alone, with no senders, and only so that it can be accepted. `PaidTurns.asked` gives what a turn was asked for with, by its reference. `AgentRooms.mayUse` says whether somebody may have an agent work for them in a room: they need `use` of that room and of the agent's own room.
