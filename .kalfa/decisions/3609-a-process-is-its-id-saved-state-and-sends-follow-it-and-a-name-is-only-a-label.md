# A process is its id: saved state and sends follow it, and a name is only a label

3594 agreed in direction that a name is a label and an id is made once, and it left open what follows the id. We decided
that a process is its id. Its saved state and every send to it follow the id. A restart keeps the id and the state, and
a fresh start under an old name is a new process, with a new id, that begins with nothing. We chose the id over the name
because `land --ticket 8 as t7` would otherwise wake up holding ticket 7's state: a kept journal never reads the new
args.

## Considered Options

- Saved state kept under the name, so a kill and a fresh start pick the old flow up: not taken, for the reason above.
- A name held until someone types `release t7`, with `as t7 until done` to give it back on `done` (3594's direction):
  dropped. The hold was there to protect old edges, and edges hold ids.
- A send that means a name (3594 left sending by id as a take): dropped, because a name that changes hands in the middle
  of a send could reach the new process.
- A fourth word, lifetime, for one start to one exit (3594): dropped. Program, Unix and Erlang already call one life a
  pid.

## Consequences

- Three words: name, id and pid. A name is the label people type. An id is made once at a fresh start, kept across
  restarts and never used again. A pid is one life, so a restart is the same id under a new pid.
- A name is free the moment its process is gone for good. The `released` event stays and is shown at that moment, so a
  name is still never reused silently. The typed line `release t7` and the spelling `as t7 until done` are gone. This
  one was taken as a try.
- A send always means one id, never a name. A name is looked up once, when the line is read, and an edge holds the id.
  Once that process is gone, its inbox refuses a send it never accepted. An exact authenticated retry of an accepted
  send gets the [original receipt](https://github.com/kamp-us/tea-fabrika/issues/3510#issuecomment-7795680063). Neither reaches the new holder.
- Build order: first a small check at the door, where a fresh send (3647) carries the id it looked up and the inbox
  refuses it if the live process has another id. Re-keying every stream by id comes later, not for the first run. The check is an
  idea, not a design: nobody has designed or sized it, and it may turn out to need more of the re-keying than hoped.
- The kernel already begins a name that is started again with nothing, on purpose: its docs say so and a law pins it. So
  the sized kernel piece "saved state kept under the same name after a kill and a fresh start" comes off the list
  (https://github.com/kamp-us/tea-fabrika/issues/3600#issuecomment-7694156267).
- The cost of state on the id: a kill and a new start gives a full set of caps again, and a flow cannot be picked up
  after a kill, so its open question is gone with it.
- The cost of a name that is free at once: a person can reach the wrong run. Someone types `@t7 fix` a minute after a
  fresh start, means the old flow and reaches the new one. Whether that needs a guard is not decided.
- The cost of sending to an id: edges do not follow a name, so after a rerun an edge is typed again. The full re-keying
  is the largest kernel piece.
- The cost of the word pid: people may hear it as the process's id, so `ps` has to make the two plain. What `ps` prints
  is for [How is fabsh drawn on the screen?](https://github.com/kamp-us/tea-fabrika/issues/3570).
- Program's glossary entry for a process name still says the name is the address. It changes when the code does, not
  before.
- What an edge that sends to a gone id shows is still 3606's take: a notice, and the event is kept.
- Checked on the makers' own pages: Erlang unregisters a registered name by itself when its process ends, an OTP
  supervisor knows a child by the `id` in its child specification, and POSIX gives the process `fork` makes a unique
  process ID. Left out, because no page read says it in these words: that a restarted OTP child gets a new pid, and that
  a program run again in Unix starts with empty memory.
- Nothing here is built or run. Every line about today's kernel comes from reading the code.

The full answer, with one run that uses every ruling, is in [What does a process keep when it is started again under its
name, and what happens to a flow's steps when it
ends?](https://github.com/kamp-us/tea-fabrika/issues/3607#issuecomment-7695866684).
