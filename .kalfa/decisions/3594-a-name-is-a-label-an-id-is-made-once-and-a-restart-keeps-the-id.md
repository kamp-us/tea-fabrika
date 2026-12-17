# A name is a label, an id is made once, and a restart keeps the id

Today `@kalfa/program` knows a process by its process name, which stays the same across restarts, and by a pid, the id
of one life. In a flow people give names, give them back and take them again, and an edge must not pick up a new process
that took an old name. We agreed in direction: a name is a label people type. An id is made once and never reused. One
start to one exit is a pid, and a restart is a new pid under the same id (3609 dropped the word lifetime). An edge holds
ids, and a name is looked up once, when the line is read. We chose this so that a name that is given back and taken
again never picks up old edges.

## Consequences

- A name lives in a flow or at the top. A flow owns its steps and their names, rooms scope no names, and lookup goes the
  flow's own steps, then the top.
- A name is optional. Every process has an id, and `as` gives it a name people can type. Only a named process is
  reachable with `@`.
- A name is free the moment its process is gone for good (3609). Every name has a `released` event for that moment,
  separate from any ending, so a name is never reused silently.
- `/proc` lists a process by its id, with the name as its label (3578). A full name such as `t7/builder` is for seeing,
  never for sending (3580).
- There are three words: name, id and pid (3609).
- A stable id is new work in `kalfa/program`: today's code calls one life a pid and names an inbox by the process name
  (`inboxOf(name)` in `kalfa/program/src/internal/ledgerInbox.ts`).
- A send always means one id, so a name that changes hands in the middle of a send cannot reach the new process
  (3609).

The full answer, with `land.fab` and its trace, is in [What is a flow's data, and does a ticket's run run as one
flow?](https://github.com/kamp-us/tea-fabrika/issues/3494#issuecomment-7670136886).
