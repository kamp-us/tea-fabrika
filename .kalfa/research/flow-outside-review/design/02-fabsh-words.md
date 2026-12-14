## Resolution

**The answer.** fabsh is one process per open prompt. The line a person submits is its one saved input. fabsh checks the line and sends exactly one input onward, as the person who typed it. It starts nothing and owns nothing, so it wires nothing. A step line or an edge line goes to the room's flow, which turns it into the same steps and edges a script file gives. A line may also be a typed input that starts with `@name`, a `#` message to the room, a `from ... use` line, or one of seven words fabsh knows by itself. None of bash's `;` `&&` `||` `&` `$( )` is in the first language.

**How to read the labels.**

- **Decided**: the owner decided it.
- **Decided in direction**: the owner agreed with the shape, and the details were written down with it.
- **Take**: the designer's call. Not decided. Each one gives how sure it is.
- **Checked by reading**: the code was read, nothing was run.

### Where this starts from

- fabsh was designed three times. The October shell is built and lives in `frozen/packages/fabrika/src/shell/`. The November shell was built twice on branches and never merged (https://github.com/kamp-us/tea-fabrika/pull/1232 and https://github.com/kamp-us/tea-fabrika/pull/1584). The December design is the flow answer, [What is a flow's data, and does a ticket's run run as one flow?](https://github.com/kamp-us/tea-fabrika/issues/3494#issuecomment-7670136886).
- No fabsh code and no flow code is on main today.
- The November decisions about fabsh were cut from the log on 2026-11-18 (commit `3edd6e81f`). They were not replaced one by one. Only git history holds them.
- Two decisions still stand and this answer builds on both: [0036](https://github.com/kamp-us/tea-fabrika/blob/main/.kalfa/decisions/0036-shell-is-a-regular-program.md) (fabsh is a regular process, and a submitted line is a saved input) and [0113](https://github.com/kamp-us/tea-fabrika/blob/main/.kalfa/decisions/0113-people-and-agents-are-equal-callers.md) (every way of asking ends as one input sent to one process).

### The example

ada is in the room for ticket 7. These are the lines she types, in order. The numbers are for this comment only.

```
1   build --ticket 7 as builder
2   ci as ci
3   review --by @scout as reviewer
4   @builder: pushed -> @ci.check
5   @ci: green -> @reviewer.check { head: sha }
6   @ci: red -> @builder.fix { notes: log } max 3 then -> ?
7   @reviewer check --head 4f2a9c1
8   stop builder
9   build --help
```

### fabsh as a program

- **Decided.** There is one fabsh process per open prompt. The submitted line is its one saved input. fabsh checks the line and sends exactly one input onward, as the line's sender. The receiver does the work and owns what it starts.
- **Decided.** Each kind of line has one receiver.

| Line | The one input goes to |
| --- | --- |
| A step, line 1 | the room's flow |
| An edge, line 4 | the room's flow |
| A typed input, line 7 | the named process |
| `summon git_bot as git_buddy` | the root |
| `# looks good to me` | the room |

- Closing a prompt ends that fabsh and nothing else. `builder` keeps running, because the room's flow owns it.
- **Checked by reading.** A restart between "line saved" and "input sent" sends nothing twice. `kalfa/program/README.md` (a restarted process goes on from its last finished step) and `Process.send` in `kalfa/program/src/Process.ts` (a send inside a step is a tool, so a step run again sends nothing new).
- The names of the two inputs the room's flow takes, for a step and for an edge, are not chosen.

### What a line may hold

- **Decided.** The first thing on a line tells what the line is.

| A line starts with | So it is |
| --- | --- |
| `@` | For a process: a typed input, or an edge |
| `#` | A message to the room |
| `from` | Bringing names in |
| One of the seven words | A fabsh word |
| Any other word | A program to start |

- **Decided.** A typed input always starts with `@name`. There are no bare input words. The older form, a word such as `split right` sent to the pane in view, is dropped, because the same line would change meaning the day a program with that name is brought in. A key or a palette pick still sends the same input a typed line would, as 0113 has it.
- **Decided.** The seven words are taken. A program cannot be named `stop` or `ps`.
- **Decided earlier.** A name is optional. Every process has an id, and `as` gives it a name people can type, a short way to its address. Only a named process is reachable with `@`. So `build --ticket 7` with no `as` is taken at the prompt, and nothing can be wired to that process.
- **Decided.** None of `;` `&&` `||` `&` `$( )` is in the language, at least not yet. `--help` stays, and `build --help` is the same as `help build`.

| bash | In fabsh |
| --- | --- |
| `a ; b` | Two lines. One line is one input. |
| `a && b` | An edge on the good event, line 5 |
| `a \|\| b` | An edge on the bad event, line 6 |
| `a &` | Nothing to write. The prompt always comes back at once. |
| `$(a)` | The edge carries the field, as `{ head: sha }` does on line 5 |

- An edge does more than `&&`. Line 4 fires again on the second push, after a fix.
- With no `$( )`, a value sent by hand is copied off the screen, as on line 7. The first run will tell whether that hurts.
- Ctrl-C clears the line being typed and touches no process, because the prompt holds none. Line 8 is how `builder` is ended.
- The pipe was already left out by the flow answer.

### The seven words

- **Decided.** fabsh knows seven words: `ps`, `summon`, `dismiss`, `stop`, `kill`, `help`, `exit`.

| Word | What it does |
| --- | --- |
| `ps` | Lists what is running |
| `summon` | Starts a process and hands it to the root |
| `dismiss` | The undo of `summon`. The root lets go of the process for good. |
| `stop` | Asks a process to end |
| `kill` | Ends a process at once |
| `help` | `help build` shows what `build` takes |
| `exit` | Closes the person's own prompt |

- **Decided.** Of the October shell's twelve words, `tell` is dropped (line 7's form replaced it), `close` is dropped (it was for pipes), and `jobs` and `agents` are dropped (`ps` covers both, since an agent is a regular process). `attach` moves to the screen ticket and `programs` to the folder tree ticket.
- A word is not a program, so it adds nothing to the room's flow. `ps` typed three times leaves no steps behind. `stop builder` sends one signal, as the person who typed it.
- `kill` was agreed in November and never recorded. The `shutdown` and `kill` signals already exist in `kalfa/program/src/Process.ts`.
- **Take.** `stop` or `kill` on a summoned process ends it, and the root starts it again. `dismiss` means gone for good. About 65% sure.
- `stop` sits close to `stopped!`, the ending a flow gives itself. The two may get mixed up.

### When a line is turned down

- A line can be turned down in three places.

| Who turns it down | Example | How the person learns |
| --- | --- | --- |
| fabsh's own check | A typo in a program's name | At once. Nothing was sent. |
| The permission check at the receiver's door | No access to that process | At once. The send fails on the spot. |
| The receiver, after a race | ada and noor both type `... as builder` in the same second | The room's flow emits an event that carries the line's id |

- **Decided.** When two people clash, only the one who lost sees it, the way Discord shows a failed slash command only to the person who typed it.
- The same mistake reads the same wherever it is caught, since every mistake has one diagnostics code.
- A line that is taken prints nothing.
- fabsh's early check and the receiver's check have to be one piece of code, or they drift apart.

### An agent's model and effort

- **Decided in direction.** Changing an agent's model or effort is a typed line that asks before it does anything: `@scout config --effort max`. fabsh shows where the agent is in use and offers three answers: change it for everyone, open a new room where the agent runs with the new settings, or do nothing. Keys and wording belong to the screen ticket.
- **Decided.** Only the agent's person may change its config. Someone let in to use the agent can use it, not change it. An agent can never change a config, its own included. This joins the list closed to agents in any mode.
- **Decided.** The new room is a fork of the room the person is in. The person names it, with a name already filled in. It sits under the current room and starts empty.
- **Decided.** Wanting other settings for one piece of work is an edge case. Making a second agent is the normal way, and no "only this room" answer is added.
- **Take.** An agent's usual settings are written in its own folder. About 70% sure.
- **Take.** The same people as the parent room can come into the fork. About 70% sure.
- **Take.** Each answer still ends as one input: `config` to the agent, or a "new room" input that carries the agent's settings for that room. About 70% sure.
- This replaces the model and effort slots of the older `summon <agent> [model] [effort] as <name>`. Nobody types a model on a line that starts work, so someone let in cannot put a costly model on another person's bill.

### One line from a regular terminal

- **Decided.** `kalfa program fabsh exec --room <room> "<line>"` hands fabsh one line with no prompt open. It is the same as typing the line: one line in as the caller, one input onward. It waits until the line is taken or turned down, and does not wait for the work, the way `git push` does not wait for CI. A line that is taken prints nothing. A line that is turned down prints the same words the prompt would and fails.
- The first run can start `land` on a ticket this way before the fabsh screen exists.
- **Take.** A line that asks a question, such as `config`, is refused under `exec` with words that it needs a prompt. About 70% sure.

### What this replaces

- The line in this ticket's question, `exec "a | b | c"`. There is no pipe.
- The earlier input comment on this ticket about picking the one field that fits. The flow answer already replaced it: two ends are matched by field name, with a written mapping where they differ.
- The guideline page `.kalfa/guidelines/programs/fabsh.md`, which still describes the November shell: pipes, `summon` with model and effort, `@name` followed by free prose, and an input typed as a bare word.
- Kept as plumbing, with no change: the "did you mean" hint and the line editor (history, search in history), as the October shell has them.

### What this cannot tell us

- Nothing here has run. There is no fabsh code on main.
- The restart point above was read, not tested.
- How a "no" from the room's flow is drawn on one screen and not on the others. That is the screen ticket's.
- Whether "change it for everyone" can reach a session in the middle of a turn. Not checked against a harness.
- `kalfa program ps`, `kalfa program kill` and `kalfa program mcp` are named in decisions and no command code was found for them. `exec` would be the first of its kind.
- Who the caller is when `exec` runs from a plain terminal. That is the identity ticket's.

### Inputs left on other tickets

- [How is fabsh drawn on the screen?](https://github.com/kamp-us/tea-fabrika/issues/3570): `attach`, the question with its three answers, a "no" shown to one person, Ctrl-C, and the line editor.
- [What is fabsh's folder tree, and how does a bare name resolve at the prompt?](https://github.com/kamp-us/tea-fabrika/issues/3571): `programs` as listing a folder, where an agent's settings sit in its folder, and how a child room's path is written.
- [Which package holds rooms, messages to a room and the permission check?](https://github.com/kamp-us/tea-fabrika/issues/3572): a fork as a child room that starts empty, and a room that carries settings for one agent.
- [What does an agent need to do one step of the run?](https://github.com/kamp-us/tea-fabrika/issues/3515): `config` as an input of an agent, changed only by its person and never by an agent.
- [How does every message carry its sender's identity?](https://github.com/kamp-us/tea-fabrika/issues/3509): the caller of `exec` from a plain terminal.

### What the build will need

This map is plans only, so none of these is a ticket yet. Sizes are rough and not measured.

1. **The fabsh program** in `kalfa/fabsh`: the process, its line input, and the one send per line. It shares the parser and the checks with the checker from the flow answer. About 8 to 12 files, 5 to 8 agent hours.
2. **The seven words.** About 5 to 8 files, 3 to 5 agent hours. `dismiss`, `stop` and `kill` lean on the root program.
3. **`exec`,** as a `kalfa program` command. About 3 to 5 files, 2 to 3 agent hours.
4. **`config` and its question.** It waits on the agent ticket and the rooms ticket, so it cannot be sized.
5. **The guideline page** `.kalfa/guidelines/programs/fabsh.md`, written again to match. 1 file, about 1 agent hour.
