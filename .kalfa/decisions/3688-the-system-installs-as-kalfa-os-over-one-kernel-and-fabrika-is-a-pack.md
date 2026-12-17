# The system installs as `@kalfa/os` over one kernel, and Fabrika is a pack

The system was called fabOS, rooms and pack loading were libfabrika's (3549), and the permission check had no settled
place. The code had also grown into two islands: all of `fabrika/` imports one kalfa package that is not tooling,
`@kalfa/config`, and no package's code imports `@kalfa/program`. We decided on one install over one kernel.
`@kalfa/os` is the package a person installs: the app, the `kalfa` command, the programs in `/bin`, and the place
packs are found and loaded. Under it sits `@kalfa/kernel`, the part no program can swap out (3585): processes, the
tree, rooms and the door. The kernel calls the door at every way in and holds no rules. `@kalfa/os` plugs in Identity
and Permissions, and the kernel does not start without them. Every program imports only `@kalfa/program`, and Fabrika
is one pack on this system, `@kalfa/fabrika`. We chose this because a check that sits above the kernel can be skipped
by any code that holds the kernel, and because the tree, rooms and the door are exactly what no program may swap out.

## Considered Options

- A library between the install and the kernel, holding the tree, rooms and the door check: dropped. Its one real job
  was the check, and a check above the kernel can be skipped.
- Rules inside the kernel: rejected. Who someone is and what they may do stay Identity's and Permissions' (3460), so
  the kernel asks and never decides.
- Rooms and pack loading in libfabrika, as 3549 had it: dropped. A room is part of the core design (3593), and Fabrika
  is itself a pack now, so something under it has to find and load it.
- Fabrika as the app that owns the window, built on libfabrika as its library (0045): dropped for Fabrika as the
  factory pack. The system is useful before any factory is listed.
- **fabOS** as the system's name: dropped. It is also the name of a German research project on an operating system
  for factories, and the `@fabos` scope on npm belongs to someone else.
- **kalfa OS** as the only name, never bare kalfa: dropped. It is two words in every sentence, so it stays as the
  long form.
- The plain package name `kalfa`: not possible. npm refuses it as too similar to `karma`, so every package stays
  under the `@kalfa` scope.

## Consequences

- **The system is called kalfa,** and kalfa OS where it has to be told apart from the loose packages. The word now
  means two things: small libraries any repo can use alone (1712), and the system built from them.
- **Only `@kalfa/os` holds the kernel.** A pack's programs, fabsh and the window import `@kalfa/program` alone.
- **The door is a service the kernel needs and never provides.** A build with no door does not compile, so the type
  checker holds the rule. A rule of this kind is settled the same way from here on.
- **Not built.** The kernel's code is inside `@kalfa/program` today, the words for the tree are in
  `kalfa/fabos/GLOSSARY.md`, and no package is named `@kalfa/os`, `@kalfa/kernel` or `@kalfa/fabrika`. Moving
  them is build work, and that glossary keeps its folder until then.
- 3549's test stands for kalfa and for the app. Its second line no longer gives libfabrika rooms and pack loading. What
  is left for libfabrika and for the rest of `fabrika/` is open in [What happens to libfabrika and the rest of
  fabrika/, now that Fabrika is a pack?](https://github.com/kamp-us/tea-fabrika/issues/3686).
- The first run still happens in fabrikalfa, which is this repo's running copy of `@kalfa/os`, as [Where does the
  first run happen, now that the system is one install and Fabrika is a
  pack?](https://github.com/kamp-us/tea-fabrika/issues/3685) rules.
- The design covers the first nine days of one person on one laptop. Alone, that person's one computer is the Mac, with
  a ledger of its own and no workerd (3682). This line said workerd runs on the laptop when there is no cloud account,
  which came from the brain being workerd everywhere, and 3682 replaced that.
- **Open with it.** A room made alone lives on that Mac, and moving a room to a team's computer has no design. Day one
  also rests on a runner outside workerd, which is not built (3682).

The full answer, with what was found and what it cannot tell us, is in [Which package holds rooms, messages to a room
and the permission check?](https://github.com/kamp-us/tea-fabrika/issues/3572#issuecomment-7804507118).
