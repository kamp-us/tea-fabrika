---
summary: StrykerJS against the maintained young mutation tools on this repo's own pull requests (ticket 3620). @mizchi/mutator, run once per changed package, wins on all three counts of the ticket's rule; the measured table, the hand check of every case where the two tools disagreed, the widely imported file case, and the setup for the build ticket
---

# Benchmark: StrykerJS against newer mutation tools

Question (https://github.com/kamp-us/tea-fabrika/issues/3620): does the repo keep StrykerJS with the awk step, or switch
to a newer tool that checks only a pull request's changes by itself?

Read on 2026-12-15. Tools: StrykerJS 10.1.1, `@mizchi/mutator` 0.5.8, `mutant-cafe` 0.2.0, Vitest 5.1.2, Node 26.13.0.
One cloud box, 4 cores, every run under `nice -n 15`, one run at a time.

## The answer

**Switch to `@mizchi/mutator`, run once per changed package.** It passes all three parts of the ticket's rule. 80%
sure.

- **Same weak tests or more: yes.** It found every real weak test StrykerJS found. Where StrykerJS alone reported a
  weak test, a hand check showed StrykerJS was wrong in 55 of 56 cases; the 56th could not be rechecked.
- **A mutant for the multi-line condition: yes.** StrykerJS cannot make one.
- **Wall time the same or less: yes.** Faster on every case both tools finished, and on the widely imported file case
  about 4 minutes against StrykerJS's projected 14 hours.

Why not more sure: it is a 0.x tool with one maintainer; this is 8 cases, not the ~10 the ticket asks for; and the run
that works here (once per package) is not the root run its docs lead with.

`mutant-cafe` is out: it made 0 mutants on the multi-line condition case.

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
  `--incremental` (each run starts cold, as the ticket asks), and no `mutants.ts` (it is deleted either way).
- **`@mizchi/mutator`:** `pnpm exec mutator --root <package> --since HEAD^1`, once per changed package. Sources match
  the workflow's pathspec: `--include '**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs}'`, excluding `*.test.*`,
  `*.test-support.*`, `*.d.ts`, `*.config.*`, `fixtures/`, `node_modules/` and `dist/`. Cold: no cache. Its docs lead
  with one run from the repo root; that run never finished here, see
  [Why the root run fails](#why-mutators-root-run-fails-here).
- **`mutant-cafe`:** `mutant-cafe --in-diff-range HEAD^1...HEAD --jobs 4`, from each changed package's folder, as its
  README says.
- Installs went into throwaway git worktrees (`pnpm add -w -D`), never into the repo's own `package.json`. No tool
  package has an install script.

## Measured results

"Undetected" is survived plus not reached by any test. "Does not compile or run" is mutator's own count of mutants that
fail its type check, or crash on load; StrykerJS runs those as plain JavaScript and counts them with the rest.

| Case | Tool | Mutants made | Killed | Undetected | Does not compile or run | Wall time |
|---|---|---|---|---|---|---|
| Scratch: one changed line inside a 7-line `&&` condition | StrykerJS | 5 | 3 | 2 | 0 | 25 s |
| same | mutator | 22 (5 on unchanged lines) | 21 | 1 | 0 | 13 s |
| same | `mutant-cafe` | 0 | 0 | 0 | 0 | 5 s |
| [#3410](https://github.com/kamp-us/tea-fabrika/pull/3410), `kalfa/config` | StrykerJS | 25 | 22 | 3 | 0 | 1285 s |
| same | mutator | 0 (see note 1) | 0 | 0 | 0 | 109 s |
| [#3483](https://github.com/kamp-us/tea-fabrika/pull/3483), `kalfa/records` | StrykerJS | 115 | 70 | 45 | 0 | 134 s |
| same | mutator | 128 | 53 | 18 | 57 | 59 s |
| [#3560](https://github.com/kamp-us/tea-fabrika/pull/3560), `.github/ci` | StrykerJS | 30 | 27 | 3 | 0 | 73 s |
| same | mutator | 41 | 21 | 3 | 17 | 61 s |
| [#3539](https://github.com/kamp-us/tea-fabrika/pull/3539), `kalfa/program` | StrykerJS | failed (note 2) | | | | 34 s |
| same | mutator | 11 | 3 | 0 | 8 | 162 s |
| [#3273](https://github.com/kamp-us/tea-fabrika/pull/3273), `kalfa/transport` | StrykerJS | 130 | 95 (+10 timed out) | 25 | 0 | 1046 s |
| same | mutator | failed (note 3) | | | | 233 s |
| [#3333](https://github.com/kamp-us/tea-fabrika/pull/3333), `kalfa/program` | StrykerJS | 184 | 140 | 44 | 0 | 311 s |
| same | mutator | 193 | 64 | 10 | 119 | 124 s |
| Widely imported: all of `kalfa/diagnostics` on main `9d7a25f93` | StrykerJS | 209 | 105 tested, 0 survived, 7 timed out | | | stopped at 85 min, 9% done, ~14 h left |
| same | mutator | 210 | 138 | 13 | 59 | 225 s |

1. In #3410, the only changed line in `kalfa/config` that the pathspec keeps is an import. StrykerJS's 25 mutants sit
   in other files of the same diff. mutator's run on `kalfa/program`, the other changed package, stopped on a test that
   failed with no mutant at all: the `Runner.outputs` flake that https://github.com/kamp-us/tea-fabrika/pull/3621
   fixed later.
2. #3539: StrykerJS's first test run hit the same flake and stopped.
3. #3273: mutator runs a package's whole Vitest setup, and `kalfa/transport` has a visual test that needs a Playwright
   browser this box lacks. StrykerJS's `testFiles` leaves out `*visual*` and `*integration*` tests. The build must
   leave them out for mutator too; see [Setup](#setup-for-the-build-ticket).

### The multi-line condition

`kalfa/quality/src/boundaries/Input.ts`, line 12 of the `RepoPath` filter, became
`!path.endsWith("/") && !path.includes(" ") &&`, with a test that a library root holding a space is refused. It was
made on a local branch from `867e69f79`; no merged pull request had such a change.

- StrykerJS made 5 mutants, all on line 12's own pieces. It made none for the `&&` that joins the new check, or for the
  condition as a whole: those span lines 9 to 15, and StrykerJS mutates only what lies wholly inside a range.
- mutator made those too: `&&` to `||` and the condition to `true` or `false`. All were killed.
- Both found the same weak spot: `endsWith` to `startsWith` on line 12 survives.

### Where the two tools disagreed

Each mutant StrykerJS called undetected, and mutator did not, was applied by hand at StrykerJS's exact place. Then
its package was type-checked, and its tests were run once without the mutant and once with it, so a flaky test could
not fake a catch. That is 56 mutants, in #3483 and #3333.

| Result by hand | #3483 | #3333 |
|---|---|---|
| Does not compile: it cannot ship, so no test is missing | 11 | 26 |
| A test fails: StrykerJS was wrong | 15 | 3 |
| Tests pass: a real weak test | 0 | 1, not rechecked |

- The 15 in #3483 are module-level values in `kalfa/records`: help strings and a regular expression. StrykerJS named
  no test that covers them and called them survived. Run by hand, `cli.test.ts` and `Listing.test.ts` fail.
- The 4 in #3333 are module-level strings in `kalfa/program`. StrykerJS named one covering test file,
  `ViewPackage.test.ts`, which does not catch them. Run against the whole package on today's main, 3 of them fail
  other files, such as `ViewAdmission.test.ts` and `InboxLedger.test.ts`. mutator's report names
  `ViewAdmission.test.ts` as the killer of the first. The
  fourth, the `"shown"` tag in `ViewEntry.ts`, has moved since and was not rechecked.
- The other way round: mutator never reported a weak test that StrykerJS, on the same lines, called killed.

So every weak test StrykerJS alone reported was wrong, where it could be checked. Why StrykerJS misjudges module-level
code was not found. Its per-test coverage is the likely cause.

### The blind spot of a per-package run

Run once per package, mutator runs only that package's tests. A test in another package that imports the changed code
cannot kill its mutants, so mutator could report a weak test that the repo as a whole covers.

- From StrykerJS's side: in #3483, #3333 and #3560, no mutant was killed only by a test in another package.
- From mutator's side, on the widely imported case: `kalfa/diagnostics` is used by 8 packages. mutator left 13 mutants
  undetected, all strings: 7 error messages, 4 type tags, `"a hidden cause"`, and 2 defaults no input can reach. Only
  2 of them appear in any other package's test (`"@kalfa/diagnostics/Diagnostics"` in 3 files, `"a hidden cause"` in
  12). With each string emptied, those test files still pass, and so does the type check of `kalfa/config` and
  `kalfa/cli`. No test outside the package checks the other 11 texts.
- So on these cases the blind spot cost nothing. Running all 7 dependents' tests for each of the 13 was tried and
  dropped: one run of them takes over 15 minutes.

The same case shows what the blind spot buys. StrykerJS runs every test in the repo that reaches the changed code. On
`kalfa/diagnostics` that made each mutant slow: 9% of the mutants in 85 minutes. The past CI runs below show the same
pattern.

## Why mutator's root run fails here

- Run from the repo root with `--since HEAD^1` and no cache, its first test run took all 1,312 test files, integration
  tests included. On #3483 it had not finished after 60 minutes, when the run was stopped.
- Its Vitest plugin asks Vitest for the tests related to the changed files. Vitest's answer is right. But mutator
  refuses it and falls back to every test when any file in the answer is not JavaScript, any test file is missing
  from Vitest's module graph, or any file loads code in a way it cannot follow: `child_process`, `worker_threads`,
  `node:module`, an `import()` of a built path, or `require`. About 80 files in this repo do one of those, so it always
  falls back. It logs nothing when it does.
- Run once per package (`--root`), it works and is fast.

## Past CI runs as extra data

The mutation workflow's logs for about 45 merged pull requests were read with `gh api`. StrykerJS's first test run
ranged from 14 s to 28 minutes and follows how widely the changed file is imported, not how big the change is. Some
examples: #3483 (records) 16 s and 115 mutants; #3410 (config index) 6 minutes and 702 tests; #3423 (`Ledger.ts`) 12
minutes and 2,283 tests, 40 minutes in all; #3533 28 minutes and 2,148 tests. These CI runs used `--incremental`, so
their totals are not cold runs and do not compare one to one with the table.

## Setup for the build ticket

- Add `@mizchi/mutator` to the root `devDependencies`. Remove `@stryker-mutator/core`,
  `@stryker-mutator/vitest-runner` and `stryker.config.json`.
- In `mutation.yaml`, replace the awk step, `mutants.ts`, the incremental cache and the Stryker step with one pnpm
  line over the changed packages:
  `pnpm --filter "[HEAD^1]" --workspace-concurrency=1 exec mutator --since HEAD^1 --reporter text --reporter json`,
  with the includes and excludes above. pnpm's own `[<ref>]` filter picks the changed packages, and `exec` runs in each
  package's folder, so no custom loop is needed. One at a time, so two runs do not fight for the runner's cores.
- Leave out `*.integration.*` and `*.visual.*` tests, as each package's `test` script and today's `testFiles` do.
  mutator takes a Vitest config (`--config`) or its own config file (`--config-file`); which one is the build's call.
- Keep the job advisory: no `--fail-on-survived`, no `--threshold-break`. Upload `.mutator/report` as the artifact.
- `mutants.ts` and `step-env.ts` are deleted either way
  ([#3613](https://github.com/kamp-us/tea-fabrika/issues/3613)).

## Cost

- About 8 hours of wall time on one 4-core box. Most of it is StrykerJS: the stopped `kalfa/diagnostics` run (2 hours),
  #3410 and #3273 (39 minutes). mutator's stopped root run took 60 minutes.
- No paid model API was called by any benchmark run.

## What this cannot tell us

- Eight cases, one of them a scratch change and one a made-up diff over a whole package. The ticket asked for about 10.
- Times are from one box, each run once, under `nice`. CI's runners differ, and both tools were run cold. Warm,
  StrykerJS has `--incremental` and mutator has its cache; neither was measured.
- StrykerJS on `kalfa/diagnostics` was stopped at 9%. Its 14-hour total is its own estimate, not a measurement.
- The blind spot check for `kalfa/diagnostics` rests on a text search: a test elsewhere that checks one of the 11
  other strings by some other means, such as a snapshot built at run time, would be missed.
- One disputed mutant in #3333 was not rechecked, and why StrykerJS misjudges module-level code is not known.
- The admission test rests on issue pages read through a summarizing fetch. A tool with zero issues may still have an
  answering maintainer.
- A 0.x tool with one maintainer can change its flags or stop. The fallback then is StrykerJS as today.
