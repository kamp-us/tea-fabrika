# The root program is kalfa's, and a project's start file says what it starts

The first run's pack was to be one root program that starts the factory's long-running programs, such as Tracker and
the codehost listener. Since 3592 the root program also owns each person's flow, each room's flow and every summoned
process, and since 3688 the system is one install that any pack sits on, so the root program cannot be one pack's. We
decided that the root program is kalfa's, and that a project owns a start file that says what else it starts, in lines
a person could also type, such as `summon tracker as tracker`. We chose this because the project then decides what
runs in it, and because it needs no new idea beyond `summon`.

## Considered Options

- Each pack ships its own top program, and listing the pack starts everything in it, as an Erlang application brings
  its own top supervisor ([OTP's page on applications](https://www.erlang.org/doc/system/applications.html)): not
  taken. It is less to write, and the pack would decide what runs in a project.
- The pack as the one root program, as the first run's first shape had it: dropped. A second listed pack would bring a
  second root, and neither would own the people's flows and the rooms' flows.

## Consequences

- **Listing a pack starts nothing.** A project that lists the Fabrika pack and leaves out its lines has no Tracker on
  its first `land`.
- **The root remembers what it did with each line.** A person's `stop` is final (3610), and a deploy never brings back
  what a person stopped ([the runner answer](https://github.com/kamp-us/tea-fabrika/issues/3510#issuecomment-7795680063)).
  A plain `summon` would, since a name is free the moment its process is gone for good (3609).
- **The first build takes only `summon` lines.** Starting a new process on a schedule is built right after the first
  run, and it is designed before that run, so that what the root keeps for a line already fits it.
- **Not decided.** The file's name and place, who stands behind a line, what a changed line does to a running process,
  and how a scheduled start is written. They are open in [What is a project's start file, and how does a scheduled
  start fit it?](https://github.com/kamp-us/tea-fabrika/issues/3725)
- Nothing here is built or run.

The full answer is in [Where does the first run happen, now that the system is one install and Fabrika is a
pack?](https://github.com/kamp-us/tea-fabrika/issues/3685#issuecomment-7825064958)
