---
"@kalfa/fabsh": minor
---

An argument in a script's `args` line can have a type and a default together, as
`--age review.age = @config.maxAge`. A reading gives them as `type` and `default` of the argument, in
place of one `source`. `inspectScript` accepts a default an actor of the project can answer, and lists
it in `defaults`. `checkGiven` checks a start that leaves such an argument out. `checkArgs` and
`checkScript` still want every argument. `cannotAnswer` says why an actor cannot answer a default, and
`typeText` and `valueText` write a type and a value as a line would.

An argument in `args` with no default must be given at every start, also when each step that takes it could do
without it. Before, a start could leave it out, and the script then refused its own steps. That
also holds for an argument no step takes: `args --age key.age`, where `key.age` is optional and no step takes `$age`,
ran without `--age` before and is refused now.
