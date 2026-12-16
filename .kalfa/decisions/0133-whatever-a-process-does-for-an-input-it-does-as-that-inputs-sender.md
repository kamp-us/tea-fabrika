# Whatever a process does for an input, it does as that input's sender

A flow passes work from one process to the next, and people and agents start and wire those processes. We decided one
rule: whatever a process does for an input, it does as that input's sender, and an agent never goes past its own person.
We chose this because Unix runs a script as whoever ran it, not whoever wrote it, Erlang's send carries data and no
authority, and Discord checks a command against the member who invoked it and lets anyone who can read a channel hear
its events.

## Consequences

- An input is checked against its sender when it arrives. That is the check 0113 already has.
- An event carries no power. Anyone who may read the source may hear it.
- An edge has no permissions of its own. Inside one flow it passes the sender along, as 0026 signs writes. A person who
  reviews and approves becomes the sender from there on.
- A flow that listens to another flow sends as its own starter. 0142 made that the rule for every process: with no input
  behind an act, a process acts as whoever started it.
- A read made while handling an input is checked as that input's sender. So an agent asked by someone other than its
  person reads only what both may read, and being refused there is the permission working. 0143 made this one rule for
  every message: it carries everyone behind it, and it passes only if all of them may do it.
- An input that is refused does not wait: only its sender is told no (0139, which replaced the line that it becomes a
  hole). A person who wants it done sends it as themselves, and so vouches for it.
- A program's own outside power, such as a bot's token for the code host, is a different check. 0144 named who it asks
  about: the program, by a line in the settings file, never a process name or the app as a whole.
- The project is the trust boundary, as an Erlang cluster is. Getting in is hard and proves who you are, which is
  Identity's job. Once in, a person is trusted, so at the start every person in the project passes every check. This is
  good enough for the first design and gets fixed forward.
- An agent's mode is ask by default: what it wires waits for a person's yes. Auto lifts that, per room and per agent.
  Who may set a mode is part of the permission rules, and the first language has no spelling for setting one.
- Four things start closed to agents in any mode: answering a question (0139's word for filling a hole), setting a mode,
  changing who has access to a room, and changing an agent's config, its own included. 0149 replaced the line that they
  are closed for good: each is a permission, set per room, and a person who holds it can turn it on for an agent. Only an
  agent's person may change its config, and someone let in to use the agent can use it, not change it.
- The cost: the sender has to travel through every hand-off in the runner, and in ask mode an agent asks often. 0142
  made a rule of the hand-off this line called not verified: work that comes back keeps the sender of whoever asked for
  it. It is still not built.
- The risk we name: whoever can fool an agent can use what that agent may do. The attack that matters is outside text
  steering an agent, not a teammate.
- Decided by 0143, where this was a lean: an edge's send carries the event's sender and the edge's author, and it passes
  only if both may do it. Without it, a line one person adds can spend another person's access, and nobody lied to make
  it happen.
- Still takes: ask mode covers everything an agent sends, not only its edges. And an agent's input into a flow is
  refused while a question is open, which is what makes "answering a question is closed to agents" checkable (0139).

The full answer, with `land.fab` and its trace, is in [What is a flow's data, and does a ticket's run run as one
flow?](https://github.com/kamp-us/tea-fabrika/issues/3494#issuecomment-7670136886). The lean on an edge in a room is
from [Does land.fab run as designed when a real flow program runs it in
memory?](https://github.com/kamp-us/tea-fabrika/issues/3573#issuecomment-7691007060), and the line on an agent's config
is from [What is fabsh as a program that turns a line into a
flow?](https://github.com/kamp-us/tea-fabrika/issues/3508#issuecomment-7679648304).
