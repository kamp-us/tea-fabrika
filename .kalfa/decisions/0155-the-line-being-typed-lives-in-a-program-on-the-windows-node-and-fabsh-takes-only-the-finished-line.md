# The line being typed lives in a program on the window's node, and fabsh takes only the finished line

0036 kept fabsh's line editor state in the model of the fabsh process, in the brain, with the window echoing each letter
and the process confirming it. We decided that the line a person is typing is the state of a regular program that runs
on the window's node (0154), and that the fabsh process takes one input, the finished line. Nothing typed before Enter
is saved or sent, and no process confirms a letter. We chose this because the makers who had the choice keep the line
beside the keyboard: a Unix terminal driver or readline holds it, Erlang's shell edits it on the terminal's own node
and its keys never cross to the other node, and Phoenix LiveView treats the client as the source of truth for what is
in a field. Over ssh each key does cross the network, and mosh exists to hide that delay. Echo that waits on no network
measured 14 ms where a round trip measured 95 ms at 80 ms of delay.

## Considered Options

- The line editor in the fabsh process's model, echoed by the window and confirmed by the process, as 0036 had it:
  dropped. Keys would need a second way into a process that is never saved, and the kernel has none.
- The runner keeping the editor in memory beside the saved model, as the first fabsh plan drew it: dropped for the same
  reason, and because the window would still hold a copy to echo from.
- The line held by a bare state machine in the window: dropped by 0154. It is written as a program, with states, like
  anything else that has state.

## Consequences

- This is a rule for every program's view, not for fabsh alone. A view may keep what one person holds and has not sent,
  such as a line being typed, a cursor or an open list, as the state of a program on the window's node. The far
  program never saves it and never decides by it. A press is the only thing that crosses.
- The test for any value: if only one person needs it until they send it, it is this kind of state. If someone else
  needs it, or a restart has to keep it, it is an input to the far program.
- Typing fires no edge, since only an event does. The two programs are joined the way any two are, by an edge in a
  flow script from the near program's event to fabsh's input (0132). fabsh runs on the person's own computer too, so
  the finished line reaches it with no network (0161).
- Tab and the faint guess are worked out on the window's node from the rows and names it already holds, as
  [fabsh's screen](../guidelines/programs/fabsh-screen.md) says. The text being typed is sent nowhere.
- A closed prompt loses its line. Bringing a typed line back after a reload is the window manager's, which already
  keeps view state, and it waits for the tile.
- `@kalfa/program`'s view API changes before fabsh's screen is planned again: `define` becomes `make`, a view names
  its near program, and the React binding gives a context and a hook, so a component reads that state without props
  passed down by hand. The first build draws in a terminal, so the near program has to run with no React.
- 0036 is deleted. fabsh is still a regular program (0138). 0036's line on terminals stands and is moved here: a real
  terminal program (zsh, vim) runs on a pty whose bytes stream through and are never saved.
- Not decided here: the sign that someone is typing. Another person has to see it, so it is not this kind of state, and
  it is never saved, so it is not an input.

The makers' facts, with their sources, are in the answer to [Where does fabsh's half-typed line live: in the fabsh
process, or in the window?](https://github.com/kamp-us/tea-fabrika/issues/3641).
