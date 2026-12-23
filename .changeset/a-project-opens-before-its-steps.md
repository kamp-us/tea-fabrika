---
"@kalfa/program": minor
---

`ProcessLedger.recover` no longer waits for what a restored process asks of others. It waits until everything of the process's own is read and checked, and goes on when the program's own code begins, whether that is a step that was cut or an `init`. So a host that is quiet or away holds up no open. A process may still finish its cut step after the open: `whereis` answers none until then, mail for it is kept, and a fault that ends it is saved on its record or reported. Saved requests of a deferred tool are checked before the cut step runs again. A saved state is still read when the program first asks for it. One that does not fit the program does not fail the open, stays as it was saved, and is now reported. For a saved state, or a saved tool answer, that does not fit the program, the report names the process and the state or the tool, and never the value.
