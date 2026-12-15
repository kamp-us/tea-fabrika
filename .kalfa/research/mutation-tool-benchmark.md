---
summary: PARTIAL. StrykerJS against the maintained young mutation tools on this repo's own pull requests (ticket 3620); who passed the admission test and why the rest failed; measured results on 2 of the planned cases; why @mizchi/mutator's documented root run never finished here; what is left to run
---

# Benchmark: StrykerJS against newer mutation tools

Question (https://github.com/kamp-us/tea-fabrika/issues/3620): does the repo keep StrykerJS with the awk step, or switch
to a newer tool that checks only a pull request's changes by itself?

**This file is partial.** The benchmark stopped twice before the planned runs were done. It holds 2 measured cases,
not the ~10 the ticket asks for, and no widely imported file case. The win rule cannot be applied yet. Everything
below marked "measured" was run; the rest is plan.

Read on 2026-12-15. Tools: StrykerJS 10.1.1, `@mizchi/mutator` 0.5.8, `mutant-cafe` 0.2.0, Vitest 5.1.2, Node 26.13.0.
One cloud box, 4 cores, every run under `nice -n 15`, one run at a time.

## The answer so far

**No pick yet.** Leaning: `@mizchi/mutator`, run once per changed package, may win. 55% sure, on 2 cases.

- It is the only candidate that made mutants for a multi-line condition (the `&&` and the whole condition), which
  StrykerJS cannot.
- On the 2 cases it was as fast or faster than StrykerJS.
- Run the way its docs show for a whole repo (one run from the root), it never finished here. See
  [Why the root run fails](#why-mutators-root-run-fails-here).
- `mutant-cafe` is out: it made 0 mutants on the multi-line condition case.
- Until the rest runs, the ticket's fallback stands: StrykerJS stays, with the awk step and `ignoreStatic: true`.

## Who got in

The test: a release in the last 90 days, and someone answering issues. Release dates are from `npm view <pkg> time`.
Issue pages were read through a fetch tool that summarizes, since this session's GitHub API reaches only this repo.

| Tool | Last release | Issues from outside people | In? |
|---|---|---|---|
| StrykerJS | 10.1.1, 2026-10-23 | many, triaged in December | the baseline |
| `@mizchi/mutator` | 0.5.8, 2026-12-09 | 7 seen on page 1, 6 closed within days | yes |
| `mutant-cafe` | 0.2.0, 2026-11-28 | 4, 3 closed with comments | yes, then out on the multi-line rule |
| `mootant` | 0.4.0, 2026-12-11 | 0 issues, 0 pull requests | no: no sign anyone answers |
| `@systemfsoftware/stryker-js` | 23.3.0, 2026-11-28 | 0 issues | no: same; also refuses to run unless `GITHUB_ACTIONS=true` |
| `@whaaaley/crush` | 0.3.13, 2026-12-11 | 0 issues | no: same; also needs Vite+ |
| `@lotinha/oximut` | 2.1.0, 2026-12-14 | 0 issues | no: same; also needs Python and a prebuilt binary |
| `@sqve/mutation` | 0.3.0, 2026-12-14 | 1, a bot's dependency dashboard | no: same; it is StrykerJS plus our awk step anyway |

## How each tool was run

- **StrykerJS:** as `.github/workflows/mutation.yaml` runs it. The awk step word for word on the main commit and its
  first parent, `--inPlace`, `--mutate <ranges>`, with the commit's own `stryker.config.json`. Two changes: no
  `--incremental` (each run starts cold, as the brief asks), and no `mutants.ts` (it is deleted either way).
- **`@mizchi/mutator`:** `pnpm exec mutator --root <package> --since HEAD^1`, once per changed package. Sources match
  the workflow's pathspec: `--include '**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs}'`, excluding `*.test.*`,
  `*.test-support.*`, `*.d.ts`, `*.config.*`, `fixtures/`, `node_modules/` and `dist/`. Cold: no cache.
- **`mutant-cafe`:** `mutant-cafe --in-diff-range HEAD^1...HEAD --jobs 4`, from each changed package's folder, as its
  README says.
- Installs went into throwaway git worktrees (`pnpm add -w -D`), never into the repo's own `package.json`. No tool
  package has an install script.

## Measured results

"On changed lines" means the mutants each tool chose for the diff. StrykerJS counts are by construction inside the awk
ranges. `@mizchi/mutator` picks every syntax node the diff touches, so a few of its mutants sit on unchanged lines
around a change.

| Case | Tool | Mutants made | Killed | Survived or not reached | Did not compile or run | Wall time | Multi-line condition got a mutant |
|---|---|---|---|---|---|---|---|
| Scratch: one changed line inside a 7-line `&&` condition | StrykerJS | 5 | 3 | 2 | 0 | 25 s | no: only pieces wholly on the changed line |
| same | `@mizchi/mutator` | 22 (5 on unchanged lines) | 21 | 1 | 0 | 13 s | yes |
| same | `mutant-cafe` | 0 | 0 | 0 | 0 | 5 s | no |
| [#3483](https://github.com/kamp-us/tea-fabrika/pull/3483), `kalfa/records` | StrykerJS | 115 | 70 | 45 | 0 | 134 s | no such condition |
| same (see note) | `@mizchi/mutator` | 336 | 118 | 88 | 130 | 125 s | no such condition |
| same (see note) | `mutant-cafe` | 67 | 54 | 13 | 0 | 96 s | no such condition |

**Note on #3483:** both candidate rows still include `*.test-support.*` files, which the workflow leaves out. The fair
rerun with that exclude did not happen. So those two rows overcount, and their weak spots cannot be compared yet.

**The scratch case.** `kalfa/quality/src/boundaries/Input.ts`, line 12 of the `RepoPath` filter, became
`!path.endsWith("/") && !path.includes(" ") &&`, with a test that a library root holding a space is refused. It was
made on a local branch from `867e69f79`; no merged pull request had such a change.

- StrykerJS made 5 mutants, all on line 12's own pieces. It made none for the `&&` that joins the new check, or for the
  condition as a whole: those span lines 9 to 15, and StrykerJS mutates only what lies wholly inside a range.
- `@mizchi/mutator` made those too: `&&` to `||` and the condition to `true` or `false`, over lines 9 to 15. All were
  killed.
- Both tools found the same weak spot: `endsWith` to `startsWith` on line 12 survives.
- They disagree on one mutant: `!path.endsWith("/")` to `path.endsWith("/")`. StrykerJS says it survived, with 35
  covering tests. Mutator says it was killed. Reading the code, mutator is right: the mutant refuses every plain path
  such as `kalfa`, and StrykerJS's own report shows that a mutant with the same effect (`"/"` to `""`) was killed by
  "adds only the declared rows" in `Input.test.ts`. Why StrykerJS missed it was not found. Likely suspects are its
  per-test coverage, or the Vitest runner bug reported upstream as
  https://github.com/stryker-mutator/stryker-js/issues/6370. Not verified.
- `mutant-cafe` made 0 mutants, with reason "range". It replaces whole function bodies of the functions it targets, and
  an arrow passed to `Schema.makeFilter` at module level is not one of them.

## Why mutator's root run fails here

- Run from the repo root with `--since HEAD^1` and no cache, its first test run (the "dry run") took all 1,312 test
  files, integration tests included. On #3483 it had not finished after 60 minutes, when the run was stopped.
  StrykerJS took 134 s on the same pull request.
- The cause is in `@mizchi/mutator-vitest`'s `relatedTestFiles`. It asks Vitest for the tests related to the changed
  files. If any test file is missing from Vitest's module graph, or any file loads a module by a path built at run
  time, it falls back to every test, and logs nothing. In this repo it always falls back.
- Its docs expect a cache from runs on main to keep pull request runs small. Filling that cache here would cost a run
  of the whole suite on each push to main.
- Run once per package (`--root`), it works and is fast. The cost: it reads only that package's tests. A test in
  another package that imports the changed code cannot kill a mutant. Whether that matters is what the #3410 case
  (`kalfa/config/src/index.ts`, imported widely) was meant to show. That run did not finish.

## Past CI runs as extra data

The mutation workflow's logs for about 45 merged pull requests were read with `gh api`. StrykerJS's first test run
ranged from 14 s to 28 minutes and follows how widely the changed file is imported, not how big the change is. Some
examples: #3483 (records) 16 s and 115 mutants; #3410 (config index) 6 minutes and 702 tests; #3423 (`Ledger.ts`) 12
minutes and 2,283 tests, 40 minutes in all; #3533 28 minutes and 2,148 tests. These CI runs used `--incremental`, so
their totals are not cold runs and do not compare one to one with the table.

## Setup for the pick

None yet. If the remaining cases go `@mizchi/mutator`'s way, the build ticket would be:

- Add `@mizchi/mutator` to the root `devDependencies`.
- In `mutation.yaml`, replace the awk step and `mutants.ts` with a loop over the changed packages, each running
  `pnpm exec mutator --root <package> --since origin/<base>` with the includes and excludes above.
- Keep the job advisory: no `--fail-on-survived`, no `thresholds.break`.
- `mutants.ts` and `step-env.ts` are deleted either way
  ([#3613](https://github.com/kamp-us/tea-fabrika/issues/3613)).

The loop over changed packages is still a small custom step. The tool's own root-level CI action does not fit this
repo, for the reason above.

## Cost

- About 2 hours of wall time on one 4-core box, most of it the 60-minute root run that never finished.
- No paid model API was called by any benchmark run.

## What is left to run

1. #3410, the widely imported file: StrykerJS and per-package mutator. For each StrykerJS mutant killed only by a test
   in another package, what mutator said. This decides whether the per-package blind spot matters.
2. #3483 again, both tools, with the `*.test-support.*` exclude.
3. 3 or 4 of #3560, #3539, #3273, #3333, #3290 and #3403.
4. Then the win rule, as written in the ticket.

## What this cannot tell us

- Two cases are not a benchmark. One of them is a scratch change made to test one rule.
- Times are from one box, each run once, under `nice`. CI's runners differ.
- Both tools were run cold. With a warm cache, mutator's docs promise faster reruns, and StrykerJS has `--incremental`.
  Neither was measured warm.
- The admission test rests on issue pages read through a summarizing fetch. A tool with zero issues may still have an
  answering maintainer; the test as written cannot show it.
- Why StrykerJS scored the `!path.endsWith("/")` mutant as survived is not known.
