# Plan: the fresh test home keeps Playwright's browsers

Ticket https://github.com/kamp-us/tea-fabrika/issues/2389 (the open `ci-scheduled` issue). Branch
`fabrikalfa/scheduled-visual-home`. Version: tooling, `kalfa/quality` (neither `next/` nor today's version). Product
code changes in `kalfa/quality/src/vitest/Home.ts` and `Setup.ts`; the laws in `Home.test.ts` (new) and
`Home.integration.test.ts`; prose in `kalfa/quality/README.md`.

**Said plainly first.** Before each test file, `freshHome` points `HOME` at a new empty folder and drops
`XDG_CACHE_HOME`. Playwright looks for its browsers under the home's cache folder, so every browser launch in a
visual test now looks in an empty folder and fails. The fix: before `freshHome` moves `HOME`, it writes down where
Playwright would have looked, as `PLAYWRIGHT_BROWSERS_PATH`, unless that is already set. That is Playwright's own
setting for "my browsers are here", and it fixes CI and the laptop with one change and no script.

**No doubt above 15%.** The one call under 90% is that `kalfa/quality` may name one Playwright variable (85%, below).

```ts
// A sketch of the whole idea, in kalfa/quality/src/vitest/Home.ts. Names are the plan's.
export const freshHome = (env: NodeJS.ProcessEnv, temp: string, host: Host): void => {
  const browsers = browsersPath(env, host); // where Playwright looks today, or undefined if the env already says
  if (browsers !== undefined) env.PLAYWRIGHT_BROWSERS_PATH = browsers;
  env.HOME = mkdtempSync(join(temp, "hh-"));
  for (const key of XDG) delete env[key];
};
```

## What broke, and what did not

The red leg is `tests (visual)` of run https://github.com/kamp-us/tea-fabrika/actions/runs/46367259833, job
https://github.com/kamp-us/tea-fabrika/actions/runs/46367259833/job/141675801446. 11 of 13 fabrika visual files fail,
and tuval's one. I read the whole log and the test code. Three kinds of failure show up:

1. **Browser launch, the cause here.** Every `chromium.launch` and `launchServer` fails with
   `Executable doesn't exist at /tmp/hh-…/.cache/ms-playwright/…`. That is fabrika's `first-window`, `instance`,
   `one-file`, `client-protocol`, `page-runtime.laws`, all `tezgah-*`, `reload` L16 and the first L17, and tuval's
   `key.laws`.
2. **`resources.laws.visual` "a passing suite exits 0" got code 1. Confirmed: the same launch failure, one process
   down.** The law spawns `vitest run one-file.visual.test.ts` (or `first-window`) as a child
   (`resources.laws.visual.test.ts` `suite`). The child inherits the parent's env, whose `HOME` is already an `hh-`
   folder with no `XDG_CACHE_HOME`, so the child's `chromium.launchServer` (`p14.test-support.ts` line 319) fails, the
   child's own test fails, and it exits 1. Once the parent's env carries `PLAYWRIGHT_BROWSERS_PATH`, the child inherits
   it, and its own `freshHome` (if its config runs one) keeps it, since it is already set.
3. **Two failures that are NOT the launch failure. Refuted for both.**
   - `reload.visual` "L17: generated save flows …" fails with `dev printed no reload answer` after 60.1 s. It failed the
     same way, with the same counterexample (`["YTBLTHWZBBZA", [0,219,…]]`, seed 119120) and the same 60.1 s, in run
     https://github.com/kamp-us/tea-fabrika/actions/runs/46320924889 (job 141531349082), where the browsers worked:
     that log has no `Executable doesn't exist` line and the other three reload tests passed. In the red run the test
     never reached a browser either: `cli` waits for dev's `{"ready":` line (`reload.test-support.ts` line 241) before
     `session` launches one, and a launch failure would end the test in about 3 s, as the sibling L17 did (2.8 s).
   - `resources.laws.visual` "pinned: an interruption just after the port is held leaves no home" leaves a
     `/tmp/fw.*` home behind. The same assertion failed in run
     https://github.com/kamp-us/tea-fabrika/actions/runs/46218044428 (job 141208822265), again with no launch error.
     The hold is at the port, before any browser.

   Both are under `## Findings`. They keep the visual leg red after this fix, so this pull request alone will not
   close the issue.

**How it started.** The fresh `HOME` is old (today's `scripts/testhome.ts` made one), but the visual files used to run
in the root config's `next-visual` project, which had no `setupFiles` (root `vitest.config.ts` at `ed8f6af82`, the
last green scheduled run). Pull request https://github.com/kamp-us/tea-fabrika/pull/2567 moved the fresh home into
`@kalfa/quality`'s `base`, and https://github.com/kamp-us/tea-fabrika/pull/2614 made each package run its own tests
with that base, visual ones included. From then on the visual files got a fresh home, and the first full run with the
new `visual` leg (`2f42c48ba`) went red.

## How others do it

- **Playwright's own way** (1.64.1, from `pnpm-workspace.yaml`'s catalog and the lockfile; read in
  `node_modules/.pnpm/playwright-core@1.64.1/node_modules/playwright-core/lib/coreBundle.js`):
  - `registryDirectory` (around line 34465): `getFromENV("PLAYWRIGHT_BROWSERS_PATH")`; `"0"` means the package's own
    `.local-browsers`; any other non-empty value is used as is, and a relative one is resolved against `INIT_CWD` or
    the cwd; empty or unset falls back to `defaultRegistryDirectory()`.
  - `getFromENV` (line 8835): the first of `PLAYWRIGHT_BROWSERS_PATH`, `npm_config_playwright_browsers_path`,
    `npm_package_config_playwright_browsers_path` that is not `undefined`. So an empty first one wins over a later one.
  - `computeDefaultCacheDirectory` (line 34009): Linux `XDG_CACHE_HOME || join(homedir(), ".cache")` (an empty
    `XDG_CACHE_HOME` counts as unset); macOS `join(homedir(), "Library", "Caches")`, no XDG; Windows
    `LOCALAPPDATA || join(homedir(), "AppData", "Local")`. Then `ms-playwright`. It is read once per process, lazily,
    after a setup file has run.
  - The docs say the same and name the variable as the way to point Playwright at a browser folder:
    https://playwright.dev/docs/browsers#managing-browser-binaries.
- **Node.** `os.homedir()` reads `HOME` first and falls back to the account's entry when `HOME` is unset
  (https://nodejs.org/api/os.html#oshomedir). On Windows it reads `USERPROFILE`, so `freshHome`'s `HOME` changes
  nothing there.
- **Hermetic test runners.** Bazel points `HOME` at a temp folder for each test and passes what a tool needs as an
  explicit variable (`--test_env`), never by keeping the real home
  (https://bazel.build/reference/test-encyclopedia). Pinning the one variable is that same move.

## The choice

| Option                                                                                 | CI         | Laptop                     | What it costs                                                                                                                                   | Verdict         |
| -------------------------------------------------------------------------------------- | ---------- | -------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- | --------------- |
| A. `freshHome` pins `PLAYWRIGHT_BROWSERS_PATH` from the old home when nothing names it | fixed      | fixed                      | `kalfa/quality` knows Playwright's 3-line default rule; FH2 checks it against the real Playwright, so a bump that changes the rule turns it red | **picked, 90%** |
| B. Set it in `scheduled.yaml` only                                                     | fixed      | broken                     | every runner and box must know; the brief's own reason against                                                                                  | no              |
| C. Stop dropping `XDG_CACHE_HOME`                                                      | Linux only | broken (macOS ignores XDG) | every tool shares the person's cache, against `freshHome`'s purpose                                                                             | no              |
| D. Link the old browser folder into the new home                                       | fixed      | fixed                      | writes into a home FH1 says is empty; one link per test file                                                                                    | no              |
| E. Each package's `vitest.config.ts` sets it                                           | fixed      | fixed                      | the same rule in two packages, and more later                                                                                                   | no              |

Calls I made, each with its note:

- **The rule lives in `Home.ts`, not `Setup.ts`.** `Home.ts` is the one place that says what a fresh home keeps; its
  doc already promises "a toolchain's home … is kept". `Setup.ts` only passes the host. 95%.
- **`kalfa/quality` may name `PLAYWRIGHT_BROWSERS_PATH`.** Pull request 2567's body says the setup "names no app and no
  repo path". A tool's own variable is neither, and decision 2602 (use each tool's own setting) points here. 85%; the
  doubt is only whether the owner reads "no app" more widely. If so, the fallback is option E, same laws.
- **The host is a parameter, not read inside.** `freshHome(env, temp, host)` with `host = { platform, homedir }`, so the
  laws can pass a platform this machine is not, and a `HOME`-less case. `Setup.ts` passes `process.platform` and
  `os.homedir()`. 90%.
- **When anything already names a browser folder, change nothing.** That covers `"0"`, a relative path, the npm forms,
  and the second and later `freshHome` in one worker (Vitest keeps `process.env` across files in a worker, and the
  first call already pinned it, while the second call's `homedir()` is the first `hh-` folder). 95%.
- **Windows and any other platform: pin nothing.** There `HOME` is not what Playwright reads. 90%.
- **No workflow change.** `scheduled.yaml` keeps installing into the runner's real home; the pin finds it there. 95%.

## The shape

```ts
// kalfa/quality/src/vitest/Home.ts, a sketch.

/** What Playwright reads besides the env to find its browsers: the platform and the home `os.homedir()` gives. */
export type Host = { readonly platform: NodeJS.Platform; readonly homedir: string };

/** Playwright's own order (getFromENV): the first of these that is defined is what it uses. */
const NAMES = [
  "PLAYWRIGHT_BROWSERS_PATH",
  "npm_config_playwright_browsers_path",
  "npm_package_config_playwright_browsers_path",
] as const;

/**
 * Where Playwright 1.64 looks for its browsers with this env on this host, when the env names no folder itself.
 * Undefined when the env names one, or on a platform whose rule does not read `HOME`.
 */
export const browsersPath = (env: NodeJS.ProcessEnv, host: Host): string | undefined => {
  const named = NAMES.map((name) => env[name]).find((value) => value !== undefined);

  if (named) {
    return undefined; // non-empty: Playwright uses it, and moving HOME does not change it
  }

  switch (host.platform) {
    case "linux":
      return join(env.XDG_CACHE_HOME || join(host.homedir, ".cache"), "ms-playwright");
    case "darwin":
      return join(host.homedir, "Library", "Caches", "ms-playwright");
    default:
      return undefined;
  }
};
```

```ts
// kalfa/quality/src/vitest/Setup.ts, the one changed line.
freshHome(process.env, tmpdir(), { platform: process.platform, homedir: homedir() });
```

The doc comment at the top of `Home.ts` changes to say it: every other variable is kept, and Playwright's browser
folder is pinned to where it was, since Playwright finds it through `HOME`.

The builder checks with `tsc` whether `browsersPath` must be exported for `Home.test.ts`; it is not added to
`index.ts`.

## One value traced through

CI's visual leg on Linux. The runner's env has `HOME=~` (the runner's home), no `XDG_CACHE_HOME`, no browser variable.
`playwright install` put Chromium under `~/.cache/ms-playwright`.

1. Vitest starts a worker for `instance.visual.test.ts` and runs `Setup.ts`.
2. `homedir()` is the runner's home, `~`; `browsersPath` finds no name in `NAMES`, platform is `linux`, `XDG_CACHE_HOME` is
   unset, so it answers `~/.cache/ms-playwright`.
3. `freshHome` sets `PLAYWRIGHT_BROWSERS_PATH` to that, then `HOME=/tmp/hh-AbC123`, then drops the XDG folders.
4. The test file imports `playwright`; its registry reads `PLAYWRIGHT_BROWSERS_PATH` and finds
   `~/.cache/ms-playwright/chromium_headless_shell-1248/…`. The launch works.
5. The next file in the same worker runs `Setup.ts` again: `homedir()` is now `/tmp/hh-AbC123`, but
   `PLAYWRIGHT_BROWSERS_PATH` is set, so `browsersPath` answers undefined and the pin stays.
6. `resources.laws.visual` spawns a child Vitest; the child inherits `PLAYWRIGHT_BROWSERS_PATH`, and its launch works.

On the laptop (macOS) step 2 answers `~/Library/Caches/ms-playwright`. On this cloud box the env already sets the
variable, so step 2 answers undefined and nothing changes.

## Laws

| Law                 | Kind              | File                       | What it says                                                                                                                                                                                                   | Inputs                                                            | Plant that turns it red                                                                                     |
| ------------------- | ----------------- | -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| FH1 (kept, widened) | test, integration | `Home.integration.test.ts` | `HOME` is a new empty folder under the temp folder, the XDG folders are gone, and no key changes but `HOME` and at most an added `PLAYWRIGHT_BROWSERS_PATH`; `VOLTA_HOME`, `PNPM_HOME` kept                    | generated, as today, plus a generated host from `(a)` `(m)`       | drop `PNPM_HOME` too; set `PLAYWRIGHT_BROWSERS_PATH` on a host `(m)` with no rule (red through FH3 as well) |
| FH2                 | test, integration | `Home.integration.test.ts` | For a generated env, the browser path the real Playwright gives in a child Node before `freshHome` equals the one it gives after, for each of 1 to 3 calls                                                     | generated `(a)`–`(k)`, `(n)`                                      | P1–P10, P13 below                                                                                           |
| FH3                 | test, plain       | `Home.test.ts` (new)       | `browsersPath` follows Playwright's documented table on every platform, including ones this machine is not                                                                                                     | generated `(a)`–`(c)`, `(e)`–`(j)`, `(l)`, `(m)`                  | P3, P4, P6–P9, P11, P12                                                                                     |
| FH4                 | test, integration | `Home.integration.test.ts` | End to end through `base`: a child `vitest run` of a one-line fixture test, with `PLAYWRIGHT_BROWSERS_PATH` removed and `XDG_CACHE_HOME` pointed at a temp cache, prints a Chromium path under that temp cache | pinned, one case: the wiring is one line and has no input classes | `Setup.ts` passes `{ homedir: env.HOME }` after the move, or drops the host and pins nothing                |

**FH2's oracle is Playwright itself.** A child `node --input-type=module -e` imports `playwright` and prints
`{ homedir: os.homedir(), path: chromium.executablePath() }` as JSON. `executablePath()` reads the path the registry
computed and does not check the file is there (`coreBundle.js` line 64810), so no browser is needed. The child runs
with the generated env (plus `PATH`), `INIT_CWD` removed, and a fixed temp cwd, so relative paths resolve the same way
twice. The law takes `homedir` from the "before" child, calls `freshHome(env, temp, { platform: process.platform,
homedir })`, and for a later call passes the `homedir` the current env gives (the last `hh-` folder), as `Setup.ts`
would. Then a second child must print the same `path`. Count from `runsFor`, small (each case is two or more child
starts, about 0.2 s each); the builder measures and picks it.

**Why FH3 restates the rule instead of asking Playwright.** A child can only show the platform it runs on. CI is
Linux, and the laptop does not run integration laws. So macOS and Windows are checked against Playwright's docs table
and the `computeDefaultCacheDirectory` source cited above. FH2 is what catches a Playwright bump that changes the
Linux rule. A macOS leg in CI would close the gap for `darwin`; see the questions.

**Why FH4 is a real process.** The bug was the wiring between `base`, `Setup.ts` and Playwright, across a worker.
No stand-in inside one process reaches `setupFiles`. The fixture is a test file that only prints
`chromium.executablePath()`; its name must keep it out of the package's own `test` and `test:integration` runs (the
builder picks it, such as `src/vitest/fixtures/browsers.fixture.ts` run through a fixture config that merges `base`).

### Plants

- P1: `freshHome` never pins. Red: FH2 `(a)`.
- P2: pin computed after `HOME` moves (from the new home). Red: FH2 `(a)`.
- P3: Linux ignores `XDG_CACHE_HOME`. Red: FH2 and FH3 `(b)`.
- P4: `XDG_CACHE_HOME ?? …` instead of `||`. Red: FH2 and FH3 `(c)`.
- P5: a relative `XDG_CACHE_HOME` made absolute against a different folder. Red: FH2 `(d)`.
- P6: overwrite a named `PLAYWRIGHT_BROWSERS_PATH`. Red: FH2 and FH3 `(e)` `(f)` `(g)`.
- P7: an empty `PLAYWRIGHT_BROWSERS_PATH` counts as named, so nothing is pinned. Red: FH2 and FH3 `(h)`.
- P8: read only `PLAYWRIGHT_BROWSERS_PATH`, not the npm forms. Red: FH2 and FH3 `(i)`.
- P9: take the first non-empty name instead of the first defined one. Red: FH2 and FH3 `(j)`.
- P10: read the old home from `env.HOME` instead of `host.homedir`. Red: FH2 `(k)`.
- P11: macOS reads `XDG_CACHE_HOME`. Red: FH3 `(l)`.
- P12: pin on Windows or another platform. Red: FH3 `(m)`, FH1.
- P13: always set the pin, even when one is there. Red: FH2 `(n)`.

## Generators

- `(a)` Linux-like: `HOME` an absolute temp path, no `XDG_CACHE_HOME`, no browser name.
- `(b)` `XDG_CACHE_HOME` an absolute path, no browser name.
- `(c)` `XDG_CACHE_HOME` empty, no browser name.
- `(d)` `XDG_CACHE_HOME` a relative path, no browser name.
- `(e)` `PLAYWRIGHT_BROWSERS_PATH` an absolute path.
- `(f)` `PLAYWRIGHT_BROWSERS_PATH` is `"0"`.
- `(g)` `PLAYWRIGHT_BROWSERS_PATH` a relative path.
- `(h)` `PLAYWRIGHT_BROWSERS_PATH` empty, the npm forms unset: passes the "is it named" check and reaches the platform
  rule.
- `(i)` `PLAYWRIGHT_BROWSERS_PATH` unset, `npm_config_playwright_browsers_path` an absolute path.
- `(j)` `PLAYWRIGHT_BROWSERS_PATH` unset, `npm_config_…` empty, `npm_package_config_…` an absolute path: passes a
  "first non-empty" check and reaches Playwright's real "first defined" rule.
- `(k)` `HOME` unset: the old home comes only from `os.homedir()`'s fallback.
- `(l)` platform `darwin`, with `XDG_CACHE_HOME` set (FH3 only).
- `(m)` platform `win32`, `freebsd` or `aix` (FH3 and FH1 only).
- `(n)` 2 or 3 calls in a row on one env, as Vitest's worker does across files.

The classes mix: one case may draw `(b)` with `(n)`, and so on.

## Proof before merge

PR CI (`check.yaml`) runs only `test` and `typecheck`, so it runs FH3 and nothing visual. Three more proofs:

1. **On a cloud box, with the bug made to show.** This box sets `PLAYWRIGHT_BROWSERS_PATH`, which hides it. Make a temp
   cache whose `ms-playwright` links to that folder, then run one visual file with the variable removed:
   `env -u PLAYWRIGHT_BROWSERS_PATH XDG_CACHE_HOME=<temp cache> nice -n 15 pnpm --filter @kampus/tuval exec vitest run src/browser/key.laws.visual.test.ts`,
   and the same for `@kampus/fabrika`'s `e2e/instance.visual.test.ts`. On main both fail with
   `Executable doesn't exist at /tmp/hh-…`; with the fix both pass. The builder writes both results in the pull request.
2. **The integration laws here:** `nice -n 15 pnpm --filter @kalfa/quality run test:integration` (FH1, FH2, FH4).
3. **The scheduled workflow, started by hand on the branch.** `scheduled.yaml` has `workflow_dispatch`, its gate always
   starts a hand run (`gate.mjs` line 64), and on a branch its report writes no issue. After the push:
   `gh workflow run scheduled.yaml --ref fabrikalfa/scheduled-visual-home`. Pass means the visual leg's log has no
   `Executable doesn't exist` line, and every visual test except the two under `## Findings` passes. `fail-fast` may
   stop the visual leg if another leg fails first; then start it again and say so.

## Files

| File                                                | Change                                                                                              | Product lines expected |
| --------------------------------------------------- | --------------------------------------------------------------------------------------------------- | ---------------------- |
| `kalfa/quality/src/vitest/Home.ts`                  | `Host`, `NAMES`, `browsersPath`, the pin in `freshHome`, the doc                                    | ~25                    |
| `kalfa/quality/src/vitest/Setup.ts`                 | pass the host; import `homedir`                                                                     | 2                      |
| `kalfa/quality/src/vitest/Home.integration.test.ts` | FH1 takes a host and the key check; FH2; FH4                                                        | 0 (~120 test)          |
| `kalfa/quality/src/vitest/Home.test.ts`             | new: FH3                                                                                            | 0 (~50 test)           |
| `kalfa/quality/src/vitest/fixtures/…`               | FH4's fixture test and its config                                                                   | 0 (~15 test)           |
| `kalfa/quality/package.json`                        | `playwright: "catalog:"` in `devDependencies`, for FH2 and FH4                                      | 1                      |
| `pnpm-lock.yaml`                                    | the importer's new dev dependency, from `pnpm install`                                              | ~4                     |
| `kalfa/quality/README.md`                           | the `Home.ts` row: "and Playwright's browser folder kept"                                           | 1                      |
| `kalfa/quality/GLOSSARY.md`                         | the **Test base** entry's "fresh home" line, if the builder finds it now misleads; likely no change | 0–1                    |

Nothing in `.github/`, `next/` or any lane the brief keeps out.

## Size

1. One slice, one pull request: the laws commit (FH1 widened, FH2, FH3, FH4, all red against main where they can be),
   then the product commit. About 30 product lines, about 185 test lines, 2 to 3 agent hours with the box proof and
   one hand-started scheduled run.

## Words

No new domain word. `PLAYWRIGHT_BROWSERS_PATH` and "browsers path" are Playwright's own; `Host` is a type name local
to `Home.ts`, not a word a caller of `kalfa/quality` needs. Nothing for a `GLOSSARY.md`.

## What this plan cannot tell us

- Whether other tools in the visual tests also lost a cache under the fresh home. The log shows only Playwright's
  failure, but a tool that quietly re-downloads into the new home would not show as red, only as slow.
- Whether `executablePath()` stays a pure path read in later Playwright versions. If a bump makes it check the file,
  FH2 needs a browser installed, and the builder should then switch to the registry folder Playwright prints in its
  error.
- macOS is proved only by FH3's restated rule and by the owner's next visual run on the laptop.

## Findings

1. **`reload.visual` L17 "generated save flows" fails on its own.** `dev printed no reload answer` after 60.1 s, same
   counterexample and seed in run https://github.com/kamp-us/tea-fabrika/actions/runs/46320924889 (job
   141531349082, browsers working) and in the red run above. The seed is fixed, so it fails every time. It needs its
   own ticket; this plan does not fix it.
2. **`resources.laws.visual` "pinned: an interruption just after the port is held leaves no home" fails on its own.**
   A `/tmp/fw.*` home is left behind; seen with working browsers in run
   https://github.com/kamp-us/tea-fabrika/actions/runs/46218044428 (job 141208822265). The comment above `interrupt`
   in that file already names this race (scheduled run 43798557082). Its own ticket.
3. Because of 1 and 2, a green scheduled run, which is what closes issue 2389, needs those two fixed as well.

## Open questions

1. Merge with visual leg still red from Findings 1–2? Lean yes: launch fix stands alone. 85%.
2. Add macOS leg to scheduled run for `darwin` rule? Lean no for now, ticket it. 70%.
