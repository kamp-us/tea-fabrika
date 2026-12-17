# Plan: ticket 2867, every real-workerd caller starts its instance through the suite root

Ticket https://github.com/kamp-us/tea-fabrika/issues/2867. Version: `next/` (`next/apps/fabrika`, plus the fabrika
rows at the end of the root `.oxlintrc.json`). Branch `fabrikalfa/suite-root-everywhere`, read against `origin/main`
at `13b4503` (https://github.com/kamp-us/tea-fabrika/pull/2865 merged). Installed: oxlint 1.90.0, effect 4.1.3,
`@alchemy.run/cloudflare-runtime` 2.0.0-beta.85 (patched), vitest 5.1.x.

**Doubt first (70%).** Callers move to a new static `SuiteRoot.instance(built, options)`, which reads the provided
root and calls the existing `root.instance`. Two members share one name. I pick it because the ticket names
`SuiteRoot.instance`, and because three callers sit at their exact `max-lines` cap ("may shrink, never grow"): the
static is a one-for-one swap there, while `const root = yield* SuiteRoot.provided;` adds a line per call site
(worker-mail would grow by 3). The other road is the method only, with the caps paid elsewhere in those files.
Either road passes every law below.

```ts
// The whole idea, as a sketch. Before, in about 19 test files:
const instance = yield * localInstance(built, options); // workerd unnoted
// After:
const { instance } = yield * SuiteRoot.instance(built, options); // workerd noted in the suite root
// And lint, for every fabrika test and test-support file except three:
//   import ... from "./local-instance.ts"         -> error, "Start a local instance with SuiteRoot.instance ..."
//   await import("../../src/local-instance")      -> error, the same
```

## The answer

- **The callers.** `rg -l localInstance next/apps/fabrika` lists 27 files. 19 start a real instance and move:
  - `e2e/`: `chaos-revoke.integration.test.ts`, `client-protocol.test-support.ts`, `reload.test-support.ts`
    (line 111; line 259 is a string swap inside a dev.ts copy, see below);
  - `src/`: `hands-launcher`, `input-recording`, `instance-one-file` (2 sites), `instance-records`,
    `memory-replace.laws`, `port-home.laws`, `scheduled-job-alarm`, `tasks-wire`, `tezgah-runner.laws`,
    `worker-mail` (3 sites), `worker-monitor`, `worker-quotas`, `worker-supervision` (2 sites), `worker-usage`
    (all `.integration.test.ts`), and the support files `record-wire.test-support.ts` and
    `start-child.test-support.ts`. Moving these two also moves every file that starts its instance through them
    (`record.laws`, `runtime.laws`, `runtime-recovery.laws`, `checklist-instance.laws`, `start-child.laws`,
    `start-member.laws`).
- **The exceptions, checked.**
  - `e2e/suite-root.test-support.ts`: confirmed. It is the wrapper.
  - `src/local-instance.integration.test.ts`: confirmed. It mocks `alchemy/Deploy` for the whole file (line 31), so
    no workerd starts, and W2 hands `localInstance` its own `RuntimeLifecycle`, which the root would replace.
  - `dev.ts`: confirmed product. The new block's globs match only test files, so dev.ts needs no exclusion and keeps
    the repo-wide bans (probed below).
  - **One more: `e2e/node/P19Brain.test-support.ts`.** It runs as a launchd job under Electron
    (`electron-launchd.visual.test.ts` line 52), not in a Vitest worker, so `inject("suiteRoot")` is empty there and
    `SuiteRoot.provided` fails with `SuiteRootMissing`. launchd owns that process. Excluded by path.
- **Not callers, corrected from the Findings of `.kalfa/quests/workerd-noted-PLAN.md`.**
  `src/file-services.laws.integration.test.ts` only mocks the module (`vi.mock("./local-instance.ts")`, line 293)
  and starts no workerd; `vi.mock` is a call, not an import, so lint does not see it. `src/env.test-support.ts` and
  `e2e/electron-launchd.visual.test.ts` only name `localInstance` in a comment or a string.
- **The lint.** A new override block, built-in `no-restricted-imports` with one `patterns` entry whose `regex` is
  `(^|/)local-instance(\.ts)?$`. oxlint tests the regex against the import's written source, for static imports and
  for `import()`, so it catches every relative depth and a missing extension. `excludeFiles` (an oxlint override
  field, read in `node_modules/oxlint/configuration_schema.json`, `OxlintOverride`) drops the three exceptions.
- **Ordering, and why the three-file block changes too.** A later block's options replace an earlier one's for files
  both match. Probed: with the new block first and the three-file block after it holding only `node:child_process`,
  `settings-start` lost the local-instance ban. So the new block goes after the `**/*.test.*` "off" override and
  before the three-file block, and the three-file block swaps its two `paths` entries (`./local-instance.ts`,
  `../src/local-instance.ts`) for the same `patterns` entry. That also closes the no-extension and other-depth gaps
  those two names leave today.

## How others do it

- **ESLint's `no-restricted-imports`** with `patterns` and a message naming the wrapper is the industry's lint for
  "go through our door" (https://eslint.org/docs/latest/rules/no-restricted-imports); oxlint ports it with a `regex`
  form, which this repo already uses for the memory test tools (root `rules`, `.oxlintrc.json` lines 36 to 60).
- **Erlang/OTP.** A port's OS process outlives a dead owner; `erlexec` and Elixir's MuonTrap own OS pids and kill
  them when the owner goes. Main Vitest's sweep is that helper here, and `pids/` its list. From
  `.kalfa/quests/workerd-noted-PLAN.md`, not re-read this session.
- **In this repo.** https://github.com/kamp-us/tea-fabrika/pull/2857 put the suite root behind lint for three files
  by exact path; https://github.com/kamp-us/tea-fabrika/pull/2865 added `root.instance` and moved two callers. This
  plan widens the same line to every fabrika test file by glob, with named exceptions.

## The shape

### Test support: `e2e/suite-root.test-support.ts` (sketch, +4 lines)

```ts
export class SuiteRoot extends Schema.Class<SuiteRoot, { readonly brand: unique symbol }>("SuiteRoot")({ ... }) {
  // ...from, provided, folder, note, forget, spawn, watch, instance as today...

  /** `root.instance` on the root main Vitest provided this worker: `localInstance`, with every workerd it
   *  starts noted, so main Vitest's sweep ends it if this worker is killed. */
  static readonly instance = (...args: Parameters<typeof localInstance>) =>
    SuiteRoot.provided.pipe(Effect.flatMap((root) => root.instance(...args)));
}
```

The answer is `{ instance, workerd }`, as the method's. Its error channel gains `SuiteRootMissing`; every caller ends
in `Effect.runPromise` or an `it.effect`, so nothing has to catch it.

### Callers (sketch)

```ts
// Static import: one line for one line.
import { SuiteRoot } from "../e2e/suite-root.test-support.ts";       // was: import { localInstance } from "./local-instance.ts";
const { instance } = yield* SuiteRoot.instance(built, yield* RecordWireTest.startupFixture({ ... }));

// Lazy import (worker-mail, worker-monitor, worker-supervision, instance-records, instance-one-file,
// memory-replace, scheduled-job-alarm): stays lazy, in the same place, so the noTracking() and
// vi.resetModules() order is untouched.
const { SuiteRoot } = await import("../e2e/suite-root.test-support.ts");

// A support file that returns the instance (record-wire, start-child):
return (yield* SuiteRoot.instance(built, yield* startupFixture({ ... }))).instance;

// settings-start's `instrumented`: two lines become one, so W3 now runs through the static.
return yield* SuiteRoot.instance({ ...built, brain }, { ...input, home });
```

My calls, each only how the code does what the ticket says:

- A file that types the instance with its local `Instance` (`any`) keeps that type, e.g.
  `const { instance }: { readonly instance: Instance } = ...`, so typecheck sees what it sees today.
- `RuntimeLifecycle` is keyed by its string (`"cloudflare-runtime/RuntimeLifecycle"`), and Effect 4's `Context` looks
  services up by key, so a suite root loaded before `vi.resetModules()` still reaches the Alchemy loaded after it.
- The three capped files (`worker-mail` 1062, `instance-one-file` 1148, `instance-records` 1170) may not grow. Each
  swap is one for one, except `instance-one-file` line 915, which wraps once renamed. One fix that fits: make that
  test's `options(port)` return the startup fixture, so the call reads
  `const { instance: runtime } = yield* SuiteRoot.instance(copied, yield* options(port));`. The builder picks; the
  `max-lines` rows do not move.
- Homes stay where they are (`makeTempDirectoryScoped` in the OS temp folder). Moving them is not this ticket
  (Findings).

### Lint (`.oxlintrc.json`, sketch)

```jsonc
// Not a max-lines entry. A fabrika test starts a local instance with SuiteRoot.instance
// (next/apps/fabrika/e2e/suite-root.test-support.ts), which notes its workerd so main Vitest's sweep ends it when a
// worker is killed. Test files only: this block's options replace the repo-wide bans for files it matches, and the
// test override above has already turned those off for tests. Must stay after that override and before the
// three-file block below, which repeats this pattern because its options replace this block's.
// Exceptions: the suite root itself; local-instance.integration.test.ts (deploy mocked, and W2 hands localInstance
// its own listener); P19Brain.test-support.ts (a launchd job under Electron, no Vitest worker, no suite root).
{
  "files": ["next/apps/fabrika/**/*.test.*", "next/apps/fabrika/**/*.test-support.ts"],
  "excludeFiles": [
    "next/apps/fabrika/e2e/suite-root.test-support.ts",
    "next/apps/fabrika/src/local-instance.integration.test.ts",
    "next/apps/fabrika/e2e/node/P19Brain.test-support.ts"
  ],
  "rules": {
    "no-restricted-imports": [
      "error",
      { "patterns": [{ "regex": "(^|/)local-instance(\\.ts)?$", "message": "Start a local instance with SuiteRoot.instance (next/apps/fabrika/e2e/suite-root.test-support.ts), which notes its workerd so main Vitest's sweep ends it if this worker is killed." }] }
    ]
  }
},
// ...then the three-file block, with its two local-instance `paths` entries replaced by the same `patterns` entry.
```

## One value, traced

1. `worker-usage.integration.test.ts` runs `SuiteRoot.instance(built, fixture)`.
2. The static reads `inject("suiteRoot")`, say `/tmp/e2e.Ab12Cd`, and calls `root.instance`.
3. `root.instance` opens `watch`, then runs `localInstance` with `RuntimeLifecycle` set to the listener.
4. Alchemy starts workerd, pid 4242. Once it listens, the listener writes `/tmp/e2e.Ab12Cd/pids/4242`.
5. The test's laws run against `instance`, as today.
6. Plain end: the scope closes, Alchemy stops 4242, the watcher sees it gone and removes `pids/4242`.
7. Killed worker instead: no finalizer runs; main Vitest's `exit` sweep sends SIGTERM to 4242, then SIGKILL after
   GRACE, and removes the root.
8. Lint: a new file in `src/` writes `import { localInstance } from "./local-instance.ts"`. `pnpm lint` fails with
   the message that names `SuiteRoot.instance`.

## Laws

No existing law's claim changes. Every moved file keeps its laws; they now start through the root.

| Law        | Kind                            | File                                                     | Holds                                                                                                                                                                      | Inputs                                                                                                   | Plant (code that turns it red)                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| ---------- | ------------------------------- | -------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| S1         | lint                            | `.oxlintrc.json`, the new block and the three-file block | No fabrika test or test-support file outside the three exceptions imports `local-instance`, statically or with `import()`, at any depth, with or without `.ts`.            | Classes (a) to (f) below, one plant each; lint reads files whole, so plants stand in for generated input | (a) `worker-usage` back on `import { localInstance } from "./local-instance.ts"`; (b) `worker-mail` back on `await import("./local-instance.ts")`; (c) `client-protocol.test-support` on `import("../src/local-instance")`; (d) a new `e2e/node/x.test-support.ts` with `import("../../src/local-instance.ts")`; (e) `settings-start` (three-file block) on `import { localInstance } from "./local-instance"`; (f) the new block moved before the `**/*.test.*` override, then plant (a) passes |
| S2         | lint                            | `.oxlintrc.json`, the new block                          | The new block never covers a fabrika product file, so the repo-wide bans hold there; the exceptions and near names are not flagged.                                        | Classes (g) to (i)                                                                                       | (g) the block's glob widened to `next/apps/fabrika/**/*.ts`: a planted `import "@kalfa/codehost/memory"` in `src/table.ts` stops failing, and `dev.ts` fails; (h) an exception path dropped from `excludeFiles`: lint fails on that file; (i) the regex loosened to `local-instance`: `import "./local-instance.integration.test.ts"` and `"./not-local-instance.ts"` fail                                                                                                                       |
| W3         | test, integration, real workerd | `src/settings-start.integration.test.ts`                 | Unchanged claim: while a real instance runs, `workerd` equals the workerd pids under this process, each noted; restart and close as today. Now reached through the static. | One scenario, as today                                                                                   | The static calls `localInstance(...args)` with no listener (`workerd` empty); the static reads `SuiteRoot.from` of a fresh `root.folder(...)` instead of `provided` (pids noted in the wrong `pids/`, W3's noted check fails)                                                                                                                                                                                                                                                                    |
| W1, W2, W4 | test                            | as today                                                 | Unchanged                                                                                                                                                                  | as today                                                                                                 | as today                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |

**S1 and S2, probed.** A scratch tree mirroring `next/apps/fabrika` with a copy of the block above, run as
`oxlint --disable-nested-config -c <scratch>/.oxlintrc.json next` on oxlint 1.90.0. Red: static `./local-instance.ts`,
dynamic `./local-instance.ts`, dynamic `../../src/local-instance.ts`, static `../src/local-instance` (no extension).
Not flagged: the three excluded paths, `./local-instance.integration.test.ts`, `./not-local-instance.ts`. A product
`dev.ts` importing both `./src/local-instance.ts` and `@kalfa/codehost/memory`: only the memory import fails, so the
repo-wide ban holds there. A file in a later block that held only `node:child_process`: its local-instance import
was not flagged, which is why the three-file block repeats the pattern. The builder repeats this on the real config
with plants (a) to (i) and reverts each plant.

## Input classes

S1 and S2 read source, so each class is a plant, not a generator. Each passes every earlier filter and reaches the
check it names.

- **(a)** Static import, same folder (`./local-instance.ts`), in a file only the new block matches.
- **(b)** `import()` of the same, inside an Effect or an async callback.
- **(c)** One folder up, no extension. Reaches the regex's optional `.ts`.
- **(d)** Two folders up, in a folder no file uses today. Reaches the `(^|/)` start and the `**` glob.
- **(e)** A file the three-file block matches. Reaches the "later block replaces" rule.
- **(f)** Block order. Reaches the test override's "off".
- **(g)** A product file next to the test files. Reaches the glob's test-only shape.
- **(h)** An excluded file. Reaches `excludeFiles`.
- **(i)** Names that contain `local-instance` but are another file. Reaches the regex's ends.

## Files

| File                                                                                                                                                                                                                                                                     | Change                                                                                | Product lines expected |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------- | ---------------------- |
| `next/apps/fabrika/e2e/suite-root.test-support.ts` (139)                                                                                                                                                                                                                 | static `instance`                                                                     | 0 (test support, +4)   |
| `next/apps/fabrika/src/settings-start.integration.test.ts` (671)                                                                                                                                                                                                         | `instrumented` on the static                                                          | 0 (-1)                 |
| `next/apps/fabrika/src/record-wire.test-support.ts` (71), `src/start-child.test-support.ts` (489)                                                                                                                                                                        | on the static                                                                         | 0 (about 0 each)       |
| `next/apps/fabrika/e2e/client-protocol.test-support.ts` (510), `e2e/reload.test-support.ts` (367), `e2e/chaos-revoke.integration.test.ts` (738)                                                                                                                          | on the static                                                                         | 0 (about 0 each)       |
| `next/apps/fabrika/src/` `hands-launcher`, `input-recording`, `memory-replace.laws`, `port-home.laws` (967), `scheduled-job-alarm`, `tasks-wire`, `tezgah-runner.laws`, `worker-monitor`, `worker-quotas`, `worker-supervision`, `worker-usage` (`.integration.test.ts`) | on the static                                                                         | 0 (about 0 each)       |
| `next/apps/fabrika/src/worker-mail.integration.test.ts` (1062, capped), `instance-one-file` (1148, capped), `instance-records` (1170, capped)                                                                                                                            | on the static, no net growth                                                          | 0 (0 or less)          |
| `.oxlintrc.json`                                                                                                                                                                                                                                                         | the new block; the three-file block's two `paths` entries become one `patterns` entry | 0 (config, about +25)  |

Every changed file stays at or under its cap; no `max-lines` row changes.

## Size

1. **The static.** `SuiteRoot.instance` and `instrumented` on it; run W3. Lands alone: the method stays, nothing else
   changes. About 0.5 agent hours, most of it the W3 run.
2. **The callers.** All 19 files on the static. Lands alone: lint does not yet require it. Run each moved file and
   each file that starts through `record-wire` or `start-child`, by path (`nice -n 15 pnpm exec vitest run <file>`),
   on a box that may start workerd. About 2 agent hours, mostly runs.
3. **The lint.** The new block and the three-file block's swap; plants (a) to (i) on the real config, each reverted;
   `pnpm lint`. Needs 2, or `pnpm lint` is red. About 0.5 agent hours.

## Words

No new domain word. "Suite root", "note", "forget" and "sweep" are the ones
https://github.com/kamp-us/tea-fabrika/pull/2778 set (`e2e/suite-root.global-setup.ts`'s header). The app has no
`GLOSSARY.md`.

## What this plan cannot tell us

- **The listening window.** Alchemy reports the pid only once workerd listens, about 1 s in. A worker killed in that
  window still leaks that workerd. Closing it needs an Alchemy patch (ticket's known limit).
- **Lint holds imports, not every road to workerd.** A test that calls Alchemy's `deploy` with `dev: true` itself
  starts workerd with no `localInstance` at all (Findings). A test that starts `dev.ts` as a child gets a workerd
  grandchild the sweep does not see.
- **Run time.** Each instance's close now waits for the watcher's release, which polls every 50 ms until workerd is
  gone, up to GRACE. Expected a few tens of ms per instance; not measured across the 19 files.
- **Whether every moved file is green on this box.** Some of these files need things a cloud box may lack (a real
  browser for client-protocol's visual test, launchd never). The builder says which ran.

## Findings

- **Two files start real workerd without `localInstance`.** `e2e/email-worker.test-support.ts` line 164 and
  `src/sibling.laws.integration.test.ts` line 57 call `deploy({ stage: "local", dev: true, ... })` from
  `alchemy/Deploy` directly. Neither notes a pid; S1 cannot see them. Each could take a `RuntimeLifecycle` listener
  from `root.watch()`. Worth one ticket.
- **About 25 homes are made outside the suite root** by `fs.makeTempDirectoryScoped` in the files this plan moves
  (for example `src/worker-usage.integration.test.ts` line 166; `e2e/chaos-revoke.integration.test.ts` line 312 and
  `e2e/reload.test-support.ts` lines 55, 105 and 227 name `/tmp` outright). A killed worker leaves them. Moving them to
  `root.folder` and widening the `makeTempDirectory` ban to the new block is a follow-up.
- **`e2e/reload.test-support.ts` starts a dev.ts child with `ChildProcess.make`** (line 263), not
  `SuiteRoot.spawn`, so a killed worker leaves that child and its workerd.
- **The workerd-noted plan's caller list was off by three.** `file-services.laws` only mocks `local-instance.ts`;
  `env.test-support` and `electron-launchd.visual` only name it. Corrected above; the old plan file is a record and
  is not edited here.

## Open questions

None for the owner. My calls: static `SuiteRoot.instance` over the method alone (70%, top of the plan); lazy callers
stay lazy (85%); P19Brain excluded, not moved (90%).
