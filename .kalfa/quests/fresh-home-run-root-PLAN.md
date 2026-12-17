# Plan: fresh test homes live in one run folder that main Vitest removes

Ticket https://github.com/kamp-us/tea-fabrika/issues/2800. Branch `fabrikalfa/fresh-home-run-root`. Version: tooling,
`kalfa/quality` (neither `next/` nor today's version). No new custom tool: Vitest's own `globalSetup`, `provide` and
`inject`, and Node's own `exit` event.

**Said plainly first.** Today `freshHome` makes a new `hh-*` folder in the temp folder before every test file and
never removes it. After this change, main Vitest makes one folder when it starts (the run folder, `vr-*`), hands its
path to every worker, and removes it when it ends: at a plain end (the globalSetup's teardown) and on Ctrl+C or a kill
(a Node `exit` listener). `freshHome` makes its `hh-*` homes inside that folder, so they go with it. If a worker gets
no run folder, the test file fails loudly instead of making a home nobody removes.

**No doubt above 20%.** The one call under 85% is how several projects in one main process share the `exit` listener
(80%, below).

```ts
// A sketch of the whole idea. Names are the plan's.
// GlobalSetup.ts, in main Vitest (Base.ts names it as `globalSetup`):
const setup = (project: Pick<TestProject, "provide">) => {
  const folder = mkdtempSync(join(tmpdir(), "vr-"));
  running().add(folder); // a process-wide set, with one `exit` listener that removes every folder still in it
  project.provide("runFolder", folder);
  return () => remove(folder); // the teardown, at a plain end
};
// Setup.ts, in each worker, before each test file:
freshHome(process.env, RunFolder.provided(inject("runFolder")), {
  platform: process.platform,
  homedir: homedir(),
});
```

## How others do it

- **Vitest's own way to share one thing from main with workers** is a `globalSetup` file that calls
  `project.provide(key, value)`, and `inject(key)` in a worker; the setup may return a teardown
  (https://vitest.dev/config/globalsetup, https://vitest.dev/guide/test-context#provide). Jest has the same pair,
  `globalSetup`/`globalTeardown`.
- **What Vitest 5.1.2 does on a signal, read in the installed source**
  (`node_modules/.pnpm/vitest@5.1.2_*/node_modules/vitest/dist/chunks/`):
  - `index.6pLw0FLK.js` `addCleanupListeners`: on `SIGINT` or `SIGTERM` it runs its cleanup and calls
    `process.exit()` 1 ms later. It never reaches `close()`, so a globalSetup's teardown does not run.
  - Node runs `exit` listeners on `process.exit()`, and they must be synchronous
    (https://nodejs.org/api/process.html#event-exit). So the removal is `rmSync` inside an `exit` listener.
  - `workers/watchdog.js`: since 5.1.1 a watchdog process sends `SIGKILL` to every worker once main is gone. So a
    worker cannot clean up after an interrupted run; main, the process that outlives the workers, must.
  - `cli-api.9v9AxcPO.js` `initializeGlobalSetup`: the root project's globalSetup always runs, plus each project
    that has a test file in the run. `index.6pLw0FLK.js` `_initializeGlobalSetup` runs a project's setup once (it is
    guarded), so watch mode keeps one folder until it closes.
  - `index.6pLw0FLK.js` `NON_INHERITED_ROOT_OPTIONS` and `getProvidedContext`: an inline project with
    `extends: true` drops the root's `globalSetup` but reads the root's provided values. A project with its own
    config file runs its own globalSetup.
- **Erlang/OTP.** A resource belongs to the process that outlives its users, and goes when that owner exits (a port
  or file closes when its owning process dies; links carry the exit to the children). Here main owns the run folder,
  and the watchdog is the link that ends the workers.
- **Node's industry answer** is the same listener: the `tmp` package's `setGracefulCleanup()` removes its temp
  folders in a process `exit` listener (https://github.com/raszi/node-tmp). Taking it as a dependency for ten lines
  that must also call `provide` buys nothing, so no new package.
- **Prior art here:** open pull request https://github.com/kamp-us/tea-fabrika/pull/2778
  (`next/apps/fabrika/e2e/suite-root.global-setup.ts`, `suite-root.sweep.ts`, `suite-root.test-support.ts`,
  `next/apps/fabrika/vitest.config.ts`). It makes one suite root per main Vitest in a globalSetup, provides it, and
  removes it from an `exit` listener and in the teardown. This plan takes the same shape. It needs no pid notes:
  a fresh home has no child process of its own.

## The shape

### `RunFolder.ts` (new, loaded by both main and workers, no side effect at import)

```ts
// Sketch.
import { isAbsolute } from "node:path";
import { Schema } from "effect";

declare module "vitest" {
  export interface ProvidedContext {
    /** The run folder of this main Vitest process: every fresh home of the run is inside it. */
    readonly runFolder: string;
  }
}

/** A run folder: an absolute path. Only `GlobalSetup.ts` makes one; `freshHome` takes only this. */
export const RunFolder = Schema.String.check(Schema.makeFilter((path) => isAbsolute(path))).pipe(
  Schema.brand("RunFolder"),
);
export type RunFolder = typeof RunFolder.Type;

/** A worker got no run folder: its config lost the base's globalSetup. */
export class RunFolderMissing extends Schema.TaggedError<RunFolderMissing, { readonly brand: unique symbol }>()(
  "RunFolderMissing",
  { provided: Schema.Unknown },
) {}

/** The run folder main Vitest provided, or a thrown RunFolderMissing. Never a fallback to the temp folder. */
export const provided = (value: unknown): RunFolder => /* decode, map the parse error to RunFolderMissing, throw */;
```

The builder picks the exact filter spelling from `node_modules/effect` 4.1.3 (`Schema.makeFilter` or
`Schema.isPattern(/^\//)` as pull request 2778 does). The message of `RunFolderMissing` says what to do: "spread
`base.test` or use `mergeConfig(base, ...)`; a config that sets its own `globalSetup` must keep the base's". The
module imports nothing from `vitest` at run time: Vitest warns when a globalSetup file imports `vitest`
(`run.zBhXlcZQ.js`), and the augmentation above is type-only.

### `GlobalSetup.ts` (new, main only, named in `base.test.globalSetup`)

```ts
// Sketch.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { TestProject } from "vitest/node";

/** The key on globalThis that holds this process's running run folders. */
const KEY = Symbol.for("@kalfa/quality/vitest/run-folders");

/** The run folders this process made and has not removed yet. The first call puts one `exit` listener on the process,
 *  which removes every folder still here: it is how a run folder goes on Ctrl+C or a kill, when Vitest skips the
 *  teardown. */
const running = (): Set<string> => {
  /* read or make globalThis[KEY]; on first make, process.on("exit", sweep) */
};

/** Removes `folder` and every home in it. Synchronous, because an `exit` listener cannot wait, and safe to call twice. */
const remove = (folder: string): void => {
  rmSync(folder, { recursive: true, force: true });
  running().delete(folder);
};

/** Makes this project's run folder, provides it to the project's workers, and returns the teardown that removes it. */
export default (project: Pick<TestProject, "provide">) => {
  const folder = mkdtempSync(join(tmpdir(), "vr-"));
  running().add(folder);
  project.provide("runFolder", folder);
  return () => remove(folder);
};
```

**Call: one folder per project, one `exit` listener per process (80%).** The root `vitest.config.ts` lists about 31
projects, and each project with its own config file runs its own globalSetup. Each project's module runner loads
`GlobalSetup.ts` again, so module state is not shared. One listener per setup would put 31 `exit` listeners on main,
and Node warns above 10 (`MaxListenersExceededWarning`). So the set lives on `globalThis` under a `Symbol.for` key,
and only the first setup in a process adds the listener. Each setup still owns its own folder and its teardown
removes only that one. The other way, one shared folder per process with a count of users, works too; I lean away
because a count that goes wrong removes a folder another project still uses. Why not 95%: the `globalThis` key is a
small piece of process-wide state, which a reviewer may prefer as the count.

### Changed files

- `Base.ts`: `globalSetup: [join(import.meta.dirname, "GlobalSetup.ts")]`, an absolute path like `setupFiles`, so a
  config rooted anywhere reaches it. Its doc block says main makes the run folder.
- `Setup.ts`: `freshHome(process.env, provided(inject("runFolder")), host)` instead of `tmpdir()`.
- `Home.ts`: `freshHome(env, folder: RunFolder, host)`. The `temp: string` parameter becomes the branded run folder,
  so a home outside a run folder does not type-check. Doc block: "a new empty folder in the run folder".
- `fixtures/vitest.config.ts`: `include: ["src/vitest/fixtures/*.fixture.ts"]`; each law names its file as a filter.

### What each config gets (checked on main)

| Config                                                                                      | How it takes the base                                        | Gets the run folder?                                                                                                                                   |
| ------------------------------------------------------------------------------------------- | ------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 29 package configs (`export default base`)                                                  | the object itself                                            | yes, its own                                                                                                                                           |
| root `vitest.config.ts`                                                                     | spreads `base.test` minus the reporters                      | yes: the root project runs it once; `repo` and `today` (`extends: true`) read the root's provided value                                                |
| `kalfa/quality/src/vitest/fixtures/vitest.config.ts` (FH4's child run)                      | spreads `base.test` minus `outputFile`                       | yes, its own, in the child's main                                                                                                                      |
| `next/apps/fabrika/vitest.config.ts` after https://github.com/kamp-us/tea-fabrika/pull/2778 | `mergeConfig(base, { test: { globalSetup: [suite root] } })` | yes: Vite 8.3.2's `mergeConfigRecursively` (`vite/dist/node/chunks/node.js`) joins arrays, `[...existing, ...value]`, so both setups run, base's first |
| Stryker (`@stryker-mutator/vitest-runner` 10.1.1)                                           | `createVitest` with the root config, then `ctx.start`        | yes: `start` runs `initializeGlobalSetup`, and Stryker's `ctx.close()` runs the teardown                                                               |

No config on main sets its own `globalSetup`, so nothing replaces the base's today. A child Vitest started by a test
(FH4, fabrika's `resources.laws.visual`) is its own main: it makes and removes its own run folder in the temp folder
its env names. It inherits a `HOME` inside the parent's run folder, which is fine, since the parent removes that later.

**What happens with no run folder:** `provided` throws `RunFolderMissing` while `Setup.ts` loads, so every test file
under that config fails at once with the message above, as `Depth.ts` does for a bad depth. No fallback to
`tmpdir()`: that is the leak this ticket removes. (90%: a silent fallback hides a broken config forever.)

**Small calls, mine.** The prefix is `vr-` ("Vitest run"): short, like `hh-`, because it adds to every `HOME` path
and a Unix socket path has a 103-byte limit on macOS. The folder sits in `tmpdir()`, so `TMPDIR` still moves it; that
is the one setting it needs, so no new setting.

## One value traced through

1. `pnpm exec turbo run test --filter=@kalfa/secrets` starts main Vitest in `kalfa/secrets`; its config is `base`.
2. Main runs `GlobalSetup.ts`: `mkdtempSync` makes `/tmp/vr-Ab12Cd`; the set holds it; the first call adds the
   `exit` listener; `provide("runFolder", "/tmp/vr-Ab12Cd")`.
3. A worker loads `Setup.ts` for `Signed.test.ts`: `inject("runFolder")` is `"/tmp/vr-Ab12Cd"`, `provided` brands
   it, `freshHome` sets `HOME=/tmp/vr-Ab12Cd/hh-Xy34Zw`. The test writes `~/.config/x`.
4. The next file in that worker gets `/tmp/vr-Ab12Cd/hh-Qr56St`.
5. Plain end: Vitest's `close()` runs the teardown, `rmSync("/tmp/vr-Ab12Cd", { recursive: true })` takes both homes,
   and the set is empty, so the `exit` listener finds nothing.
6. Ctrl+C instead, during step 3: Vitest's `SIGINT` handler calls `process.exit()`, the teardown never runs, the
   `exit` listener removes `/tmp/vr-Ab12Cd`, and the watchdog kills the worker.

## Laws

IDs go on in this package's style (FH1 to FH4 are the fresh home's). RF = run folder. Plants are written in each
law's commit body, as the package does.

| Law         | What must hold                                                                                                                                                                                                                                                                                                                                                                                  | Kind                                                                                 | Inputs                                                                                 | Plant that turns it red                                                                                                                                                                                                                                                                       |
| ----------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| RF1         | For 1 to 4 setups with a stub project in one process: each provides one key, `runFolder`, with a new, empty folder directly in `tmpdir()`, unlike the others; homes `freshHome` makes are inside it; each teardown removes its own folder with every home and file in it, leaves the others, and a second call does not throw; the process has at most one more `exit` listener after all of it | test, `GlobalSetup.test.ts`                                                          | generated (a)(b)(c)(d)(e), `runsFor({ fast: 50, full: 200 })`                          | (c) teardown calls `rmSync` without `recursive` (a home with files stays); (a) teardown removes nothing (the leak); (d) teardown removes every folder in the set; (b) each setup adds its own `exit` listener; (e) `remove` without `force` throws the second time; provide under another key |
| RF2         | A process that ran the real setup ends, by each way main Vitest ends, with none of its run folders left: `process.exit()` (Vitest's signal path), the event loop running dry, an uncaught error, and some folders torn down first                                                                                                                                                               | test, `RunFolder.integration.test.ts` (a child Node)                                 | generated (g) × (b) × (c), each end kind pinned once, `runsFor({ fast: 4, full: 12 })` | (g) no `exit` listener, removal only in the teardown; the listener removes with `fs.promises.rm`, which never finishes in `exit`; the listener removes only the last folder made                                                                                                              |
| RF3         | A real Vitest run through the base, with two test files, leaves no `hh-*` and no `vr-*` folder anywhere under its `TMPDIR`, and each file's `HOME` was a folder two levels down, `TMPDIR/vr-*/hh-*`                                                                                                                                                                                             | test, `RunFolder.integration.test.ts`, pinned scenario (h)                           | pinned: a fixed run                                                                    | `Setup.ts` passes `tmpdir()` again (the ticket's planted leak: two `hh-*` stay); `Base.ts` drops `globalSetup` (the run fails with `RunFolderMissing`); `GlobalSetup.ts` returns no teardown and adds no listener                                                                             |
| RF4         | `SIGTERM` to a real main Vitest while a test waits removes that run's folder and the waiting file's home                                                                                                                                                                                                                                                                                        | test, `RunFolder.integration.test.ts`, pinned scenario (h)                           | pinned: one run                                                                        | no `exit` listener, removal only in the teardown (Vitest skips it on `SIGTERM`)                                                                                                                                                                                                               |
| RF5         | A provided value that is not an absolute path throws `RunFolderMissing` and makes no folder; an absolute path comes back unchanged                                                                                                                                                                                                                                                              | test, `RunFolder.test.ts`                                                            | generated (f), `runsFor({ fast: 50, full: 200 })`                                      | (f) `provided` falls back to `tmpdir()` on `undefined`; it accepts a relative path; it accepts `""`                                                                                                                                                                                           |
| RF6         | Under a config that merges the base, the worker got a run folder that exists, and this file's `HOME` is directly in it                                                                                                                                                                                                                                                                          | test, `Base.test.ts`, scenario                                                       | none: it reads its own run                                                             | `Setup.ts` passes `tmpdir()`                                                                                                                                                                                                                                                                  |
| VB1 (grows) | A package config that merges the base keeps the base's `globalSetup` file, and it exists; one that adds its own `globalSetup` keeps the base's first                                                                                                                                                                                                                                            | test, `Base.test.ts`                                                                 | generated, as VB1 is today, plus a drawn extra globalSetup path                        | `Base.ts` drops `globalSetup`; names a path that does not exist                                                                                                                                                                                                                               |
| type        | `freshHome` refuses a plain string folder                                                                                                                                                                                                                                                                                                                                                       | type, a `@ts-expect-error` line in `RunFolder.test.ts` or a new `Home.types.test.ts` | none                                                                                   | `freshHome` takes `string` again                                                                                                                                                                                                                                                              |

FH1 and FH2 keep their meaning: they `mkdtempSync` a folder as today, brand it with `RunFolder` (decode), and pass it.
FH4 passes `browsers.fixture` as its filter.

**Why RF2, RF3 and RF4 are `*.integration.test.ts` and run only in CI.** An `exit` listener fires only when a real
process ends; no stand-in inside a worker can end the worker and then look. RF2 is the stand-in for the signal: the
child calls `process.exit()` itself, which is exactly what Vitest's `SIGINT` and `SIGTERM` handler does, so RF2 sends
no signal and proves the listener. RF4 then checks the real Vitest path once, with a real `SIGTERM`, which AGENTS.md
keeps off the laptop. RF3 starts a real Vitest, as FH4 does. Each runs with its own `TMPDIR` set to a fresh folder
the law owns and removes, and RF2's child imports `GlobalSetup.ts` and `Home.ts` by absolute file URL (Node 26 strips
the types). RF4 starts Vitest as `process.execPath` with Vitest's own `vitest.mjs` resolved from this package, not the
`.bin` shim, so the signal reaches main Vitest itself. RF3 and RF4 check only the folders the run names and any
`hh-*`/`vr-*` under `TMPDIR`, not that `TMPDIR` is empty: Vitest keeps its own transform folder there.

New fixtures in `kalfa/quality/src/vitest/fixtures/`: `home-1.fixture.ts` and `home-2.fixture.ts` (each prints
`home: $HOME` and writes a file into it), `stalls.fixture.ts` (prints its home, then waits 60 s for RF4's signal).
Their names keep them out of the package's own runs, as `browsers.fixture.ts` is.

## Generators

- (a) one setup, no homes.
- (b) several setups in one process, as under the root config's projects.
- (c) homes that hold nested folders and files, so a removal that is not recursive fails.
- (d) teardowns in an order other than the setups' order, so removing the wrong folder shows.
- (e) a teardown called twice.
- (f) a provided value that is not a run folder: `undefined`, `null`, a number, a boolean (each fails the string
  check), `""` and a relative path (each passes the string check and reaches the absolute check).
- (g) how main ends: `process.exit()`, the event loop running dry, an uncaught error, some teardowns then
  `process.exit()`.
- (h) a real Vitest run: a plain end with two test files (RF3), and `SIGTERM` while a test waits (RF4).

## Files

| File                                                                                            | Change                                                                                  | Product lines expected  |
| ----------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- | ----------------------- |
| `kalfa/quality/src/vitest/RunFolder.ts`                                                         | new: the brand, `RunFolderMissing`, `provided`, the `ProvidedContext` key               | about 35                |
| `kalfa/quality/src/vitest/GlobalSetup.ts`                                                       | new: makes, provides and removes the run folder; one `exit` listener per process        | about 45                |
| `kalfa/quality/src/vitest/Base.ts`                                                              | names `GlobalSetup.ts` as `globalSetup`; doc block                                      | about 4                 |
| `kalfa/quality/src/vitest/Setup.ts`                                                             | homes in the provided run folder                                                        | about 4                 |
| `kalfa/quality/src/vitest/Home.ts`                                                              | `folder: RunFolder` in place of `temp: string`; doc blocks                              | about 5                 |
| `kalfa/quality/src/vitest/fixtures/vitest.config.ts`                                            | include every `*.fixture.ts`; comment                                                   | about 3                 |
| `kalfa/quality/src/vitest/fixtures/home-1.fixture.ts`, `home-2.fixture.ts`, `stalls.fixture.ts` | new fixtures                                                                            | 0 (test side, about 30) |
| `kalfa/quality/src/vitest/GlobalSetup.test.ts`                                                  | new: RF1                                                                                | 0 (about 120)           |
| `kalfa/quality/src/vitest/RunFolder.test.ts`                                                    | new: RF5, the type law                                                                  | 0 (about 45)            |
| `kalfa/quality/src/vitest/RunFolder.integration.test.ts`                                        | new: RF2, RF3, RF4                                                                      | 0 (about 220)           |
| `kalfa/quality/src/vitest/Base.test.ts`                                                         | VB1 grows; RF6                                                                          | 0 (about 30)            |
| `kalfa/quality/src/vitest/Home.integration.test.ts`                                             | FH1, FH2 brand their folder; FH4 names its filter                                       | 0 (about 8)             |
| `kalfa/quality/README.md`                                                                       | the base bullet says main makes and removes the run folder; two rows in the files table | prose                   |
| `kalfa/quality/GLOSSARY.md`                                                                     | **Run folder**; **Test base** mentions it                                               | prose                   |

Every file stays far under 1,000 lines.

## Size

About 95 product lines and 450 test lines, one agent for 2 to 3 hours. One pull request, in these slices, each of which
lands whole:

1. `RunFolder.ts` and RF5 with the type law; `Home.ts` takes the brand; FH1 and FH2 brand their folder.
2. `GlobalSetup.ts` and RF1; `Base.ts` names it; VB1 grows.
3. `Setup.ts` homes in the run folder; RF6; the fixture config and the three fixtures; RF2, RF3, RF4.
4. README and GLOSSARY.

## Glossary (`kalfa/quality/GLOSSARY.md`, under Tests)

**Run folder**:
The one temp folder a main Vitest process makes for each project when it starts. Every fresh home of that run is
inside it, and main removes it when it ends, whether the run ends plainly or is stopped.
_Avoid_: suite root (fabrika's own end-to-end folder), run root, temp root, scratch dir

**Test base** (reworded): "... and a setup file that gives each test file a fresh home inside the run folder, and one
seed for both property engines."

## What this cannot do

- A main Vitest killed with `SIGKILL`, or one that crashes in native code, runs no `exit` listener, so its one `vr-*`
  folder stays. That is one folder per crash, against one per test file today. A sweep of old `vr-*` folders whose
  owner is gone would close it; it needs the owner's pid in the folder and more code, so it is not in this plan.
- Between main removing the folder and the watchdog's `SIGKILL`, a worker still running could write into its `HOME`
  with a recursive `mkdir` and make the path again. On a plain end the workers are idle by then; on a signal the
  window is the few milliseconds before the watchdog sees main go. Pull request 2778 kills noted pids first because
  its fixtures run child processes; fresh homes have none.
- Watch mode keeps one run folder until it closes, so homes add up inside it during a long watch session.

## Findings

1. **Today's tooling has the same leak, `fh-*`.** `scripts/testhome.ts` `fabrikaHome` makes a `fh-*` folder in the
   temp folder (or `/tmp`) for each test file, from `scripts/vitest.setup.ts`, the root config's setup file, and
   nothing removes it. Proof: `scripts/testhome.ts` line 8 is `mkdtempSync` and the repo has no matching `rmSync`.
   Once this lands it could make its folder in the run folder, where its socket-path limit allows. Its own ticket.
2. **Vitest's own transform folder can leak on a signal.** `index.6pLw0FLK.js` and `cli-api.9v9AxcPO.js` make
   `join(tmpdir(), nanoid())` and remove it with an awaited `rm` in `close()`, which a `SIGINT` or `SIGTERM` skips.
   It is only made when Vitest writes a transformed file there. Upstream, not ours; worth one upstream issue with a
   repro if a box shows such folders piling up.
