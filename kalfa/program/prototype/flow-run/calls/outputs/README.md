# Who finishes when Build pushes?

[Open the walkthrough](./try.html). Run **Two fixes** through the merge. Then try **A stuck fix** or
**No answer**. A replay lets you see the difference between a new push of the same commit and an
old event arriving twice.

The [builder](../portable/Build.ts) accepts `fix` and reports `pushed` or `stuck`. It declares no
final answers. The [script version](../replies/build.fab) reports those same events and stays alive.
[Landing](../replies/land.fab) checks every push. A merge returns `done { head }`. If the builder
gets stuck again after its one automatic retry, landing returns `stopped {}` and ends its steps.

The [reader](../endings/read_ticket.fab) has a different lifetime. One reader can finish with
`found!` or `missing!` while Tracker keeps running. In each case the script that declares the
`outputs` owns those endings.

## Reproduce the comparison

With the workspace dependencies installed, run from the repository root.

```sh
pnpm --dir kalfa/program exec tsc -p prototype/flow-run/calls/outputs
node kalfa/program/prototype/flow-run/calls/outputs/trace.ts
```

[The driver](./trace.ts) reads the plain Build declaration as JSON and checks the landing script.
It uses the same builder instance for both review fixes. It runs [a direct handler](../portable/direct.ts)
and [a Tea machine](../portable/elm.ts) with identical work. Both follow the same checked arrows.

| Scripted behavior                                             | Commits sent to CI | Final answer from landing |
| ------------------------------------------------------------- | ------------------ | ------------------------- |
| Two fixes, then merge                                         | a1, a2, a3         | `done { head: a3 }`       |
| Second fix pushes the same commit again                       | a1, a2, a2         | `done { head: a2 }`       |
| Second fix and retry both get stuck                           | a1, a2             | `stopped {}`              |
| [A handler stays silent](../portable/silent.ts) after startup | a1                 | None                      |

## What this cannot show

The browser simulates the examples. The driver uses the prototype checker and real TypeScript handlers,
with scripted work, CI, review and merge. It keeps event positions in memory to spot replays. No
live service receives a message. These examples assume a single active fix at a time. They cannot prove
which fix caused an event, that the work was done or that the runner can recover after a crash.

An ordinary send makes no promise to return a specific event. A caller needing that guarantee would still
need [independent evidence from the provider](https://github.com/kamp-us/tea-fabrika/issues/3511#issuecomment-7854653205).
No new input annotation or language rule is used here.
