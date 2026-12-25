# Follow-up to question 5: a preview through the declared door

Guess, written first: yes. If the step asks for outside work through the declared door in `lab/findings/v1/w-outside/`,
a preview opened with its own made-up worker can be run and rejected with the real recorder at 0.

## What happened

Not run. No test file was written. The task started at 07:50 UTC with a hard stop at 07:54, and setup alone
(`pnpm install --frozen-lockfile`, `npm install` in `lab/`, four setup scripts) takes longer than that.

The command that was meant to run, from `lab/`: `npx vitest run findings/v1/late/follow-q5/`.

What I read: the first 60 lines of `lab/findings/v1/w-outside/Deploys.ts`. It imports `submit` and `stop` straight
from `./worker.ts` as a module, and uses the kernel's `Command` for the outside work. I did not read far enough to
see whether the worker can be swapped per opened folder, or is fixed by that import. That is the point the test
must settle: if the worker is fixed by the import, a preview cannot bring its own, and the guess is wrong for
`Deploys.ts` as written.

## What this cannot show

Nothing about the question. The guess above is untested, and the one thing read hints it may be wrong.
