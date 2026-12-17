# Plan: a killed Vitest worker leaves no temp home or dev.ts behind

This is `next/` test support. Ticket [#2739](https://github.com/kamp-us/tea-fabrika/issues/2739). One pull
request, about 70 product lines (test-support lines count as product here: they are what the laws judge). No new
kalfa helper.

**Doubt first (about 75% sure the design holds).** Vitest's globalSetup **teardown does not run** when main Vitest
gets `SIGINT` or `SIGTERM` (0 of 6 runs, below). What does run is a plain synchronous `process.on("exit")` listener
that the globalSetup registers in main Vitest (6 of 6). So the design leans on one Vitest detail: on those two
signals main ends through `process.exit()`, and Node always runs `exit` listeners then. If a later Vitest ends main
another way, these laws turn red again, and the fallback is the watchdog process weighed below.

```ts
// The whole idea, a sketch.
// Today: the fixture cleans up inside the Vitest worker, on the worker's own "exit".
process.on("exit", () => rmSync(home)); // never runs: since vitest 5.1.1 the worker is SIGKILLed
// After: main Vitest owns one folder per run. Fixtures make homes inside it and note dev.ts pids there.
// globalSetup (main Vitest):  root = mkdtempSync("/tmp/e2e.");  provide("runRoot", root)
//                             process.on("exit", sweep);  return sweep        // teardown too, for a plain end
// sweep:  SIGTERM each noted pid, wait up to 5 s, SIGKILL the rest, then rmSync(root)
// fixture (worker):           home = mkdtempSync(join(inject("runRoot"), "fw."))
```

## Root cause

**A test-harness change, not a product bug and not a wrong law.** Vitest 5.1.1 added a watchdog process
(`dist/workers/watchdog.js`, process title `vitest-watchdog`). When the main Vitest process goes away, the watchdog
sends `SIGKILL` to every fork worker. Main Vitest exits 1 ms after `SIGINT` or `SIGTERM` (`addCleanupListeners` in
`dist/chunks/index.6pLw0FLK.js:8709-8723`: `setTimeout(() => process.exit(), 1)`). So in L16's hold case the worker
is killed outright. A `SIGKILL` runs no handler, so the fixture's `process.on("exit", undo)`
(`next/apps/fabrika/e2e/p14.test-support.ts:130-139`, and the same in `one-file.visual.test.ts:323-345`) never
runs, and the `/tmp/fw.*` home stays.

The fixture's own comment explains the old world: under vitest 5.0.5 the worker died by `process.exit(1)` at its
next message to a gone parent, and `exit` listeners do run then.

Proof, all on this box, unchanged main (`2981ae345`):

- The law alone (`vitest run e2e/resources.laws.visual.test.ts -t "interruption just after the port"`) failed 6 of
  7 runs, each with one `/tmp/fw.*` home left, as in CI.
- The same law with the child's `vitest-watchdog` frozen by `SIGSTOP` before the signal: 4 of 4 passed. Nothing
  else changed.
- A hold at `server` (not yet a pinned law) leaves the home **and** the running `dev.ts` pid: its `exit` undo,
  `c.kill("SIGTERM")`, never runs either.

When it last passed and what changed:

| Run                                                                                              | Head        | Visual leg             | L16 pinned            |
| ------------------------------------------------------------------------------------------------ | ----------- | ---------------------- | --------------------- |
| [46167664217](https://github.com/kamp-us/tea-fabrika/actions/runs/46167664217), 2026-11-28 16:54 | `600830856` | job 141053168652 green | passed, 1.7 s         |
| [46198504400](https://github.com/kamp-us/tea-fabrika/actions/runs/46198504400), 2026-11-28 22:48 | `cb097b5d2` | job 141148705910 red   | `fw.` home left       |
| [46218044428](https://github.com/kamp-us/tea-fabrika/actions/runs/46218044428), 2026-11-29 02:56 | `870dd76d8` | job 141208822265 red   | `/tmp/fw.H9IyHl` left |

Between the green and the first red run, `a57267331`
([pull request 2392](https://github.com/kamp-us/tea-fabrika/pull/2392)) moved vitest 5.0.5 to 5.1.2. `npm pack` of
5.0.5, 5.1.0 and 5.1.1 shows `workers/watchdog.js` first ships in 5.1.1.

The same cause makes slice 1's walk red too: its first hold fault, `{"at":"home","kind":"hold"}`, left
`/tmp/fh.tN2olh` in the same CI job. This plan fixes both fixtures.

Ruled out, as the brief asked:

- **Not the sister bug of [pull request 2763](https://github.com/kamp-us/tea-fabrika/pull/2763).** That child died
  at once for a missing package. Here the child reaches `home`, `port` and `holding`, and the plain run passes.
- **Not the fresh test HOME.** `HOME` in the child is `/tmp/hh-*` (`kalfa/quality/src/vitest/Home.ts`). The `fw.`
  folder is the fixture's own `FABRIKA_HOME`, made by `fs.makeTempDirectory({ prefix: "fw." })`.
  [Pull request 2737](https://github.com/kamp-us/tea-fabrika/pull/2737) is still open and only keeps Playwright's
  browser path.
- **Not a release-order bug.** The scope's releases are right; they never get to run.

**The fix does not loosen the law.** `resources.laws.visual.test.ts` keeps its checks word for word; it gains two
pinned cases and one corrected comment.

## The deciding question: does main Vitest clean up on SIGINT and SIGTERM?

**Teardown: no.** Vitest 5.1.2 calls `project._teardownGlobalSetup()` only from `Vitest.close()`
(`dist/chunks/cli-api.9v9AxcPO.js:14045-14063`), and `close()` first awaits the running tests
(`await this.runningPromise`, line 14051). A held test never finishes, and the signal handler ends the process
1 ms later through `process.exit()` without calling `close()` (`index.6pLw0FLK.js:8714-8723`).

**A synchronous `exit` listener registered by the globalSetup: yes.** `process.exit()` always runs `exit`
listeners, synchronously.

Proof on this box, a scratch project run as L16 runs its child (`spawn` detached, stdio ignored, `kill` on main's
pid once the test holds). Its globalSetup logs `setup`, registers an `exit` listener that logs, and returns an
async teardown that logs:

| Signal    | Runs | Child exit           | Teardown ran | `exit` listener ran |
| --------- | ---- | -------------------- | ------------ | ------------------- |
| `SIGINT`  | 3    | code 130, 6 to 10 ms | 0 of 3       | 3 of 3              |
| `SIGTERM` | 3    | code 143, 8 to 11 ms | 0 of 3       | 3 of 3              |

A second scratch run did the whole job: the test made `fw.*` inside the provided root and started a child process
noted under `root/pids`. On the signal, the `exit` listener's sweep ended the child, removed the root, and only then
did main exit:

- 6 of 6 runs (3 `SIGINT`, 3 `SIGTERM`): home gone, root gone, child gone, by the time main's `exit` event fired.
- With a child that ignores `SIGTERM`: the sweep waited 5 s, sent `SIGKILL`, removed the root. Main exited at
  5.03 s. Home, root and child all gone, for both signals.

**One more fact the build needs.** L16 starts its child as `vitest run --root e2e` from the app folder. A scratch
copy of that shape (config in the parent folder, `--root` a subfolder) did **not** load the parent's config: the
globalSetup never ran. Vitest looks for `vitest.config.*` in the root it is given. So the child needs a config in
`e2e/`, below.

## How others do it

- **Vitest's documented way** for a resource shared by a whole run is a globalSetup in main Vitest, handed to tests
  with `provide` and read with `inject` (Vitest docs, "globalSetup" and "provide / inject"). We follow it. The one
  step past the docs is the `exit` listener, because the documented teardown is skipped on a signal (above).
- **Erlang/OTP**: the process that outlives the crash owns the cleanup. A supervisor, not the child, ends what the
  child started; it sends `shutdown`, waits, then `brutal_kill`. Main Vitest is the survivor here (its watchdog
  kills the worker, not main), so main owns the run's folder, and the sweep does `SIGTERM`, waits 5 s, then
  `SIGKILL`, and ends processes before it removes the folder they write into.
- **In-process helpers cannot do this.** `signal-exit@4.1.0` (installed) and the `tmp` package's graceful cleanup
  run inside the process that dies, so the worker's `SIGKILL` skips them.

## Designs weighed

| Design                                                  | What holds                                                                    | How it fails                                                                                             |
| ------------------------------------------------------- | ----------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| **globalSetup root, swept on main's `exit` (pick)**     | Vitest's own globalSetup and `inject`; no new tooling; proven on both signals | Leans on main ending through `process.exit()`; nothing if main itself is `SIGKILL`ed or crashes natively |
| globalSetup teardown alone                              | A plain end                                                                   | Skipped on `SIGINT` and `SIGTERM`: 0 of 6                                                                |
| A watchdog process linked to the worker by a stdin pipe | Any death of the worker or main                                               | New custom tooling in `@kalfa/quality` (on hold: the owner's call); one more process per suite           |
| Synchronous `rmSync` on the worker's `disconnect`       | Nothing reliably                                                              | Races Vitest's watchdog `SIGKILL`, the same race that is red now                                         |
| Patch Vitest to stop workers gently on a signal         | Today's fixture code                                                          | Undoes a safety feature on purpose; not a bug we proved                                                  |
| Pin vitest back to 5.0.5                                | Today's code                                                                  | Loses 5.1's fixes; the next bump breaks again                                                            |
| Let the law accept a left home                          | Nothing                                                                       | Loosens the law                                                                                          |

## The shape

A sketch.

```ts
// next/apps/fabrika/e2e/run-root.global-setup.ts: runs in main Vitest, never in a worker.
import type { TestProject } from "vitest/node";

declare module "vitest" {
  export interface ProvidedContext {
    readonly runRoot: string;
  } // typed inject, Vitest's own way
}

export default function setup(project: TestProject) {
  const root = mkdtempSync("/tmp/e2e.");
  mkdirSync(join(root, "pids"));
  project.provide("runRoot", root);
  let swept = false;
  const sweep = () => {
    // synchronous: it runs inside process.on("exit")
    if (swept) return;
    swept = true;
    const pids = readdirSync(join(root, "pids")).map(Number);
    signal(pids, "SIGTERM");
    waitUntilGone(pids, 5_000); // Atomics.wait naps; allowed on Node's main thread
    signal(pids.filter(alive), "SIGKILL");
    rmSync(root, { recursive: true, force: true });
  };
  process.on("exit", sweep); // the signal path: teardown is skipped there
  return sweep; // the plain path
}
```

```ts
// next/apps/fabrika/e2e/run-root.test-support.ts: the worker's side, used by both fixtures.
/** A new folder inside this run's root; main Vitest removes the root even if this worker is killed. */
export const runFolder: (prefix: string) => Effect.Effect<string, RunRootMissing>
/** Notes `pid` for the sweep; `forget` drops the note once the scope has stopped the process. */
export const note: (pid: number) => Effect.Effect<void>
export const forget: (pid: number) => Effect.Effect<void>

export class RunRootMissing extends Schema.TaggedError<...>()("RunRootMissing", {}) {}
```

```ts
// next/apps/fabrika/e2e/vitest.config.ts: the child's config. L16 runs `vitest run --root e2e`, and Vitest
// finds its config only in the root it is given. It is the package's own config, nothing more.
export { default } from "../vitest.config.ts";
```

```ts
// next/apps/fabrika/vitest.config.ts: the package's own config adds the globalSetup (0098: the package owns it).
export default mergeConfig(base, { test: { globalSetup: ["./e2e/run-root.global-setup.ts"] } });
```

Calls I made, each from a note or the code:

- **The globalSetup lives in `next/apps/fabrika/e2e/`, wired in the package's own `vitest.config.ts`**
  ([0098](../decisions/0098-each-package-owns-its-own-parts.md): a package owns its test config and test support;
  the shared base stays settings only). About 90% sure.
- **`e2e/vitest.config.ts` re-exports the package config** rather than L16 passing `--config` (about 70% sure). It
  keeps L16 word for word, as asked. The cost: a second config file in one package, which a reviewer may read
  against 0098. It holds no settings of its own, so the package still has one config. The other way, one line in
  L16's spawn arguments, is a change to the law file's code, not its checks; the lead can pick it instead.
- **A missing root fails loudly.** `runFolder` fails with `RunRootMissing` when `inject("runRoot")` is empty, so a
  config that loses the globalSetup cannot fall back to a bare `/tmp` home that nobody sweeps.
- **The sweep is idempotent**: teardown and the `exit` listener both call it on a plain end.
- **The worker's `exit` undo goes.** One way to clean, not two. The `owned` helpers in both fixtures lose their
  `undo` argument; their scope releases stay as they are, so a plain run still notes every release in order.
- **The root prefix is short, `/tmp/e2e.`**, so a home's path grows by 11 characters. Nothing under a home is a Unix
  socket today (`rg "\.sock"` over the app and libfabrika sources finds none).
- **The globalSetup runs for every fabrika test run**, not only visual ones. It costs one `mkdtemp` and one
  `rmSync`; a separate project for e2e only would be a second config with real settings.

## One value, traced

L16's pinned case, `{at: "port", kind: "hold"}`, sent `SIGINT`:

1. L16 spawns `vitest run --root e2e first-window.visual.test.ts -t L11`. Child main Vitest loads
   `e2e/vitest.config.ts`, which is the package's config. The globalSetup makes `/tmp/e2e.Q1w2E3/pids`, provides
   it, and registers `sweep` on `exit`.
2. The worker's `homeWithCredential` calls `runFolder("fw.")`: `/tmp/e2e.Q1w2E3/fw.AbC123`. The fixture notes
   `{acquired: "home", home: "/tmp/e2e.Q1w2E3/fw.AbC123"}`. `ssh-keygen` writes the person key into it.
3. `owned("port", heldPort(), ...)` notes `{acquired: "port"}`, then `{holding: "port"}`, and waits.
4. L16 sends `SIGINT` to child main. 1 ms later main calls `process.exit()`. Its `exit` listeners run: `sweep`
   finds no pids and removes `/tmp/e2e.Q1w2E3`, home included. Main exits with code 130.
5. `vitest-watchdog` sees main gone and `SIGKILL`s the worker. Its held port listener dies with it; the kernel
   frees the port.
6. L16's `ended` resolves. `leftBehind` sees `{pids: [], ports: [], homes: []}`. Green.

With a hold at `server`: the `server` acquisition notes `dev.ts`'s pid under `pids/` before the fixture notes
`acquired`. At step 4 the sweep sends it `SIGTERM` (dev.ts ends its detached child's group, force-killed after
3 s), waits for it, and only then removes the root, so a closing `dev.ts` cannot write into a removed home.

## Laws

| #          | Law                                                                                                                                                           | Kind                                        | Inputs        | Plant (the wrong rule that turns it red)                                          |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------- | ------------- | --------------------------------------------------------------------------------- |
| R1         | A sweep ends every noted pid, then removes the root; a pid that ignores `SIGTERM` gets `SIGKILL` after 5 s; a second sweep changes nothing and does not throw | integration, `run-root.integration.test.ts` | generated (f) | the sweep removes the root before ending the pids (g)                             |
| R2         | A `forget`ed pid is not signaled                                                                                                                              | integration                                 | generated (f) | `forget` leaves the pid file in place                                             |
| R3         | `runFolder` with no provided root fails with `RunRootMissing` and makes nothing                                                                               | test, `run-root.test.ts`                    | pinned        | `runFolder` falls back to `/tmp`                                                  |
| L16 port   | (exists) a hold at `port`, `SIGINT`: no home left                                                                                                             | visual                                      | pinned        | `homeWithCredential` makes its folder with `fs.makeTempDirectory` in `/tmp` again |
| L16 server | **new**: a hold at `server`, `SIGINT`, first-window: no pid, port or home left                                                                                | visual                                      | pinned        | the `server` acquisition skips `note(pid)`                                        |
| S1.6 home  | **new**: a hold at `home`, `SIGINT`, one-file: no home left (CI's counterexample, run 46218044428)                                                            | visual                                      | pinned        | one-file's home made with `mkdtempSync("/tmp/fh.")` again                         |
| walks      | (exist) the generated fault walks over both suites stay green                                                                                                 | visual                                      | generated (e) | any of the three plants above                                                     |

R1 and R2 send real signals to real processes, so they are a `*.integration.test.ts` file and run in CI's
integration leg, never on the laptop. They call `sweep` directly on a root they made, with child processes they
started: no Vitest child needed. The full path through main Vitest's signal handler is held by the visual pinned
laws, which already run in CI's visual leg; the scratch runs above are the stand-in proof that the path works.

Lint or type? "A fixture never makes a temp folder outside the run root" is a shape check and would be a lint rule.
It would live in the root lint config, which this lane stays out of, so the three visual plants hold it for now.

## Generators

- **(e)** L16's existing walk: fault kind, reached acquisition and signal, seed 119120. Unchanged.
- **(f)** A sweep case: 0 to 3 folders made inside the root, 0 to 2 noted children, each one either ending on
  `SIGTERM` or ignoring it, and a subset `forget`ed (and stopped by the law) before the sweep. 3 runs at `fast`,
  10 at `full` (`runsFor`), since a child that ignores `SIGTERM` costs 5 s.
- **(g)** Pinned, inside (f)'s runs: one noted child that, on `SIGTERM`, runs `mkdir -p` on a folder inside the
  root and writes a file, then exits. If the root goes first, the folder comes back.

## Files

| File                                                  | Change                                                                                        | Product lines expected |
| ----------------------------------------------------- | --------------------------------------------------------------------------------------------- | ---------------------- |
| `next/apps/fabrika/e2e/run-root.global-setup.ts`      | new: the root, `provide`, `sweep` on `exit` and as teardown                                   | 35                     |
| `next/apps/fabrika/e2e/run-root.test-support.ts`      | new: `runFolder`, `note`, `forget`, `RunRootMissing`                                          | 25                     |
| `next/apps/fabrika/e2e/vitest.config.ts`              | new: re-exports the package config, for L16's child                                           | 1                      |
| `next/apps/fabrika/vitest.config.ts`                  | add the globalSetup through `mergeConfig`                                                     | 3                      |
| `next/apps/fabrika/e2e/p14.test-support.ts`           | home through `runFolder`; `server` notes and forgets its pid; drop `onExit` and `undo`        | -25 / +10              |
| `next/apps/fabrika/e2e/one-file.visual.test.ts`       | same for its `owned` and its home                                                             | -15 / +5               |
| `next/apps/fabrika/e2e/resources.laws.visual.test.ts` | two pinned laws; `interrupt`'s comment says the worker is `SIGKILL`ed and main's sweep cleans | 0                      |
| `next/apps/fabrika/e2e/run-root.test.ts`              | new: R3                                                                                       | 0                      |
| `next/apps/fabrika/e2e/run-root.integration.test.ts`  | new: R1, R2                                                                                   | 0                      |

## Size

1. **The run root**: the globalSetup, the worker side, both configs, R1 to R3. Lands whole: nothing uses the root
   yet, and every existing test still passes. About 1.5 agent hours.
2. **Both fixtures use it**: the two fixture files and the law file. L16 pinned turns green here, and the two new
   pinned laws land with their plants proven. About 2 agent hours, most of it waiting on visual runs.

## Glossary

The app has no `GLOSSARY.md`. The word goes in the comment at the top of `run-root.global-setup.ts`:

**Run root**:
The one temp folder main Vitest makes for a test run. Fixtures make their homes inside it and note their child
processes there. When main Vitest exits, by a plain end or a signal, it ends those processes and removes the folder.
_Avoid_: scratch dir, temp root, workspace, sandbox

## Findings

- **One-file's in-process instance leaves `workerd` running when the worker is killed.** Proof: probes on this box
  held the one-file child at `server` and at `browser`, sent `SIGINT`, and two `workerd` processes stayed with parent
  pid 1 in the child's process group. L16 cannot see them: the trace notes no pid for the instance, and its noted
  port was closed. The sweep could end them if the instance gave its pid; that is not this ticket.
- **L16's child runs without the package's test config today.** It loads no `vitest.config.*`, so it gets neither
  the shared base's setup file (fresh home, seeds) nor its limits; its own flags set the limits. The new
  `e2e/vitest.config.ts` changes that for the child, which the build should watch for in the walks.
- **No lint rule keeps fixtures on the run root.** A rule banning `mkdtempSync` and `makeTempDirectory` on a bare
  `/tmp` in `**/*.test-support.ts` and `e2e/**` would hold it; it belongs in the root lint config, outside this
  lane.
- **Vitest skips globalSetup teardown on `SIGINT` and `SIGTERM`.** It awaits the running tests before teardown, and
  the signal path exits 1 ms later. Vitest's docs do not say teardown is skipped on a signal. That may be worth an
  upstream docs issue; it is not a bug we proved.

## What this plan cannot tell us

- The scratch proofs ran on this Linux box only, with a tiny test, not the fabrika fixture. The macOS laptop was
  not tried.
- A Ctrl+C in a terminal signals the whole group, the worker too. That path was not tried; the worker's own
  `stopped` race starts its releases, and main's sweep covers the rest.
- If main Vitest is itself `SIGKILL`ed, nothing in this design cleans up. L16 never does that; the watchdog design
  would cover it.
- R1 and R2 are designed, not run: they need CI's integration leg.

## Open questions

None for the owner. Two calls the lead can flip: `e2e/vitest.config.ts` (lean) or a `--config` line in L16's spawn
arguments; and whether the main-exit dependence (75%) is enough, or the watchdog goes back to the owner.
