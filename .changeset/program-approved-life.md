---
"@kalfa/program": minor
---

A process that ran out of restarts and kept its registration can be given one more life. The host
saves an approval that names the next pid, and the process goes on under that pid with its id,
arguments, journal and children: the interrupted step runs first, and it has no automatic restart
until that step is done. A host hears of each such process through the installation guard's
`exhausted`. `ProcessLedger.isHeld`, `canBeHeld` and `settled` read its state.
