---
"@kalfa/fabsh": minor
---

An argument in a script's `args` line can have a type and a default together, as
`--age review.age = @config.maxAge`. A reading gives them as `type` and `default` of the argument, in
place of one `source`. `inspectScript` accepts a default an actor of the project can answer, and lists
it in `defaults`. `checkGiven` checks a start that leaves such an argument out. `checkArgs` and
`checkScript` still want every argument. `cannotAnswer` says why an actor cannot answer a default, and
`typeText` and `valueText` write a type and a value as a line would.
