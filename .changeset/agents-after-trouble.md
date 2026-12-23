---
"@kalfa/agents": minor
---

A job goes on by itself after trouble that passes.

- An answer that could not be told is told later, whatever stopped it. While its person has no access it is tried less and less often, down to once in 5 minutes.
- A change of the settings waits while the project is away, or while its agent is not up yet, and is then made. When its person loses access while it waits, it is refused, that person hears it, and the job's next prompt goes on. `Host.authorize` gets `"setting"` for such a change.
- After a first start that failed, the next prompt of the job starts again. So does the next request after a harness that ended before anything was asked of it. A harness that fails at `initialize` is not started again.
- A tool call is checked for the people behind the turn that runs, not behind the session's first one.
- `takeUp` is for a process that starts again. It goes on with every request that waited for its turn as the last process ended, and opens the job's session again where it needs one. It tells saved answers again. A new prompt for a session of an earlier process still needs `reopen`.
- `stopOver` stops each start that the project says is over.
