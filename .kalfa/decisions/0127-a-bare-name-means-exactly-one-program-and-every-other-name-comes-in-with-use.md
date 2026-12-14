# A bare name means exactly one program, and every other name comes in with `use`

At fabsh's prompt a person starts a program by typing its bare name, and a script names programs it did not write. We
decided that a bare first word means exactly one program, looked up in this order: a name this session brought in with
`from` (the person's `profile.fab` included), then `/bin`, then every pack. In the packs exactly one match starts, and
two or more are refused with both paths shown. There is no search order among packs and no path setting. A script brings
every outside name in with `from <room> use <names>`, programs in `/bin` included. We chose this because programs exist
only in `/bin` and `/packs` (0123), so the rooms to search are known, and because three earlier builds here refuse a
duplicate name and never order one, while Unix orders and shadowing is its known trap.

## Considered Options

- A search path kept in `/etc`, and before it the `from` lines of a profile used as the path: both dropped. No path
  setting exists.
- A bare name that finds a script file, with `land --ticket 7 as t7` short for `flow land.fab --ticket 7 as t7`:
  replaced. The short form found a file by a bare name, and the long form put the file in by position. The day a pack
  ships a program named `land`, the same line would start something else and nobody would be told. Unix keeps the
  current folder off its search path for this reason, Erlang cannot call a file until it is loaded, and Discord has no
  command until someone registers it.
- `from /public/land-7 use land` for a script in the room the person is in: refused, because it repeats the path of the
  room the person is already in.
- An alias on the `use` line, as Python and JavaScript have: not taken. It would reopen the ruling that `use` takes no
  `as`.
- Only the lone dot as a relative path, for good: refused. Relative paths belong to the design.

## Consequences

- A script file is brought in with a `use` line, like any other outside name, and after that its name works wherever a
  program's name works. A bare name never finds a file by itself.
- `use land`, with no `from`, means from the room the line is in. `from . use land` is the same thing written out, and
  `from <full path> use <names>` is for any other room.
- A relative path starts from the room the line lives in: the prompt's room, or for a script or a profile the room its
  file sits in. It never starts from the room a script was started from, so one script means the same thing in every
  room.
- The first build has the lone dot only. Longer relative paths, such as `./lib` and `..`, wait.
- The `use` line takes no `as`: `as` appears only where a process starts.
- There is no alias. When two brought-in programs share a name, the second `use` is refused with both paths, and the
  script starts one of them by its full path on its step line.
- Listing a new pack can break a bare name that worked yesterday, loudly. A pack can never take a `/bin` name at the
  prompt. A person's own `from` line can, for that person.
- `use` is a word that can start a line, so no program can be named `use`.
- Two people in one room can mean different things by the same bare word, because a `use` line belongs to the person's
  session.
- The config key `from`, which says where a pack comes from (0114), is to be renamed `source`, so the script's `from` is
  the only `from`. This is agreed in shape, and 0114 and the Packs glossary still say `from`.

The full answer, with its traces, is in [What is fabsh's folder tree, and how does a bare name resolve at the
prompt?](https://github.com/kamp-us/tea-fabrika/issues/3571#issuecomment-7691006706).
