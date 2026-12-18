# Can both builders describe the same replies?

**Throwaway experiment.** [Build.ts](./Build.ts) and [build.fab](./build.fab) both accept `fix { notes }`.
Either can report `pushed { head }` or `stuck { why }` and stay alive. A push can also happen on startup.
The [scope ruling](https://github.com/kamp-us/tea-fabrika/issues/3511#issuecomment-7854653205) allows a reply
promise on an input. The API spelling, inference and delivery checks below are proposals.

## Try it

Open [the standalone walkthrough](./try.html) in a browser. It includes both source listings.
Run two fixes with the same notes. After the restart, replay the first push. The second fix still waits.
Then start over. After the restart, open **Try any action** and choose **Report c2 again for 42**.
This time the right builder makes a fresh report for the right fix but names the earlier commit.
Matching the sender and send alone accepts it. A flow that needs proof of a new push needs evidence from that push.

With the workspace dependencies installed, run these commands from the repo root.

```sh
pnpm --dir kalfa/program exec tsc -p prototype/flow-run/calls/replies
node kalfa/program/prototype/flow-run/calls/replies/compare.ts
```

## What was checked

- In [the TypeScript experiment](./program.ts), `Program.replies` annotates a real Effect input schema. The four
  maps remain. The input selects permitted replies from the event schemas. A normally returning handler for this
  input supplies one of those typed values. [Six negative examples](./negative.ts) include using plain notes as a
  commit and returning an otherwise valid progress event from a fix. There is no public input for reporting a push.
- The script uses the earlier prototype parser and [ending checker](../endings/compile.ts). The checker had
  rejected every repeated ordinary event name. It now accepts several routes to one ordinary event when the
  projected field names and fixture types agree. It still rejects mixing an ending with an ordinary event.
- [The path check](./paths.ts) starts at `inputs fix researcher.fix` and follows only the possible replies for
  each input in [the stage fixtures](./stages.ts). It reaches one push and four ways to get stuck. A fifth way
  to get stuck, a missing ticket at startup, belongs to the initial read. Reversing the arrows leaves the result
  unchanged. This check declines to infer a promise through a missing declaration, a cycle, a question, a cap,
  multiple arrows for one reply or an ending. Those cases need separate reasoning. Ordinary scripts retain their
  existing rules.
- [The comparison](./compare.ts) separately checks the public argument, input, event and ending schemas and the
  possible reply names for `fix`. This trial requires equal sets. Narrowing to only `stuck` fails that equality
  check even though both public events still exist. Whether a narrower promise is a valid general replacement
  remains open. Ending on the first push also fails, even though the old caller check alone accepts it.
- Both declarations then compile under the same pack name in [the current landing example](./land.fab), copied
  from [the guide](https://github.com/kamp-us/tea-fabrika/blob/8a3b43fa8c44c879a4a32f8697222069ba0d9f89/.kalfa/guidelines/programs/fabsh.md#the-land-script).
  The caller keeps all 12 edges, including the question after two automatic review fixes. A [second caller](./try_once.fab)
  handles a stuck builder by stopping immediately. Its five edges stay the same. Both callers already require Tracker
  and the GitHub listener.

## What this cannot show

The experiment compares declarations and wiring. The two implementations can behave differently. A script stage
might never answer. A missing ticket leaves the researcher with no brief, so a later fix cannot assume study ran.
The declarations alone cannot prove what the researcher does then. In TypeScript both a handler that throws and
a handler that keeps returning the initial commit type-check. The [local turn](./turn.ts) uses scripted results.

The browser simulates two sends by the same process and saves state in memory. It trusts the supplied process
identities. It runs neither builder, performs no GitHub writes and cannot prove crash recovery. How to verify the
origin of each reply and each commit, and how a TypeScript program declares project dependencies, remain open.
