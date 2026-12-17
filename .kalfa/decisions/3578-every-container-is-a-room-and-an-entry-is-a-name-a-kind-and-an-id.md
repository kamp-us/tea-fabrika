# Every container in the tree is a room, and an entry is a name, a kind and an id

kalfa (0162; this line said fabOS) shows everything in a project on one tree of paths (0122). We decided that every container on that tree is a room,
the system's own included (`/bin`, `/proc` and `/users/ada` are rooms), and that a room's entry is a name, a kind and
the id of the thing it points at, and nothing else. Everything else lives with the thing. We chose this because it is
how Unix does it (a name and an inode number), how Erlang does it (a registered name points at a process id) and how
Discord does it (a channel has a fixed id, a type and a name that can change).

There are four kinds:

- `room`: the only kind that holds other names.
- `file`: plain content, such as `profile.fab`, a flow script or the mounts table.
- `program`: can be started. Its id is its hash.
- `process`: running.

Seven top rooms sit under the root:

- `/bin`: the standard library, what every user has once the system is installed. Only the system writes it.
- `/users`: one home per person in the project. A person's agents sit under the home.
- `/packs`: one room per pack the project's config lists.
- `/proc`: the running processes.
- `/etc`: settings as plain files, such as the mounts table and the pack list. Who may change them is access on `/etc`.
- `/public`: rooms that start open to every person in the project.
- `/private`: rooms that start limited to their members.

## Considered Options

- A top room named `/rooms` beside `/bin` and `/users`, for the rooms people make: withdrawn. It made two kinds of
  container, and there is one.
- `/work`, then a name each project could set, as the place for the rooms people make: dropped for `/public`.
- A program as a file with a mark, as Unix has its execute bit: not taken, so that nobody can make a file runnable by
  hand. That keeps 0114 true by shape: a pack nobody lists does not load.
- `/proc` listed by name, and then by the id of one life: dropped. It is listed by the process's id, which a restart
  keeps.

## Consequences

- For a room the id is fixed and the name can change. For a program the name is the fixed part and the id, its hash,
  moves with each version, as a branch name and a commit do.
- A rename changes one entry. Anything that stored the id, such as a process's room, is not stale. Only a path typed
  into an old message goes stale.
- `/proc` is the one process table, shown as a room. It is flat: one entry per process, listed by its id, with the name
  as its label.
- A read by path is two steps, and a detailed listing looks up each thing.
- A room name has no spaces, and a path in a script has no quotes: it starts with `/` and ends at a space.
- The word folder is everyday talk, and Unix's own word is directory. Our container is a room.

The full answer, with its traces, is in [What is fabsh's folder tree, and how does a bare name resolve at the
prompt?](https://github.com/kamp-us/tea-fabrika/issues/3571#issuecomment-7691006706).
