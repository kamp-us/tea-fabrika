# A message carries everyone behind it, and it passes only if all of them may do it

0133 ruled that an agent asked by someone other than its person reads only what both may read, and it leaned toward an
edge in a room acting with what both its author and the event's sender may do. We decided one rule for every message: it
carries everyone behind it, and it passes a check only if all of them may do it. We chose this because otherwise
whoever writes an edge acts as whoever's event fires it, and an agent could answer a question through an edge.

## Considered Options

- An edge sends as the event's sender only: not taken, for the reason above.

## Consequences

- An edge's send carries the event's sender and the edge's author.
- An agent asked by a teammate sends as the teammate and the agent, and the agent is bounded by its own person.
- Passing work along can only shrink power. It comes back only when a person sends something as themselves.
- The case that decided it, traced by hand. A question is open on `t7`, and only a person may answer one (0139; 0149
  later made answering a permission that starts off for agents, so the trace is a room where it is off):

  ```text
  scout  $ @ci: passed -> @t7.fix     (scout is ada's agent)
  ci       emits passed               as ada
  t7       gets fix                   as ada + scout
           refused: scout is an agent, and an agent cannot answer a question
  ```

- The cost: more refusals, and a refusal has to say which name failed. Identity's sender holds one name today.
- Not decided: who sees the refusal when an edge's send is refused. A refusal goes to its sender (0139), and here
  several names are behind the message. What the room shows for it is for [How is fabsh drawn on the
  screen?](https://github.com/kamp-us/tea-fabrika/issues/3570).
- Checked on its author's own page: the paper that named the confused deputy tells of a compiler that runs with
  authority from two sources, its invoker's and its own, and has no way to say which one an act uses. Left out, because
  the page does not say it: that checking everyone behind a message is the usual guard. The paper's own answer is
  capabilities.
- Nothing here is built or run. Whether one sender slot with several names fits Identity's signed entries and its stamp
  was not checked against the code.

The full answer, with one run that uses every ruling and what the first run builds, is in [How does every message carry
its sender's identity?](https://github.com/kamp-us/tea-fabrika/issues/3509#issuecomment-7717307969).
