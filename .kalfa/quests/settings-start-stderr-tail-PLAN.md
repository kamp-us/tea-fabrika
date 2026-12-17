# Plan: ticket 2790, the settings-start test waits for dev's last output, bounded, in place of a fixed 200 ms

Ticket https://github.com/kamp-us/tea-fabrika/issues/2790. Version: `next/` (`next/apps/fabrika`, test code only).
Branch `fabrikalfa/settings-start-stderr-tail`, checked against `origin/main` at `d3b6674` (PR
https://github.com/kamp-us/tea-fabrika/pull/2778 merged, PR https://github.com/kamp-us/tea-fabrika/pull/2788 merged).
Installed: effect 4.1.3 (patched), @effect/platform-node-shared 4.1.3.

**Doubt first (70%).** Slice 2 puts `dev()`'s home in the suite root and notes dev.ts's pid there, the pattern of
PR 2778. The ticket does not ask for it; the brief names the pattern. It lands whole on its own, so the lead can drop
it to a ticket with no change to slice 1.

```ts
// The whole idea, as a sketch. The bounded wait PR 2788 wrote inside `heard` moves to its own small file,
// and both `heard` and the settings-start test call it.
const { exit: code, text: said } = yield * afterExit(child.exitCode, output); // exit code, then the last bytes or the bound
```

## The answer

- The gap is the one PR 2788 closed for the reload wait: Effect's Node spawner resolves `exitCode` on Node's `exit`
  event, and Node fires `exit` before the pipes are always read to the end. Today the test sleeps 200 ms after the
  exit code (`src/settings-start.integration.test.ts:585-587`): always 200 ms spent, and still no proof it was enough.
- Reuse, do not copy. The reader and the bound already exist in `e2e/reload.test-support.ts` (`readStderr`,
  `STDERR_GRACE`, and the wait inline in `heard` at line 237). Lift the general part into a new
  `e2e/child-output.test-support.ts`: `readOutput`, `OUTPUT_GRACE` and `afterExit`. `heard` and the settings-start
  test both call it. No new helper beyond what PR 2788 built; it gets a file of its own and a name that fits.
- `dev()` in the settings-start test reads `child.all` with `readOutput` and hands back `ended`, which is
  `afterExit(child.exitCode, output)`. The test reads the second dev's exit code and its output from that one call.
- Existing laws already hold the reused piece: R5 holds the order and the bound (every plant in `afterExit` turns it
  red, through `heard`), R6 holds the reader. No new law. The call site itself has no law that can go red; see
  "Laws".

## Importing from e2e/ into src/: sound

- Precedent: `src/instance-wire.integration.test.ts:35` imports from `../e2e/p14.test-support.ts`, and
  `src/chaos.laws.integration.test.ts:11` from `../e2e/chaos-revoke.test-support.ts`.
- No lint stops it. `layer-rules.json` has no row for `next/apps/fabrika`, so `lint:layers` does not reach the app.
  Every export of the new file has a caller, so `lint:dead` stays green.
- Import the new small file, not `reload.test-support.ts`. That file pulls the reload world into the import: the
  libfabrika watcher, `@kampus/vitest/TestDatabase`, `src/table.ts`. Nothing breaks if the test imports it (it has no
  side effects at load), but a settings test that loads a reload fixture to get a 20-line reader says the wrong
  thing about where the reader belongs. 85%.

## Does `readStderr` fit reading `child.all`? No

`readStderr` reads any byte stream; nothing in it is about stderr. Passing `child.all` (stdout and stderr merged) to a
function named for stderr misleads the next reader, and `DevStderr` names dev, which the general piece is not about.
Rename on the move: `readStderr` becomes `readOutput`, `DevStderr` becomes `OutputReader`, `STDERR_GRACE` becomes
`OUTPUT_GRACE`. `heard` keeps its parameter named `stderr`, since there it is stderr. 85%.

Names checked with `rg` under `next/`: `Output` is taken (`libfabrika/src/runtime/Audit.ts:31`,
`email/Email.test-support.ts:533`), `ChildOutput` is a local type in `src/start-child.laws.integration.test.ts:293`.
`OutputReader`, `readOutput`, `afterExit` and `OUTPUT_GRACE` are free.

## How others do it

Read for PR 2788's plan (`.kalfa/quests/reload-stderr-tail-PLAN.md`, "How others do it"), still true:

- **Node.** `exit`: "child process stdio streams might still be open". `close`: emitted after the process ended and
  its stdio closed, "distinct from the 'exit' event, since multiple processes might share the same stdio streams"
  (https://nodejs.org/api/child_process.html). So `exit` is early, and `close` may never come.
- **Go's `os/exec`, `Cmd.WaitDelay`.** Bounds the wait on a child "that exits but leaves its I/O pipes unclosed"; the
  timer starts when Wait sees the exit (https://pkg.go.dev/os/exec). `afterExit` is that shape: the bound starts at
  the exit, and it reads when the pipe ends or the bound runs out.
- **Erlang/OTP.** A port's data and its `exit_status` are separate messages with no promised order
  (https://www.erlang.org/doc/apps/erts/erlang.html#open_port/2). An owner that wants all output waits for both.

New for this ticket, read in `@effect/platform-node-shared/src/NodeChildProcessSpawner.ts` (4.1.3):

- `all` is `Stream.merge(stdout, stderr)` (line 464). `Stream.merge` ends once both sides end, so the reader of
  `all` ends once both pipes are read to the end. That is what this test wants: neither pipe's tail is cut.
- On a nonzero exit, the spawner sends SIGTERM to the child's process group at once (lines 712-718,
  `killProcessGroupOnExit`). The second dev exits nonzero, so a process it started that still holds the pipe is
  told to end right then. The 1 s bound is spent only if such a process ignores that.

## The shape

Sketch. New file `next/apps/fabrika/e2e/child-output.test-support.ts`, the code moved from
`reload.test-support.ts:182-208` and the wait from its line 236-237:

```ts
// How a test reads a child process's output, and waits for its last bytes once the child has exited.
// Node reports a child's exit before its pipes are always read to the end, and a process the child
// started can hold a pipe open after it, so the wait for the last bytes is bounded (Go's Cmd.WaitDelay).
import { Array as Arr, Effect, Fiber, Stream } from "effect";

/** A child's output as a reader reads it. */
export interface OutputReader {
  /** Everything read so far. */
  readonly text: Effect.Effect<string>;
  /** Ends once the reader has read the last byte, or failed. Never ends while any process holds the pipe. */
  readonly closed: Effect.Effect<void>;
}

/** Reads `bytes` in a fiber of the scope. `chunks` grows as the reader reads, and `closed` ends with the
 *  reader, once the stream has ended or failed. */
export const readOutput = Effect.fnUntraced(function* <E>(bytes: Stream.Stream<Uint8Array, E>) {
  const chunks: Array<string> = [];
  const reader = yield* Effect.forkScoped(
    Stream.runForEach(Stream.decodeText(bytes), (text) => Effect.sync(() => chunks.push(text))),
  );
  const output: OutputReader & { readonly chunks: ReadonlyArray<string> } = {
    chunks,
    text: Effect.sync(() => Arr.join(chunks, "")),
    closed: Effect.asVoid(Fiber.await(reader)),
  };

  return output;
});

/** How long the wait gives the reader to finish after the child's exit arrives. */
export const OUTPUT_GRACE = "1 second";

/** The child's exit, then its output: once the reader has ended, or OUTPUT_GRACE after the exit,
 *  whichever comes first. A failed exit fails at once, with no wait. */
export const afterExit = <A, E>(exit: Effect.Effect<A, E>, output: OutputReader) =>
  Effect.gen(function* () {
    const ended = yield* exit;
    yield* output.closed.pipe(Effect.timeoutOption(OUTPUT_GRACE));

    return { exit: ended, text: yield* output.text };
  });
```

`heard` in `e2e/reload.test-support.ts` takes `stderr: OutputReader` and its Done branch becomes:

```ts
Effect.catchTag("Done", () =>
  Effect.gen(function* () {
    const { exit: end, text } = yield* afterExit(
      exit.pipe(Effect.match({ onSuccess: ..., onFailure: ... })), // as today, so it never fails
      stderr,
    );

    return yield* DevExited.make({ end, stderr: tail(text) });
  }),
),
```

`cli` calls `readOutput(child.stderr)`; its return still names `stderr: stderr.chunks`. `reload.test-support.ts`
drops `DevStderr`, `readStderr` and `STDERR_GRACE`, and its `Fiber` import if nothing else uses it.

In `src/settings-start.integration.test.ts`, `dev()` (line 514) becomes, as a sketch:

```ts
// stdout and stderr together, read as they come.
const output = yield * readOutput(child.all);

return { child, output: output.text, ended: afterExit(child.exitCode, output) };
```

and lines 584-588:

```ts
const second = yield * dev(port, { UNRELATED_TOKEN: word });
const { exit: code, text: said } = yield * second.ended;
expect(code).not.toBe(0);
```

The `Ref` import goes if nothing else uses it (lines 30, 554). `first.output` keeps its live text for the ready loop.

Decided here, one line each:

- `afterExit` takes the exit and gives the exit and the text together, rather than a `drained(output)` the caller
  runs after the exit: the bound then starts after the exit by construction, not by each caller's order. 85%.
- A failed exit fails at once with no wait: `heard` never passes one (it matches first), and in this test a signal
  kill already fails the test with the spawner's error. 85%.
- One bound for both callers, 1 s, as PR 2788 chose. 80%, for its reasons; here the spawner's group kill on a
  nonzero exit makes the full bound even rarer.
- R6 stays in `reload.test-support.test.ts` with its import changed, rather than moving to a new test file: one line
  in place of a moved block, and its describe ("the reader of dev's stderr") still says what it reads there. 70%.

### Slice 2: the dev home in the suite root (PR 2778's pattern)

`dev()` makes its home with `fs.makeTempDirectoryScoped({ prefix: "t664-dev-" })`, a bare temp folder no sweep
removes, and starts dev.ts without noting its pid. A Vitest worker killed mid-test (the case PR 2778 fixed for the
P14 fixtures) leaves both behind. As in `e2e/p14.test-support.ts:172-262`, sketch:

```ts
const root = yield * SuiteRoot.provided;
const folder =
  yield *
  Effect.acquireRelease(root.folder("t664-dev-"), (dir) =>
    fs.remove(dir, { recursive: true, force: true }).pipe(Effect.ignore),
  );
const child = yield * ChildProcess.make(/* as today */);
// Released first (scopes undo in reverse): stop dev.ts, then drop the note, so a dev.ts that outlives
// its release stays noted for the sweep.
yield *
  Effect.acquireRelease(root.note(child.pid), () =>
    child
      .kill({ forceKillAfter: "3 seconds" })
      .pipe(Effect.ignore, Effect.andThen(root.forget(child.pid))),
  );
```

The package's `vitest.config.ts` already loads the suite root's globalSetup for every test file, this one included.

## One value traced through

The second dev finds port P taken. It prints `instance.port ... taken` on stderr and exits 1. The last line is still
in the pipe when Node fires `exit`.

1. `second.ended` runs. `child.exitCode` resolves to 1 at time T, on Node's `exit`.
2. Today: the test sleeps 200 ms, then reads. On a quiet box the line arrived at T + 2 ms and 198 ms were wasted; on a
   loaded box it may not have arrived at all.
3. After the fix: `afterExit` awaits the reader of `all`. The spawner has sent SIGTERM to dev's group on the nonzero
   exit, so nothing holds either pipe. At T + 2 ms both pipes end, `Stream.merge` ends, the reader fiber ends,
   `closed` succeeds.
4. `afterExit` reads the text, which now holds the `instance.port` line, and gives `{ exit: 1, text }` at T + 2 ms.
5. Had a process dev started ignored SIGTERM and held a pipe: `timeoutOption` gives `None` at T + 1 s, and the test
   reads what arrived by then.

## Laws

No new law. The reused piece is held where it lives:

| Id       | Law (file)                                                                                                                                                         | Kind              | Inputs                     | Plant now in `afterExit` or `readOutput` that turns it red                                                                                             |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------- | -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| R5       | dev's exit code arrives before its last stderr lines: `DevExited` names them, once the reader ends or the bound after the exit (`e2e/reload.test-support.test.ts`) | test, `TestClock` | (e), (f) of PR 2788's plan | Read `text` with no wait: (e), (f) red. Await `closed` with no bound: (f) red. Always sleep the bound: (e) red. Start the bound before `exit`: (f) red |
| R6       | `closed` ends only once the stream ends or fails, and `text` then holds every byte, cut at any point (same file)                                                   | test              | parts, cuts, fails         | `closed` from a fiber other than the reader's; `text` read from a buffer the reader does not fill; a decode that drops a split character               |
| R2 to R4 | unchanged                                                                                                                                                          | test              | (a) to (d)                 | unchanged                                                                                                                                              |

R5 reaches `afterExit` only through `heard`. That holds as long as `heard` calls it; a `heard` that inlined its own
wait again would leave `afterExit` with no law. The review checks that `heard` calls it; I lean no on a second
`TestClock` law on `afterExit` alone, since it would repeat R5 line for line. 75%.

What can go red for the call site in `settings-start`: nothing reliable. A plant there (read `second.output` right
after `exitCode`, or read `child.stdout` alone) loses the tail only when the last bytes land after `exit`, which a real
dev.ts does at random. Forcing that order takes a stand-in child: a parent that exits 0 while a process it started
writes a line 100 ms later and holds the pipe. That law would hold Node and Effect's merge, not this call site, so it
would not catch either plant above. I lean no on it (75%). The call site's guard is its shape: `dev()` hands the
exit code and the drained text out of one call, so the plain way to read them is the right one.

Kind: test. The rule is about order in time between two fibers; no type or lint rule can see it.

## Generators

None new. R5 keeps PR 2788's (e) "the reader ends inside the bound" and (f) "the reader never ends".

## Files

| File                                                       | Change                                                                                                                                                                                    | Product lines expected                |
| ---------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------- |
| `next/apps/fabrika/e2e/child-output.test-support.ts`       | new: `OutputReader`, `readOutput`, `OUTPUT_GRACE`, `afterExit`                                                                                                                            | 0 (test support, about 45 lines)      |
| `next/apps/fabrika/e2e/reload.test-support.ts`             | drops `DevStderr`, `readStderr`, `STDERR_GRACE`; `heard` takes `OutputReader` and calls `afterExit`; `cli` calls `readOutput`                                                             | 0 (about -25 lines; 394 now)          |
| `next/apps/fabrika/e2e/reload.test-support.test.ts`        | import `OUTPUT_GRACE` and `readOutput` from the new file; R5 and R6 use the new names; header comment unchanged in meaning                                                                | 0 (about 4 lines; 342 now)            |
| `next/apps/fabrika/src/settings-start.integration.test.ts` | slice 1: `dev()` reads `child.all` with `readOutput` and gives `ended`; lines 584-588 use it; drops the sleep and the `Ref` use. Slice 2: home in the suite root, pid noted and forgotten | 0 (about +5 lines, then +10; 600 now) |

Every file stays far under the 1,000-line cap. Not touched: anything outside `next/apps/fabrika/e2e/` and this one
`src/` file.

## Size

1. Slice 1, the bounded wait. Add `child-output.test-support.ts`, move `heard` and `cli` onto it, change the two
   imports in the reload laws, then change `dev()` and the second dev's read. R2 to R6 stay green throughout; the
   type check holds every renamed name. About 75 changed lines over 4 files, about 1 agent hour.
2. Slice 2, the suite root for `dev()`. About 10 lines in one file, about half an agent hour.

Checks: `pnpm format`, `pnpm lint`, `nice -n 15 pnpm exec vitest run e2e/reload.test-support.test.ts
e2e/suite-root.test.ts` from `next/apps/fabrika`, then `nice -n 15 pnpm exec turbo run test typecheck --affected`.
`src/settings-start.integration.test.ts` starts real dev.ts and workerd processes and signals them on scope close, so
it runs on a cloud box or in CI's scheduled integration leg (`.github/workflows/scheduled.yaml`), never on the laptop.

## Glossary

No new domain words. `OutputReader`, `readOutput`, `afterExit` and `OUTPUT_GRACE` are test-support names. "Grace"
already means a bounded wait in test code (`src/memory-replace.laws.integration.test.ts:45`, PR 2788's bound).

## What this cannot tell us

- Whether 1 s is always enough on a busy CI box. A miss gives a shorter text, so a red `toContain("instance.port")`
  with the text in its message, never a hang.
- No law turns red on a wrong read at the settings-start call site; see "Laws".

## Findings

- `src/settings-start.integration.test.ts:575-579` waits for the first dev's ready line by reading its whole output
  every 100 ms, up to 1,200 times: a fixed poll, the same kind of guess. A stdout line queue, as `cli` in
  `e2e/reload.test-support.ts:315-323` builds, would answer on the line itself. Not fixed here.
- The same file's other homes, `home` (`t664-start-`, line 68) and `instrumented` (`t753-worker-`, line 305), are bare
  temp folders too. `instrumented` starts workerd through `localInstance` from inside the worker, so a killed worker
  leaves it running. Slice 2 covers only `dev()`. Not fixed here.

## Open questions

For the lead, not the owner: keep slice 2 (the suite root for `dev()`) in this PR, or ticket it? My lean: keep it,
70%. It is the brief's named pattern, small, and in the one file the ticket already touches.

None for the owner. Every call above picks how the code does what the ticket and PR 2788 already chose.
