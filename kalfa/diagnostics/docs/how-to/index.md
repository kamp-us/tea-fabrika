# How-to guides

Each guide gets one job done. It assumes you have reported a diagnostic before; if not, start with the
[tutorial](../tutorials/first-diagnostic.md). For every field and rule, see the [reference](../reference/index.md).

- [Hide an error's cause](./hide-a-cause.md): keep a cause that may quote a value out of every log, socket and file,
  with the fixed text `<redacted>` written in its place.
- [Show a diagnostic's line](./show-a-diagnostic.md): provide the `Diagnostics` service in a command, print each
  diagnostic as one line a person reads, and pick the exit code.
- [Carry a diagnostic on an error](./carry-a-diagnostic.md): let a typed error say which diagnostic it is, and report
  it where the error is handled.
- [Test what was reported](./test-reports.md): check in a test which diagnostics a program reported.
- [Write a message and a hint](./write-a-message.md): the words of a diagnostic.
