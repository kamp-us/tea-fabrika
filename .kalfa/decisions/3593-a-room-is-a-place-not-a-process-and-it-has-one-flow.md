# A room is a place, not a process, and it has one flow

0037 had each room as one process, as ejabberd runs one process per room. We decided that a room is a folder
on a Unix-style path that works the way a Discord channel does. It is not a process: it owns no processes and scopes no
names. It can own other things, such as its files and its messages. Every process is in one table, shown by `ps`, and a
process in a room carries that room. A room has one flow, the room's flow, that everyone in it builds together: each
typed line adds a step or an edge. The frame of the design settled it: each open question was answered by asking what
Unix, Erlang and Discord each do, and here Unix gives where a room is and Discord gives how it works.

## Consequences

- 0037's sentence that each room is one process is replaced. Its part about a message's words living apart stands.
- A process carries its room's id, so a rename changes nothing for it (3578).
- A name lives in a flow or at the top, never in a room (3594).
- A person is a program like any other: their flow, started at login and filled by their profile. Others wire onto what
  it emits.
- A `#` line makes a post in the room (3689; this line said a message to the room), and an `@name` inside it is a
  mention. A process hears a mention only if its declared inputs take `mention`.
- Where a room is, who can read it and who hears it are three separate things. Access is 3579's, and a member is someone
  who joined and so gets the room's updates.
- A flow tells the room something by emitting an event: an event of a room's step that no edge takes is printed in the
  room.
- The clickable prototype of the room's flow was judged to feel right
  (https://github.com/kamp-us/tea-fabrika/issues/3494#issuecomment-7611181547).
- Open: which package holds rooms. An earlier answer put rooms in libfabrika, and this makes them part of the core.

The full answer, with `land.fab` and its trace, is in [What is a flow's data, and does a ticket's run run as one
flow?](https://github.com/kamp-us/tea-fabrika/issues/3494#issuecomment-7670136886).
