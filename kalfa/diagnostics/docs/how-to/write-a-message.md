# How to write a message and a hint

Use this when you write the words of a diagnostic. An agent acts on them first, and a person reads them second.

## The message says what is so

- Write it as a fact about the place: "The setting `service.prot` is not declared."
- Never quote text that must stay private, such as a secret's value. Name the place and the kind of thing found:
  "The token in `DEMO_TOKEN` is not valid." and not the token.
- Keep it short. The code's long text, given in `explain`, holds the detail.

## The hint says what to do next

- Every diagnostic has one. `report` refuses a blank hint.
- Name the next step: "Did you mean `service.port`?" or "Add a `# ` heading on the first line."
- When only a person can decide, the hint says so: "Ask the repo's owner which port to use."

## The code stays the same

The code, such as `config/unknown-setting`, names the diagnostic. Change a message's words freely; keep the code. A
code starts with the name of the subcommand that owns it.

See [`Diagnostic.Reported` in the reference](../reference/Diagnostic.md#reported) for the rules each field must pass.
