# What was decided after the two records

Files `01-flow-language.md` and `02-fabsh-words.md` are the two written records. They are a few days old. This file
holds what was decided after them. **Where this file and a record disagree, this file is right.** Paths in the two
records (such as `/project/kamp-us/...`) are old guesses; the tree below replaces them.

Labels: **Decided** (the owner decided it), **Direction** (the owner agreed with the shape, details not fixed),
**Take** (the designer's call, not decided, with how sure), **Open** (nobody has an answer).

## The goal in one line

A Unix shell built on top of Erlang's actor system, where each actor is Discord-shaped. The same shell is used by
people and by AI agents, in the same rooms, under the same rules. When the design is unsure, it asks what Unix, Erlang
and Discord each do, and it prefers to borrow one of them whole over inventing something.

The parts have names: `kalfa` is the set of packages underneath (the Ledger, Program, Permissions, Identity),
`fabsh` is the shell, `flow` is the program that runs a script of steps and edges, and Fabrika is the first product
built on them. **Take (80%):** this is a hosted operating system, in the way Inferno and Erlang/OTP are.

## Flows

- **Direction.** Nobody sends into a flow's steps. A flow is a program and takes its own inputs. A script says which
  inputs it takes and where each goes inside, in one line shaped like its `args` line: `inputs fix builder.fix`. So a
  person types `@t7 fix --notes "..."`, and `@t7/builder fix` is refused. The spelling `inputs` is the owner's lean.
- **Direction.** A hole (`-> ?`) is the flow's own question. Its answer is an input to that flow. The flow closes the
  hole itself and shows who answered. An agent's input is refused while a hole is open.
- **Decided.** A step that is gone is never silence. A step that crashes is started again. A step gone for good is
  heard as one last event, `ended { reason }`. With no line for it, that is a hole.
- **Decided.** A full step name such as `t7/builder` is a label for people and for the log. It is not a way to send.
- **Decided.** A script has the same parts from outside as a program: what it is started with (`args`), what it takes
  (`inputs`), what it emits (the bare words on the right of its arrows, plus `done` and `stopped`).
- **Decided.** Waiting for two things is a small program named `join`, with inputs `left { key }` and `right { key }`
  and the event `joined { key }`. The first language has no join syntax.
- **Decided.** There is no pipe.
- The prototype in `../prototype/` runs these rules in memory. Its `README.md` lists where the shipped package had no
  real support and a stand-in was used, and its `trace.txt` shows every run. Its `GAP` lines are known holes.

## Who a process acts as

- **Decided.** Whatever a process does for an input, it does as that input's sender. An agent also never goes past
  its own person. An input is checked against its sender when it arrives.
- **Decided.** An agent lives under its person, at `/users/<user>/agents/<agent>`. There are no project agents yet.
  By default only its person may use it; the person can let others in. Someone let in can use it and cannot change it.
  An agent can never change a config, its own included.
- **Decided.** A session has one sender: one session per agent, per person who asks, per room. The agent's person
  pays for every session on it.
- **Decided.** Three things are closed to agents in any mode: filling a hole, setting a mode, and changing who has
  access.

## The tree

- **Decided.** The root `/` is the project. A user belongs to one project. There are no users across projects.
- **Decided.** A room is a folder. There is one kind of container, the room, and every folder in the tree is one,
  the system's included. A room owns no processes and scopes no names.
- **Decided.** The top rooms are `/bin` (programs that ship with fabsh, the standard library), `/users` (one home per
  person, with that person's agents inside), `/packs` (programs the project's config lists), `/proc` (running
  processes), `/etc` (settings), `/public` (rooms that start open to everyone in the project) and `/private` (rooms
  that start limited to their members). **Take (65%):** these names are fixed and not a setting.
- **Decided.** An entry in a room is three things and no more: a name, a kind, and the id of the thing it points at.
  Everything else lives with the thing. So a rename changes one entry, and whatever stored the id is not stale.
- **Decided.** There are four kinds:

  | Kind | What it is | Who can make one |
  | --- | --- | --- |
  | `room` | holds other names | a person or a process with access; the system |
  | `file` | plain content: a profile, a flow script | whoever may write in the room |
  | `program` | can be started; its id is the hash of its code | only the config, by listing a pack; the system for `/bin` |
  | `process` | something running | only the kernel, when something starts |

  Nobody can turn a file into a program by hand. A flow script is a file, and `flow` is the program that reads it.
  For a room the id is fixed and the name can change. For a program the name stays and the id (the hash) moves with
  each version.
- **Decided.** `/proc` is the one process table shown as a room. It is flat: one entry per process, listed by an id
  that survives restarts, with the process's name as its label. A restart is a new lifetime under the same id. A
  crashed process that is waiting to restart stays listed. People only read `/proc`; control is `stop`, `kill` and
  `@name`. A child process is its own entry with a parent fact; no process holds other names.
- **Decided.** A room under `/private` is listed by its id and has a label. The default label is its members. Adding
  a person keeps the same room. Labels are not part of the path and need not be unique.
- **Decided.** Permissions follow Discord. A room's permission lives with the room. Its parent only gives the
  starting value. A room can be limited where it sits, and a move keeps its own permission. An access check reads the
  room's permission by the room's id and never reads a path or a name. A room under `/public` may be limited later;
  there is no promise tied to the name.
- **Decided.** For agents, programs and code, things are found by id. Names are for people (the names typed after `@`
  and at the start of a line included).

## Names at the prompt

- **Decided.** A script brings every outside name in with `from <room> use <names>` (no quotes around the path).
  Programs in `/bin` are brought in the same way; no built-in skips the rule.
- **Decided.** A person at the prompt writes no `use` line. A bare first word means exactly one program: a name the
  session brought in itself with `from` (the person's profile included), then `/bin`, then every pack, where exactly
  one match starts and two or more are refused with both paths shown. There is no search order among packs and no
  path setting.
- **Decided.** fabsh has seven words of its own (`ps`, `summon`, `dismiss`, `stop`, `kill`, `help`, `exit`). A
  program cannot take one of them.

## Storage

- **Decided.** The Ledger (an append-only log, one order across every stream) is the file system.
- **Decided.** The first build has one Ledger for the whole project. An older decision says the Ledger is never
  split by stream, because that loses its one order; it stands.
- **Take (70%).** A mount point is where the one order ends. If a subtree later moves to its own Ledger, each side
  keeps its own order, nothing orders the two, and whatever crosses is a message written down on the receiving side.
- **Take.** The mounts table has two rows in the first build (`/` is the Ledger, `/proc` is a read-only view of it),
  and nobody edits it by hand.
- **Open.** How a file that can be overwritten or removed sits in a log that never changes. An older decision keeps
  a message's words in a deletable row keyed by id, outside the log entry; that is the likely model.

## Code

- **Decided.** A pack is a dependency a project lists, pins and locks in its config. A pack nobody lists loads
  nothing. Loaded code is one bundle per program, named by its hash.
- **Decided.** Loading code does not depend on one runtime; an adapter per environment does the loading.
- **Take (75%).** Programs run on the smallest set of abilities every environment has. What a program may reach is a
  separate line on the program, named `needs`.
- **Take (70%).** A running process keeps the code version it started with until a safe point. There is no cap on
  how many versions it may be behind. An upgrade function handles only the version just before it; a process further
  behind refuses, stays visible with its hash, and a person restarts it.
- **Decided.** The top of the process tree is a plain root program that owns and restarts. It is not a flow. What it
  starts should be data, not kernel code (**Take**).

## Put to the owner, not answered yet

- **Take (70%).** Access is three words on a room: `read` (see it, read its talk and files), `write` (post, save
  files, change its settings) and `use` (send an input to a process that belongs to that room, or to the agent whose
  room it is). Only a room's owner changes its access, never an agent. So "may this caller send this input to this
  process" is `use` on the process's room. Limits per input are later.

## Open

- A child room's store and path. Two packs that both have a program named `build`, inside one script's `use` lines
  (an alias?). Secrets: a file's content stays in the log, so a secret cannot be a plain file. The line a person
  types to let someone into a room or an agent. How a person opens a private room at the prompt. Whether the older
  idea of "commands" was merged into inputs (fabsh is a process and its seven words are its own inputs).
- The kernel gaps the prototype found: events are not saved in order with a bookmark, a parent cannot hear a
  child's events in the shipped package, a send carries no sender.
