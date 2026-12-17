Plancheck-Version: 3

# Plan: the mutation check skips files where the changed lines make no mutant (ticket 2696)

This is today's CI tooling (`.github/workflows/mutation.yaml`, the `.github/ci` package), serving both versions. It is
not `next/` product code. The ticket is https://github.com/kamp-us/tea-fabrika/issues/2696. One pull request, about 70
product lines, and it lands whole.

```ts
// The whole idea, a sketch. Nothing here was type-checked.
// The workflow's `file:start-end` list goes through Stryker's own instrumenter first. A file whose changed lines make
// no mutant leaves the list, so Stryker's dry run never runs the tests that reach it. No mutant anywhere: no Stryker.
const before = "kalfa/git/src/internal/lookup.ts:3-3,kalfa/ci/src/run.ts:10-14"; // what the awk writes today
const after = await keep(root, before.split(",")); // .github/ci/mutants.ts
// after.kept    = ["kalfa/ci/src/run.ts:10-14"]             -> `stryker run --mutate "kalfa/ci/src/run.ts:10-14"`
// after.dropped = ["kalfa/git/src/internal/lookup.ts:3-3"]  -> a summary line: "no mutant on its changed lines"
```

## The answer first, and the doubt at the top

The dry run costs one run of every test that reaches each file in `--mutate`, whole file, whatever its ranges hold
(Stryker 10.1.1, `node_modules/@stryker-mutator/core/dist/src/process/3-dry-run-executor.js` line 84 passes
`project.filesToMutate` to the runner; the vitest runner turns them into `relatedFiles`). The lead measured
`kalfa/git/src/internal/lookup.ts:3-3`, a doc comment: 0 mutants, then 142 tests in 13 min 16 s. The same list without
that file ran 45 tests in 30 s. So the fix is to stop handing Stryker files it will make no mutant in. Stryker has no
option for that (its schema, `node_modules/@stryker-mutator/core/schema/stryker-schema.json`, has none, and no `since`),
so a small probe asks Stryker's own instrumenter, the same code and the same range rule Stryker uses, and the workflow
passes only the files that get a mutant.

Doubts, each below 80%:

- **A probe beside Stryker, not a `pnpm patch` of Stryker core, 70%.** A three-line patch to `3-dry-run-executor.js`
  could pass only files that got mutants. It would be smaller, but it changes what Stryker does in a way each Stryker
  bump must re-read, and it bends the dry run that perTest coverage depends on. The probe uses only Stryker's public
  instrumenter and its own `--mutate` flag, so Stryker runs exactly as it ships. If the lead prefers the patch, the
  laws below still hold with the probe replaced by the patch.
- **Only mutants Stryker will test count, 75%.** A mutant the instrumenter already marks (a `// Stryker disable`
  comment gives it status `Ignored`) is never run, so a file with only those also skips the dry run. The cost: that
  file's ignored mutants leave the HTML report for that run. No source file under `kalfa`, `next`, `scripts` or
  `.github` holds a `Stryker disable` comment today (`rg "Stryker disable"`), so this is rare.
- **The config tripwire instead of reading the config, 75%.** The probe uses Stryker's defaults for the options that
  change which mutants exist (`mutator`, `ignorers`). `stryker.config.json` sets neither today. Law 7 goes red the day
  one is added, and its message says the probe must learn it. Reading `mutator` from the config is possible, but
  `ignorers` are plugins the probe cannot load, so one rule for both is plainer.

## Searched first

- `rg -il "stryker|mutation test|mutant"` and `rg -il "dry run|dry-run|initial test run"` over `.kalfa/decisions`,
  `.kalfa/glossary`, `.kalfa/patterns`, `.kalfa/runbooks`: hits only in `.kalfa/runbooks/run-a-pipeline-ticket.md`
  (the pipeline's step list, nothing on this) and `.kalfa/research/custom-tooling-inventory.md`, which says the old
  mutation tooling goes and "one plain mutation workflow" stays. This plan keeps that: one module of about 70 lines,
  and Stryker decides what a mutant is.
- [0100](../decisions/0100-skills-say-what-good-looks-like.md): custom tooling only where no tool holds the line.
  Stryker's schema has no option that holds it; the probe is Stryker's own instrumenter.
- [0098](../decisions/0098-each-package-owns-its-own-parts.md): the module, its test and its new dependency live in
  `.github/ci`, the package that owns CI's scripts.
- `.kalfa/quests/kalfa-quality-stryker-PLAN.md`: an older plan that asked Stryker's instrumenter for mutants first;
  `kalfa/quality/src/stryker` no longer exists.
- Prior art, frozen and read only: `packages/pipeline/src/stages/mutation/stryker.ts` lines 229 to 310 call
  `new Instrumenter(logger).instrument(files, { plugins: null, excludedMutations: [], ignorers })` with ranges of
  `{ start: { line: from - 1, column: 0 }, end: { line: to - 1, column: Number.MAX_SAFE_INTEGER } }`. Nothing builds on
  it (0002); the new module copies the idea, not the code.
- `.github/ci/program.ts` answers "is this change comment-only?" for next/ CI by comparing two parse trees. Rejected
  here: a changed type or `import` line is a real program change with no mutant, and only the instrumenter answers the
  question that matters, "does Stryker have anything to test here".

## How others do it

- **Stryker itself.** `--mutate file:start-end` limits mutants to a range; the dry run still covers whole files
  (read in the installed source: core's `fs/project-reader.js` lines 184 to 199 and `3-dry-run-executor.js` line 84).
  A web search found no StrykerJS issue or option that skips the dry run for files without mutants; the near options
  are `--dryRunOnly` and `allowEmpty`, and neither helps. Its docs:
  https://github.com/stryker-mutator/stryker-js/blob/master/docs/configuration.md.
- **The industry's diff-based mutation runs** (PIT's `scmMutationCoverage` for Java; Google's changed-line mutation
  testing, "Practical Mutation Testing at Scale", Petrovic and others, 2021) start from lines that can make a mutant,
  then run tests. This is from memory and was not re-read for this plan; the plan rests on the Stryker source read
  above, not on it.
- **Upstream.** The gap is a missing feature, not a proven bug, so no patch and no bulk report (design reference,
  "Never wait on upstream"). One feature request with the lead's measurement would cost about 15 minutes; the lead
  decides (call 8).

## The shape

### Files

| File                               | What changes                                                                                                               | Product lines expected |
| ---------------------------------- | -------------------------------------------------------------------------------------------------------------------------- | ---------------------- |
| `.github/ci/mutants.ts` (new)      | `keep(root, entries)`, and the step's program behind `import.meta.main`                                                    | about 70               |
| `.github/ci/mutants.test.ts` (new) | laws 1 to 8                                                                                                                | about 170 test lines   |
| `.github/ci/package.json`          | `"@stryker-mutator/instrumenter": "catalog:"` under `dependencies` (already in the catalog, `pnpm-workspace.yaml` line 91) | 1                      |
| `pnpm-lock.yaml`                   | the importer entry `pnpm install` writes; no new package version                                                           | generated              |
| `.github/workflows/mutation.yaml`  | a new step after `pnpm install`; the cache, stryker and upload steps read its output; the header comment says why          | about 15               |
| `stryker.config.json`              | unchanged: `dryRunTimeoutMinutes` stays 60 (call 6)                                                                        | 0                      |

### `.github/ci/mutants.ts`

```ts
// Sketch. The builder reads node_modules/effect/AGENTS.md before writing it.
import { Instrumenter } from "@stryker-mutator/instrumenter";

/** One `--mutate` entry as the workflow writes it: a file and its changed lines, counted from 1. */
type Range = { readonly file: string; readonly from: number; readonly to: number };

/** What the instrumenter said about one file's changed lines. */
type Answer =
  | { readonly _tag: "mutants"; readonly count: number } // kept: Stryker has work here
  | { readonly _tag: "none" } //                            dropped: Stryker would test nothing
  | { readonly _tag: "unread"; readonly reason: string }; // kept: Stryker says why, in its own words

/** The entries in their first order, split by what the instrumenter said of each one's file. */
type Kept = {
  readonly kept: readonly string[];
  readonly dropped: readonly string[];
  readonly unread: readonly { readonly file: string; readonly reason: string }[];
};

/** `file:from-to` only, as the workflow's awk writes it. Anything else is passed through untouched. */
const RANGE = /^(.+):(\d+)-(\d+)$/;

export const keep = (root: string, entries: readonly string[]): Effect.Effect<Kept> => ...
// 1. Parse each entry with RANGE. One that does not match is kept as it is.
// 2. Group the parsed ranges by file, in first-seen order. Stryker joins a file's ranges the same way
//    (core's project-reader.js, unionFileDescriptions).
// 3. Per file: read it from `root`, then one `new Instrumenter(quiet).instrument([file], options)` with
//      mutate: ranges.map((r) => ({ start: { line: r.from - 1, column: 0 },
//                                   end: { line: r.to - 1, column: Number.MAX_SAFE_INTEGER } }))
//      options: { plugins: null, excludedMutations: [], ignorers: [] }   // Stryker's defaults
//    exactly as core's project-reader.js filterMutatePattern builds them. A read or parse failure is `unread`.
// 4. Count the mutants whose `status` is undefined ("a mutant that still needs testing", api's mutant.d.ts).
// 5. Every entry of a file with count > 0, or unread, is kept; every entry of a file with 0 is dropped.

// The step's program, never run under Vitest (import.meta.main is false there, as in receipt.ts).
export const run = (env: { mutate: string; output?: string; summary?: string }, root: string) => ...
// Reads MUTATE, GITHUB_OUTPUT and GITHUB_STEP_SUMMARY with readEnv and stepFiles from step-env.ts.
// Writes `mutate=<kept joined by ",">` to the output file.
// Summary: one line per dropped file ("<file>: no mutant on its changed lines, so its tests did not run"),
// one per unread file with its reason, and, when nothing is kept,
// "No changed line makes a mutant, so no mutants ran."
if (import.meta.main) { ... }
```

Calls inside the module, each the builder's to keep:

- Per file, not per range. The dry run's cost is per file, so a range with no mutant inside a file that has one saves
  nothing; Stryker simply makes no mutant there. One instrument call per file also means one bad file cannot hide the
  answer for the others.
- A file is `unread` when reading or parsing throws. It stays in the list so Stryker hits the same error and reports
  it itself. The check never blocks a merge, so passing it through costs only today's run time, never a lost score.
- The instrumenter's logger is a quiet object of the twelve `Logger` methods, as the frozen prior art has. No new
  dependency on `@stryker-mutator/api`: the type comes through the instrumenter's own declaration.

### `.github/workflows/mutation.yaml`

```yaml
# Sketch.
      - if: steps.files.outputs.mutate != ''
        run: pnpm install --frozen-lockfile
      # Stryker's own instrumenter says which changed files make a mutant. Stryker's dry run runs every test that
      # reaches a file in --mutate, mutants or not (a doc comment in a widely imported file cost 13 minutes, ticket
      # 2696), so a file with none leaves the list.
      - id: mutants
        if: steps.files.outputs.mutate != ''
        name: lines with mutants
        env:
          MUTATE: ${{ steps.files.outputs.mutate }}
        run: node .github/ci/mutants.ts
      - if: steps.mutants.outputs.mutate != ''   # was steps.files; the cache, stryker and upload steps
        ...
        env:
          MUTATE: ${{ steps.mutants.outputs.mutate }}
```

The `git diff` and awk step stays as it is (call 4). The value goes in through `env`, never into the script text, as
the stryker step does today (zizmor's template-injection rule). The `timeout-minutes` comment gains one clause: a file
with no mutant no longer reaches the dry run.

### One value traced through

The failing run, https://github.com/kamp-us/tea-fabrika/actions/runs/46347981319, with 9 files, one of them
`kalfa/git/src/internal/lookup.ts:3-3`:

1. The awk writes `mutate=<9 files' ranges>,kalfa/git/src/internal/lookup.ts:3-3,...`.
2. `pnpm install` runs, as today.
3. `node .github/ci/mutants.ts` parses each entry. `lookup.ts:3-3` becomes `{ file, from: 3, to: 3 }`.
4. Its group is one range: `{ start: { line: 2, column: 0 }, end: { line: 2, column: MAX_SAFE_INTEGER } }`.
5. The instrumenter skips line 3: a comment is no node, so nothing is included in the range
   (`locationIncluded` in the instrumenter's `dist/src/util/syntax-helpers.js` line 173). 0 mutants: `none`.
6. The other 8 files each make at least one mutant: `mutants`. Output `mutate=<their 8 files' entries>`.
7. The summary gets "kalfa/git/src/internal/lookup.ts: no mutant on its changed lines, so its tests did not run".
8. Stryker runs with 8 files: the lead's local run of that list took 45 tests in 30 s, where 13 min was spent before.

A pull request whose only change is that comment: step 6 keeps nothing, the output is `mutate=`, the cache, Stryker
and upload steps skip, and the summary says no mutants ran.

## Generators

Each source is one statement per line, so "the range holds a mutant" is "the range holds a mutant line". The model is
that sentence; the oracle is the real instrumenter inside `keep`.

- **(a)** Lines that make no mutant: `// note`, `/** doc */`, a blank line.
- **(b)** Type-level and import lines: `export type T1 = string;`, `export interface I1 { a: string }`,
  `import type { A } from "./a.ts";`, `import { b } from "./b.ts";` (the instrumenter skips type nodes and imports).
- **(c)** Mutant lines: `export const v1 = 2 + 3;`, `export const s1 = "x";`, `export const b1 = true;`.
- **(d)** A file with two or more ranges where only a later range holds a mutant line.
- **(e)** A mutant line that sits on a range's last line, and one just after a range's last line (the range ends on
  the line before it).
- **(f)** A mutant line under `// Stryker disable next-line all`, with no other mutant in the range.
- **(g)** A file that does not parse (`export const = ;`), and an entry naming a file that is not there.
- **(h)** An entry not in `file:from-to` form: a glob such as `src/**/*.ts`, or `a.ts:5`.
- **(i)** Several files of the classes above, their entries interleaved in a random order.

Files are written to a temp folder per run; extensions drawn from `.ts`, `.tsx`, `.mts`, `.js` (the instrumenter parses
every extension the awk lets through: `create-parser.js` lines 34 to 51).

## Laws

All are tests in `.github/ci/mutants.test.ts`, with `runsFor` from `@kalfa/quality/vitest` and a fixed seed. Each plant
is put in once, seen red, undone, and named in the commit body.

| #   | Law                                                                                                                                                                    | Kind | Inputs                                                       | Plant that turns it red                                                                                                                            |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---- | ------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | An entry is kept exactly when its file has a range holding a mutant line, or is unread, or the entry is not `file:from-to`.                                            | test | generated, (a) to (i)                                        | ranges built with `line: from` instead of `from - 1`, caught by (e); `end.column: 0` instead of `MAX_SAFE_INTEGER`, caught by (e)'s last-line case |
| 2   | Every entry of a kept file is kept, so Stryker sees all its changed lines.                                                                                             | test | generated, (d), (i)                                          | only the file's first range sent to the instrumenter, or the dropped/kept decision made per range, caught by (d)                                   |
| 3   | A mutant the instrumenter already marks does not count.                                                                                                                | test | generated, (f)                                               | count every mutant instead of those with no `status`, caught by (f)                                                                                |
| 4   | A file that cannot be read or parsed is kept, with its reason in `unread`.                                                                                             | test | (g), one of each                                             | the catch returns `none` instead of `unread`, caught by (g)                                                                                        |
| 5   | An entry not in `file:from-to` form is kept unchanged.                                                                                                                 | test | generated, (h)                                               | an entry that fails RANGE is dropped, caught by (h)                                                                                                |
| 6   | `kept`, `dropped` and the entries of `unread` files together are the input, each once, in its first order.                                                             | test | generated, (i)                                               | kept entries grouped by file instead of in input order, caught by (i)                                                                              |
| 7   | `run` writes `mutate=<kept, joined by ",">` to the output file, one summary line per dropped and unread file, and the "no mutants ran" line only when nothing is kept. | test | (i), one example per case, temp files for output and summary | the key written as `mutants=`, or the "no mutants ran" line written always                                                                         |
| 8   | `stryker.config.json` sets no `mutate`, `mutator` or `ignorers`; the message says `.github/ci/mutants.ts` must use the same values first.                              | test | the real file                                                | add `"mutator": { "excludedMutations": ["StringLiteral"] }` to the config                                                                          |

No new lint or type law: actionlint and zizmor already check every workflow file (`check.yaml` lines 172 to 183), and
the step wiring is proved by CI itself (below). No host-only law: the instrumenter is a library call, and `run` is
called in process.

**The proof on CI, not on the laptop.** This pull request changes `.github/ci/mutants.ts`, so its own mutation run
goes through the new step, and its summary shows the step's lines. After the laws are green, the lead opens one
throwaway draft pull request off this branch that changes only a doc comment in a widely imported file (the
`lookup.ts` line 3 case), checks that the job ends in a few minutes with "No changed line makes a mutant", and closes
it unmerged.

## Calls taken

1. **Per file, keep all of a kept file's entries, 90%.** The dry run's cost is per file (`3-dry-run-executor.js` line
   84); a narrower cut saves nothing.
2. **Only untested mutants count, 75%.** See the doubts.
3. **Pass through what the probe cannot read, 85%.** Stryker then reports the same error in its own words, and the
   check stays advice only. Cost: an unreadable file still costs its dry run, as today.
4. **The `git diff` and awk stay in the workflow, 75%.** They have worked unchanged, they are standard tools, and the
   module's contract is then Stryker's own `--mutate` string, in and out. Moving the hunk parsing into TypeScript would
   give it laws, but it grows the module and fixes nothing the ticket names. Its one known gap is a finding below.
5. **The config tripwire, 75%.** See the doubts.
6. **Keep `dryRunTimeoutMinutes` at 60, 80%.** The ticket's "done" is that a doc change or a small change does not fail
   the check. The probe fixes the doc change at any limit. A small real change in `lookup.ts` still makes mutants, and
   its dry run is honest work: the lead measured 13 min for those tests, which a 5 min limit fails every time. PR
   https://github.com/kamp-us/tea-fabrika/pull/2658 raised it for a different cause, a change to the shared Vitest
   settings that most tests import, which the probe does not touch. So 60 is a limit for real work, not a cover for
   wasted work. Lowering it needs a measured longest real dry run first, which nobody has yet.
7. **A probe, not a Stryker patch, 70%.** See the doubts.
8. **No upstream issue in this pull request, 60%.** One feature request ("skip the initial run for files with no
   mutants") with the lead's measurement is cheap; the lead picks whether to file it.

## Is this a setting?

No. Which files make a mutant is computed per run, not chosen. The two settings that touch it, `dryRunTimeoutMinutes`
and the Stryker options law 8 watches, stay in `stryker.config.json`.

## New names

`keep`, `Kept` and `Answer` are module-local in `.github/ci`, which has no `GLOSSARY.md`, and no caller outside the
workflow sees them. No glossary entry. "Range" is Stryker's own word (its `MutationRange`); _Avoid_ "hunk" for it in the
module, since one hunk is one range only by the awk's choice.

## Size

1. One slice: `mutants.ts`, its test, the dependency line, the lockfile entry and the workflow step. It lands whole:
   the workflow step needs the module, and the module has no other caller. About 70 product lines, 170 test lines and
   15 workflow lines; about 2 agent hours with the plants.

## What this cannot tell

- A small real change in a widely imported file still costs its full dry run (13 min for `lookup.ts`). That is the
  price of testing those lines, and only faster tests in that package lower it.
- The generators use one statement per line. A mutant that spans several lines, where the range covers only part of
  it, is not modeled; the instrumenter's own rule (a mutant must lie wholly inside a range) decides it, and law 1 does
  not check that rule, only that the ranges reach it correctly.
- Whether an `unread` file is common on CI is unknown until runs show it; the summary line makes it visible.
- The measured times come from one local run by the lead, not from a CI run after the change. The throwaway draft
  pull request is the first CI number.

## Open questions

None for the owner. The lead may answer calls 7 and 8.

## Findings

- **kalfa/git's own unit tests take 8 minutes or more, even in parallel** (the lead's measurement on this quest). Any
  real change to a file they reach costs that much in every mutation run. That package is another lane's; a ticket
  there would help more than any Stryker setting.
- **The awk misreads a path git quotes.** `git diff` writes `+++ "b/<path>"` for a path with a space, a quote or a
  non-ASCII byte (`core.quotePath`), and the awk's `substr($0,7)` then keeps the quote; a path with a comma would
  also split in Stryker's `--mutate` list. No tracked source file has such a name today
  (`git ls-files '*.ts' '*.tsx' '*.js' '*.mjs' | grep -cP '[^\x21-\x7E]|,'` gives 0), so it is a latent gap only.
