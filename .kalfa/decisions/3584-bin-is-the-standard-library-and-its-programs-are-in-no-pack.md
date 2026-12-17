# `/bin` is the standard library, and its programs are in no pack

Decisions 0019 and 0114 say every program is in a pack. kalfa (0162; this line said fabOS) has programs every user needs before any pack is listed,
such as fabsh itself, `flow` and `join`. We decided that `/bin` is the standard library, like a real `/bin`: it is what
every user has once the system is installed, only the system writes it, and its programs are in no pack. The word pack
stays Fabrika's word for a bundle a project lists. A script still brings a `/bin` program in the way it brings in any
other, `from /bin use join`. No built-in skips that rule, as Unix keeps its own tools in `/bin`.

## Consequences

- 0019 and 0114 each get one line: every program is in a pack, except the programs in `/bin`, which the system installs.
- At the prompt `/bin` is searched before the packs (0127), so a pack can never take a `/bin` name there.
- Still open: whether `/bin` is the core pack's room. 0114 names a core pack, and pack is Fabrika's word while fabsh is
  kalfa's.

The full answer, with its traces, is in [What is fabsh's folder tree, and how does a bare name resolve at the
prompt?](https://github.com/kamp-us/tea-fabrika/issues/3571#issuecomment-7691006706).
