# A name started in a room is open, and what a script started is closed

A room and a script both start processes and give them names. The first rule was that nobody sends into a flow's steps,
said of every flow. Said that widely, it would also have closed a name a person started at a room's prompt, which a line
that starts with `@name` sends a typed input to. We decided: you send to a name in the place where it was given, never
through a name to what it started. A name started at a room's prompt is reached by whoever holds `use` on that room
(3579). A script's steps take inputs only from that script, and people use the script's `inputs` line. The check sits at
the receiving process and goes by id, so `@`, `/proc` and the `kalfa` command give the same answer. We chose this
because a flow is a program and takes its own inputs: a script says which inputs it takes and where each one goes
inside.

## Considered Options

- Nobody sends into a flow's steps, for every flow: narrowed to scripts. A name started at a room's prompt is open.
- A line `@t7/builder ...` that goes through the flow `t7` to its step, which an earlier small call had kept as a way to
  send: refused. The answer is an input to `t7` itself, as Erlang does it.

## Consequences

- A full name such as `t7/builder` is for seeing (`ps`, `/proc`, the log), never for sending. Inside the script the step
  is `@builder`.
- Nobody can send to a stuck step inside a script from outside. The script is stopped, or it declares an input for that
  step.
- That a flow takes its own inputs, named on a script's `inputs` line, is agreed in shape. The spelling of that line is
  not fixed.

The full answer, with its traces, is in [What is fabsh's folder tree, and how does a bare name resolve at the
prompt?](https://github.com/kamp-us/tea-fabrika/issues/3571#issuecomment-7691006706).
