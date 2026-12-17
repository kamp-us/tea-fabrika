# Flow replaces the runtime pipe, and a parent hears its children's outputs

`@kalfa/program` has no pipe of its own. A pipe is an edge in a flow's data (0029), and fabsh's `|` is syntax for the
simplest flow, so one flow process joins its steps: it starts them as children, hears each child's outputs, and passes
a value on with a normal send. The one new part in kalfa is that a parent may ask, when it starts a child, to hear the
child's outputs: each new value comes as one message from the child, whole, and the newest replaces one not yet taken.
We chose this so one machine runs every composition (a fabsh line, the run, an agent's flow) and loops live only in a
flow's states; a pipe itself never loops.

## Considered Options

- A runtime pipe in `@kalfa/program`, a saved record the writer's runner reads after each step to send the value on,
  as the Unix kernel holds `pipe()` (designed on the same ticket, then dropped): it needs its own lifetime, permission
  and loop check, and flow would have built on top of it anyway. The cost of dropping it: each value takes two hops,
  child to flow and flow to reader, and wakes the flow.
- A pipe as saved mail in chunks, where a full inbox makes the writer wait (0020's first form), and a pipe that
  carries the writer's whole current value (0021): the whole value and "newest wins" stay, now for what a parent
  hears; chunks and `full` are gone, since an output is already one typed value per step.
- A fit check when a pipe is made (old 0550): dropped earlier on purpose. A message is checked against the reader's
  inputs at its door, the same for every send.

## Consequences

- A piped value is the writer's current state, not an event: a reader must take the same value twice calmly, and a
  value that drives a move says what it is about (a verdict names its patch set).
- What an edge joins is one event to one input (0131), which replaces the first form here, one named output field to one
  input tag. Fan-in and loops are the flow's to design. Matching ends by type is fabsh's, when it reads a line.
