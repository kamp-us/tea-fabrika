# Plan: a test's temp home and child processes outlive a killed Vitest worker no more

This is `next/` test support, plus one new helper in `@kalfa/quality`. Ticket
[#2739](https://github.com/kamp-us/tea-fabrika/issues/2739). One pull request, about 150 product lines
(test-support lines count as product here: they are what the laws judge).

```ts
// The whole idea, a sketch.
// Today: the fixture cleans up inside the Vitest worker, on the worker's own "exit".
process.on("exit", () => rmSync(home))     // never runs: since vitest 5.1.1 the worker is SIGKILLed
// After: a small process the worker starts holds the home and the dev.ts pid. It reads the worker's
// requests on stdin. When stdin ends (the worker died, by any means, SIGKILL included), it ends the
// pids it holds, then removes the folders it holds, then exits.
const dog = yield* Watchdog.start                 // first in the scope, so released last
const home = yield* dog.make("fw.")               // the watchdog makes the folder and answers its path
yield* dog.watch(devServer.pid)                   // answered once the watchdog holds it
```

## Root cause

**A test-harness change, not a product bug and not a wrong law.** Vitest 5.1.1 added a watchdog
process (`dist/workers/watchdog.js`, process title `vitest-watchdog`). When the main Vitest process
goes away, the watchdog sends `SIGKILL` to every fork worker. Main Vitest exits 1 ms after `SIGINT` or
`SIGTERM` (`addCleanupListeners` in `dist/chunks/index.6pLw0FLK.js`, `setTimeout(() => process.exit(), 1)`).
So in L16's hold case the worker is killed outright. A `SIGKILL` runs no handler, so the fixture's
`process.on("exit", undo)` (`next/apps/fabrika/e2e/p14.test-support.ts:130-139`, and the same in
`one-file.visual.test.ts:323-345`) never runs, and the `/tmp/fw.*` home stays.

The fixture's own comment explains the old world: under vitest 5.0.5 the worker died by
`process.exit(1)` at its next message to a gone parent, and `exit` listeners do run then.

Proof, all on this box, unchanged main (`2981ae345`):

- The law alone (`vitest run e2e/resources.laws.visual.test.ts -t "interruption just after the port"`)
  failed 6 of 7 runs, each with one `/tmp/fw.*` home left, as in CI.
- The same law with the child's `vitest-watchdog` frozen by `SIGSTOP` before the signal: 4 of 4 passed.
  Nothing else changed.
- A hold at `server` (not yet a pinned law) leaves the home **and** the running `dev.ts` pid: its
  `exit` undo, `c.kill("SIGTERM")`, never runs either.

When it last passed and what changed:

| Run | Head | Visual leg | L16 pinned |
| --- | --- | --- | --- |
| [46167664217](https://github.com/kamp-us/tea-fabrika/actions/runs/46167664217), 2026-11-28 16:54 | `600830856` | job 141053168652 green | passed, 1.7 s |
| [46198504400](https://github.com/kamp-us/tea-fabrika/actions/runs/46198504400), 2026-11-28 22:48 | `cb097b5d2` | job 141148705910 red | `fw.` home left |
| [46218044428](https://github.com/kamp-us/tea-fabrika/actions/runs/46218044428), 2026-11-29 02:56 | `870dd76d8` | job 141208822265 red | `/tmp/fw.H9IyHl` left |

Between the green and the first red run, `a57267331`
([pull request 2392](https://github.com/kamp-us/tea-fabrika/pull/2392)) moved vitest 5.0.5 to 5.1.2.
`npm pack` of 5.0.5, 5.1.0 and 5.1.1 shows `workers/watchdog.js` first ships in 5.1.1.

The same cause makes slice 1's walk red too: its first hold fault, `{"at":"home","kind":"hold"}`, left
`/tmp/fh.tN2olh` in the same CI job. This plan fixes both fixtures.

Ruled out, as the brief asked:

- **Not the sister bug of [pull request 2763](https://github.com/kamp-us/tea-fabrika/pull/2763).** That
  child died at once for a missing package. Here the child reaches `home`, `port` and `holding`, and the
  plain run passes.
- **Not the fresh test HOME.** `HOME` in the child is `/tmp/hh-*` (`kalfa/quality/src/vitest/Home.ts`).
  The `fw.` folder is the fixture's own `FABRIKA_HOME`, made by `fs.makeTempDirectory({ prefix: "fw." })`.
  [Pull request 2737](https://github.com/kamp-us/tea-fabrika/pull/2737) is still open and only keeps
  Playwright's browser path.
- **Not a release-order bug.** The scope's releases are right; they never get to run.

**The fix does not loosen the law.** The law stays word for word. It gains two pinned cases and a
corrected comment.

## How others do it

- **Vitest itself** solved the same problem the same way: "watchdog must outlive the main process to
  clean up after it" (`dist/workers/watchdog.js`). A separate process holds pids, ignores
  `SIGINT`, `SIGTERM` and `SIGHUP` (a Ctrl+C hits the whole process group), and acts when its link to
  the owner breaks. We copy that shape for folders and our own child processes.
- **Erlang/OTP ports.** A port is linked to its owner process; when the owner dies, the port closes,
  and the external program sees end of file on stdin and is expected to exit. Our link is the same:
  the watchdog's stdin is a pipe whose only writer is the worker, so the kernel closes it when the
  worker dies, `SIGKILL` included. (Erlang `erlang:open_port/2` docs, "the port is closed when the
  owner terminates".)
- **OTP supervisor shutdown.** A child gets `shutdown` and a timeout, then `brutal_kill`. The watchdog
  does the same for a pid: `SIGTERM`, then `SIGKILL` after 5 s. Children end before shared
  resources go, so a folder is removed only after every held pid has ended.
- **In-process helpers cannot do this.** `signal-exit@4.1.0` (installed) and the `tmp` package's
  graceful cleanup both run inside the process that dies, so a `SIGKILL` skips them. No installed
  package or npm helper we know holds a folder from outside the owner.

## Designs weighed

| Design | What holds | How it fails |
| --- | --- | --- |
| **Watchdog process on a stdin link (pick)** | Survives any death of the worker, `SIGKILL` included; no Vitest internals used | One extra small Node process per suite |
| Vitest `globalSetup` cleaning on main's `exit` | Folders, if main exits through `process.exit` | Leans on main's 1 ms exit path, an internal detail; nothing on a main crash or `SIGKILL`; needs a side channel for pids |
| Synchronous `rmSync` on the worker's `disconnect` | Nothing reliably | Races the watchdog's `SIGKILL`, the same race that is red now |
| Patch Vitest to stop workers gently on `SIGINT` | Today's fixture code | Undoes a safety feature on purpose; not a bug we proved, so not an upstream report either |
| Pin vitest back to 5.0.5 | Today's code | Loses 5.1's fixes; the next bump breaks again |
| Let the law accept a left home | Nothing | Loosens the law |

## The shape

A sketch. Names follow the industry's word for the thing (Vitest's "watchdog").

```ts
// kalfa/quality/src/vitest/Watchdog.ts, read through its own subpath, as TestDatabase is:
// `@kalfa/quality/vitest/Watchdog`. It starts a process, so it stays out of the root index.

/** What the worker asks; one JSON line each on the watchdog's stdin. */
export const Ask = Schema.Union([
  Schema.TaggedStruct("make", { prefix: Schema.String }),   // make a folder under the temp folder
  Schema.TaggedStruct("remove", { path: Schema.String }),   // remove a folder this watchdog made
  Schema.TaggedStruct("watch", { pid: Schema.Int }),        // end this pid if the owner dies
  Schema.TaggedStruct("unwatch", { pid: Schema.Int }),      // stop holding this pid
])

/** What it answers, one JSON line each on its stdout, in ask order. */
export const Answer = Schema.Union([
  Schema.TaggedStruct("made", { path: Schema.String }),
  Schema.TaggedStruct("done", {}),
  Schema.TaggedStruct("refused", { reason: Schema.Literals(["unknown_path", "unknown_pid"]) }),
])

/** What the watchdog holds: a plain value, stepped once per ask. */
export interface Held { readonly folders: ReadonlySet<string>; readonly pids: ReadonlySet<number> }

/** The pure core: the next Held and the answer. `make` is given the path the process already made. */
export const step: (held: Held, ask: Ask | { _tag: "made"; path: string }) => [Held, Answer]

export class WatchdogError extends Schema.TaggedError<...>()("WatchdogError", {
  reason: Schema.Literals(["refused", "gone"]),
}) {}

export interface Watchdog {
  readonly make: (prefix: string) => Effect.Effect<string, WatchdogError>
  readonly remove: (path: string) => Effect.Effect<void, WatchdogError>
  readonly watch: (pid: number) => Effect.Effect<void, WatchdogError>
  readonly unwatch: (pid: number) => Effect.Effect<void, WatchdogError>
}

/** Starts the watchdog for this scope with Effect's ChildProcess (stdin a sink, stdout a stream).
 *  The release closes stdin and waits up to 5 s for exit code 0. */
export const start: Effect.Effect<Watchdog, WatchdogError, Scope.Scope | ChildProcessSpawner>
```

```ts
// kalfa/quality/src/vitest/WatchdogProcess.ts, the process itself, run by `node` directly.
process.title = "kalfa-watchdog"            // told apart from vitest-watchdog in `ps`
for (const s of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(s, () => {})
// each stdin line: decode Ask, act (mkdtempSync for make, rmSync for a held remove), step, answer
// stdin "end": SIGTERM each held pid; wait until all are gone or 5 s; SIGKILL the rest;
//              then rmSync each held folder; exit 0
```

Calls I made, each from a note or the code:

- **The watchdog makes the folder, not the worker** (about 90% sure). A folder then exists only once
  someone outside the worker holds it, so there is no moment where a home exists and nobody will
  remove it. Same for `watch`: the fixture notes `acquired` only after the `done` answer.
- **A refused `remove` or `unwatch` for something it never held.** The watchdog removes only what it
  made, so a wrong path in a fixture can never delete a folder it does not own.
- **stdin and stdout, not Node's IPC channel** (about 80% sure). Effect's `ChildProcess` (effect 4.1.3,
  `effect/process`) has no IPC option; a pipe works through it, and end of file is the link, as with an
  Erlang port. Vitest uses IPC because it forks.
- **Lives in `@kalfa/quality`** (about 75% sure). Root `AGENTS.md` puts custom tooling only in a kalfa
  package ([0100](../decisions/0100-skills-say-what-good-looks-like.md)), and any fixture that starts a
  process or makes a folder needs it, not only fabrika's. Its own subpath, as `TestDatabase`, keeps
  `node:child_process` out of every law that imports `runsFor`.
- **`Held` is a plain value with a `step` function, not a tea machine.** It is two sets with no
  states to move between, and `@kalfa/quality/vitest` imports no other package of ours (its
  `index.ts` says so).
- **The worker's `exit` undo goes.** One way to clean, not two. The `owned` helpers in both fixtures
  lose their `undo` argument.

## One value, traced

L16's pinned case, `{at: "port", kind: "hold"}`, sent `SIGINT`:

1. The worker starts the watchdog first in the suite scope. `kalfa-watchdog` runs, stdin open.
2. `owned("home", dog.make("fw."), dog.remove, ...)`: the watchdog runs `mkdtempSync("/tmp/fw.")`,
   holds `/tmp/fw.AbC123`, answers `made`. The fixture notes `{acquired: "home", home: "/tmp/fw.AbC123"}`.
3. `ssh-keygen` writes the person key into it.
4. `owned("port", heldPort(), ...)` notes `{acquired: "port"}`, then `{holding: "port"}`, and waits.
5. L16 sends `SIGINT` to main Vitest. Main exits 1 ms later. `vitest-watchdog` sees its link close
   and `SIGKILL`s the worker. No code in the worker runs again.
6. The kernel closes the worker's end of the pipe. `kalfa-watchdog` reads end of file. It holds no
   pids, so it removes `/tmp/fw.AbC123` and exits 0. The `SIGINT` that may have hit the whole group
   did nothing to it.
7. L16's `leftBehind` sees `{pids: [], ports: [], homes: []}` well inside its 10 s. The held port's
   listener died with the worker (the kernel frees it). Green.

With a hold at `server`: step 6 first sends `dev.ts` `SIGTERM` (it ends its detached child's group,
force-killed after 3 s), waits for it to go, and only then removes the home, so a closing `dev.ts`
cannot write into a folder already removed.

## Laws

| # | Law | Kind | Inputs | Plant (the wrong rule that turns it red) |
| --- | --- | --- | --- | --- |
| W1 | After any run of asks, `Held` is what was made minus what was removed, and what was watched minus what was unwatched | test, `Watchdog.test.ts` | generated (a) | `step` drops the pid on `remove` instead of the path (a) |
| W2 | A `remove` or `unwatch` of something never held is `refused` and changes nothing | test, `Watchdog.test.ts` | generated (d) | `step` answers `done` and deletes for any path (d) |
| W3 | When the owner is `SIGKILL`ed, every held folder is gone and every held pid has ended within 10 s; removed folders and unwatched pids are untouched | integration, `Watchdog.integration.test.ts` | generated (b) | the process does not act on stdin's end |
| W4 | A `SIGINT`, `SIGTERM` or `SIGHUP` to the whole group before the owner dies does not stop the cleanup | integration | generated (b), signal drawn | the three signal ignores removed |
| W5 | Held pids end before held folders go: a held child that writes into a held folder when it gets `SIGTERM` leaves no folder | integration | pinned, one child | folders removed before pids are ended (c) |
| W6 | A plain scope close ends the watchdog with code 0 within 5 s and leaves nothing | integration | generated (b), none killed | the release kills the process instead of closing stdin, so the exit is not 0 |
| L16 port | (exists) a hold at `port`, `SIGINT`: no home left | visual | pinned | `homeWithCredential` makes its folder with `fs.makeTempDirectory` again |
| L16 server | **new**: a hold at `server`, `SIGINT`, first-window: no pid, port or home left | visual | pinned | the `server` acquisition skips `dog.watch` |
| S1.6 home | **new**: a hold at `home`, `SIGINT`, one-file: no home left (CI's counterexample, run 46218044428) | visual | pinned | one-file's home made with `mkdtempSync` again |
| walks | (exist) the generated fault walks over both suites stay green | visual | generated (e) | any of the three plants above |

W3 to W6 send real signals and kill a real process, so they are `*.integration.test.ts` and run in
CI's integration leg, never on the laptop. No stand-in will do: the point is what happens when a
process gets `SIGKILL`, and only a real process can be killed. W1 and W2 prove the bookkeeping on the
pure `step` first, on the laptop. The visual laws already run in CI's visual leg.

Lint or type? "A fixture never makes a temp folder or a child process outside the watchdog" is a shape
check and would be a lint rule. It would live in the root lint config, which this lane stays out of,
so the three visual plants hold it for now. See Findings.

## Generators

- **(a)** A list of 0 to 20 asks over a pool of 3 paths and 3 pids, so repeats, removes before makes,
  and double unwatches all happen.
- **(b)** A real case: 0 to 3 folders made, 0 to 2 held children (`node -e` that sleeps), a subset
  removed or unwatched before the end, an optional group signal from `SIGINT`, `SIGTERM`, `SIGHUP`,
  then the owner `SIGKILL`ed (or, for W6, its scope closed). 5 runs at `fast`, 20 at `full`
  (`runsFor`), since each spawns processes.
- **(c)** Pinned: one held child that, on `SIGTERM`, runs `mkdir -p` on a held folder and writes a file.
- **(d)** From (a), only asks that pass the decode and name a path or pid never held, including a path
  that exists on disk (a folder the law made itself). It passes every earlier check and reaches the
  "held by me" check.
- **(e)** L16's existing walk: fault kind, reached acquisition and signal, seed 119120. Unchanged.

## Files

| File | Change | Product lines expected |
| --- | --- | --- |
| `kalfa/quality/src/vitest/Watchdog.ts` | new: schemas, `Held`, `step`, `start` | 80 |
| `kalfa/quality/src/vitest/WatchdogProcess.ts` | new: the process | 40 |
| `kalfa/quality/src/vitest/Watchdog.test.ts` | new: W1, W2 | 0 |
| `kalfa/quality/src/vitest/Watchdog.integration.test.ts` | new: W3 to W6 | 0 |
| `kalfa/quality/package.json` | export `./vitest/Watchdog` | 1 |
| `kalfa/quality/GLOSSARY.md` | the word below | 0 |
| `next/apps/fabrika/e2e/p14.test-support.ts` | start the watchdog first in `suite`'s scope; home through `make`/`remove`; `server` through `watch`/`unwatch`; drop `onExit` and `undo` | -25 / +15 |
| `next/apps/fabrika/e2e/one-file.visual.test.ts` | same for its `owned` and its home | -15 / +10 |
| `next/apps/fabrika/e2e/resources.laws.visual.test.ts` | two pinned laws; `interrupt`'s comment says the worker is `SIGKILL`ed and the watchdog cleans | 0 |

How the fixture gets the watchdog is the builder's call; the lean is that `suite` in
`p14.test-support.ts` (and one-file's own runner) starts it as the scope's first acquisition and
provides it to the body, so it is released last.

## Size

1. **The watchdog in `@kalfa/quality`**: `Watchdog.ts`, `WatchdogProcess.ts`, W1 to W6, the export and
   the glossary word. Lands whole: nothing uses it yet. About 2 agent hours.
2. **Both fixtures use it**: the two fixture files and the law file. L16 pinned turns green here, and
   the two new pinned laws land with their plants proven. About 2 agent hours, most of it waiting on
   visual runs.

## Glossary

For `kalfa/quality/GLOSSARY.md`, under Tests:

**Watchdog**:
A small process a test starts that holds the test's temp folders and child processes. When the test's
process dies, however it dies, the watchdog ends those processes and removes those folders, then exits.
_Avoid_: keeper, reaper, guardian, janitor, sentinel

## Findings

- **One-file's in-process instance leaves `workerd` running when the worker is killed.** Proof: probes on
  this box held the one-file child at `server` and at `browser`, sent `SIGINT`, and two `workerd`
  processes stayed with parent pid 1 in the child's process group. L16 cannot see them: the trace notes
  no pid for the instance, and its noted port was closed. The watchdog could hold them if the instance
  gave its pid; that is not this ticket.
- **No lint rule keeps fixtures on the watchdog.** A rule banning `mkdtempSync` and
  `makeTempDirectory` in `**/*.test-support.ts` and `e2e/**` would hold it; it belongs in the root lint
  config, outside this lane.
- **Vitest's main exits 1 ms after `SIGINT` without stopping its workers.** Its watchdog then kills them
  with no chance to clean up. That is Vitest's design, not a bug we proved, so no upstream report.

## What this plan cannot tell us

- I ran the failing law and the frozen-watchdog runs on this Linux box only. The macOS laptop was not
  tried; Vitest's watchdog is the same code there.
- W3 to W6 are designed, not run: they need CI's integration leg.

## Open questions

None for the owner. The calls above (name, home in `@kalfa/quality`, pipe over IPC) are each 75% or
more and follow a note or the code.
