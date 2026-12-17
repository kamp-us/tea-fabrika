# A program runs on any node, and a window is a node that runs one

0044 had every program's process run in the brain, with Node.js for the hands only and a browser tab that could run no
process. A shell's prompt showed what that costs: the line a person is typing is state that moves, and it belongs beside
the keyboard, not a network trip away. We decided that a program's process runs on any node, the window's node
included, and that a design starts from its nodes: which node runs each process, and how the nodes reach each other. We
chose this because 3460 already gives every node the same base, so a rule that only one kind of node runs programs
forces a second way to hold state wherever the brain is too far away.

## Considered Options

- Every process in the brain, as 0044 had it: dropped. Each key would cross the network to a process and back before a
  letter could be trusted, or the window would hold that state in a form that is not a program.
- State in the window held by a bare state machine, outside `@kalfa/program`: dropped. It is a second way to write
  something that has state, with its own words and its own tests.

## Consequences

- 0044 is deleted. These lines of it stand and are moved here unchanged in meaning, but for two that
  3682 changed. A team's computer is workerd (3682). Work on a machine (files, git, Docker, agents, keys, a terminal) is
  asked for by a message and answered by a message, so every step stays a message and every process can be watched and
  replayed. Each set of hands says what it `has` and the work says what it `needs`; that says what a client can do,
  never what it may do, which is decided on the ledger. Every computer connects to the one it is in, never the reverse
  (3682), because a Worker cannot connect to a laptop.
- A browser tab runs processes like any node. It still has no git, so work that needs git never goes to it.
- `@kalfa/program` has a runner for workerd and one for tests. A runner for Node.js and one for a browser tab are new
  work.
- How two nodes reach each other, where a node that is not the brain keeps its processes' journals, and how a flow
  script says which node a step runs on are decided in 3682, which also calls a node a computer. The talk is in [How do
  two nodes reach each other, and where does a node that is not the brain keep its journals?](https://github.com/kamp-us/tea-fabrika/issues/3651).
- 3460's two lines that leaned on 0044 are changed to match.

The talk that led here is in [Where does fabsh's half-typed line live: in the fabsh process, or in the
window?](https://github.com/kamp-us/tea-fabrika/issues/3641).
