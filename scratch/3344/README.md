# Scratch material for ticket 3344

Never merge this branch. It holds the trial fixes, probes and printed results behind the plan of
[End hosted children in reverse order across wakes](https://github.com/kamp-us/tea-fabrika/issues/3344).
None of it is law code: most probes print and assert nothing. They import by relative path, so copy a file
to the folder named below before you run it, and remove it after.

| Here | What it is | Where it runs |
| --- | --- | --- |
| `t3344-model.mjs`, `t3344-nested.mjs` | the two exhaustive searches of the plan and amendment 1 | `node <file>` |
| `ScratchBase*.test.ts`, `ScratchLocal.test.ts` | probes behind the first plan, at 0d8654e9f | `kalfa/program/src/cloudflare`; `ScratchLocal` in `kalfa/os/src` |
| `ScratchRegistered.integration.test.ts`, `scratch-registered-worker.test-support.ts` | the hosted registry on local workerd | `kalfa/program/src/cloudflare` |
| `stop/` | a stop at every point of a start or restart (amendment 6), at 7e5c758c | `kalfa/program/src/cloudflare` |
| `f9/` | a stop between messages (amendment 7), its trial fix `runner-f9.diff`, at ddb74b7dd | the same; `ScratchLocalF9` in `kalfa/os/src` |
| `a8/` | answers, timers and resent calls (amendment 8), the wider trial fix `runner-f9-ext.diff`, at 197e249d1 | the same; `ScratchLocalAnswer` in `kalfa/os/src` |
| `reader-at-release.diff` | the first sketch of the reader change, now on main as pull request 4149 | not needed |
| `offline.sh` | runs a command with loopback only, and stops if any other network is there | any folder |

Each `Scratch.family.test-support.ts` belongs to the probes in its own folder. The trial fixes carry
switches for the planted faults. Do not ship them.
