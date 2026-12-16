# A name carries `@` wherever it is used, and is bare only where it is made

A name that points at something that exists carries `@` everywhere, also as an argument: `stop @t7`,
`land --ticket 7 --builder @forge --reviewer @scout as t7`. A name is bare only where it is made, after `as`. We chose
this so fabsh can check and complete any name on any line without knowing the program's arguments, and so a reader sees
which words are live things. Discord's mentions and Unix's job names (`%1`) mark a name the same way.

## Considered Options

- Bare names as arguments, with `@` only at the start of a line and in a message: we wrote lines this way before
  (`--builder forge`), and dropped it. fabsh would need each program's argument types to know that `forge` is a name,
  and a wrong name would show only when the program ran.

## Consequences

- One more character per name.
- The first word of a line that starts a program stays bare, as 0138 says.
- The examples in 0148 change with this decision.
- A program is not a process, so a program named as an argument stays bare. `help land` is help for the program `land`,
  and `help @land` is help for the process named `land`. In `summon git_bot as git_buddy`, `git_bot` is a program and
  `git_buddy` is a name being made, so both are bare.
- Nothing here is built. A throwaway terminal try refuses a bare name with one guess, and that try is not product code.
