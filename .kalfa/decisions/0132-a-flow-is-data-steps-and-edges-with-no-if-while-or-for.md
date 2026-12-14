# A flow is data: steps and edges, with no `if`, `while` or `for`

fabsh is the shell and also its language, as bash is, and a file in it ends in `.fab`. A typed line, a script file and a
plan an agent hands over (0029) all have to run. We decided that a flow's data is steps and edges. A step starts a named
process from a program. An edge says: when this process emits this event, send that process this input. There is no
`if`, `while` or `for`: control flow is edges on named events, plus loops with a cap. A script is data, and one generic
program, `flow`, runs it. We chose this because the bet is that agents write most flows, and a flow that is plain data
is easier to prove than imperative code.

## Considered Options

- bash's `;`, `&&`, `||`, `&` and `$( )`: none is in the language, at least not yet. Two lines stand for `;`, an edge on
  the good event for `&&`, and an edge on the bad event for `||`. The prompt always comes back at once, so `&` has
  nothing to write, and an edge carries the field where `$( )` would.
- A pipe and a join syntax: left out of the first language. Edges do all the wiring, a pipe is sugar for later (0121),
  and waiting for two things is a small program, `join`.
- A type system of fabsh's own: not taken. Types live in each program's TypeScript declaration.
- Arguments by position: not taken. Everything is named, and there is one syntax, the most explicit one.

## Consequences

- A typed line, a script file and an agent's plan all become the same steps and edges, so there is one checker and one
  runner.
- A loop is an edge that points back, and every loop has a cap. `then ->` says where the event goes once the cap is used
  up. A used-up cap stays used up, and only `per` refills one.
- fabsh prints a flow's worst case in one line when the flow starts. It counts rounds, not dollars, and it stops
  counting at a question (0139, which retired the word hole). Since the prototype answer it prints `unknown` unless
  whatever refills a cap must itself stop or ask.
- A script leaves nothing open silently. Every event a step can emit has a line, and the checker refuses a file with one
  missing and names it. `-> ?` written on purpose means a person decides there. At the prompt and in a profile lines
  arrive one by one, so an event may have no edge yet. It is then a notice, and nothing waits (0139).
- An edge is checked like a TypeScript call: the event must carry every field the input takes, by name, and extra fields
  are dropped. Where the two ends differ, the edge writes the mapping.
- A started script keeps the text it started with until it ends.
- With no `$( )`, a value sent by hand is copied off the screen. The first run will tell whether that hurts.
- Not tested: the bar was that a person understands the language in 15 minutes and an agent from one prompt, and nobody
  outside the design has written a script from a cold start.

The full answer, with `land.fab` and its trace, is in [What is a flow's data, and does a ticket's run run as one
flow?](https://github.com/kamp-us/tea-fabrika/issues/3494#issuecomment-7670136886). The lines on bash's operators are
from [What is fabsh as a program that turns a line into a
flow?](https://github.com/kamp-us/tea-fabrika/issues/3508#issuecomment-7679648304), and the lines on `unknown` and a
started script's text are from [Does land.fab run as designed when a real flow program runs it in
memory?](https://github.com/kamp-us/tea-fabrika/issues/3573#issuecomment-7691007060).
