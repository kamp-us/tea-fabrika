Plancheck-Version: 3

# Plan: code-graph says why its tsgo server died, not EPIPE (ticket 2758)

This is today's tooling: the root `pnpm lint:dead` and the pnpm patch of `@demlik/code-graph@0.15.0`. It is not
`next/`. The ticket is https://github.com/kamp-us/tea-fabrika/issues/2758, item 2 of
https://github.com/kamp-us/tea-fabrika/issues/2565.

**Answer first.** The ticket's fix (read `child.exitCode` or `child.signalCode` before the disposes) cannot work alone
in the CLI. The whole run is synchronous, so Node's event loop never turns, never reaps the child, and both fields stay
`null` (measured by the lead: `exitCode=null`, `signalCode=null`, `killed=false`, while `/proc` showed the child a
zombie killed by signal 9). So the plan splits the job in two, the way Erlang does it:

1. **Know it is dead, synchronously.** A request to a dead server fails in one of two known ways: a write gets `EPIPE`
   (the pipe has no reader) or a read gets the channel's own `Unexpected EOF while reading from child process` error.
   The type session turns either one into one error, `TsgoServerExited`, at the three places it talks to the server
   (open a program, release a program, close the session), and stops sending disposes after the first failure.
2. **Learn why, after one turn of the event loop.** The CLI catches `TsgoServerExited`, lets the loop turn, and reads
   the reason from Node's own `exit` event (`code`, `signal`). Then it prints one line through the CLI's existing
   `cleanExit`, which also sets exit code 2:

   ```text
   code-graph: tsgo server exited (signal SIGKILL, likely out of memory)
   ```

All of it goes in `patches/@demlik__code-graph@0.15.0.patch`, made with `pnpm patch` and `pnpm patch-commit`. No wrapper
script, no new CLI flag. The laws live in `scripts/`, the home of the root patch laws (`scripts/effect-testconsole.test.ts`
holds the effect patch's law).

## Doubts

- **D1. The `exit` event comes on the next loop turn, with the real signal (85%).** The child is a zombie by the time
  the session sees `EPIPE` or EOF, and libuv reaps children when the loop runs. The channel `unref()`s the child, so the
  CLI holds a ref'd timer while it waits. If the event does not come, the line says `cause unknown` instead of lying.
  What settles it: law L4 asserts `signal SIGKILL`, not `cause unknown`.
- **D2. `pnpm patch-commit` keeps a new file under `dist/` (85%).** pnpm applies patches with patch-package's
  applier, which handles `new file mode`. If it does not, the new module's code goes at the end of
  `dist/chunk-3EVT6XKY.js` instead, and the test imports it from there. What settles it: `pnpm install` after the commit.
- **D3. A test hook can catch the CLI's requests (80%).** L4's hook wraps `SyncRpcChannel.prototype.writeTuple` from
  native-preview's `dist/api/syncChannel.js`, imported by its real path, which is the same module the CLI loads (Node's
  ESM loader keys modules by real path). What settles it: L4's calibration run counts more than one request.

## How others do it

- **Erlang/OTP.** A port opened with `exit_status` sends its owner `{Port, {exit_status, Status}}` when the program
  ends, and a link or monitor delivers `{'EXIT', Port, Reason}` or a `'DOWN'` message. The reason of a death is a
  message the runtime sends after it, never something read off a dead pipe
  (https://www.erlang.org/doc/apps/erts/erlang.html#open_port/2, https://www.erlang.org/doc/system/ref_man_processes.html).
  This plan does the same: the request failure says "it died", the `exit` event says why.
- **Elm.** No child processes. The nearest shape is a port's death arriving as a `Sub` message, the same idea.
- **Node.** `ChildProcess` emits `'exit'` with `(code, signal)`, and `exitCode` and `signalCode` are set only when that
  event is handled (https://nodejs.org/api/child_process.html#event-exit). Node ignores `SIGPIPE`, so a write to a
  pipe with no reader throws `EPIPE` instead of killing the process
  (https://nodejs.org/api/process.html#signal-events, https://man7.org/linux/man-pages/man7/pipe.7.html).
- **Linux.** The OOM killer ends its victim with `SIGKILL` (`mm/oom_kill.c`, `__oom_kill_process`). macOS's jetsam
  also sends `SIGKILL`. So `SIGKILL` gets the "likely out of memory" hint, and no other signal does. A Go runtime that
  runs out of memory by itself prints `fatal error: runtime: out of memory` to the inherited stderr and exits with
  code 2, which the line reports as `exit code 2`.
- **Shells** print `Killed` from the wait status (`WIFSIGNALED`, `WTERMSIG`), the same fact the `exit` event carries.

Rejected:

- **Read `/proc/<pid>/stat`** for the wait status, synchronously. Linux only; the owner's laptop is a Mac. Rejected for
  the product. The laws use it, since they run in CI on Linux only.
- **Check `exitCode`/`signalCode` only**, as the ticket says. It never fires in the sync CLI (measured). It stays as the
  first check in `close`, since an async API caller (`loadInProcessGraph`) can have a loop turn between calls.
- **Patch native-preview's `SyncRpcChannel`** to raise the typed error. A second patch on a package we do not own, and
  it cannot know the signal either. Its `eofError` already tries `exitCode`/`signalCode` and gets "unknown reason" for
  the same reason (Findings).

## What was read

Installed versions (`pnpm-lock.yaml`): `@demlik/code-graph@0.15.0` (patch hash `4daf7f29...`), its
`@typescript/native-preview@7.0.0-dev.20260707.2`, `commander` as code-graph ships it. Upstream is kamp-us/demlik
(`packages/code-graph`, from the installed `package.json`'s `repository`); this session cannot reach it, and the lead
found 0.17.0 on npm has the same `close`.

- `dist/chunk-3EVT6XKY.js:56-98`: `openTypeSession`. `close` disposes every `live` snapshot (each a request), then
  `killServer(api)` (`child.kill("SIGKILL")` on `api.client.channel.child`), then `api.close()`. A throw from a dispose
  skips the kill and the rest. `program()` calls `openProject`, whose `api.updateSnapshot` is a request; a snapshot is
  added to `live` only after it returns. The per-program close (`typeProgramOf`'s callback) disposes and sends one more
  `updateSnapshot`.
- `dist/chunk-3EVT6XKY.js:99-107`: `openTypeProgram` returns `{ ...session.program(input), close: session.close }`, so
  the CLI's program closes the whole session. On a throw in `program()`, it closes the session and rethrows.
- `dist/chunk-3EVT6XKY.js:193-223`: `lazySession` (behind `loadInProcessGraph`, exported from `./resolve`): each lookup
  opens a program and closes it in a `finally`; `dispose()` closes the session.
- `dist/index.js:6334-6349`: `TypeContext.open` and `close`. `dist/index.js:9305-9346`: `assembleGraphWithEdges` closes
  the context in a `finally`, so a throw from `close` replaces the first error.
- `dist/index.js:6147-6151`: `cleanExit(message)` writes `code-graph: <message>` and sets `process.exitCode = 2`.
  `dist/index.js:13359` to the end: `defineProgram().action((targetPath, opts, command) => { ... }).parse();`, a sync
  action with no catch.
- native-preview `dist/api/syncChannel.js`: `spawn` with stdio pipes, `setBlocking(true)`, `child.unref()`; requests
  are `writeSync`/`readSync`. `writeAllBuf` rethrows any write error but `EAGAIN` (so `EPIPE` reaches the caller).
  `fillReadBuffer` and `readExactInto` throw `eofError()` on a 0-byte read: `Unexpected EOF while reading from child
  process (killed by signal X | exited with code N | unknown reason)`. `close()` swallows its own errors.
  `dist/api/sync/client.js`: the server runs as `tsgo --api --cwd <dir of the tsconfig> --callbacks=readFile`.
  `dist/api/options.js`: the binary is `options.tsserverPath ?? getExePath()`, and code-graph passes no path, so no
  stand-in binary can be swapped in from outside.
- `package.json` of code-graph: `exports` has `"./dist/*": "./dist/*"`, so a test can import a dist file by name.
- `scripts/package.json`: the root patch laws' package, with `test` (plain) and `test:integration` scripts. The
  scheduled full run (`.github/workflows/scheduled.yaml`, `ubuntu-latest`) runs every package's `test:integration`.
- `kalfa/quality/src/vitest/Base.ts`: 60 s per test and hook. `Depth.ts`: `runsFor({ fast, full })` for a law over real
  input and output.

Settled notes searched (`rg -il` over `.kalfa/decisions`, `.kalfa/glossary`, `.kalfa/patterns`, `.kalfa/runbooks` for
"tsgo|pnpm patch|patchedDependencies" and "out of memory|OOM|SIGKILL|EPIPE|exit cause"). Read:
[0046](../decisions/0046-we-build-on-kampus-libraries.md) (patch with `pnpm patch`, file upstream the same day, the bump
deletes the patch), [0051](../decisions/0051-every-version-lives-in-the-catalog.md) (`catalog:` for the new dev
dependency; the patch names the exact version). The other hits (0037, 0080, the glossary map, the Effect pattern) do
not touch this. Nothing settled on child-process death.

## The shape

A new module in the patch, `dist/tsgo-exit.js`, with its own `dist/tsgo-exit.d.ts`. The types, as the `.d.ts` says
them:

```ts
import type { ChildProcess } from "node:child_process";

/** Why the tsgo server stopped, as Node's `exit` event reports it. */
export type ExitReason =
  | { readonly _tag: "signal"; readonly signal: NodeJS.Signals }
  | { readonly _tag: "code"; readonly code: number }
  | { readonly _tag: "unknown" };

/** The server's exit as Node has seen it so far, or null while Node has not seen one. */
export declare function exitOf(
  child: Pick<ChildProcess, "exitCode" | "signalCode">,
): ExitReason | null;

/** Whether an error from a request means the server is gone: `EPIPE`, or the channel's EOF error. */
export declare function isGone(error: unknown): boolean;

/** The one line the CLI prints. */
export declare function explain(reason: ExitReason): string;

/** A request found the tsgo server gone. Its reason needs one turn of the event loop. */
export declare class TsgoServerExited extends Error {
  readonly name: "TsgoServerExited";
  constructor(child: ChildProcess, options?: { cause?: unknown });
  /** Resolves from `exitOf` if Node has seen the exit, else from the next `exit` event, else `unknown` after 1 s. */
  reason(): Promise<ExitReason>;
}
```

`explain`'s four lines (format, exact):

| reason                                  | line                                                        |
| --------------------------------------- | ----------------------------------------------------------- |
| `{ _tag: "signal", signal: "SIGKILL" }` | `tsgo server exited (signal SIGKILL, likely out of memory)` |
| `{ _tag: "signal", signal: "SIGSEGV" }` | `tsgo server exited (signal SIGSEGV)`                       |
| `{ _tag: "code", code: 2 }`             | `tsgo server exited (exit code 2)`                          |
| `{ _tag: "unknown" }`                   | `tsgo server exited (cause unknown)`                        |

`isGone` (sketch): `error instanceof Error && (error.code === "EPIPE" || error.message.startsWith("Unexpected EOF
while reading from child process"))`. The prefix is native-preview's own text, pinned by the installed version; L4
meets the real one.

`reason()` (sketch): `exitOf(child)` if not null; else a promise that resolves on `child.once("exit", (code, signal))`
through `exitOf`, or to `unknown` from a ref'd `setTimeout` of 1000 ms, whichever is first, and clears the other. The
ref'd timer is what keeps the loop alive, since the channel `unref()`s the child. 1 s is a cap, not a tuning number: the
child is already a zombie when this is called, so the event is due on the next turn. It never rejects.

`openTypeSession` in `dist/chunk-3EVT6XKY.js` (sketch, the rule: **close fails exactly when it could not release what
it holds**):

```js
const child = api.client?.channel?.child; // the same handle killServer reads
const gone = (error) => isGone(error) ? new TsgoServerExited(child, { cause: error }) : error;

program: (input) => {
  try { /* openProject as today, live.add(snapshot) */ }
  catch (error) { throw gone(error); }
  // the per-program close callback: its dispose and updateSnapshot are wrapped the same way
},
close: () => {
  let failure = null;
  try {
    if (live.size > 0 && exitOf(child) !== null) failure = new TsgoServerExited(child);
    else for (const snapshot of live) snapshot.dispose(); // first gone() error stops the loop
  } catch (error) {
    failure = gone(error);
  } finally {
    live.clear();
    killServer(api);
    api.close();
  }
  if (failure !== null) throw failure;
},
```

So: nothing held means close stays quiet even if the server is dead (nothing was lost); a held snapshot and a dead
server means `TsgoServerExited`; a dispose error that is not a death is rethrown as itself; and the server is always
killed, which today a throw from a dispose skips.

The CLI in `dist/index.js` (sketch): `defineProgram().action(catchServerExit((targetPath, opts, command) => { ... }))
.parse();`, with `catchServerExit` beside `cleanExit`:

```js
// Patched (tea-fabrika#2758): the run is synchronous, so the tsgo server's exit reason exists only after one turn of
// the event loop. Catch the death, let the loop turn, and print one line.
function catchServerExit(action) {
  return (...args) => {
    try {
      return action(...args);
    } catch (error) {
      if (!(error instanceof TsgoServerExited)) throw error;
      void error.reason().then((reason) => cleanExit(explain(reason)));
    }
  };
}
```

Every patched place carries a `// Patched (tea-fabrika#2758, <upstream issue URL>): ...` comment, as the patch's other
hunks do. The `patchedDependencies` comment block in `pnpm-workspace.yaml` gets one more sentence: "tea-fabrika#2758: a
dead tsgo server is one line with its signal, not an EPIPE stack."

Is this a setting? No. The 1 s cap and the SIGKILL hint are facts of how processes die, not a choice a repo makes.

## One value traced

`pnpm lint:dead` runs. Fifteen seconds in, TypeContext holds one snapshot and the CLI sends
`checker.getSymbolAtLocation`. The kernel kills tsgo with `SIGKILL`.

1. `readSync` returns 0, so the channel throws `Unexpected EOF while reading from child process (unknown reason)`. It
   climbs out of `resolveEdges` into `assembleGraphWithEdges`'s `finally`.
2. `ctx.close()` calls the session's `close`. `live.size` is 1; `exitOf(child)` is null (the loop has not turned).
3. The first `snapshot.dispose()` writes; `writeSync` throws `EPIPE`. `isGone` says yes, so `failure` is
   `TsgoServerExited` with the `EPIPE` as `cause`. No more disposes.
4. `finally`: `killServer` sends `SIGKILL` to the zombie (no effect), `api.close()` swallows its own errors. `close`
   throws `TsgoServerExited`, which replaces the EOF error, as a `finally` does.
5. `catchServerExit` catches it and calls `reason()`. `exitOf` is still null, so it waits on `exit` with a ref'd timer.
   The action returns; `parse()` returns; the module ends.
6. The loop turns. libuv reaps the zombie; Node emits `exit(null, "SIGKILL")`. `reason()` resolves
   `{ _tag: "signal", signal: "SIGKILL" }` and clears the timer.
7. `cleanExit` writes `code-graph: tsgo server exited (signal SIGKILL, likely out of memory)` and sets exit code 2. The
   loop is empty, so Node exits 2, and `pnpm lint` fails.

## Generators

- **(a) exit reasons.** Signals drawn from `os.constants.signals`' names (SIGKILL among them, forced in `examples`),
  exit codes 0 to 255, and `unknown`.
- **(b) EPIPE errors.** An `Error` with `code: "EPIPE"` and any message.
- **(c) EOF errors.** The channel's three EOF texts, `killed by signal <a signal>`, `exited with code <n>` and
  `unknown reason`, built from the same words as native-preview's `eofError`.
- **(d) near misses.** Each passes one of `isGone`'s two checks' first look and must fail it: an `Error` with another
  pipe code (`ECONNRESET`, `EAGAIN`, `EBADF`, `EPIPE ` with a space); `EPIPE` in the message but no `code`; the EOF
  text not at the start (`x Unexpected EOF while reading from child process`); `SyncRpcChannel is closed`; a thrown
  string, `undefined` or a plain object with `code: "EPIPE"` (not an `Error`).
- **(e) session moments.** Fixed scenarios, not drawn, because each is a different path through `close` and there are
  exactly five: (e1) a held program, server killed and reaped (a loop turn) before `close`; (e2) a held program, server
  killed and a zombie, no loop turn, before `close`; (e3) nothing held, server dead, `close`; (e4) server dead before
  `program()`; (e5) a held program from `session.program()`, server dead, that program's own `close`.
- **(f) CLI death points.** A request index `n` drawn from 1 to the calibrated count of the run's requests (both ends
  in `examples`), and a side, `before` or `after` that request is written. `before` meets `EPIPE` on that write;
  `after` meets EOF on the read that follows. Index 1 is the first `updateSnapshot` (nothing held, class (e4) through
  the CLI); the last indices are the disposes in `close`.

## Laws

| id  | law                                                                                                                                                                                                                                                                                                                                                                                                                                                               | kind                                                                  | inputs                                          | plant (the wrong rule that turns it red)                                                                                                                                                                                                                                             |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- | ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| L1  | `explain` gives one line that starts `tsgo server exited (`, names the signal or exit code, and carries `likely out of memory` exactly when the signal is `SIGKILL`; the four lines in the table above are exact (`format:` examples).                                                                                                                                                                                                                            | test, plain, `scripts/code-graph-tsgo-exit.test.ts`                   | (a), `it.prop`                                  | (a): add the hint for every signal; or print `code` for a signal reason.                                                                                                                                                                                                             |
| L2  | `isGone` is true for every (b) and (c), false for every (d). `exitOf` is null for `{ exitCode: null, signalCode: null }`, `signal` when `signalCode` is set, `code` when only `exitCode` is.                                                                                                                                                                                                                                                                      | test, plain, same file                                                | (b), (c), (d), (a) as child fields              | (d): match `/EOF/` anywhere in the message; or (d): accept any `code` ending in `PIPE`; or (c): check `code === "EPIPE"` only.                                                                                                                                                       |
| L3  | The session, on a real tsgo over a planted tree: (e1) `close` throws `TsgoServerExited` with no `cause` (no dispose was tried) and `reason()` gives `SIGKILL`; (e2) `close` throws `TsgoServerExited` whose `cause` is `EPIPE`, and `reason()` gives `SIGKILL` within its cap; (e3) `close` returns; (e4) `program()` throws `TsgoServerExited`; (e5) that program's `close` throws `TsgoServerExited`. In every case the tsgo process is gone after `close`.     | test, integration, `scripts/code-graph-tsgo-exit.integration.test.ts` | (e), five `scenario:` tests (fixed: see (e))    | (e1): drop the `exitOf` check, so `cause` is `EPIPE`. (e2): drop the catch in `close`, so the raw `EPIPE` comes out. (e3): throw whenever the server is dead. (e4): drop `program()`'s wrap. (e5): drop the per-program wrap. `reason()` resolving `unknown` at once turns (e2) red. |
| L4  | The CLI, `code-graph . --unreachable --json --node-kinds node-kinds.json` on a planted tree, with the server killed by `SIGKILL` at (f): status is 2, stderr holds the line `code-graph: tsgo server exited (signal SIGKILL, likely out of memory)` once, and no `EPIPE`, no `Unexpected EOF` and no stack line (`/^\s+at /m`). A calibration run with no kill first exits 0 and counts more than one request, so the law cannot pass on a hook that never fires. | test, integration, same file                                          | (f), `it.prop`, `runsFor({ fast: 3, full: 8 })` | Drop `catchServerExit`: status 1 and a stack. Make `reason()` skip the wait: `cause unknown`. Drop `program()`'s wrap: index 1 prints the EOF stack. Drop the catch in `close`: late indices print `EPIPE`.                                                                          |

How L3 and L4 reach a real death, and why no stand-in will do:

- The bug is how a dead pipe and an unreaped child look to synchronous code. A fake channel would only replay what we
  wrote into it; the two error texts, the zombie and the late `exit` event exist only with a real process and a real
  signal. Laws L1 and L2 are the stand-in proof: every rule that needs no process is held there, on every pull request.
  L3 and L4 are `*.integration.test.ts`: they kill a real process, so they run in CI's scheduled full run on Linux,
  never on the laptop (`AGENTS.md`, "Checks").
- **Finding the server (L3).** The server's command line holds `--cwd <the plant's folder>`, and every plant is a fresh
  `mkdtemp` folder, so the law finds its own tsgo by scanning `/proc/*/cmdline` for that string, never by name. It
  kills with `process.kill(pid, "SIGKILL")`. For "no loop turn" (e2) it then waits, synchronously, until
  `/proc/<pid>/stat`'s state is `Z` (a zombie), with `Atomics.wait` between reads and a 5 s cap that fails the law. For
  (e1) it awaits a 100 ms timer instead, so Node reaps the child.
- **Timing the death (L4).** The CLI runs with `NODE_OPTIONS=--import <hook>`, the hook being
  `scripts/code-graph-tsgo-kill.test-support.ts` (Node 26 runs TypeScript). The hook resolves native-preview's
  `dist/api/syncChannel.js` from code-graph's folder (`createRequire`, then `realpathSync`), imports it by that file URL
  and wraps `SyncRpcChannel.prototype.writeTuple`. Each call counts one request. With `TSGO_KILL_AT=<n>` and
  `TSGO_KILL_SIDE=before|after`, at call `n` it kills `this.child` with `SIGKILL` and waits for the zombie as above,
  before or after the real write. With `TSGO_COUNT_TO=<file>` it only counts, and writes the count to the file on
  `exit`. Product code is untouched.
- The shared helpers (the `/proc` scan and the zombie wait) live in `scripts/code-graph-tsgo-proc.test-support.ts`.
- Plant tree: the shape the existing `next/apps/fabrika/src/exam/unreachable.integration.test.ts` plants (a
  `package.json`, a `tsconfig.json`, the real `node-kinds.json`), with a few files that import each other so the run
  makes enough requests to draw from. The law writes it in a scope that removes it, as that file's `planter` does.

Budget: L1 and L2 are in memory, well under the 20 s plain-file rule. L3 is five tsgo starts on a three-file tree, about
1 s each. L4 is one calibration run plus 3 runs at `fast` and 8 at `full`, about 2 s each, so under 25 s at `full`,
inside the 60 s per-test limit. The builder measures both at `full` and bounds the tree if a run is slower.

## Files

| file                                               | change                                                                                                                                                                                                                                                 | Product lines expected                              |
| -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------- |
| `patches/@demlik__code-graph@0.15.0.patch`         | regenerated with `pnpm patch` / `pnpm patch-commit`: new `dist/tsgo-exit.js` and `dist/tsgo-exit.d.ts`; `dist/chunk-3EVT6XKY.js` (import, `program`, per-program close, `close`); `dist/index.js` (import, `catchServerExit`, the `.action(...)` line) | about 110 (45 module, 25 types, 30 session, 12 CLI) |
| `pnpm-workspace.yaml`                              | one sentence in the `@demlik/code-graph` comment block                                                                                                                                                                                                 | 1                                                   |
| `pnpm-lock.yaml`                                   | the new patch hash, by pnpm                                                                                                                                                                                                                            | (generated)                                         |
| `scripts/package.json`                             | `"@demlik/code-graph": "catalog:"` in `devDependencies` (0051)                                                                                                                                                                                         | 1                                                   |
| `scripts/code-graph-tsgo-exit.test.ts`             | L1, L2                                                                                                                                                                                                                                                 | 0 (about 90 test)                                   |
| `scripts/code-graph-tsgo-exit.integration.test.ts` | L3, L4                                                                                                                                                                                                                                                 | 0 (about 170 test)                                  |
| `scripts/code-graph-tsgo-kill.test-support.ts`     | L4's hook                                                                                                                                                                                                                                              | 0 (about 50 test)                                   |
| `scripts/code-graph-tsgo-proc.test-support.ts`     | `/proc` scan, zombie wait                                                                                                                                                                                                                              | 0 (about 35 test)                                   |
| `scripts/code-graph-session.d.ts`                  | the narrow type of `tsgo_exports.openTypeSession` and `openTypeProgram` from `@demlik/code-graph/dist/chunk-3EVT6XKY.js`, which ships no types, for L3                                                                                                 | 0 (about 20 test)                                   |

## Size

1. **Laws.** The four test files, the type file and the dev dependency. L1, L2 red (the module does not exist), L3, L4
   red on today's patch (EPIPE and EOF stacks). One commit with a `Plant:` line per law. About 1.5 agent hours.
2. **Build.** The patch, the workspace comment, the lockfile. All four laws green; each plant above seen red. About 1
   agent hour.

One pull request; slice 1 lands only with slice 2.

## Words

No new word for a glossary. `tsgo server` and the error's name live inside a third-party package's patch, and no caller
of a context of ours sees them; the only thing a person sees is the CLI line the ticket spells.

## Open for the lead

- **The upstream issue.** 0046 says file it in kamp-us/demlik the same day, with the patch. This session cannot reach
  that repo. The lead files it (or asks the owner to) and puts its URL in the `Patched (...)` comments and the
  `pnpm-workspace.yaml` sentence; until then they cite tea-fabrika#2758 alone.

## Findings

- **A patch reject file is tracked on main.** `next/apps/fabrika/src/exam/layers.integration.test.ts.rej` came in with
  997a1e3 (https://github.com/kamp-us/tea-fabrika/pull/2632). `git ls-files` lists the `.rej` but no
  `layers.integration.test.ts` beside it, so a law that hunk was for may be missing.
- **A command log is tracked at the root.** `pr758-typecheck.out` (2187 bytes, a `scripts/typecheck.sh` run's output)
  came in with the same commit, 997a1e3.
- **native-preview's EOF error always says "unknown reason" under its own sync client.** `eofError()` in
  `dist/api/syncChannel.js` reads `child.exitCode`/`child.signalCode`, which a synchronous caller never has set. That is
  the same root cause as this ticket, upstream in microsoft/typescript-go; it could read the wait status another way.
  Not fixed here.
- **`close` skips the kill when a dispose throws** (`dist/chunk-3EVT6XKY.js:83-88`), so a server that errors without
  dying lives on until the parent's `exit` handler. This plan's `finally` fixes it as part of the new `close`; it is
  noted because it is a separate bug the upstream issue should name.

Unresolved questions:

- demlik issue: who files, when?
