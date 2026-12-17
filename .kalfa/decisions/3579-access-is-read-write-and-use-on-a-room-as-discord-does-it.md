# Access is read, write and use on a room, checked by the room's id, as Discord does it

Every container in kalfa's tree (3688; this line said fabOS's) is a room (3578), and people, agents and programs meet in rooms. We decided that
permissions follow Discord: a room's permission lives with the room, a room can be limited where it sits, and a move
keeps the room's own permission. Access is three words on a room: `read` (see the room, read its talk and its files),
`write` (post, save files, change its settings) and `use` (send an input to a process that carries this room, or to the
agent whose settings room it is). An access check never reads a path or a name: it reads the room's permission, found by
the room's id. We chose this because the design borrows whole from Unix, Erlang or Discord wherever one of them fits,
and Discord's channels already answer who reads, who posts and who may use a command.

## Considered Options

- `/public` as a hard promise, where a room there is readable by everyone and can never be limited, and a move that
  would narrow who reads is refused: dropped for Discord's way. A room can be limited where it sits.
- A private room named by its members, such as `/private/ada+noor`: refused, because adding a person must not make a new
  place. A private room is an id that can have a label, and the default label is its members.
- Unix's owner, group and everyone, each read, write or nothing: kept as the base, with `use` added. Using an agent
  without changing it was already decided, Unix has a third bit for it, and Discord has a separate use-commands
  permission per channel.
- A parent room that only gives its child a starting value: corrected. A child follows its parent until someone gives it
  its own.

## Consequences

- A room made in `/public` starts open to every person in the project. A room made in `/private` starts limited to its
  members, and is listed by its id with a label.
- A child room follows its parent's access until someone gives it its own, as a Discord channel stays synced with its
  category. A room named `public` inside a private room is as limited as its parent.
- A process is used by whoever holds `use` on its room.
- Only a room's owner changes its access, and no agent does at the start. 3630 replaced the line that an agent never
  does: it is a permission an owner can turn on for an agent in that room. By default only an agent's person may use
  it, and someone let in to use an agent can use it, not change it.
- For agents, programs and bots, things work by id. Names are mostly for people, and the names typed after `@` are the
  exception.
- A label is not part of the path and need not be unique.
- The path under `/private` says limited, but not who: finding who is one lookup of the room's members. Work under
  `/public` starts observable and is not promised to stay so. Reopening a room shows the talk from its limited days to
  everyone.
- A room is in one of two states, following its parent or holding its own access, and a listing has to show which.
- The Rooms glossary said that everyone in the project reads every room, and that a fork copies its source's members and
  talk. Both lines are replaced: a fork starts empty and copies no members.

The full answer, with its traces, is in [What is fabsh's folder tree, and how does a bare name resolve at the
prompt?](https://github.com/kamp-us/tea-fabrika/issues/3571#issuecomment-7691006706).
