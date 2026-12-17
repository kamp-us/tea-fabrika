---
summary: fabsh, the shell in fabrika/, with its lines, completion, typing an input by name, opening panes from a line, and summoning and talking to agents.
---

**Approved 2026-12-06.** Carries the design approved on 2026-10-28, 2026-10-31, 2026-11-02, 2026-11-06, 2026-11-07, 2026-11-11, 2026-11-12 and 2026-11-13, in
today's words.

**Replaced in part, noted 2026-12-14. Not yet written again.** The answer to
[What is fabsh as a program that turns a line into a flow?](https://github.com/kamp-us/tea-fabrika/issues/3508#issuecomment-7679648304)
replaces these on this page: pipes, the model and effort slots of `summon`, free prose after `@name`, an input typed as
a bare word, the word `agents`, and Ctrl-C on a running turn. Three decisions hold what is hard to undo:
[0132](../../decisions/0132-a-flow-is-data-steps-and-edges-with-no-if-while-or-for.md) (the first language has no pipe),
[0138](../../decisions/0138-fabsh-is-one-process-per-open-prompt-and-it-sends-one-input-per-line.md) (one fabsh per
open prompt, one input per line) and
[0141](../../decisions/0141-a-persons-stop-or-kill-is-final-and-a-flow-that-is-gone-for-good-takes-its-steps-with-it.md)
(`stop` and `kill` are final, so the word `dismiss` is gone and fabsh knows six words). Where a rule below differs,
they are right.

fabsh, the shell in `fabrika/`: its lines, completion, how an input is typed by name, how a line opens panes, and the
lines that summon and talk to agents. A typed fabsh word is one of the four equal ways to send an input, beside a
binding, a palette pick and an agent's tool call ([0113](../../decisions/0113-people-and-agents-are-equal-callers.md)).
fabsh is a regular program ([0155](../../decisions/0155-the-line-being-typed-lives-in-a-program-on-the-windows-node-and-fabsh-takes-only-the-finished-line.md)). Each rule says **Built** when
`fabrika/` has it, or **Designed** when it is decided with no `fabrika/` code yet. fabsh is not in `fabrika/` yet: a new pane
shows another program until it lands.

```text
a sitting, traced (designed)
fabsh$ tracker | ticket | trace          three panes open in the pane it was typed in, side by side
fabsh$ split right                       the same input as <prefix> %, sent by its word
fabsh$ summon claude haiku high as scout
  scout · claude haiku · high · on this machine · ready
fabsh$ @scout why does post print #7 twice?    [1] scout: runs behind you; "#7 twice?" reaches scout as typed
fabsh$ git log -3                        the prompt is yours
  [1]+ done  @scout  (fg %scout to read the answer)
fabsh$ dismiss scout
```

## Principles

- **fabsh is a shell first.** A plain line is a program line; only a leading `@name` or `#room` makes it a message.
- **One grammar, and every view reads it.** Colors, Tab, refusals and did-you-mean all read the same parse.
- **Every input a person can send has a word.** Losing a key never loses an input.
- **The prompt is the person's.** An agent never types into it, and nothing takes it over.
- **Say where it runs, and never claim a place it is not.**

## Rules

### Lines and the grammar

- **Designed.** fabsh is an ordinary process that takes one input, the finished line. The line being typed is the
  state of a program on the window's node, so a typed letter shows at once, and nothing typed before Enter is saved or
  sent ([0155](../../decisions/0155-the-line-being-typed-lives-in-a-program-on-the-windows-node-and-fabsh-takes-only-the-finished-line.md),
  2026-12-16). A real terminal program in a pane streams its bytes through and never saves them.
- **Designed.** The parse gives every span of a line a role: a verb, a keyword, an agent, a setting, a new name, a
  name that refers, the words sent to an agent, or unknown with its reason. Colors, Tab, the refusal's caret and the
  did-you-mean all read that one list; nothing reads the line with a pattern of its own.
- **Designed.** Color is never the only cue: an unknown name also gets a word, read by a screen reader.
- **Designed.** Mono is only for what a person types or reads as code: the line, a program's name, a path, a usage.
  fabsh's own sentences are sans (2026-11-02). For the first run, fabsh's pane is an exception: it is one fixed-width
  font at one size, the person's own, and fabsh's own sentences are in it too (2026-12-15). How it looks is on
  [fabsh's screen](./fabsh-screen.md).
- **Designed.** A pipe in a line, `a | b`, is shell syntax over the same saved messages programs send each other, one
  message per chunk, never a second unsaved lane (2026-11-11, now [0020](../../decisions/0020-programs-meet-by-mail.md)).
- **Designed.** A start from a line is checked against the person whose line caused it. fabsh holds no permission of
  its own (2026-11-13).
- **Designed.** A keyword means something only in its slot: `as` after `summon`'s settings, `on` after the name, `at`
  after `fork`'s room. Elsewhere it is a plain word.

### An input typed by name

- **Designed.** Each input a person can send has a fabsh word, the same word its binding row carries, such as
  `split right`. Typing it sends the same input a key or a palette pick would, with how it was given recorded as a
  word.
- **Designed.** A word for a mode's input, typed while its pane is not in that mode, is refused in words, such as
  "done works while editing; t3 is reading".
- **Designed.** An input that carries a value takes it after the word, checked by the input's own schema before
  anything is sent.

### Completion

- **Designed.** Tab completes by what the cursor expects: a program or a verb, a setting the agent offers now, a name
  that exists, a room. A new name gets no completion, only a hint.
- **Designed.** Names complete from the same index rows the palette reads, so the shell and the palette never
  disagree.
- **Designed.** A name must match exactly, never by prefix, since a turn costs money: `@Scout` and `@scuot` are each
  refused with one guess.

### A line opens in place

- **Designed.** A line with several programs that draw, such as `tracker | ticket | trace`, opens their panes in the
  pane it was typed in, by the split rule, sharing its space evenly. When one would be drawn under 220x120, all but the
  first fold. One faint wash marks the line's panes.
- **Designed.** The pane it was typed in keeps its fabsh; the first program covers it, and focus stays there (decided 2026-11-06).
  The fabsh under it is the pane's remembered program, not a second process drawn there.
- **Designed.** Closing one pane of a line ends that one process. Upstream learns on its next send; downstream keeps
  what it last showed.

### Summon lines

- **Designed.** `summon` is the one way to start an agent, and `@name` only talks to a name that already exists
  (2026-11-12).
- **Designed.** `summon <agent> [model] [effort] as <name> [on <place>]` starts an agent, keeps it running between
  turns, and records who summoned it, the model the alias meant then, the effort and the name. `dismiss <name>` ends
  it, cancelling a turn first and saying so. `agents` lists each name with its agent, model, effort, state, since when
  and its cost so far.
- **Designed.** A name is lower case, as a writer id is, unique per person among people, agents and connectors. A
  taken name is refused in words with what holds it. `all`, `here`, `everyone` and `me` are kept back.
- **Designed.** The shell owns the slots; each agent owns its words. A model or effort is checked against what that
  agent offers now, at the summon, before any paid turn, and refused in words with its list. There is never a silent
  fallback.
- **Designed.** `on <place>` is refused in words until the place can run the agent; the summon's answer and `agents`
  say where it runs.
- **Designed.** A line that starts with `@name` sends the rest of the line to that agent exactly as typed: `#`, quotes,
  `|`, `&` and `;` are text. The first `@name` answers; every later `@name` is a target that agent may use. To ask two
  agents, write two lines.
- **Designed.** An `@` line runs in the background, as if it ended in `&`, and lands in the name's inbox; a busy agent
  queues it. One line prints when it ends, before the next prompt. `fg %scout` waits on it; `ctrl+c` then cancels the
  turn, not the agent; `ctrl+z` holds the turn at the agent's next ask. An ask that needs a person holds the turn and
  says so.
- **Designed.** A line that starts with `#room` says where: `#bug-17 @scout why did this stall?` asks scout there, for
  everyone in the room. `join #bug-17` only makes you a member; the prompt stays as it was. For the first run the prompt
  names the pane's room, as in `land-7>` ([fabsh's screen](./fabsh-screen.md), decided 2026-12-16). `@scout` alone talks
  in your room of two with scout. `fork #bug-17 as bar at "footer"` makes a new room from the newest message holding
  those words, and records where it came from.
- **Designed.** A turn's progress is a polite status outside the terminal, updated at most every few seconds, and its
  reply is said once, when whole, never each piece.

## What this page cannot tell us

- Nobody has typed a summon or a room line in fabsh; the grammar's roles and keywords are reasoned, not tried.
- Whether a grammar past a few keywords pays for itself waits on a second keyword-heavy line.
- No screen reader has run on the status and reply regions.
- How fabsh looks (where the line sits, what an answer and a running line show) has a proposal with four drawn
  designs, never picked ([pull request 1254](https://github.com/kamp-us/tea-fabrika/pull/1254), closed). Its rules
  are not carried here. How fabsh looks is on [fabsh's screen](./fabsh-screen.md).
- How a line in a long room talk feels with the `#room` prefix on every line is untested.
