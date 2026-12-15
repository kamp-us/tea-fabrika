---
summary: Whether a maintained mutation testing tool does StrykerJS's job simpler and faster for TypeScript on Vitest 5; every such tool on npm with its last release, use, diff option and speed claims; why StrykerJS runs the tests once before it breaks anything and whether PIT, Infection, cargo-mutants, mutmut and Stryker.NET do too; which tools check only a diff by themselves and where StrykerJS stands on that; StrykerJS's unused ways to go faster; one measured dry run here; every claim cited
---

# Whether a simpler, faster mutation testing tool than StrykerJS fits this repo

Question (https://github.com/kamp-us/tea-fabrika/issues/3619, found while working
https://github.com/kamp-us/tea-fabrika/issues/3613): is StrykerJS the right mutation testing tool for this repo
(TypeScript, Vitest 5, pnpm, Turborepo), or does a maintained tool do the same job simpler and faster, with no custom
tooling of ours?

Read on 2026-12-15 at `0c935cd43`. What StrykerJS 10.1.1 gives and lacks for our workflow is already in
[ci-scripts-standard-tools.md](./ci-scripts-standard-tools.md), section 4. This file does not redo it.

A mutation testing tool breaks the code on purpose, one small change at a time (a "mutant"), and checks that a test
fails. The "dry run" is the run of the unbroken tests that comes first.

## The short answer

**Not yet. No tool with a track record does this job better than StrykerJS: 85% sure. One young tool is built for
exactly this job and is worth a side-by-side try before anything is swapped: 65% sure.**

- **No long-standing tool for JavaScript or TypeScript checks only a diff by itself.** StrykerJS is the only one with
  years of releases and wide use, and it has no diff option.
- **Five young tools do have one built in.** All were first published between August and November 2026, each has one
  maintainer on npm, and the one with the most use says about itself "maturity: 0.x" against StrykerJS's "stable,
  widely used". A switch trades our 6-line awk step and the 186-line `mutants.ts` for a tool that may not be here next
  year.
- **The diff option is normal elsewhere.** Stryker.NET, Infection (PHP) and cargo-mutants (Rust) each have one flag for
  it. So the owner's doubt is fair: StrykerJS is behind its own sister project here.
- **StrykerJS will not get one soon.** The request was made in 2021. A maintainer answered with line ranges plus a git
  diff command, which is what our awk step does, and the issue was closed as stale. No newer request for one is open.
- **The dry run is not a StrykerJS oddity.** Every tool read here runs the unbroken tests first. What differs: two let
  you skip it, one caches it, and StrykerJS runs it on one Vitest worker with no way to change that.
- **The fixes for our two real pains are open pull requests upstream**, with no maintainer reply yet: skip the dry run
  when there is no mutant (it would make `mutants.ts` needless), and more workers for the dry run.
- **One cheap speed option fits today:** `ignoreStatic`. The rest either cost a full run on main or wait on upstream.
- **Measured here:** a dry run for three files of one small package ran 11 minutes 35 seconds and then stopped on a
  failed test, with no mutant tested. The cost follows how many tests import the changed file, not how big the change
  is.

The lean, the costs and what would change the answer are in [Lean](#lean).

## How to read this file

- **"Read from source"** means I read the maker's own file in its GitHub repository at the release tag, or the file
  inside the published npm package. The docs sites were blocked (see the last section).
- **"Installed code"** means a file under `node_modules` in this checkout, StrykerJS 10.1.1.
- **"Inferred"** marks a reading of mine, not a sentence in a document.
- **"Not verified"** marks a claim I could not check against its owner's page. It may be wrong.
- **Downloads** are the npm registry's own weekly count on 2026-12-15, from its search endpoint
  (`registry.npmjs.org/-/v1/search`). They count installs by CI machines too, so they overstate people.
- **Stars and issue states** are from the GitHub pages on 2026-12-15, read through a fetch tool that summarizes a
  page. Quotes from issues are short for that reason.
- Release dates come from `npm view <package> time`, PyPI, Packagist, NuGet and Maven Central.

## 1. The tools that run TypeScript tests on Vitest

Found by searching the npm registry for "mutation testing" (40 results) and one web search. Eight packages run tests
on Vitest. Only the first is older than four months. StrykerJS is older than its table row shows: it was first
published as the npm package `stryker` on 2015-11-25, and took the name `@stryker-mutator/core` at version 1.

| Tool | Last release | First release | Weekly downloads | Only a diff, by itself | What it says about speed |
|---|---|---|---|---|---|
| StrykerJS (`@stryker-mutator/core`, `@stryker-mutator/vitest-runner`) | 10.1.1, 2026-10-23 | 2019-02-13 (core), 2023-06-02 (runner) | 9,329,112 (core), 6,346,736 (runner) | no | "StrykerJS is fast!", by per-test coverage and an incremental mode |
| `@mizchi/mutator` | 0.5.8, 2026-12-09 | 2026-10-16 | 57,620 | yes, `--since <ref>` | reruns 3 to 6 times faster than StrykerJS; first runs slower on 4 of 5 projects |
| `mutant-cafe` | 0.2.0, 2026-11-28 | 2026-11-03 | 16,657 | yes, `--in-diff-range A...B` | nothing measured |
| `mootant` | 0.4.0, 2026-12-11 | 2026-10-10 | 5,454 | yes, `--since origin/main` | "faster reruns", nothing measured |
| `@systemfsoftware/stryker-js` | 23.3.0, 2026-11-28 | 2026-08-28 | 2,979 | yes, `stryker run --since <ref>` | nothing measured in its README |
| `@whaaaley/crush` | 0.3.13, 2026-12-11 | 2026-12-06 | 1,289 | no, by paths (`judge:related <paths>`) | nothing measured |
| `@lotinha/oximut` | 2.1.0, 2026-12-14 | 2026-11-29 | 617 | not stated | nothing stated |
| `@sqve/mutation` | 0.3.0, 2026-12-14 | 2026-10-19 | 240 | yes, `mutation changed <base>` | none; it runs StrykerJS |

What each one is:

- **StrykerJS.** The long-standing tool: 3.5k stars, 102 open issues and 74 open pull requests on
  https://github.com/stryker-mutator/stryker-js. Its Vitest runner works with Vitest 5 since 10.1.1 (the fix,
  https://github.com/stryker-mutator/stryker-js/issues/6210, closed on the release day). Its speed claim is in
  [incremental.md](https://github.com/stryker-mutator/stryker-js/blob/v10.1.1/docs/incremental.md): "It uses advanced
  techniques to speed up mutation testing, like coverage analysis, hit limit counters, and hot-reload."
- **`@mizchi/mutator`.** Built for the diff case: its goals say "mutate only changed code, run only tests related to
  the change, reuse previous results for everything else"
  ([design.md](https://github.com/mizchi/mutator/blob/v0.5.8/docs/design.md)). Vitest 5 is its main runner. It ships
  a GitHub Action that takes the pull request's base commit by itself and keeps a cache
  (`skills/mutator/references/ci.md` in the npm package). 222 stars, 19 releases in two months, one maintainer.
  Its own comparison is fair to StrykerJS: on five small libraries its first runs were slower on four ("up to 1.7x"),
  reruns with no change were 0.34 to 0.42 s against 1.08 to 2.51 s, and under "maturity" it writes "0.x" for itself
  and "stable, widely used" for StrykerJS
  ([comparison.md](https://github.com/mizchi/mutator/blob/v0.5.8/docs/comparison.md)). Those libraries have 100 to
  1,100 mutants each. Nothing there is the size of this repo.
- **`mutant-cafe`.** For code written with Effect, which 18 `kalfa/` packages here depend on. It breaks a function by
  its return type, an idea it takes from cargo-mutants, and runs "a baseline run first". Flags: `--in-diff <file>` and
  `--in-diff-range <A...B or A..B>`. It needs Vitest 5 or newer (README in the npm package, 0.2.0). Six weeks old.
- **`mootant`.** Vitest 5, Jest, Mocha and Node's own runner. "Check changed lines with `--since`". Its README warns:
  "Early development. Expect breaking changes." (README in the npm package, 0.4.0). 11 stars.
- **`@systemfsoftware/stryker-js`.** "A ground-up, breaking-change fork of `@stryker-mutator/core` built with Effect
  4" (a fork is a copy that went its own way). `--since <ref>` diffs against the merge base and falls back to a full
  run when a config or the lockfile changed (README in the npm package, 23.3.0). 43 releases and 23 major versions in
  under four months: it breaks often. Its `stryker run` "refuses to start unless `GITHUB_ACTIONS` is `true`".
  Inferred: it is one team's own tool, published.
- **`@whaaaley/crush`.** Runs as a Vite plugin inside the project's own Vitest and needs Vite+ (`vp`). It asks
  "questions" in place of a score. Nine days old (README in the npm package, 0.3.13).
- **`@lotinha/oximut`.** A small launcher for a prebuilt program, per platform, which also needs Python 3.11. The
  README says nothing on diffs or speed (npm package, 2.1.0). Two weeks old.
- **`@sqve/mutation`.** Not a new tool: "Diff-scoped StrykerJS mutation testing". `mutation changed <base>` "mutates
  the lines that `git diff -U0 <base>` adds" and hands StrykerJS the ranges, which is our awk step as someone else's
  package, with StrykerJS's dry run unchanged. It sets `ignoreStatic: true` by default (README in the npm package,
  0.3.0).

**Vitest itself ships no mutation testing and shows no plan for it.** The installed Vitest 5.1.2 has no file that
mentions mutants. Six pages of its docs at the `v5.1.2` tag (features, coverage, CLI, config, comparisons, the guide's
index) do not either. A search of its issues for "mutation testing"
(https://github.com/vitest-dev/vitest/issues?q=mutation+testing) returns 13 results, none a request for the feature.

**So the belief "StrykerJS is the only widely used, maintained tool" holds, with a footnote.** By use it is alone: 160
times the downloads of the next one. But since October 2026 it is no longer the only maintained choice.

## 2. Why the tests run once before anything is broken

### StrykerJS's reasons

- **To learn which tests reach which mutant, and that the tests pass at all.** "The dry run remains required; as it
  discovers tests, mutation coverage per test, and ensures Stryker runs successfully when no mutant is active"
  ([incremental.md](https://github.com/stryker-mutator/stryker-js/blob/v10.1.1/docs/incremental.md)).
- **To set each mutant's time limit.** `timeoutForTestRunMs = netTimeMs * timeoutFactor + timeoutMS + overheadMs`, and
  "Both `netTimeMs` and `overheadMs` are calculated during the initial test run"
  ([configuration.md](https://github.com/stryker-mutator/stryker-js/blob/v10.1.1/docs/configuration.md), `timeoutMS`).
- **To find static mutants**, the ones that run when a file loads: "detecting which mutant is static is done during the
  initial test run" (same file, `ignoreStatic`).

### What sets its cost here

- **It runs on one Vitest worker, and that is fixed.** The Vitest runner's docs list `maxWorkers: 1` under "Non
  overridable options", "because StrykerJS uses it's own parallel workers"
  ([vitest-runner.md](https://github.com/stryker-mutator/stryker-js/blob/v10.1.1/docs/vitest-runner.md)). Installed
  code agrees: `dist/src/vitest-test-runner.js` in `@stryker-mutator/vitest-runner` returns `maxWorkers: 1`.
- **Only one of StrykerJS's own runners does the dry run.** In the try below it started four runner processes, and one
  worked while three sat idle.
- **It runs every test that reaches a file in `--mutate`**, whatever the line ranges hold. That is section 4 of the
  earlier research, and https://github.com/kamp-us/tea-fabrika/issues/2696.
- **Which of these weighs most here is not measured.** See section 5: the try shows the cost, not its split.

### Do the other tools do the same?

Yes, all of them run the unbroken tests first. Three soften it.

| Tool | The first run | Can it be skipped or reused |
|---|---|---|
| StrykerJS 10.1.1 | "initial test run" (dry run) | no: "The dry run remains required" |
| Stryker.NET 5.2.0 | "initial test run"; time limits come from it | no skip option in its configuration page |
| PIT 1.31.0 (Java) | a coverage stage before "the mutant analysis stage" | not stated in what I could read |
| Infection 0.35.16 (PHP) | "initial tests" | yes: `--skip-initial-tests` with `--coverage` from an earlier test run |
| cargo-mutants 27.1.0 (Rust) | "baseline tests" | yes: `--baseline=skip` |
| mutmut 3.10.0 (Python) | a "clean run", then a "stats run" | no skip stated; both may run on several workers |
| `@mizchi/mutator` 0.5.8 | "dry run" | cached: it "re-collects only the test files a change can affect" |

Sources:

- **Stryker.NET.** `coveringTestsTime` is "based on the initial test run", and `break-on-initial-test-failure` stops
  "when at least one test failed on initial test run"
  ([configuration.md](https://github.com/stryker-mutator/stryker-net/blob/dotnet-stryker%405.2.0/docs/configuration.md)).
- **PIT.** "Maven users can now gather coverage information and generate mutants, but skip the mutant analysis stage"
  with `pit.dryRun` ([README.md](https://github.com/hcoles/pitest/blob/1.31.0/README.md), release 1.17.3).
- **Infection.** "If you have already run the test suite to ensure it is passing, and you are providing coverage using
  `--coverage` then you can use this option to increase performance by not running the entire test suite again"
  ([command-line-options.md](https://github.com/infection/site/blob/master/src/guide/command-line-options.md),
  `--skip-initial-tests`).
- **cargo-mutants.** "Normally, cargo-mutants builds and runs your tree in a temporary directory before applying any
  mutations." The skip is for when "a CI or build system ... separately runs the tests before cargo-mutants"
  ([baseline.md](https://github.com/sourcefrog/cargo-mutants/blob/v27.1.0/book/src/baseline.md)).
- **mutmut.** The clean run is "the run of the unmutated code that decides whether mutation testing starts". The stats
  run is "the run that records which tests reach which function". Each takes its own pytest arguments, "so the clean
  run can spread over pytest-xdist workers" ([README.rst](https://github.com/boxed/mutmut/blob/3.10.0/README.rst)).
- **`@mizchi/mutator`.** "`dry run: 1/12 test files` is the coverage run: it re-collects only the test files a change
  can affect, so `0/12` on a later run is normal" (`skills/mutator/SKILL.md` in the npm package). It names StrykerJS's
  dry run as a reason it exists: "The dry run is single-process and always full"
  ([design.md](https://github.com/mizchi/mutator/blob/v0.5.8/docs/design.md)).

Inferred: the idea StrykerJS lacks is "CI already ran these tests, reuse that". Infection and cargo-mutants have it.
Our CI runs the same tests in another job minutes earlier, and StrykerJS cannot use that run.

## 3. Who has a built-in "only the diff" option

| Tool | Option | Checked |
|---|---|---|
| Stryker.NET 5.2.0 | `--since:<committish>`; `with-baseline` adds a saved full report | yes, read from source |
| Infection 0.35.16 | `--git-diff-lines`, with `--git-diff-base=<branch>` | yes, read from source |
| cargo-mutants 27.1.0 | `--in-diff DIFF_FILE` | yes, read from source |
| PIT 1.31.0 | none in the free tool since 1.18.0; a paid add-on has it | partly |
| mutmut 3.10.0 | none; it reruns only changed functions between runs | yes, read from source |
| Google's own system | changed lines, shown at code review | not verified |
| StrykerJS 10.1.1 | none | yes, earlier research and below |

- **Stryker.NET: yes.** "Use git information to test only code changes since the given target. Stryker will only
  report on mutants within the changed code." With `with-baseline` the last full report is kept "on disk", in Azure
  file storage, S3, or on the Stryker dashboard, and reused
  ([configuration.md](https://github.com/stryker-mutator/stryker-net/blob/dotnet-stryker%405.2.0/docs/configuration.md),
  `since`, `baseline.provider`).
- **Infection: yes.** `--git-diff-lines` "Allows mutating only touched **lines** of code", "comparing your current
  branch with `master` branch by default"
  ([command-line-options.md](https://github.com/infection/site/blob/master/src/guide/command-line-options.md)).
- **cargo-mutants: yes, with one pipe.** "The `--in-diff DIFF_FILE` option tests only mutants that overlap with regions
  changed in the diff." You hand it the output of `git diff`
  ([in-diff.md](https://github.com/sourcefrog/cargo-mutants/blob/v27.1.0/book/src/in-diff.md)). Note the word
  "overlap"; it matters below.
- **PIT: not in the free tool any more.** Release 1.18.0 lists "Fully remove deprecated scm maven goal"
  ([README.md](https://github.com/hcoles/pitest/blob/1.31.0/README.md)). On that change
  (https://github.com/hcoles/pitest/pull/1379, merged 2025-02-03) the maintainer wrote: "For git user the arcmutate git
  plugin provides a much better experience". A later comment there calls Arcmutate paid and asks for a free choice,
  with no answer. I did not read Arcmutate's own docs, so its price and how it works are not verified. Inferred: the belief
  "PIT can limit to changed code" holds only with that add-on.
- **mutmut: no diff flag.** Its README at 3.10.0 has no `git diff` option. "Between runs, mutmut only re-tests mutants
  in functions whose source changed", from its own saved state
  ([README.rst](https://github.com/boxed/mutmut/blob/3.10.0/README.rst)).
- **Google: not verified.** The paper "State of Mutation Testing at Google" (ICSE-SEIP 2018) could not be reached. A
  web search's summary of it says mutants are made only for changed lines and shown during code review. Treat that as
  hearsay until someone reads the paper.

### Where StrykerJS stands

- **Asked in 2021, answered with our awk step, closed as stale.**
  https://github.com/stryker-mutator/stryker-js/issues/2843 asked for "an option to generate mutation test only for the
  changed lines in a given range of commits". A maintainer replied that line ranges had just been added and "This can
  be combined with some kind of pipeline git diff command probably". The stale bot closed it on 2022-12-11.
- **Not planned, and not refused.** A search of the issues and pull requests for "since", "diff" and "changed files"
  on 2026-12-15 finds no open request for a diff option and no maintainer statement against one.
- **Two open items come close, with no maintainer reply on either.**
  - https://github.com/stryker-mutator/stryker-js/issues/6357 (2026-12-02): mutate code that overlaps the given lines.
  - https://github.com/stryker-mutator/stryker-js/pull/6325 (2026-11-14): "skip the dry run when there are no mutants
    to test". Its issue says that with line ranges "instrumentation often finds no mutants" and the run then costs "1-3
    minutes ... with nothing to test". That is the job `mutants.ts` does for us.
- **Review upstream is slow right now.** Of 25 pull requests the search returned, all opened since 2026-10-23, 19 are
  open. The main branch got three commits from people on 2026-12-04 and none between 2026-10-29 and then
  (https://github.com/stryker-mutator/stryker-js/commits/master). Inferred: do not plan on these landing soon.

### A gap in line ranges that a real diff option would not have

StrykerJS mutates a piece of code only when the whole piece lies inside a range. Installed code,
`dist/src/transformers/babel-transformer.js` in `@stryker-mutator/instrumenter`:
`mutateDescription.some((range) => locationIncluded(range, path.node.loc))`.

So when a pull request changes one line in the middle of a condition that spans three lines, the condition as a whole
gets no mutant, and the run is green. Issue 6357 above reports the same. cargo-mutants takes mutants that "overlap"
the diff. Our awk step passes exact changed lines, so it has this gap today. I did not count how often it bites.

## 4. StrykerJS's ways to go faster that we do not use

Today's settings are in `stryker.config.json` and `.github/workflows/mutation.yaml`: per-test coverage, line ranges,
`--incremental` with a file cached per pull request, `--inPlace`, `testFiles`.

| Option | What it does | What it costs | Worth trying |
|---|---|---|---|
| `ignoreStatic: true` | skips static mutants, which otherwise run every test | those mutants are not checked | yes |
| Incremental file from a full run on main | a pull request reuses main's results and needs no line ranges | a full run on main, many hours; the dry run then covers all tests | no, not at our size |
| The dashboard as the store for that file | nothing in StrykerJS | not on offer | no |
| `--dryRunOnly` | runs the dry run alone | it is a setup check, not a speed-up | no |
| `checkers: ["typescript"]` | drops mutants that do not type-check before any test runs | type-check time; likely broken on TypeScript 7 | no |
| Lower `timeoutMS` (default 5000) | a mutant that hangs is given up on sooner | false timeouts on a busy runner | maybe |
| `mutator.excludedMutations` | fewer mutants | less is checked | owner's call |
| `concurrency` | more runner processes | none to gain: the default already uses every core up to four | no |
| `vitest.pool` | threads or forks | no speed claim | no |

Notes, each read from source at `v10.1.1`:

- **`ignoreStatic`.** "Static mutants are mutants which are only executed during the loading of a file. Testing these
  mutants come with a big performance penalty", because "Stryker would default to running all tests"
  ([configuration.md](https://github.com/stryker-mutator/stryker-js/blob/v10.1.1/docs/configuration.md)). It is one
  line of config and `@sqve/mutation` turns it on by default. It does not shorten the dry run.
- **Incremental from main.** "Using the combination of `--incremental` with a custom `--mutate` pattern, StrykerJS
  will not remove mutants that are not in scope"
  ([incremental.md](https://github.com/stryker-mutator/stryker-js/blob/v10.1.1/docs/incremental.md)). So main could
  write the file and each pull request could run plain `stryker run --incremental`, with no awk and no `mutants.ts`.
  But "The dry run remains required", and with every file in scope it would run nearly all 848 test files on one
  worker, on every pull request. And the first full run is large: the workflow's own comment records 3,726 mutants of
  two files in about 62 minutes. Inferred: this is the standard way and it does not fit a repo this size.
- **The dashboard.** StrykerJS's `dashboard` option is a reporter only. Installed code reads the incremental file from
  disk and nowhere else (`dist/src/fs/project-reader.js` in `@stryker-mutator/core`, `readIncrementalReport`). Keeping
  the last report on the dashboard is a Stryker.NET feature (`baseline.provider`), not a StrykerJS one.
- **`--dryRunOnly`.** "Execute the initial test run only without doing actual mutation testing ... can be used to test
  that StrykerJS can run your test setup."
- **The TypeScript checker.** "This plugin enables type checking on mutants, so you won't have to waste time on mutants
  which result in a type error"
  ([typescript-checker.md](https://github.com/stryker-mutator/stryker-js/blob/v10.1.1/docs/typescript-checker.md)).
  We do not install it. This repo is on TypeScript 7, the workflow's comment says StrykerJS's tsconfig reading already
  fails on it, and "TypeScript 7 migration strategy" is an open upstream issue
  (https://github.com/stryker-mutator/stryker-js/issues/6110). Not tried.

### Speed fixes that exist only as open pull requests upstream

None is in a release. No maintainer had replied on any when read.

| Pull request or issue | What it changes | The author's own numbers |
|---|---|---|
| https://github.com/stryker-mutator/stryker-js/pull/6325 | no dry run when the ranges hold no mutant | "1-3 minutes" saved per empty run |
| https://github.com/stryker-mutator/stryker-js/pull/6312 | `vitest.dryRunMaxWorkers` | with 4 workers the dry run "took less than half as long" |
| https://github.com/stryker-mutator/stryker-js/pull/6354 | `vitest.reuseWorkers`: no new Vitest worker per mutant | about 4,000 mutants: 1 min 54 s down to 1 min 10 s; its issue (6348) reports "~2x faster" |
| https://github.com/stryker-mutator/stryker-js/pull/6334 | compiles each `mutate` entry once, not once per file | 730 entries over 3,000 files: 148.3 s down to 7.4 s |

Pull request 6354 is off by default and leans on Vitest APIs that Vitest marks experimental, by its own description.
Pull request 6312 notes a side effect: with a parallel dry run the measured overhead is 0 ms, so mutants get less time
before a timeout.

The last one touches us. Each changed hunk is one `mutate` entry, and StrykerJS here reads 11,361 files (the try
below). Inferred from the author's numbers: a pull request with 100 hunks spends about a minute on this before any
test runs. I did not measure it.

## 5. One measured dry run

The try, at `0c935cd43`, on a 4-core cloud box with 15 GB of memory:

```sh
nice -n 15 pnpm exec stryker run --dryRunOnly --inPlace \
  --mutate 'kalfa/diagnostics/src/Diagnostic.ts,kalfa/diagnostics/src/Diagnostics.ts,kalfa/diagnostics/src/Hidden.ts'
```

`kalfa/diagnostics` is one of the smallest packages: five source files and seven test files.

- **It did not finish.** The dry run ran for 11 minutes 35 seconds, then one test failed and StrykerJS stopped: "There
  were failed tests in the initial test run." The whole command took 11 min 50 s of wall time and 27 min 17 s of CPU.
  No mutant was tested.
- **So the number is a floor:** more than 11.5 minutes of warm-up before the first of 209 mutants in three small files.
- **Setup was quick.** Reading 11,361 files, finding 848 test files, making the mutants and starting four runner
  processes took 9 seconds. The rest was the dry run, in one runner process.
- **Why a small package is not a small run.** 8 of the 31 packages here depend on `@kalfa/diagnostics` directly, and
  more through those, and the dry run runs every test that reaches a mutated file. The size of the changed package
  does not set the cost. The number of tests that import it does.
- **The test that failed is not in the package I picked.** It is a random-input test in `kalfa/program`
  (`src/cloudflare/Runner.outputs.test.ts`), and it printed a seed to replay. Run alone right after, it passed in 3.5
  seconds. I did not find out whether it is a rare real case or a test that breaks under load.
- **What that shows about the design.** One test that fails once, anywhere in reach of a changed file, turns the whole
  mutation run red after the full wait. Inferred: some of the 105 failed runs the earlier research counted may be
  this. I did not read their logs.
- **A side effect of `--inPlace`.** The run left one file without its executable bit
  (`frozen/fixtures/pipeline-lane/codex.mjs`, the only JavaScript or TypeScript file here that has one). I set it
  back. CI throws its checkout away, so this matters only for a run on a person's machine.
- **A comparison I tried and could not finish.** I ran the same three files through plain Vitest
  (`vitest related ... --run`, no integration or visual tests) to see what the same tests cost on Vitest's own
  workers. This box sets `VITEST_MAX_WORKERS=2`. I stopped the run at my 7-minute limit. It had used 15 min 35 s of
  CPU and printed no result. So I have no number for "the same tests without StrykerJS". The tests that reach this
  package are heavy by themselves, and I cannot say how much of the 11.5 minutes the single worker adds. A wait loop
  of mine also kept one core busy for about two minutes of it.

## Lean

**Keep StrykerJS as the tool of record. Try `@mizchi/mutator --since` beside it on one package. Build nothing.**

- **Why keep StrykerJS.** No tool with a track record does the diff job for TypeScript: 85% sure. The young ones are
  two to four months old with one maintainer each. And the maker's own answer to "only the diff" is the 6-line awk step
  we already have, so that step is the standard setup, not a workaround.
- **Why try the young one.** The owner's doubt is right about the facts: StrykerJS has no diff option, none is coming,
  its dry run cannot be skipped, cached or spread over workers, and its line ranges miss code (section 3).
  `@mizchi/mutator` is built for this one job, puts Vitest 5 first, ships a GitHub Action that finds the base commit
  and keeps a cache, and is honest about where it is slower. The mutation check blocks no merge, so a young tool can
  fail there without hurting anyone.
- **What the try costs.** About one agent hour and 20 workflow lines: a second job that blocks nothing, on one
  package, for a week. It would show whether the tool reads our root Vitest config with its projects, what a first run
  costs at our size, and whether its dry-run cache holds in CI. 65% sure it is worth the hour.
- **What staying costs.** We keep the awk step, and `mutants.ts` unless the earlier research's lean to delete it is
  taken. The dry run stays slow for any file that many tests reach. The line-range gap stays.
- **One change to make now.** `ignoreStatic: true`, one line in `stryker.config.json`. Cost: static mutants are no
  longer checked. 70% sure it helps; I did not measure how many of our mutants are static.
- **What would settle it without us.** StrykerJS merging pull request 6325 (then `mutants.ts` can go) or 6312 (then the
  dry run can use every core). Or `@mizchi/mutator` reaching 1.0 or a second maintainer.
- **`mutant-cafe` is a different question.** It makes other mutants (by return type, for Effect code), so it would sit
  beside a line-level tool, not replace it.

## What this cannot tell us

- **The docs sites were blocked.** `stryker-mutator.io`, `vitest.dev`, `infection.github.io`, `pitest.org`,
  `mutants.rs`, `mutmut.readthedocs.io`, `research.google` and `arxiv.org` did not load. I read each maker's doc files
  from its GitHub repository at the release tag, and Infection's from its site repository's `master` branch, which has
  no tags.
- **The Google paper was not read.** What section 3 says about it comes from a search engine's summary.
- **Arcmutate was not read.** Its pages did not come up in the search and I did not try its site. That the add-on
  limits a run to changed lines, and that it is paid, rest on two comments on PIT's pull request and a search summary.
- **The measured dry run did not finish**, and the plain Vitest run beside it did not either. The one number is a
  floor, on one box, run once.
- **No young tool was run here.** Their speed numbers are their authors' own, on libraries of about 1,000 mutants.
  Whether any of them reads a root Vitest config with about 30 projects, works in a pnpm workspace, or copes with
  848 test files is unknown.
- **GitHub pages came through a summarizing fetch.** Issue states, dates and short quotes are as that tool reported
  them. I checked the 2021 issue twice. A wrong date or a missed comment is possible.
- **"No plan for a diff option" is a search result, not a statement.** I found no request and no refusal. A maintainer
  may hold a view that is written nowhere.
- **The npm search may have missed a tool.** It returned 40 packages for one phrase. A tool that calls itself
  something else would not show. One web result named a Rust tool, `pmat`, with a TypeScript mutation mode. I did not
  read it.
- **Download counts are noisy for young packages.** A few CI setups can make most of 5,000 a week.
- **Whether the mutation check earns its keep** is not asked here. The earlier research could not say if a score ever
  changed a pull request, and neither can this file.
