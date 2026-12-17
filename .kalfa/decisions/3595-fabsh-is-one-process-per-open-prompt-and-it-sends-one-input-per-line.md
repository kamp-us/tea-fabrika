# fabsh is one process per open prompt, and it sends one input per line

fabsh is a regular process whose submitted line is a saved input (3653, and 0036 before it), and 3427 has every way of asking end as one
input sent to one process. We decided that there is one fabsh process per open prompt. The submitted line is its one
saved input. fabsh checks the line and sends exactly one input onward, as the line's sender. The receiver does the work
and owns what it starts, so fabsh starts nothing, owns nothing and wires nothing. The answer builds on both of those
decisions.

## Considered Options

- A bare input word sent to the pane in view, such as `split right`: dropped, because the same line would change meaning
  the day a program with that name is brought in. A typed input always starts with `@name`.
- The October shell's twelve words: `tell`, `close`, `jobs` and `agents` are dropped, `attach` moves to the screen
  ticket, and `programs` to the folder tree ticket. `kill` joins: it was agreed earlier and never recorded.

## Consequences

- Each kind of line has one receiver. A step or an edge goes to the room's flow, a typed input to the named process,
  `summon` to the root, and a `#` line to the room.
- The first thing on a line tells what the line is: `@` is for a process (a typed input or an edge), `#` is a message to
  the room, `from` or `use` brings names in (3582), one of the six words (3610) is a fabsh word, and any other word is
  a program to start.
- fabsh knows six words: `ps`, `summon`, `stop`, `kill`, `help` and `exit`. 3610 dropped `dismiss`, the seventh, since
  `stop` and `kill` are final. They are taken, so no program can be named `stop` or `ps`. A word is not a program, so it
  adds nothing to the room's flow.
- Closing a prompt ends that fabsh and nothing else: `builder` keeps running, because the room's flow owns it. Ctrl-C
  clears the line being typed and touches no process, because the prompt holds none.
- A line can be turned down in three places: fabsh's own check, the permission check at the receiver's door, and the
  receiver after a race. When two people clash, only the one who lost sees it. fabsh's early check and the receiver's
  check have to be one piece of code, or they drift apart.
- `kalfa program fabsh exec --room <room> "<line>"` hands fabsh one line with no prompt open: one line in as the caller,
  one input onward. It waits until the line is taken or turned down, and does not wait for the work.
- Checked by reading, not run: a restart between line saved and input sent sends nothing twice.
- No fabsh code and no flow code is on main.

The full answer, with its example lines, is in [What is fabsh as a program that turns a line into a
flow?](https://github.com/kamp-us/tea-fabrika/issues/3508#issuecomment-7679648304).
