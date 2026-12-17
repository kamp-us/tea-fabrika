# A room lives in the kernel, a post is an entry on its stream, and a member follows it

A room owns what is said in it (0136) and the Ledger stores it (0128), but no record said which package holds rooms,
how a room's updates reach a member, or which core pieces (0116) a line said in a room is made of. No room existed in
code, and the kernel could only send one message to one process. We decided that a room lives in the kernel (0162).
One line said in a room is a **post**: one entry on the room's own stream, stamped with who said it. Joining and
leaving are entries on that same stream. A member gets a room's updates by following the stream from their own place,
and the kernel copies no post into a member's inbox. We chose this because a member that was down can read what it
missed, the Ledger's follow is already built, and Discord works the same way, with one read state per person per
channel ([its post on Read States](https://discord.com/blog/why-discord-is-switching-from-go-to-rust)).

## Considered Options

- A copy of each post in each member's inbox, the way Erlang's process groups send: rejected. The kernel refuses a send
  to a process that has ended and keeps nothing, so a member that was down wakes with a hole and has to read the room's
  stream anyway.
- A post as a Message, with a room as one more kind of receiver: rejected. A message waits in one inbox for one reader
  and is refused when that reader has ended, and a post does neither. Program's glossary already splits a message from
  an event, and 0037 already calls a room's talk a stream of past-tense events.
- **Message** as the word for a line in a room, as chat apps say it: dropped for **post**. Message is one of the six
  core pieces, and one word would mean two things. The records already said "post in a room" for the act, and
  Program's glossary keeps "post" away from a send.
- Rooms as one more Conversation provider, as the glossary map had it: dropped. The system's room and Conversation's
  place are two things, and Conversation's is a **channel**. Nothing implements Conversation in the first run.

## Consequences

- **Core pieces (0116).** A room is Ledger: streams named by its id. A post is Ledger and Identity. A member is Identity
  and Ledger: a joined entry and a place in the stream. A mention is Message and Identity: one send to the process
  named. None needs a seventh piece.
- **The door is asked twice for one line.** `write` before the post is kept, then `use` before a mention is sent
  (0124). When the process has ended, or the sender holds `write` and not `use`, the mention is refused and the post
  stays.
- **Permissions widens.** 0116 called it the rule on what an identity may send. It is the rule on what an identity may
  send or write.
- **`#` posts and `@` sends.** The fabsh glossary's `#` line and the Rooms glossary take the word post.
- **Not decided here.** Where a follower's place is saved so that a restart keeps it: a process's inbox reader keeps
  its place in memory today. What a member hears: everything, mentions or nothing. The word join, which names a
  program in `/bin` (0132) and joining a room.
- **Not built.** No room exists in code, and nobody has measured one follow per room for each live member.
- A `read` check is not part of this. A limited room is quiet, not secret (0126).

The full answer, with what was found and what it cannot tell us, is in [Which package holds rooms, messages to a room
and the permission check?](https://github.com/kamp-us/tea-fabrika/issues/3572#issuecomment-7804507118).
