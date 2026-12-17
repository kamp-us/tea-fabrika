# Plan: CI's test depth reaches @kalfa/quality (ticket 2743)

Ticket: https://github.com/kamp-us/tea-fabrika/issues/2743, with its comment on turbo's `globalEnv`. Today's tooling: CI,
`turbo.json`, `kalfa/quality`. No file in `next/` changes.

The answer in one block:

```yaml
# .github/workflows/scheduled.yaml, the tests job (the one full run)
env:
  FABRIKA_TEST_DEPTH: full # @kampus/vitest reads it (next/), unchanged
  KALFA_QUALITY_VITEST_DEPTH: full # @kalfa/quality reads it: new
```

```jsonc
// turbo.json: strict env mode hands a task only the names listed here (and pass-through ones)
"globalEnv": ["FABRIKA_TEST_DEPTH", "KALFA_QUALITY_VITEST_DEPTH"],
```

```ts
// kalfa/quality/src/vitest/Depth.ts: the name is exported once, so a law reads it from here
export const DEPTH_VARIABLE = "KALFA_QUALITY_VITEST_DEPTH";
export const depth: Depth = decodeDepth(process.env[DEPTH_VARIABLE]);
```

A new repo law, `.github/ci/depth.repo.test.ts`, holds it: in every step of every workflow the two names have the same
value (both unset counts), some full run sets the kalfa name to `full`, and turbo's own dry run hashes the kalfa name
with the same value as the old one.

## Doubts

None under 80%. The two closest calls:

- **The workflow law is two-way (80%).** A step that sets only `KALFA_QUALITY_VITEST_DEPTH` is red too, not only one
  that sets only the old name. Why: tests in `next/` still read the old name, so such a step would run them fast
  without a word. Cost: when `next/` moves to `@kalfa/quality` (issue 1866), this law changes in the same pull request
  that drops the old name. The lead's brief asks for one way (old set means new set); two-way also catches that.
- **Turbo's half asks turbo, not our parse of `turbo.json` (80%).** The law runs `turbo run test --filter=@kalfa/quality
  --dry=json` and reads `globalCacheInputs.environmentVariables.configured`. That is turbo's own answer to "which names
  in `globalEnv` it hashes for every task", so it also covers a wildcard in `globalEnv`. D3 holds that the name is in
  `globalEnv`: a name listed only in a task's `env` (root or package `turbo.json`) also reaches the task, but D3 reads it
  as missing and is red.
  Cost: one child process, about 0.4 s on this box. Risk: a turbo run nested in `turbo run check`; tried here with
  `TURBO_HASH` set and it answered normally.

## How others do it

- **GitHub Actions** merges `env` from the workflow, then the job, then the step; the most specific wins
  (https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-syntax#env). So the value a step runs
  with is that merge, and the law computes exactly that, per step.
- **Turborepo 2** runs tasks in strict env mode by default: a task sees only the names in `globalEnv`, a task's `env`,
  the pass-through lists and a few built-ins
  (https://turborepo.com/docs/crafting-your-repository/using-environment-variables#strict-mode). Names in `globalEnv`
  are also hashed, so a fast run's cache entry never replays for a full run. `--dry=json` prints the names it hashes
  with a SHA-256 of each value (read on turbo 2.11.13, the lockfile's version: `printf full | sha256sum` matches the
  hash it printed for `FABRIKA_TEST_DEPTH=full`).
- **Vitest** passes the parent's environment to its workers, so `process.env` in a test file is what turbo handed the
  task. `@kalfa/quality` reads it once at load (`Depth.ts`, settled by `.kalfa/quests/kalfa-quality-vitest-PLAN.md`,
  law V1).
- **Renaming a setting while two readers exist** is done the common way: set both names to one value until the last
  old reader goes, and check they agree. Ticket 2235 already says this for CI.
- Elm and OTP have nothing to say here: this is CI config, not a running program.
- **Repo laws over workflows** already exist in this shape: `.github/ci/jobs.repo.test.ts` (reads `check.yaml` with
  `yaml`'s `parse`, plants are edits to the real file) and `.github/ci/lint.repo.test.ts` (same, plus a property over
  drawn inputs for its helper, LS4). `.github/ci/fast-times.repo.test.ts` already spawns a child with `spawnSync`.
  A check on code's shape would be a lint rule; this one reads config files as data across the repo, which the repo
  project is for.

## What was read

- `kalfa/quality/src/vitest/Depth.ts`, `Depth.test.ts` (V1 pins that `FABRIKA_TEST_DEPTH` is never read),
  `index.ts`, `package.json` (exports `./vitest` and `./package.json`), `README.md`, `GLOSSARY.md` ("Depth ... is a
  setting").
- `next/packages/vitest/src/Depth.ts`: reads `FABRIKA_TEST_DEPTH` and exports no name constant, so the law keeps the
  old name as one literal with a comment.
- Every place a depth name appears outside `next/`: `scheduled.yaml` line 95 (the `tests` job env), `host.yaml` lines
  145 (`e88-r6`, step `E88 R6`) and 174 (`config-watch`, step `R3 law`), `check.yaml` line 88 (a comment: fast depth,
  depth unset), `.github/ci/fast-times.ts` line 325 (a report label), `turbo.json` `globalEnv`,
  `.agents/skills/laws-and-build/SKILL.md` line 61, `kalfa/quality/README.md` lines 128 and 151.
- `turbo.json`, `.github/ci/turbo.json`, `.github/ci/package.json`, root `vitest.config.ts` (the `repo` project runs
  `**/*.repo.test.ts`, through `pnpm check` and turbo's uncached `//#check`, on pull requests and the schedule).
- A dry run on this box with both names set to `full`: `configured` lists only `FABRIKA_TEST_DEPTH=a18b…`. The kalfa
  name is stripped today, which is the ticket's comment, seen.
- Settled notes: `rg -il` for test depth, the two names, `runsFor`, `globalEnv`, strict env, repo test, over
  `.kalfa/decisions`, `glossary`, `patterns`, `runbooks`. One hit: decision 2523 (turbo on pnpm, its own settings
  first). Nothing decides the depth name beyond the kalfa-quality-vitest plan and ticket 2235.
- `.github/ci/config.mjs` is not touched (open pull request https://github.com/kamp-us/tea-fabrika/pull/2797 owns it).
  Depth is not a `CI_CONFIG` key and does not become one.

## The shape

### `Depth.ts` (product code)

```ts
/**
 * The environment variable the depth is read from, the one name a repo's CI sets.
 *
 * @category constants
 */
export const DEPTH_VARIABLE = "KALFA_QUALITY_VITEST_DEPTH";

export const depth: Depth = decodeDepth(process.env[DEPTH_VARIABLE]);
```

`index.ts` already does `export * from "./Depth.ts"`, so `import { DEPTH_VARIABLE } from "@kalfa/quality/vitest"` works.
The doc comments that name the variable keep its name in words.

### The workflow reader (sketch, inside `depth.repo.test.ts`)

```ts
// The old name: @kampus/vitest (next/) reads it and exports no constant for it.
const OLD = "FABRIKA_TEST_DEPTH";

type Setting = string | undefined; // unset is undefined; a YAML scalar is read as String(value)

type Level = "workflow" | "job" | "step";

/** What one step runs with, as GitHub merges env: workflow, then job, then step. */
type StepRead =
  | { readonly _tag: "agree"; readonly job: string; readonly step: string; readonly depth: Setting }
  | {
      readonly _tag: "differ";
      readonly job: string;
      readonly step: string;
      readonly old: Setting;
      readonly kalfa: Setting;
    }
  | {
      readonly _tag: "unreadable";
      readonly job: string;
      readonly step: string;
      readonly level: Level;
    };

/** Each step of one parsed workflow (or composite action), read. */
const readSteps = (workflow: unknown): readonly StepRead[] => {
  /* ... */
};
```

- `env` at any level that is not a plain map (an expression such as `${{ fromJSON(...) }}`) is `unreadable`: the law
  cannot know the value, so it is red, not skipped.
- A step's label is its `name`, else its `id`, else `uses`, else its index.
- A composite action (`.github/actions/*/action.yml`) is read as one job of `runs.steps` with no workflow or job env.

### The turbo reader (sketch)

```ts
const dry = spawnSync(
  process.execPath,
  [
    join(repo, "node_modules/turbo/bin/turbo"),
    "run",
    "test",
    `--filter=${quality.name}`,
    "--dry=json",
  ],
  {
    cwd: repo,
    encoding: "utf8",
    env: { ...process.env, [OLD]: "full", [DEPTH_VARIABLE]: "full", TURBO_TELEMETRY_DISABLED: "1" },
  },
);
// stdout decoded with Effect Schema: { globalCacheInputs: { environmentVariables: { configured: string[] } } }
// each entry is `NAME=<sha256 of value>`
```

`quality.name` comes from `@kalfa/quality/package.json` (an exported subpath), read with `createRequire`, so the
package's name is not a second literal either.

## One value traced

1. The schedule starts `scheduled.yaml`; the `tests` job's leg `test` has env `FABRIKA_TEST_DEPTH: full`,
   `KALFA_QUALITY_VITEST_DEPTH: full` (the job level).
2. Its `turbo` step runs `turbo run test check`. Strict env mode builds `@kalfa/quality#test`'s environment from
   `globalEnv`, which now lists both names, so the task's `process.env` holds `KALFA_QUALITY_VITEST_DEPTH=full`. The
   hash holds `sha256("full")` for both names, so a fast run's cache entry does not replay.
3. Vitest starts its workers with that environment. `Depth.ts` loads, runs `decodeDepth(process.env[DEPTH_VARIABLE])`,
   gets `"full"`.
4. A law with `runsFor({ fast: 10, full: 100 })` runs 100 cases.
5. The same run's `check` task runs `depth.repo.test.ts`: D2 reads that step as `agree` with depth `full`; D3's dry run
   lists `KALFA_QUALITY_VITEST_DEPTH=a18b…` beside `FABRIKA_TEST_DEPTH=a18b…`.

On `main` before this change, step 2 strips the name, step 3 decodes `undefined` to `fast`, and step 4 runs 10: D2 and
D3 are both red on today's files, before any plant.

## Generators

For D1, the reader `readSteps` over drawn workflows. Each draw is one workflow with one job and one or two steps, built
from a class whose answer is known. Values are drawn from `fast`, `full`, a `${{ matrix.depth }}` expression, and
`true` (a YAML boolean, read as `"true"`).

- **(a)** Both names, same value, at the same level (any of workflow, job, step). Answer: every step `agree`.
- **(b)** Both names, same value, at different levels (old at workflow, kalfa at step, and the other orders). Answer:
  `agree`. Reaches the merge across levels.
- **(c)** The old name set at some level, the kalfa name nowhere. Answer: every step under it `differ`. Reaches the
  presence check.
- **(d)** Both set, different values. Passes presence; reaches the equality. Answer: `differ`.
- **(e)** Both set equal at the job; one step sets one name again to another value. Passes presence and equality at
  the job; reaches precedence. Answer: that step `differ`, the other step `agree`.
- **(f)** The kalfa name set, the old one nowhere. Answer: `differ` (the two-way rule).
- **(g)** One level's `env` is an expression string, the other levels draw like (a). Passes everything above; reaches
  the shape check. Answer: `unreadable` at that level for each step under it.
- **(h)** Neither name anywhere, other env keys present. Answer: `agree` with depth unset.
- **(i)** The same value spelled two ways that GitHub reads alike: `full` and a quoted `"full"`, `true` and `"true"`.
  Answer: `agree`. Reaches the string normalizing.

## Laws

| id  | law                                                                                                                                                                                                                                                      | kind                                                                        | inputs                                                                                                  | plant (the wrong rule that turns it red)                                                                                                                                                                                                                                                       |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| D1  | Property: `readSteps` answers each drawn workflow as its class says, and every class (a) to (i) is drawn in the run (counted, as LS4 does).                                                                                                              | test, `.github/ci/depth.repo.test.ts`                                       | (a) to (i), `fc.assert`, `runsFor({ fast: 50, full: 500 })`, a fixed seed, one pinned example per class | (b): read only the step's own env. (c): call a missing kalfa name `agree`. (d): check presence only. (e): merge with the job winning over the step. (f): check one way only (old set means kalfa set). (g): skip a non-map env. (i): compare raw parsed values, so `true` and `"true"` differ. |
| D2  | Over the real `.github/workflows/*.{yaml,yml}` and `.github/actions/*/action.yml`: every step reads `agree`, and at least one step of `scheduled.yaml`'s `tests` job reads `agree` with depth `full`. Each failure names the file, job and step.         | test, same file                                                             | the real files (pinned: one input set, so no draw; each plant is an edit to a real file)                | Leave the kalfa name out of `scheduled.yaml`'s `tests` env (today's main: red). Set it to `fast` in `host.yaml`'s `R3 law` step. Add it to `check.yaml`'s turbo job alone. Drop both names from `scheduled.yaml`: the full-run guard is red.                                                   |
| D3  | Turbo's dry run of `@kalfa/quality#test`, with both names set to `full`, lists `DEPTH_VARIABLE=<hash>` in `globalCacheInputs.environmentVariables.configured`, with the same hash as `FABRIKA_TEST_DEPTH`'s entry; the run exits 0 and its JSON decodes. | test, same file                                                             | pinned: one dry run; turbo is the oracle, and the input is the one real config                          | Drop the kalfa name from `turbo.json`'s `globalEnv` (today's main: red). Move it to `globalPassThroughEnv` (it reaches the task but is not hashed: red). Misspell it in `globalEnv`.                                                                                                           |
| D4  | `DEPTH_VARIABLE` is exactly `"KALFA_QUALITY_VITEST_DEPTH"`, the protocol's name, and `depth` is what that variable decodes to.                                                                                                                           | test, `kalfa/quality/src/vitest/Depth.test.ts`, the existing `pinned:` test | pinned: added to the test that already reads the variable                                               | Rename the constant's value: D4 red, and V1 red (it stubs the literal name). Read `process.env.FABRIKA_TEST_DEPTH` in `Depth.ts`: V1 red, as today.                                                                                                                                            |

D2 and D3 read `DEPTH_VARIABLE` from `@kalfa/quality/vitest`; the only literal of the kalfa name in a law is D4's pin
and V1's `NEW`, which pin the protocol on purpose.

What the laws cannot tell us:

- A depth set inside a `run:` script (`FABRIKA_TEST_DEPTH=full pnpm ...`, or a write to `$GITHUB_ENV`) is not seen.
  Catching it means matching a workflow's text, which ticket 2235 rules out. None exists today (searched).
- D3 proves turbo hands the name to the task and hashes it. It does not run a law at full depth through turbo; that
  is step 4 above, and ticket 2235's "one full-depth run in CI shows a law outside `next/` at its full count" is where
  a real run shows it.

## Files

| file                                     | change                                                                                                                                                                                                               | Product lines expected |
| ---------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------- |
| `kalfa/quality/src/vitest/Depth.ts`      | `DEPTH_VARIABLE`, and `depth` reads through it                                                                                                                                                                       | 6                      |
| `kalfa/quality/src/vitest/Depth.test.ts` | D4 in the `pinned:` test                                                                                                                                                                                             | 0 (about 3 test)       |
| `turbo.json`                             | `KALFA_QUALITY_VITEST_DEPTH` in `globalEnv`                                                                                                                                                                          | 1                      |
| `.github/workflows/scheduled.yaml`       | the `tests` job env sets both names; one comment line: `next/` reads the old one                                                                                                                                     | 2                      |
| `.github/workflows/host.yaml`            | steps `E88 R6` and `R3 law` set both names                                                                                                                                                                           | 2                      |
| `.github/workflows/check.yaml`           | line 88's comment: fast depth, both depth names unset                                                                                                                                                                | 1                      |
| `.github/ci/depth.repo.test.ts`          | new: D1 to D3, the readers, the generators                                                                                                                                                                           | 0 (about 170 test)     |
| `kalfa/quality/README.md`                | the depth bullet names `DEPTH_VARIABLE`, and says a turbo repo lists the name in `globalEnv` (strict env mode strips it otherwise, and the hash keeps fast and full apart); the file table row adds `DEPTH_VARIABLE` | 4 (prose)              |
| `.agents/skills/laws-and-build/SKILL.md` | line 61: CI runs laws at full depth; run a new law file once with the variable its helpers read set to `full` (`KALFA_QUALITY_VITEST_DEPTH` for `@kalfa/quality/vitest`, `FABRIKA_TEST_DEPTH` for `@kampus/vitest`)  | 2 (prose)              |

No new script, no new `CI_CONFIG` key, nothing in `.github/ci/config.mjs` or `next/`.

## Size

1. **One slice, about 1.5 agent hours.** Laws first: D1 to D4 committed, D2 and D3 red on main's files as traced, D1 red
   against a planted one-way `readSteps`. Then the build: `Depth.ts`, `turbo.json`, the three workflows, the README and
   skill lines. Checks: `pnpm format`, `pnpm lint`, `nice -n 15 pnpm exec vitest run .github/ci/depth.repo.test.ts
   kalfa/quality/src/vitest/Depth.test.ts` (once more with both names set to `full`), `nice -n 15 pnpm exec turbo run
   test typecheck --affected`, `pnpm check`.

## Words

No new domain word. `DEPTH_VARIABLE` is a code name for what `kalfa/quality/GLOSSARY.md` already calls the depth's
setting.

## Open for the lead

- **Ticket 2235's workflow part is done here.** Its criteria "every workflow step that sets `FABRIKA_TEST_DEPTH` also
  sets `KALFA_QUALITY_VITEST_DEPTH`" and "CI's workflow checks require the new variable" are met by this pull request
  (D2). 2235 keeps the import moves and the full-depth run proof. Trim its text when this lands.
- Calls taken, with how sure: `DEPTH_VARIABLE` as the name (85%, `LEAST` is the file's constant style); the law in the
  repo project, not a lint rule (90%, it reads config across the repo, as `jobs.repo.test.ts` does); the old name as
  one literal in the law (90%, `next/` is not touched and exports no constant).

## Findings

1. **`fast-times.ts` labels the depth by the old name only.** `.github/ci/fast-times.ts` line 325 writes
   `FABRIKA_TEST_DEPTH ${env["FABRIKA_TEST_DEPTH"] ?? "unset, so fast"}` into the time table. Once tests outside
   `next/` read `@kalfa/quality` (ticket 2235), the label names a variable those tests do not read. Harmless while D2
   holds the two equal, but it misleads a reader. Not fixed here.
2. **A lint rule named in `next/` no longer exists.** `next/packages/vitest/src/Depth.ts` says lint holds that a law
   reads its count from the depth (`fabrika/runs-from-depth`). `rg -l runs-from-depth` outside `.kalfa/` finds only that
   file: no lint config or plugin defines it, so nothing holds that rule today, in either version.

Open questions: none.
