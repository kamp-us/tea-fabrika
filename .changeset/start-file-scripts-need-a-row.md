---
"@kalfa/os": minor
---

A line of the start file can start a script, which then begins its steps by itself. It needs a reviewed row in the project's `kalfa.toml`: `subject = "program:X"`, `relation = "step_runner"`, `object = "steps:X"`, where X is the script's place under `/packs`. Each script that it calls needs a row too. Without its rows the line is refused, and the refusal names each missing row. Once a row is taken away, the script starts and sends nothing more, and it goes on when the row is back. The row lets a script send to its own steps only.
