# A session has one sender

You bring your own agents: an agent runs in a harness that is logged in as its person, acts for that person, and can do
no more than they may. A person can let others use their agent, and an agent remembers what it reads. We decided that a
session has one sender: one session per agent, per person who asks, per room. A session reads everything as its sender,
so it can only remember what its sender may read, and it only ever works for that sender. We chose this because a leak
through an agent's memory must not be possible.

## Consequences

- Agreed in direction: an input from anyone else never enters a session. A mention from another person goes to that
  person's own session with the agent. An agent step inside a flow is one process with one memory, so an input from
  someone else waits there as a question until the session's sender answers it (3606).
- The agent's person pays for every session on it, since they let the other person in.
- The room is the shared memory. An agent learns what others wrote by reading the room, as its sender.
- The cost: more sessions, each starting cold, and an agent does not carry what it learned across people or rooms. What
  that costs in money and cold starts is not measured.
- fabsh is also a harness, so it manages sessions. Agents' glossary owns Session, one conversation with one harness in
  one folder, and fabsh's session with an agent fits that, with one sender added.
- Not verified: that fabsh can keep a session off its person's own machine. That belongs to the agent harness client,
  which does not exist yet.

The full answer, with `land.fab` and its trace, is in [What is a flow's data, and does a ticket's run run as one
flow?](https://github.com/kamp-us/tea-fabrika/issues/3494#issuecomment-7670136886).
