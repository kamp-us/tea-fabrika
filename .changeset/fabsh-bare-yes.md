---
"@kalfa/fabsh": minor
---

A line can end an argument list with a bare `--yes`, or hold it anywhere among the arguments. A program that declares
`yes` as `Schema.optionalKey(Schema.Literal(true))` gets `true`. Any other program refuses the line. `--yes` never takes a
value, so `--yes now` is refused for every program. All other arguments still need a value.
