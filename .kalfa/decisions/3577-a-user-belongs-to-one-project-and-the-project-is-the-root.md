# A user belongs to one project, and the project is the root of the tree

kalfa (0162; this line said fabOS), the operating system project, shows a project as one tree of paths. We decided that the root `/` is the project:
there is no `/project/<name>`, and another project is another tree. A user belongs to one project, so a person in two
projects is two users, with two homes and two sets of agents. We chose this because each project's Ledger runs on its
own (0010), and no central database of any kind is in scope. The model is Slack's, one user per project, not Discord's.

## Considered Options

- A path for each project, `/project/<project>/...`, with a mount that makes one home show up in two projects: dropped.
  The root is the project.
- Global users, as Discord has: not taken, because something central would have to know every project.

## Consequences

- Anything shared across projects is out of scope, unless this ever becomes a hosted service.
- An agent lives under its person, at `/users/<user>/agents/<agent>`. There are no project agents yet.

The full answer, with its traces, is in [What is fabsh's folder tree, and how does a bare name resolve at the
prompt?](https://github.com/kamp-us/tea-fabrika/issues/3571#issuecomment-7691006706).
