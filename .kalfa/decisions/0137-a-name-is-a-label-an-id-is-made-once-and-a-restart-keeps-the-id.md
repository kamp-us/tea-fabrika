# A name is a label, an id is made once, and a restart keeps the id

Today `@kalfa/program` knows a process by its process name, which stays the same across restarts, and by a pid, the id
of one life. In a flow people give names, give them back and take them again, and an edge must not pick up a new process
that took an old name. We agreed in direction: a name is a label people type. An id is made once and never reused. One
start to one exit is a pid, and a restart is a new pid under the same id (0140 dropped the word lifetime). An edge holds
ids, and a name is looked up once, when the line is read. We chose this so that a name that is given back and taken
again never picks up old edges.

## Consequences

- A name lives in a flow or at the top. A flow owns its steps and their names, rooms scope no names, and lookup goes the
  flow's own steps, then the top.
- A name is optional. Every process has an id, and `as` gives it a name people can type. Only a named process is
  reachable with `@`.
- Every name has a `released` event, separate from any ending. A name is never reused silently.
- 0140 replaced the hold on a name: a name is free the moment its process is gone for good, and the typed `release t7`
  and the spelling `as t7 until done` are gone.
- `/proc` lists a process by its id, with the name as its label (0123). A full name such as `t7/builder` is for seeing,
  never for sending (0125).
- Settled by 0140: there is no typed `release`, so the flow answer and fabsh's words no longer differ.
- Settled by 0140: three words, name, id and pid. Program's Process name and Pid entries stay, and lifetime is dropped.
- A stable id is new work in `kalfa/program`: today's code calls one life a pid and names an inbox by the process name
  (`inboxOf(name)` in `kalfa/program/src/internal/ledgerInbox.ts`).
- Decided by 0140: a send always means one id, so a name that changes hands in the middle of a send cannot reach the
  new process.

The full answer, with `land.fab` and its trace, is in [What is a flow's data, and does a ticket's run run as one
flow?](https://github.com/kamp-us/tea-fabrika/issues/3494#issuecomment-7670136886).
