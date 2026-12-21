---
"@kalfa/program": minor
---

Program declarations can share `Program.PositiveInt` for safe integers greater than zero and
`Program.NonBlankString` for text containing a non-whitespace character.

Use `Program.retryWhile` to wait for an idempotent request to settle without consuming restarts.
