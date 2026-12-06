# People and agents are equal callers

A program's inputs are its whole API, as an OTP process's messages are, and a person and an agent reach them the same
way. A key binding, a palette pick, a typed fabsh word and an agent's tool call each end as one input sent to one
process. Who may send which input is a Permissions check, the same for both. We dropped "opened input", the list of
inputs a program opened to agents only, because it made agents a second kind of caller and did Permissions' job inside
Program. An agent acts for a human and can do no more than that human, so the check is enough. The design ticket is
https://github.com/kamp-us/tea-fabrika/issues/3313.

## Considered Options

- Keep opened inputs and add a matching list for people: rejected, because it is two lists for one question that
  Permissions already answers.
- A command word in Program, an input plus its title and keys: rejected, because from a program's side a command is
  just an input; how it is asked for belongs to the caller (Keys, Window, Agents).

## Consequences

- Supersedes decision 0066's line that a harness reaches its program "only through opened inputs". The harness reaches
  it through the program's inputs, lent as tools, and Permissions checks each call.
- `@kalfa/program/mcp` (designed in https://github.com/kamp-us/tea-fabrika/issues/1817, not built) takes no `open`
  list. Which inputs a session may call is a permission granted to that agent.
- Permissions' words have no relation yet for "may send this input to this process". The first build that needs it adds
  one.
- The target shape: a person writes a program, starts it locally, runs `kalfa program mcp <process name>`, and their
  agent calls its inputs as tools, under the same permissions as the person.
