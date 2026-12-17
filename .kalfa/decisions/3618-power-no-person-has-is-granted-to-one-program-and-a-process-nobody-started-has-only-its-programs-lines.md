# Power no person has is granted to one program, and a process nobody started has only its program's lines

3590 kept a program's own outside power, such as pushing as the code host's bot, as its own check with the process as
asker, and it left open how that process is named. We decided the subject is the program. A line in the settings file
grants the power to one program, never to a process name or to the app as a whole, and a process nobody started acts as
its program and has only what such lines give it. We chose the program because a name is free the moment its process is
gone (3609), and the whole app would put the bot's power within reach of a bug in any process.

## Considered Options

- A process name as the subject: not taken. A name is free the moment its process is gone (3609), so anyone could take
  it.
- The app as a whole as the subject, as the planned line with `app:fabrikalfa` as the pusher had it: not taken. A bug in
  any process, or text that fools an agent inside one, would reach the bot's power.
- A process nobody started sends as the app, and the app passes every check: not taken. One bug in any such process
  would let outside text steer a flow with full power.

## Consequences

- The line's subject is the program, such as `program:fabrikalfa/merger`.
- Both checks run: the input against its sender, then the outside act against the program.
- A process nobody started may always emit events, since an event carries no power (3590). Anything more needs a line.
  There is no all-powerful sender for the app.
- Two cases, traced by hand:

  ```text
  merger   asks to push as the bot    allowed: a line names its program
  tracker  hears a stranger's comment on the code host
  tracker  sends @t7.fix              refused: no line lets its program send fix
  tracker  emits commented            allowed: an event carries no power
  ```

- The cost of a line per program: one line per program per power, and more code than today, which knows only the app as
  a whole.
- The cost for a process nobody started: every power it needs is a line someone writes, and a missing one stops the flow
  with a refusal. A person, or a flow someone started, has to act on what such a process reports.
- This names the asker that [How does a fabrikalfa program push a commit as the GitHub
  bot?](https://github.com/kamp-us/tea-fabrika/issues/3481#issuecomment-7473966737) left open, and replaces its planned
  line.
- [3674](3674-a-reply-from-a-linked-github-account-can-answer-a-flow-question.md) answers the linked account question
  for a reply to a flow's question on a ticket.
- Checked on the makers' own pages: Linux's execve(2) page says that when the set-user-ID bit is set on the program
  file, the effective user ID of the calling process is changed to that of the owner of the program file. Left out,
  because no page read says them in these words: `passwd` as the usual example, and that a service usually runs under
  its own account with few rights.
- Nothing here is built or run. The settings line with a program as its subject is a sketch: fabrikalfa's permission
  model has no program type today.

The full answer, with one run that uses every ruling and what the first run builds, is in [How does every message carry
its sender's identity?](https://github.com/kamp-us/tea-fabrika/issues/3509#issuecomment-7717307969).
