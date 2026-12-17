# Plan: ticket 2834, a law holds that fabrika's e2e fixtures use the suite root

Ticket https://github.com/kamp-us/tea-fabrika/issues/2834. Version: `next/` (`next/apps/fabrika`, test code, plus one
block in the root lint config). Branch `fabrikalfa/e2e-suite-root-law`, checked against `origin/main` at `437328b`
(PRs https://github.com/kamp-us/tea-fabrika/pull/2778, https://github.com/kamp-us/tea-fabrika/pull/2788 and
https://github.com/kamp-us/tea-fabrika/pull/2826 merged). Installed: effect 4.1.3, @effect/platform-node-shared 4.1.3,
oxlint 1.90.0, vitest 5.1.x.

**Doubt first (75%).** The line is a lint rule, and today oxlint reads only the root `.oxlintrc.json`
(`lint:oxlint` runs `--disable-nested-config`). Decision
[0098](../decisions/0098-each-package-owns-its-own-parts.md) says a package owns its lint config, but the
per-package mechanism was taken out (https://github.com/kamp-us/tea-fabrika/issues/2544, closed not planned after
https://github.com/kamp-us/tea-fabrika/pull/2639 and https://github.com/kamp-us/tea-fabrika/pull/2684: "a new
ticket" if a package needs its own rules). So the rule goes in the root file, as one override block with three exact
paths, beside the root's `next/apps/fabrika` max-lines rows. The lead may read that as growing a central file; the
other road is a law (test) that reads source, which is a custom lint rule in disguise.

```ts
// The whole idea, as a sketch. A fixture starts a child only through its suite root, which notes the pid
// before it hands the child back and drops the note only after the child has stopped. Lint bans every other
// way to start a process or make a temp folder in the fixture files, so skipping the note cannot be written.
const root = yield * SuiteRoot.provided;
const home = yield * root.folder("t664-dev-"); // already the only home maker
const child =
  yield * root.spawn(process.execPath, [devTs, "--instance.port", String(port)], { env, cwd });
// .oxlintrc.json, for the three fixture files: no node:child_process, no effect/process, no mkdtemp, no
// tmpdir, no makeTempDirectory(Scoped).
```

## The answer

- **The line is lint, oxlint's built-in rules** (`no-restricted-imports`, `no-restricted-properties`), on the three
  fixture files: `e2e/p14.test-support.ts`, `e2e/one-file.visual.test.ts`, `src/settings-start.integration.test.ts`.
  Lint runs in PR CI; the fixtures themselves never do (they need Chromium or a real dev.ts). Probed on this box with
  a scratch config: every raw call in the three files fires today, and the root's test override that turns both
  rules off does not win over a later block. Proof under "Laws".
- **Lint alone cannot see a skipped note**, so make it unwritable: a new `SuiteRoot.spawn` starts the child, notes
  its pid and, on scope close, stops it and then forgets it. With raw spawning banned in these files, `spawn` is the
  only way left to start a process, and it always notes.
- **One plain law holds `spawn`'s order** (R6, `e2e/suite-root.test.ts`, PR CI) on a stand-in spawner, and one
  integration scenario (R7) shows the pid it notes is the real child's.
- **Fixtures move onto it**: `devServer`, `homeWithCredential`'s ssh-keygen, `grant` and `remove`'s signing in
  P14; `dev()` in settings-start. One-file's P16 test still makes a bare `/tmp/fh.` home today (line 94); it moves
  to `root.folder`. Settings-start's two other temp homes (lines 68 and 305) move to `root.folder` too, two lines,
  so the rule can hold the whole file without moving `dev()` out of it.
- **The ticket's claim about P14, corrected**: P14's fixtures are held today, but only in the scheduled visual leg.
  PR 2778's pinned laws in `e2e/resources.laws.visual.test.ts:331-345` turn red on a bare `fh.` home and on a
  skipped dev.ts note. `dev()` in settings-start has no law at all. This plan adds the PR-CI line for all three.

## Lint or test? Lint, and why

The rule, as the brief puts it: lint is the line if a built-in oxlint rule can hold it; otherwise a law.

| Clause                                                                    | Can built-in lint hold it?                                                                                                                                                                                                                                                                                                                                                                                                                                             | So                            |
| ------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------- |
| A fixture makes no home outside the suite root                            | Mostly. Ban the temp makers: `mkdtemp`, `mkdtempSync` (`fs`, `node:fs`, `fs/promises`, `node:fs/promises`), `tmpdir` (`os`, `node:os`) by `no-restricted-imports`; `makeTempDirectory`, `makeTempDirectoryScoped` (Effect's `FileSystem`) by `no-restricted-properties`. Escape: a literal `"/tmp/x"` given to `mkdirSync`. oxlint 1.90 has no `no-restricted-syntax` (checked in `node_modules/oxlint/configuration_schema.json`), so no built-in rule sees a string. | lint                          |
| A fixture notes every child it starts                                     | Not by itself: no built-in rule sees a missing call. Yes once the note cannot be skipped: ban `node:child_process`, `child_process` and `effect/process` in these files, and give them `SuiteRoot.spawn`, which notes.                                                                                                                                                                                                                                                 | lint + `SuiteRoot.spawn` + R6 |
| `SuiteRoot.spawn` notes before it returns and forgets only after the stop | No: order in time across a scope.                                                                                                                                                                                                                                                                                                                                                                                                                                      | test (R6)                     |

A test that parses the three files with oxc-parser would hold the same thing, but it is a check on the shape of code,
which [the design reference](../guidelines/practice/designing.md) ("Checks a plan picks") says is lint;
a custom oxlint plugin is ruled out by the brief. 85%.

Why only three files: 53 files under `next/apps/fabrika` make bare temp folders today
(`rg -l "mkdtemp|makeTempDirectory" next/apps/fabrika`). A glob over `e2e/**` or `**/*.integration.test.ts` would
pull them all in; the brief keeps them out. A new fixture file joins the block by its exact path, as the max-lines rows
do. 80%.

## How others do it

- **Erlang/OTP.** A supervisor starts its children itself (`supervisor:start_child/2`) and links to each, so a
  child it does not know cannot exist; when the supervisor ends, it ends its children in reverse start order, with a
  `shutdown` timeout and then `kill`
  (https://www.erlang.org/doc/apps/stdlib/supervisor.html, "Child specification", `shutdown`). `SuiteRoot.spawn` is
  that shape: start through the owner, and the owner's record is made at start, never by the caller afterwards.
- **Go.** `testing.T.TempDir` gives each test a folder the framework removes, so a test never picks its own place
  (https://pkg.go.dev/testing#T.TempDir); `exec.Cmd.WaitDelay` bounds the wait after a kill. pytest's `tmp_path`
  does the same (https://docs.pytest.org/en/stable/how-to/tmp_path.html). The suite root is our `TempDir`.
- **The industry's lint for "use our wrapper".** ESLint's `no-restricted-imports` with a message naming the wrapper
  is the usual way to force one door (https://eslint.org/docs/latest/rules/no-restricted-imports); oxlint ports it
  with the same options, `importNames` and `allowTypeImports` included (checked in the installed schema).
- **Effect.** `ChildProcessSpawner.spawn` is scoped: its own finalizer signals the child's process group and waits
  (`@effect/platform-node-shared/src/NodeChildProcessSpawner.ts:18-24`, `:590-614`). A finalizer added after the
  spawn runs first (scopes undo in reverse), which is how `dev()` already stops dev.ts before it forgets it.

These are from the docs as I know them, not fetched this session; the oxlint schema and the Effect source were read on
this box.

## The shape

### `SuiteRoot.spawn` (sketch, `e2e/suite-root.test-support.ts`)

```ts
import { Duration, Effect, Schema } from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

import { GRACE } from "./suite-root.sweep.ts"; // now exported: 5 s, above dev.ts's own 3 s group grace

export class SuiteRoot extends Schema.Class<SuiteRoot, { readonly brand: unique symbol }>(
  "SuiteRoot",
)({/* as now */}) {
  // from, provided, folder, note, forget: as now.

  /** Starts `command` as a child noted in this root, so main Vitest's sweep ends it if this worker is killed.
   *  When the scope closes it stops the child (SIGTERM to its group, SIGKILL after GRACE) and only then drops
   *  the note: a child that outlives its release stays noted. */
  spawn(command: string, args: ReadonlyArray<string>, options?: ChildProcess.CommandOptions) {
    const root = this;

    return Effect.gen(function* () {
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
      const child = yield* spawner.spawn(ChildProcess.make(command, args, options));
      // Registered after the spawner's own release, so it runs first.
      yield* Effect.acquireRelease(root.note(child.pid), () =>
        child.kill({ forceKillAfter: Duration.millis(GRACE) }).pipe(
          // kill fails only once the leader has exited, so forgetting then never drops a live pid.
          Effect.ignore,
          Effect.andThen(root.forget(child.pid)),
        ),
      );

      return child;
    });
  }
}
```

- The type: `Effect<ChildProcessHandle, PlatformError, ChildProcessSpawner | Scope>`. Callers already provide
  `NodeServices.layer`, which holds the spawner.
- **One stop bound, the sweep's `GRACE` (5 s).** `dev()` today kills dev.ts with `forceKillAfter: "3 seconds"`
  (`src/settings-start.integration.test.ts:554` and `:560`), which equals dev.ts's own grace before it force-ends its
  detached child's group (`dev.ts:295`). A SIGKILL that lands on dev.ts first can leave that group running. The sweep
  already chose 5 s for this reason (`suite-root.sweep.ts:6-8`); `spawn` uses the same constant. By reading, not
  proven. 80%.
- The name `spawn` is Effect's and Node's word for it. `start` is taken by `src/dev-child.test-support.ts`.
- `options` passes through unchanged: `env`, `extendEnv`, `cwd`, `stdin` (a `Stream` for `remove`'s signing),
  `additionalFds` (for `grant`'s fd 3).

### The lint block (sketch, last entry of `.oxlintrc.json`'s `overrides`)

```jsonc
// Not a max-lines entry. These fixtures start processes and make temp homes; both go through the suite root
// (next/apps/fabrika/e2e/suite-root.test-support.ts), so main Vitest's sweep ends and removes them when a worker is
// killed. Must stay after the test override above, which turns both rules off for tests. Exact paths, never globs.
{
  "files": [
    "next/apps/fabrika/e2e/p14.test-support.ts",
    "next/apps/fabrika/e2e/one-file.visual.test.ts",
    "next/apps/fabrika/src/settings-start.integration.test.ts",
  ],
  "rules": {
    "no-restricted-imports": [
      "error",
      {
        "paths": [
          {
            "name": "node:child_process",
            "message": "Start a child with SuiteRoot.spawn, which notes it for the sweep.",
          },
          { "name": "child_process", "message": "…same…" },
          { "name": "effect/process", "message": "…same…" },
          {
            "name": "node:fs",
            "importNames": ["mkdtemp", "mkdtempSync"],
            "message": "Make a home with SuiteRoot.folder, inside the suite root.",
          },
          { "name": "fs", "importNames": ["mkdtemp", "mkdtempSync"], "message": "…same…" },
          { "name": "node:fs/promises", "importNames": ["mkdtemp"], "message": "…same…" },
          { "name": "fs/promises", "importNames": ["mkdtemp"], "message": "…same…" },
          { "name": "node:os", "importNames": ["tmpdir"], "message": "…same…" },
          { "name": "os", "importNames": ["tmpdir"], "message": "…same…" },
        ],
      },
    ],
    "no-restricted-properties": [
      "error",
      {
        "property": "makeTempDirectory",
        "message": "Make a home with SuiteRoot.folder, inside the suite root.",
      },
      { "property": "makeTempDirectoryScoped", "message": "…same…" },
    ],
  },
}
```

Each message is written out in full in the file; "…same…" is only this sketch.

### The fixtures (sketch)

- **`devServer`** (`e2e/p14.test-support.ts:224-290`): node's raw `spawn` becomes `root.spawn(process.execPath,
  [...], { env: childEnv(h.dir, env), cwd: APP })` inside `owned("server", …)`. `env` replaces the inherited
  environment (Effect's `extendEnv` defaults to false), so `childEnv`'s deletions still hold. Output through
  `readOutput(child.all)` from `child-output.test-support.ts`; `output: () => Arr.join(reader.chunks, "")` keeps
  the sync API `first-window.visual.test.ts:732` calls. The readiness loop's `child.exitCode !== null` becomes
  `!(yield* child.isRunning)`. `owned`'s release becomes `child.kill({ forceKillAfter: GRACE })`, so the trace's
  `released: server` still means stopped; `spawn`'s own release then finds it stopped and forgets. `stop` (the
  returned one) is the same kill, ignored, under the 10 s timeout. The node `stop` helper and the
  `node:child_process` import go.
- **`homeWithCredential`** (`:168-204`): ssh-keygen through `root.spawn` inside `Effect.scoped`, so its note is
  dropped as soon as it exits. `ChildProcessSpawner` and `effect/process` imports go.
- **`grant`** (`:402-440`): `ChildProcess.make(...)` becomes `root.spawn(...)`, same options, `additionalFds` too.
- **`remove`** (`:471-496`): `execFileSync("ssh-keygen", ["-Y", "sign", …], { input })` becomes a scoped
  `root.spawn("ssh-keygen", […], { stdin: Stream.make(new TextEncoder().encode(text)) })`, then its stdout as text and
  its exit code (a non-zero code fails, as `execFileSync` threw).
- **`one-file.visual.test.ts` P16** (`:94`): `mkdtempSync("/tmp/fh.")` becomes
  `await Effect.runPromise(SuiteRoot.provided.pipe(Effect.flatMap((root) => root.folder("fh."))))`. Its `finally`
  still removes it. The `mkdtempSync` import goes.
- **`dev()`** (`src/settings-start.integration.test.ts:516-568`): `ChildProcess.make(...)` plus the note
  `acquireRelease` become one `root.spawn(...)` with the same options, minus `forceKillAfter`. The
  `effect/process` import goes.
- **Settings-start's other homes** (`:68` and `:305`): `fs.makeTempDirectoryScoped({ prefix })` becomes
  `Effect.acquireRelease(root.folder(prefix), (dir) => fs.remove(dir, { recursive: true, force: true }).pipe(Effect.ignore))`,
  the shape `dev()` already uses.

## One value, traced

`dev(port, {})` in L12, after this change:

1. `SuiteRoot.provided` decodes `inject("suiteRoot")`, say `/tmp/e2e.Ab12Cd`.
2. `root.folder("t664-dev-")` makes `/tmp/e2e.Ab12Cd/t664-dev-x9Y8z7`; its release is registered.
3. `root.spawn(node, [dev.ts, …], { env: { FABRIKA_HOME: <that folder>, … }, extendEnv: true, cwd })`: the spawner
   starts dev.ts as pid 4242 in its own group and registers its own release.
4. Still inside `spawn`, before it returns: `/tmp/e2e.Ab12Cd/pids/4242` is written, and the stop-then-forget release
   is registered after the spawner's.
5. L12 runs. Say the worker is SIGKILLed here: no release runs. Main Vitest's `exit` listener sweeps: SIGTERM to
   4242, SIGKILL after 5 s if alive, then removes `/tmp/e2e.Ab12Cd` with the home inside. Nothing is left.
6. On a plain end instead, the scope closes in reverse: `spawn`'s release kills 4242's group (SIGTERM, SIGKILL after
   5 s), waits, then deletes `pids/4242`; the spawner's release finds it gone; the home's release removes the folder.
7. Planted: `dev()` writes `ChildProcess.make(...)` again to skip the note. `pnpm lint` fails on the
   `effect/process` import before any test runs.

## Laws

R1 to R4 (`e2e/suite-root.integration.test.ts`, `e2e/suite-root.test.ts`) and the pinned visual laws in
`e2e/resources.laws.visual.test.ts` stay as they are.

| Id  | Law (file)                                                                                                                                                                                                                                             | Kind | Inputs                                                                                            | Plant in product code that turns it red                                                                                                                                                                                                                                                                                                                                               |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---- | ------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| R5  | No fixture file starts a process or makes a temp folder except through the suite root (`.oxlintrc.json`, the new block)                                                                                                                                | lint | none: lint reads the files whole; a plant per escape stands in for generated input                | (p1) `dev()` back to `fs.makeTempDirectory({ prefix: "t664-dev-" })`, the review's plant; (p2) `dev()` back to `ChildProcess.make` with the note deleted; (p3) `devServer` back to node's `spawn`; (p4) P16's `mkdtempSync("/tmp/fh.")`, today's line; (p5) a home at `join(tmpdir(), "x")`; (p6) `await import("node:child_process")`; (p7) the block moved before the test override |
| R6  | `SuiteRoot.spawn` notes the pid before it returns, keeps the note while the stop runs, forgets it only after the stop ends, stops with the sweep's `GRACE`, and writes no note when the spawn fails (`e2e/suite-root.test.ts`)                         | test | generated (a) to (e)                                                                              | (a) the note forked, or written after `return`; (b) `forget` before `kill`; (c) `forget` only on a kill that succeeded, so an already-exited child stays noted; (d) the note written before the spawn; (e) one shared pid note, or `forget` dropping every note; (a) `forceKillAfter: "3 seconds"`                                                                                    |
| R7  | scenario: a real `node -e` child started by `SuiteRoot.spawn` in a root made by the real `setup` is noted by its OS pid while it runs, and after the scope closes it has exited by SIGTERM and its note is gone (`e2e/suite-root.integration.test.ts`) | test | one scenario: R6 holds the classes on the stand-in; this shows the stand-in's pid is the real one | `spawn` notes `process.pid` or a counter in place of `child.pid`; `spawn`'s release does not stop the child                                                                                                                                                                                                                                                                           |

**R5's plants, probed.** On this box, a scratch copy of `.oxlintrc.json` with the block above, run as
`oxlint --disable-nested-config -c <scratch>` on the three files: 6 hits today (`one-file.visual.test.ts:11`,
`settings-start.integration.test.ts:35`, `:68`, `:305`, `p14.test-support.ts:10`, `:34`), none in
`e2e/reload.test-support.ts`, which is outside the block. A probe file also showed a dynamic
`import("node:child_process")` (p6), `import type` from `effect/process`, `tmpdir` and `makeTempDirectory` all fire.
A bare `child_process` and `node:fs/promises` did not fire until listed, which is why the block lists both spellings.
The build re-proves p1 to p7 on the real config and puts the lines in the laws commit.

**R6 is a plain test, on a stand-in spawner.** The rule is order across a scope; the stand-in is
`ChildProcessSpawner.make(spawn)` with handles from `ChildProcessSpawner.makeHandle`
(`effect/src/process/ChildProcessSpawner.ts:226`, `:237`), whose `kill` records its options and waits on a
`Deferred` the law completes. It starts no process and sends no signal, so it runs in PR CI and on the laptop. The
root is a fresh sub-root (`root.folder("r6.")` plus its own `pids` folder) inside the provided suite root, so the real
sweep never reads its fake pids. Seed 119120, `runsFor({ fast: 50, full: 200 })`, `it.effect.prop` like R3.

**R7 is host-only** (a real child, a real SIGTERM), so it goes in the integration file, which runs in CI's
integration leg and never on the laptop. No stand-in proves that `child.pid` is the OS pid the sweep will signal.

## Generators

For R6, each case is a list of 0 to 3 children in one scope, each with a stand-in pid (distinct, above 4,000,000 so
it can name no real process) and one of these:

- **(a)** The kill succeeds at once. Checks: the note exists the moment `spawn` returns; after close it is gone; the
  kill got `forceKillAfter` equal to `GRACE`.
- **(b)** The kill hangs on a `Deferred`. The law closes the scope in a fiber, and while the kill waits the note is
  still there; once the law completes the `Deferred`, the close ends and the note is gone.
- **(c)** The kill fails with a `PlatformError` (the child already exited). After close the note is gone, and the
  close does not fail.
- **(d)** The spawn itself fails. `spawn` fails with that error and no note is written.
- **(e)** Mixed: several children of (a) to (c) in one scope. Each pid's note follows its own case, and closing
  touches no other pid's note.

Each class passes every earlier check and reaches the next one: (d) reaches the "no note on failure" check that (a)
never does, (b) reaches the order check that (a) passes through too fast to see, (c) reaches the failure path.

## Files

| File                                                       | Change                                                                                                   | Product lines expected    |
| ---------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- | ------------------------- |
| `.oxlintrc.json`                                           | new override block, last in `overrides`                                                                  | about 30 (config)         |
| `next/apps/fabrika/e2e/suite-root.sweep.ts`                | export `GRACE`                                                                                           | 1                         |
| `next/apps/fabrika/e2e/suite-root.test-support.ts`         | `spawn`, its imports                                                                                     | about 25 (43 now)         |
| `next/apps/fabrika/e2e/p14.test-support.ts`                | `devServer`, `homeWithCredential`, `grant`, `remove` onto `root.spawn`; drop node `stop` and two imports | about -35 / +30 (830 now) |
| `next/apps/fabrika/e2e/one-file.visual.test.ts`            | P16 home through `root.folder`; drop `mkdtempSync`                                                       | about +2 (571 now)        |
| `next/apps/fabrika/src/settings-start.integration.test.ts` | `dev()` onto `root.spawn`; homes at 68 and 305 through `root.folder`; drop `effect/process`              | about -12 / +6 (604 now)  |
| `next/apps/fabrika/e2e/suite-root.test.ts`                 | R6 and its stand-in                                                                                      | 0 (about +90 test)        |
| `next/apps/fabrika/e2e/suite-root.integration.test.ts`     | R7                                                                                                       | 0 (about +25 test)        |

No file nears 1,000 lines.

## Size

1. **`SuiteRoot.spawn` and its laws.** Export `GRACE`, add `spawn`, R6 and R7. Lands whole: nothing calls `spawn`
   yet, every existing test stays green, and R6 calls it, so `lint:dead` has a caller. About 1.5 agent hours.
2. **Fixtures onto the suite root, and the lint line.** The lint block and every fixture change together: the block
   is red until all six of today's hits are gone, so they land in one slice. Run `pnpm lint` with each plant p1 to
   p7, then `src/settings-start.integration.test.ts` on a cloud box, then, on a box with Chromium,
   `e2e/first-window.visual.test.ts` and `e2e/resources.laws.visual.test.ts` at fast depth (L16 still reads
   `server`'s pid and port from the trace). About 2.5 agent hours, most of it waiting on the real runs.

Checks: `pnpm format`, `pnpm lint`, `nice -n 15 pnpm exec vitest run e2e/suite-root.test.ts`, then the end checks in
`AGENTS.md`.

## Words

No new domain word. `spawn` is Effect's and Node's. "Suite root" is already defined at the top of
`e2e/suite-root.global-setup.ts` (the app has no `GLOSSARY.md`).

## What this plan cannot tell us

- Lint cannot see a home made from a literal path (`mkdirSync("/tmp/x")`) or a process a library starts for us:
  Playwright's Chromium (`chromium.launch`, `launchServer`) and `localInstance`'s workerd. Those stay unheld.
- The lint block holds three files by name. A new fixture in a new file is held only once someone adds its path.
- Whether 5 s in place of 3 s ever slows an L12 run: dev.ts normally exits well inside 3 s.

## Findings

- **`localInstance`'s workerd is never noted, and nothing tracks it.** PR 2778's plan proved it
  (`.kalfa/quests/resources-fw-home-PLAN.md:283-286`: two `workerd` processes left with parent pid 1 after a SIGINT
  at `server` and at `browser`). It is in one-file's `servedCounter`, one-file's P16 test and settings-start's
  `instrumented` (line 305). A search for open issues with "workerd" in the title finds none. Worth a ticket:
  `localInstance` would have to hand out workerd's pid for the sweep.
- **`dev()`'s 3 s force-kill equals dev.ts's own 3 s grace** (`src/settings-start.integration.test.ts:554`, `:560`;
  `dev.ts:295`). By reading only. This plan changes it to `GRACE` as part of moving `dev()` onto `spawn`.
- **Decision 0098 and the lint config disagree today.** 0098 says a package owns its lint config; the mechanism for
  that was removed (issue 2544, PRs 2639 and 2684), and oxlint runs with `--disable-nested-config`. Any package rule,
  this one included, can only live in the root file until a new ticket brings per-package configs back.

## Open questions

For the lead (not the owner):

- Root `.oxlintrc.json` ok for a 3-path block, given 0098? Lean yes, 75%: it is the only file oxlint reads; ticket
  per-package lint separately.
- Migrate settings-start lines 68 and 305 too? Lean yes, 85%: two lines, and the rule then holds the whole file.

For the owner: none. Nothing here is seen by a person, runs on the owner's Mac or spends money.
