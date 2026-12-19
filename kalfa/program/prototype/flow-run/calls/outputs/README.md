# Try land.fab at a prompt

This is a local [fabsh experiment](./fabsh.ts). It checks two real scripts and traces their arrows
with sample work. No GitHub login, agents or real merges are involved. Run from the root of this
experiment branch with the workspace dependencies installed and Node 26.

```sh
node kalfa/program/prototype/flow-run/calls/outputs/fabsh.ts
```

Add `--demo` to replay the first example. For the interactive version, enter these lines at
`land-7>`. The prompt belongs to the sample room. Leave it out when typing.

```fab
use land
land --ticket 7 --builder @forge --reviewer @scout as t7
```

The first line makes [land.fab](../replies/land.fab) available in this prompt. The second starts
one run and calls it `t7`. The indented lines show what the script did. Look for this rule in the file.

```fab
@reviewer: changes  -> @builder.fix max 2
                       then -> ? -> @builder.fix
```

The first two reviews send their notes straight to the builder. The third asks for yours.
At the prompt, type your own notes or try this line.

```fab
@t7 fix --notes "rename the flag to --dry-run"
```

The line `inputs fix builder.fix` passes your notes through the public input on `t7`.
The review still needs to pass. The sample reviewer approves the next push and the merger reports
`landed`. The end of the transcript shows where the final answer came from.

```text
  @builder: pushed -> @ci.check  // c4
  @ci: passed -> @reviewer.check
  @reviewer: approved -> @merger.ready
  @merger: landed -> done!
  @t7 finished with done {"head":"c4"}
```

Try the same run again. While it waits, send `@t7 finished --head c4`. The prompt refuses that
input and still waits for notes. Use `stop @t7` to stop the waiting run. Ctrl-D leaves the trial.

## One read can also finish

[read_ticket.fab](../endings/read_ticket.fab) asks the shared Tracker once and returns either
`found { brief }` or `missing { why }`. Try both in the same prompt. Ticket 7 exists in the sample.

```fab
use read_ticket
read_ticket --ticket 7 as first
read_ticket --ticket 8 as second
```

Compare the first result with a direct named call to the same Tracker.

```fab
@tracker read --ticket 7 as lookup
```

The [prompt reader](./line.ts) handles this subset of the language. Each start reads its script
from disk and uses the prototype checker. The prompt supports named runs and a public input while
a run waits for notes. It does not implement a real room, permissions, concurrent work inside a
run, persistence, budgets or the complete shell. The trace format is a choice for this trial.

## Who finishes when Build pushes?

The [builder](../portable/Build.ts) accepts `fix` and reports `pushed` or `stuck`. It declares no
final answers. The [script version](../replies/build.fab) reports those same events and stays alive.
[Landing](../replies/land.fab) checks every push. A merge returns `done { head }`. If the builder
gets stuck again after its one automatic retry, landing returns `stopped {}` and ends its steps.

The [reader](../endings/read_ticket.fab) has a different lifetime. One reader can finish with
`found!` or `missing!` while Tracker keeps running. In each case the script that declares the
`outputs` owns those endings.

The [earlier walkthrough](./try.html) also shows a replay and a stuck builder.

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
