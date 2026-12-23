---
"@kalfa/os": minor
---

`kalfa project serve` loads the scripts of its packs, and a member starts one from a room as they start a program. A job of a script keeps its id when the project opens again. After an update that changes something it uses, it waits, and it goes on by itself once a `kalfa` with those versions runs again. For each program that did not load, `serve` first prints a line with state `unloaded`, the reason and what would load it, and the project opens without it: a script that names a role with `use @role`, one with a step that a running program could serve, and one with a fault. One script that cannot be read no longer closes the whole project. A start line that names a script is refused, and the refusal says what to type in a room instead. `prepare` has the new required limit `scripts`: the project, its computer and the runner that the packs' scripts load with.
