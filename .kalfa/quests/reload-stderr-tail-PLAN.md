# Plan: ticket 2777, DevExited waits briefly for dev's last stderr bytes

Ticket https://github.com/kamp-us/tea-fabrika/issues/2777. Version: `next/` (`next/apps/fabrika/e2e`, test support
only). Branch `fabrikalfa/reload-stderr-tail`. Checked against `origin/main` at `f49f4c7fa` (PR
https://github.com/kamp-us/tea-fabrika/pull/2763 merged). Installed: effect 4.1.3 (patched), @effect/vitest 4.1.3,
vitest 5.1.2, Node 26.13.0.

```ts
// The whole idea, as a sketch. After dev's exit code arrives, wait for the stderr reader to end,
// but never longer than STDERR_GRACE, then read the text.
const end = yield* exit.pipe(Effect.match({ ... }));          // as today
yield* stderr.closed.pipe(Effect.timeoutOption(STDERR_GRACE)); // new: stderr's last bytes, or the bound
return yield* DevExited.make({ end, stderr: tail(yield* stderr.text) });
```

## The answer

- Node fires a child's `exit` before its pipes are always read to the end. Effect's Node spawner resolves
  `child.exitCode` on that `exit` event (`@effect/platform-node-shared/src/NodeChildProcessSpawner.ts`, the
  `handle.on("exit", ...)` that completes `exitSignal`, read by `exitCode`). So `heard` can read the stderr text before
  the reader fiber in `cli` has pushed the last chunk.
- Waiting for stderr to close is not safe alone: a process dev started (git from `RepositoriesGit`, the instance's own
  helpers) inherits the pipe and can keep it open after dev exits. Then the reader never ends.
- The fix is a bounded wait: after the exit code, wait for the stderr reader to end, for at most `STDERR_GRACE`
  (1 second), then read. It uses `Fiber.await` and `Effect.timeoutOption`, both stable in Effect 4.1.3. No new helper.
- `heard` takes stderr as one record `{ text, closed }` in place of a bare `Effect<string>`, so it can tell "read so
  far" from "the reader ended". `DevSilent` (dev still runs) reads `text` only and never waits.
- One new law, R5, on `TestClock`, with two classes: the reader ends inside the bound, and the reader never ends. It
  turns red on the early read the ticket names, and on four other wrong waits. R2 to R4 change only their stderr
  argument; R4's stderr now never closes, which also holds that `DevSilent` does not wait.

## How others do it

- **Node.** The `exit` docs: "When the 'exit' event is triggered, child process stdio streams might still be open."
  The `close` docs: "emitted after a process has ended and the stdio streams of a child process have been closed.
  This is distinct from the 'exit' event, since multiple processes might share the same stdio streams."
  (https://nodejs.org/api/child_process.html, events `close` and `exit`). That is the gap and the hang in two lines:
  `exit` is early, `close` may never come.
- **Go's `os/exec`, `Cmd.WaitDelay`.** The plain industry answer to this exact case: "it bounds the time spent waiting
  on ... a child process that exits but leaves its I/O pipes unclosed. The WaitDelay timer starts when ... a call to
  Wait observes that the child process has exited". With no bound, "I/O pipes will be read until EOF, which might not
  occur until orphaned subprocesses of the command have also closed their descriptors for the pipes"
  (https://pkg.go.dev/os/exec, `Cmd.WaitDelay`). This plan copies that shape: the bound starts at the exit, not
  before, and the read happens when the pipe ends or the bound runs out, whichever comes first. Go then closes the
  pipes; here the reader is scoped to `cli` and ends with that scope, so nothing extra is needed.
- **Erlang/OTP.** A port's `exit_status` and its data are separate messages, and the port docs leave the order of
  `eof` and `exit_status` unspecified (https://www.erlang.org/doc/apps/erts/erlang.html#open_port/2). An owner that
  wants all output waits for both. Same lesson, no bound offered there.
- **The repo.** `next/apps/fabrika/src/settings-start.integration.test.ts:586` handles the same gap with a fixed
  `Effect.sleep("200 millis")` after `exitCode` ("The output stream may still be draining after the exit"). A fixed
  sleep always costs its time and still has no proof it was long enough; see Findings.

## The shape

Sketch. All in `next/apps/fabrika/e2e/reload.test-support.ts`.

```ts
/** What dev wrote to stderr, as the wait reads it. */
export interface DevStderr {
  /** Everything read so far. */
  readonly text: Effect.Effect<string>;
  /** Ends once the reader has read the last byte, or failed. Never ends while any process holds the pipe. */
  readonly closed: Effect.Effect<void>;
}

/** How long the wait gives dev's stderr reader to finish after dev's exit code arrives. A process dev
 *  started can hold the pipe open, so the wait never waits for the pipe alone (Go's Cmd.WaitDelay). */
export const STDERR_GRACE = "1 second";

export const heard =
  <E>(
    lines: Queue.Dequeue<string, Cause.Done>,
    exit: Effect.Effect<number, E>,
    stderr: DevStderr,
    ms = 60_000,
  ) =>
  (accept: (line: string) => boolean): Effect.Effect<string, DevExited | DevSilent> =>
    takeUntilAccepted.pipe(
      Effect.catchTag("Done", () =>
        Effect.gen(function* () {
          const end = yield* exit.pipe(Effect.match({ ... })); // unchanged
          // dev's exit code can arrive before its last stderr bytes are read (Node's `exit` event).
          yield* stderr.closed.pipe(Effect.timeoutOption(STDERR_GRACE));
          return yield* DevExited.make({ end, stderr: tail(yield* stderr.text) });
        }),
      ),
      Effect.timeoutOrElse({
        duration: ms,
        orElse: () => Effect.flatMap(stderr.text, (text) => DevSilent.make({ stderr: tail(text) })),
      }),
    );
```

In `cli`, keep the stderr reader's fiber and pass it:

```ts
const reader =
  yield *
  Effect.forkScoped(
    Stream.runForEach(Stream.decodeText(child.stderr), (text) =>
      Effect.sync(() => stderr.push(text)),
    ),
  );
const nextLine = heard(lines, child.exitCode.pipe(Effect.map(Number)), {
  text: Effect.sync(() => Arr.join(stderr, "")),
  closed: Effect.asVoid(Fiber.await(reader)),
});
```

Decided here, one line each:

- `{ text, closed }` over a bare `Effect<string>` plus a separate fiber argument: one value says both facts about the
  one pipe, and `closed` as an `Effect<void>` lets the law use a `Deferred` with no real process. 85%.
- `Fiber.await` over `Fiber.join`: `await` never fails, so a reader that fails (a decode error) counts as ended and
  the wait goes on; `join` would turn it into a new failure of `heard`. 90%.
- `Effect.timeoutOption` over `Effect.timeout` plus a catch: it says "a timeout is a normal outcome" in one call, and
  it interrupts only the `await`, never the reader, so a later `DevSilent` or a law's own stderr check still sees
  the bytes that come later. 90%. (`.kalfa/patterns/effect-reach-for-what-ships.md`, the timeout row.)
- The bound starts after the exit code, as Go's does. Started earlier, a slow exit would eat it. 90%.
- 1 second for the bound. Node usually reads the last chunk within a few milliseconds of `exit`; the bound is spent
  only when another process holds the pipe, and that path is already a failure. 200 ms (the repo's other sleep)
  would also do; 1 second leaves room on a loaded CI box at no cost on the passing path. 80%.
- A module constant, not a `Context.Reference` and not a `heard` argument: `heard` is test support with one caller,
  the law reads the constant, and no caller needs another value. The pattern's "a limit is a `Context.Reference`"
  is for host code (`.kalfa/patterns/effect-state-and-time.md`, "Where it applies"). Not a setting: no person
  chooses it. 80%.
- The bound stays inside the `ms` deadline, as the exit wait does today. A wait that started near the deadline then
  reports `DevSilent` where dev had exited; the deadline is 60 s and the bound 1 s, so that window is small, and moving
  the Done branch outside the deadline would let a dev that closed stdout but never exits hang forever. 80%.

## One value traced through

dev fails at load and exits 1. It writes three stderr lines; the third, `Error: Cannot find package 'x'`, sits in the
pipe's buffer when `exit` fires.

1. stdout closes with no line. The stdout reader ends the queue; `heard`'s take fails with `Done`.
2. `exit` gives code 1 at time T. `end` is `{ _tag: "Code", code: 1 }`.
3. Today: `heard` reads `stderr` now and finds two lines. `DevExited.stderr` lacks the error line.
4. After the fix: `heard` awaits the reader. At T + 2 ms the reader pushes the last chunk and the pipe ends, so the
   reader fiber ends and `closed` succeeds. `heard` reads three lines and fails with `DevExited { end: Code 1,
   stderr: "...\nError: Cannot find package 'x'" }` at T + 2 ms.
5. Had a child of dev held the pipe: the reader never ends, `timeoutOption` gives `None` at T + 1 s, and `heard`
   fails with every line read by then.

## Laws

All in `next/apps/fabrika/e2e/reload.test-support.test.ts`, under `it.effect.prop` on `TestClock`, with the file's
own seed 119120 and `runsFor({ fast: 30, full: 200 })`. None starts a process.

| Id  | Law                                                                                                                                                                    | Kind | Inputs                                                                | Plant (wrong rule in `heard` that turns it red)                                                                                                                                                                                                                                                                      |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---- | --------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| R2  | stdout ends before a wanted line: `DevExited` at once, with how dev ended and stderr's tail                                                                            | test | (a), (d); stderr `{ text: Effect.succeed(...), closed: Effect.void }` | As today: delay `DevExited`; keep the first 20 lines. New: wait the full bound even when `closed` is done, red (settles at 1 s, not 0)                                                                                                                                                                               |
| R3  | A wanted line printed before stdout ended is the answer                                                                                                                | test | (b); stderr as in R2                                                  | As today: race the exit against the take                                                                                                                                                                                                                                                                             |
| R4  | dev still runs: `DevSilent` at the deadline, with stderr's tail                                                                                                        | test | (c); stderr `closed` is `Effect.never`                                | As today: time out early. New: `DevSilent` waits for `closed` too, red (never settles)                                                                                                                                                                                                                               |
| R5  | dev's exit code arrives before its last stderr lines: `DevExited` names them, and settles when the reader ends or `STDERR_GRACE` after the exit, whichever comes first | test | (e), (f)                                                              | P1 read `text` before `exit`: (e), (f) red. P2 read right after `exit`, no wait: (e), (f) red. P3 await `closed` with no bound: (f) red (`DevSilent` at `ms`). P4 always sleep the bound: (e) red (settles late). P5 start the bound with `heard`, before the exit: (f) red (settles at the bound, not exit + bound) |

R5's body, as a sketch:

```ts
const text = yield * Ref.make(stderrText(early));
const closed = yield * Deferred.make<void>();
// dev's last lines land after its exit code, and the reader ends then or never.
yield *
  Effect.forkChild(
    Effect.gen(function* () {
      yield* Effect.sleep(exitAt + lateBy);
      yield* Ref.update(text, (t) => t + stderrText(late));
      if (ends) yield* Deferred.succeed(closed, undefined);
    }),
  );
const fiber =
  yield *
  Effect.forkChild(
    heard(
      queueEnded,
      Effect.delay(exitOf(end), exitAt),
      { text: Ref.get(text), closed: Deferred.await(closed) },
      ms,
    )(accept),
  );
const at = ends ? exitAt + lateBy : exitAt + GRACE_MS;
const early_ = yield * settledAfter(fiber, at - 1);
const late_ = yield * settledAfter(fiber, 1);
expect({ early: early_, late: late_ }).toEqual({
  early: Option.none(),
  late: Option.some(Exit.fail(DevExited.make({ end, stderr: tailOf([...early, ...late]) }))),
});
```

`GRACE_MS` is `Duration.toMillis(STDERR_GRACE)`, read from the support file, never written again in the law. If one
`TestClock.adjust` does not let both the writer and the wait run to the end, the law adds a `yieldNow` inside
`settledAfter`, not a real sleep.

Kind: test, not lint or type. The rule is about order in time between two fibers; no type or lint rule can see it.

## Generators

Existing (a) to (d) as in `.kalfa/quests/reload-l17-PLAN.md`; (a) to (c) only gain the stderr record.

- **(e)** The reader ends inside the bound. `exitAt` from 1 to 10 000 ms, `ending` as today, `early` from the file's
  `errors` generator, `late` 1 to 5 lines of `other`, `lateBy` from 1 to `GRACE_MS - 1`, `ends = true`, and `ms =
  exitAt + GRACE_MS + extra` with `extra` from 1 to 60 000 so the deadline never fires first. Late lines are never
  empty, so every read that misses them is red: P1, P2. Settling at `exitAt + lateBy` and not later catches P4.
- **(f)** The reader never ends. As (e) with `ends = false`. Settling at `exitAt + GRACE_MS`, not before and not
  later, catches P3 (never settles before `ms`) and P5 (settles at `GRACE_MS`, which is earlier since `exitAt >= 1`).

(e) and (f) are drawn evenly with the file's `either`, so neither class is left to chance. `exitAt` starts at 1, so no
two sleepers share an instant with the exit and the order is never up to the scheduler.

## Files

| File                                                | Change                                                                                                                                          | Product lines expected           |
| --------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------- |
| `next/apps/fabrika/e2e/reload.test-support.ts`      | `DevStderr`, `STDERR_GRACE`; `heard` takes `DevStderr` and waits in the Done branch; `cli` keeps the reader fiber and passes `{ text, closed }` | 0 (test support, about 15 lines) |
| `next/apps/fabrika/e2e/reload.test-support.test.ts` | R2 to R4 pass the record; R4's `closed` is `Effect.never`; new R5 with (e), (f); header comment names R5                                        | 0 (about 60 lines)               |

Not touched: `reload.visual.test.ts` (its one `nextLine` caller keeps its shape), the other lane's files
(`e2e/resources.laws.visual.test.ts`, `e2e/p14.test-support.ts`, `e2e/one-file.visual.test.ts`, any new e2e vitest
config or globalSetup), and everything the brief lists as off limits.

## Size

1. One pull request, one slice. R5 first, red against today's `heard` (it is the P2 plant as built), plus the R2 to R4
   argument change; then the support change; then green. About 75 lines over 2 files, about 1 agent hour.

Checks: `pnpm format`, `pnpm lint`, `nice -n 15 pnpm exec vitest run e2e/reload.test-support.test.ts` from
`next/apps/fabrika`, then `nice -n 15 pnpm exec turbo run test typecheck --affected`. The visual file needs no rerun:
`cli`'s change is one argument, and the type check covers it; laws-and-build may run it on a box with Chromium if one
is free.

## Glossary

No new domain words. `DevStderr` and `STDERR_GRACE` are test-support names. "Grace" already means a bounded wait in
`src/memory-replace.laws.integration.test.ts:45`.

## What this cannot tell us

- Whether 1 second is always enough on a busy CI box. A miss still gives a `DevExited` with a shorter tail, never a
  hang or a wrong tag, so the cost of a miss is a less useful message.
- No law runs a real process whose child holds the pipe. The stand-in (a `Deferred` that never completes) is the same
  as far as `heard` can tell, and a real one would be a `*.integration.test.ts` with process timing for a
  test-support message. I lean no on adding it.

## Findings

- `next/apps/fabrika/src/settings-start.integration.test.ts:585-587` reads dev's stderr after `exitCode` and a fixed
  `Effect.sleep("200 millis")`, the same gap with an unbounded guess: it always spends 200 ms and still can miss the
  tail. Not fixed here; a ticket could give it the same bounded wait on its output reader.

## Open questions

None for the owner. Every call above picks how the code does what the ticket and the review already chose (a short,
bounded wait for the reader).
