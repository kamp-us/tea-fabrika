# A program emits events, and a flow hears each one, in order

0121 has a parent hear its children's outputs: each value whole, and the newest replaces one not yet taken. We decided
that a program has three public things, and that its states are private. An input is a request: it goes to one program's
inbox, and each one is kept, in order. An event is something that happened: whoever listens gets it, and each one is
kept, in order. An output is what is true now, worked out from private state: whoever looks gets it, and only the newest
is kept. A program emits events, a flow wires events to inputs, and a flow hears each event of its steps, in order.
Outputs stay as 0121 has them. We chose this so that two reviews with the same notes are two events, and a `passed`
followed at once by a new check is not lost.

## Considered Options

- An edge that reads an output, as 0121 left it (one named output field to one input tag): replaced. An edge has an
  event on the left and an input on the right, and no script reads an output.
- A program that marks its states idle or busy, the older three-way marking of states: withdrawn. Whether a process is
  working is the runner's to know: it tracks the hand-offs still open, slow work a program gave away whose result comes
  back later as an input. Effect UI, a public preview read on 2026-12-13, keeps "is it loading" in its runtime the same
  way.

## Consequences

- A program's states are private, the way a React component's state is. Nothing outside reads them. The cost: no edge
  can fire on an in-between moment unless the program emits an event for it.
- `@ci: passed -> @reviewer.check` reads: when ci emits passed, send reviewer the input check. The verb in code is `emit`.
- Two edges on one event are allowed, since an event is for whoever listens. A handled event is never handled twice, so
  a restart sends nothing a second time.
- A flow's own `done` and `stopped`, and any bare word on the right of one of its arrows, are its events too, so another
  flow can wire onto them.
- An event that no edge took is a notice: a plain line in the room, and nothing waits. Only a question, which a script
  writes `-> ?`, waits for a person (0139, which replaced the line that every such event waits).
- Outputs are what shipped `Program.outputs` already is: one value computed from states, written after each handled
  message, optional. `build` shows files touched and money spent that way.
- The declaration gets an `events` slot. `Program.make(name, { args, inputs, events, outputs })` declares, each slot a
  map from a name to a plain Schema (0156, which replaced the `Entity` shape first agreed here), and the handlers come
  separately, so a checker reads declarations with no handlers present. This rewrites a shipped API. A throwaway
  prototype of the first shape type-checks and has never run.
- 0121's line on what an edge joins now points here.
- How a flow hears each event once, in order, is not built.

The full answer, with `land.fab` and its trace, is in [What is a flow's data, and does a ticket's run run as one
flow?](https://github.com/kamp-us/tea-fabrika/issues/3494#issuecomment-7670136886).
