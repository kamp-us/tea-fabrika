---
summary: An inventory of today's custom tooling (CI scripts, lint plugins, root scripts, skill scripts, kalfa/quality and kalfa/ci), with lines, the standard tool each replaces, what sits on top of it, where it came from and a keep or cut call; the core stacks drawn as a tree and an order to cut them so whole stacks fall
---

# How deep the custom tooling goes, and where its core is

Question (from the commander session, under decision 0100): how far does custom tooling built on custom tooling go
here, and which pieces hold the most on top of them? The goal is a repo where agents use standard tools and short
skills, and people get short plain pages.

Read on 2026-11-29 from `origin/main` at `07e29a8`. Sources: this repo's files (`git ls-files`, `wc -l`, `grep`), file
headers, `.kalfa/decisions/`, and GitHub issues read through the search API. Product code (`packages/`, `programs/`,
`apps/`, `next/` sources) is out of scope.

How to read this file:

- **Lines** count every tracked line, tests and fixtures included. The number in parentheses is the test and fixture
  share.
- **Depth** is how many layers of other custom tooling or skill text sit on top of the piece.
- **Came from** is read from the file's own header or a decision. The clone is shallow and every file shows as added in
  one squash commit (PR 2397), so `git log` could not date any piece. "Unknown" means the header names nothing.
- **Last real catch** is "unknown" unless a GitHub issue shows one. I did not read CI logs.
- The CSV beside this file, `custom-tooling-inventory.csv`, holds the same rows for the board.

## The short answer

1. **138,644 lines of custom tooling**, 73,425 of them tests and fixtures. That is before the skill text that tells
   agents to use it (the lead skill alone is 648 lines).
2. **About 103,000 lines (74%) could go**: a standard tool covers them (actionlint, zizmor, Turborepo, StrykerJS's own
   CLI, Vitest reporters, oxlint's RuleTester, knip, syncpack, git, GitHub's tools), or the job is done (the l11
   measurement, the sev scripts).
3. **The deepest chain is six layers above a standard tool**: StrykerJS, then `@kalfa/quality/stryker`, then the mutation scripts, then the
   mutation box, then the mutation workflow and its gate, then `workflow-lint`'s twin law for that workflow, then four
   skills that tell agents to run it.
4. **`workflow-lint` (9,679 lines) is the glue that makes every CI cut cost double.** It keeps a law for the shape of
   each workflow and gate, so deleting a gate means editing a law too. Cut it first and every later CI cut is one
   change.
5. **What to keep, because no tool holds it:** the Effect code rules (one copy, in `@kalfa/quality/oxlint`), the CSS
   token rules, `skillscheck.sh`, `host.yaml`, the `@kalfa/quality/vitest` test fixtures, and a much shorter
   `.oxlintrc.json`.

## Every piece

Sorted by how many lines could go.

| Piece | Paths | Lines (tests) | Standard tool | What sits on top (depth) | Came from | Last real catch | Call |
|---|---|---|---|---|---|---|---|
| repo-shape lint scripts (exact-versions, workspace-reach, test-kind, law-ids, law-shape, package-deps...) | `oxlint-plugins/ (28 rule families)` | 14,203 (9,043) | syncpack, knip, pnpm dedupe --check, publint, Vitest include globs | pnpm lint (lint:versions, reach, kind, law-ids, node-kinds, manifests, promise-types); tests skill (law ids) (1) | unknown | unknown | replace; law-ids and law-shape delete (0100) |
| full-run gate and report (gate.mjs, scheduled.mjs, fixtures, scheduled.yaml) | `.github/ci/{gate,scheduled}.*; .github/ci/fixtures/; scheduled.yaml` | 10,228 (8,697) | GitHub schedule + concurrency group + Turborepo cache; a stock action for the red-main issue | sev scripts read its issues; lead skill; workflow-lint/scheduled.ts (3) | unknown | issue 2389 (2026-11-28) 'Scheduled CI is red on main'; 20 such issues; not checked if the red was product or tooling | replace with GitHub schedule and concurrency |
| workflow-lint | `.github/ci/workflow-lint*` | 9,679 (5,962) | actionlint + zizmor + the GitHub ruleset | pnpm lint (lint:workflows); holds the shape of every other workflow and gate, so each CI piece has a twin law here (1) | unknown | unknown | replace with actionlint and zizmor |
| mutation skill scripts (survivors, depth, range, sample, heartbeat...) | `.agents/skills/mutation/scripts/` | 7,772 (4,711) | StrykerJS --incremental and mutate globs from git diff | mutation.yaml, survivors.yaml, mutation-heartbeat.yaml; mutation, build, review, tests skills; on top of @kalfa/quality/stryker (4) | ticket 1306 (depth); issue 2353 says survivors stopped being filed | issue 2353 (2026-11-27): real survivors no longer reach the tracker | replace with Stryker's own CLI and report |
| l11 exercise | `.github/ci/l11-*; l11-exercise.yaml` | 7,115 (1,705) | none (a one-off manual measurement) | workflow-lint/l11.ts only (1) | unknown; its own header says it gives no branch proof | unknown | delete: a measurement that is done |
| sev scripts | `.agents/skills/sev/scripts/` | 6,473 (3,398) | GitHub issue label + merge queue | sev and sev-commander skills; lead skill; reads issues opened by the full-run report (1) | decisions 0532, 0542 (sev0 and sev1 levels) | unknown | delete: 0100 names it first; a red main is a GitHub issue plus the merge queue |
| rule test harness (plant.ts, builtin-plants, one-rule, tracked-text) | `oxlint-plugins/{plant,plants,builtin-plants,one-rule,tracked-text,test-helpers}*; match.ts; index.ts` | 5,128 (2,757) | oxlint's RuleTester (oxlint/plugins-dev), already used in kalfa/quality | every oxlint-plugins rule test (46 import plant.ts); builtin-plants tests oxlint's own rules (2) | ticket 438 (lint audit, 2026-11-09) | unknown | replace with RuleTester; keep match.ts and index.ts |
| publish, bot push, pr/ and git/ wrappers | `.agents/skills/lead/scripts/{publish.ts,botpush.mjs,pr/,git/}` | 4,133 (2,160) | git push + GitHub MCP create_pull_request (draft) | stepcommit.sh; lead skill (2) | unknown (history squashed at PR 2397) | unknown | replace with git push and the GitHub tools |
| oxlint runner (lint.ts, advice levels, config readers) | `oxlint-plugins/{lint,advice,reflect-disables,no-bare-disable,config,configs}*` | 4,040 (2,886) | plain oxlint (warn vs error; --deny-warnings) | pnpm lint; AGENTS.md; build skill; ledger, plant harness (2) | ticket 948 (advice) | unknown | replace with plain oxlint |
| mutation box (mutbox, gatequeue, boxnode, Dockerfile) | `.agents/skills/lead/scripts/{mutbox*,gatequeue*,boxnode*}` | 3,980 (2,008) | the mutation.yaml job on a GitHub runner (or plain docker run) | mutation.yaml; mutation run.sh; mutation and lead skills (3) | a laptop that froze (one Docker box at a time) | unknown | replace: run Stryker in CI, not on the laptop |
| custom code rules (Effect, errors, style, words) | `oxlint-plugins/ (the other 95 files)` | 18,622 (10,330) | oxlint built-ins for a few; most hold Effect shapes no tool knows | .oxlintrc.json jsPlugins (1) | unknown | unknown | keep Effect rules; delete the 11 duplicated in kalfa/quality and the word and style rules (no-em-dash, no-stage-word, edge-comment...) |
| CI plant runner and catalog | `.github/ci/plant*; plant.yaml; plants.yaml` | 3,106 (1,501) | StrykerJS (does a test fail on a mutant) | lead skill; tests skill; on top of @kalfa/quality/stryker (2) | ticket 1133 | unknown | replace with a Stryker run on the law's files |
| branch proof selection (proof, receipt, program, selection-gone) | `.github/ci/{proof,receipt,program,selection-gone,list,step-env}.*` | 3,030 (1,988) | turbo run --affected | scheduled.yaml; lead skill (2) | T1076, monorepo M8 (decision 0099) | unknown | replace with turbo --affected, as M8 did for the merge line |
| scripts/typecheck (one typecheck at a time per machine) | `scripts/typecheck*` | 2,755 (1,629) | turbo run typecheck with TURBO_CONCURRENCY | pnpm typecheck; 8 skill and agent docs (1) | decisions 0410, 0012, 0113; ticket 766; laptop freezes | unknown | replace with turbo |
| CI reporters (progress, slow-test, fast-times) | `.github/ci/{progress*,slow-test-reporter*,fast-times*}` | 2,745 (1,829) | Vitest reporters (github-actions, json, slowTestThreshold) + turbo --summarize | check.yaml; scheduled.yaml; one skill (1) | monorepo M1 | unknown | replace with Vitest and turbo built-ins |
| @kalfa/quality/stryker (plant and survivor runner) | `kalfa/quality/src/stryker/` | 2,620 (1,590) | StrykerJS CLI + its JSON report | plants.ts, survivors.ts, mutbox; .oxlintrc.json names it (1) | unknown | unknown | replace with StrykerJS as it ships |
| loosening.sh (exam content compare) | `.agents/skills/lead/scripts/loosening*` | 1,611 (1,163) | CODEOWNERS on test paths + required review | lead, build, mutation, review, tests skills (1) | unknown | unknown | replace |
| oxlint-plugins/README.md | `oxlint-plugins/README.md` | 1,504 (0) | each rule's meta.docs | agents reading lint rules (0) | unknown | n/a | cut to a short page |
| plancheck.sh | `.agents/skills/plan/scripts/` | 1,421 (1,117) | none (a plan is prose) | plan skill; reads exam-paths.json (1) | ticket 835 | unknown | delete (0100) |
| step-commit (stepcommit.sh, exam.py, exam-paths.json) | `.agents/skills/step-commit/scripts/; exam-paths.json` | 1,362 (990) | git commit + git push | step-commit skill; tests, build, mutation, lead skills; AGENTS.md; calls publish.ts (3) | decision 0177 | unknown | replace with git commit and git push; exam paths go to CODEOWNERS |
| lead ci/ and flow/ (Runs, preflight, host) | `.agents/skills/lead/scripts/{ci,flow}/` | 1,356 (661) | gh run watch / GitHub checks | lead skill (1) | unknown | unknown | replace |
| lint ledgers | `oxlint-plugins/ledger*; agents-ledger.json; next-ledger.json; compiler-ledger.json` | 929 (232) | fix the finding, or a per-folder level in the oxlint config | lint.ts; check.yaml git diff steps; next exam ratchet; build skill (3) | rules that joined with old findings in the tree | unknown | delete |
| mutation CI gates (mutation-gate, mutation-runs) | `.github/ci/mutation-*; mutation*.yaml; survivors.yaml` | 1,242 (545) | GitHub schedule + concurrency | mutation.yaml, mutation-heartbeat.yaml; heartbeat.ts (2) | unknown | unknown | replace the gates; keep one plain mutation workflow |
| stylelint wrapper and CSS token rules | `oxlint-plugins/{stylelint*,css/}; stylelint.config.ts` | 1,431 (747) | stylelint CLI | pnpm lint (lint:stylelint) (1) | unknown | unknown | replace the wrapper; keep the token rules |
| BEING DELETED: root vitest config, projects, hostrun, 8 repo-wide.ts | `vitest.config.ts; vitest.projects.ts; vitest.hostrun.ts(+test); */repo-wide.ts` | 724 (52) | Vitest projects + turbo per package | every package's test run; AGENTS.md checks block (2) | monorepo plan | n/a | being deleted by the other lane |
| @kalfa/ci docs-only classifier | `kalfa/ci/` | 623 (299) | workflow paths-ignore + turbo inputs | kalfa/cli; .github/ci; lead tools (1) | unknown | unknown | replace |
| apt.sh | `.github/ci/apt.*` | 510 (313) | apt-get or a stock apt-cache action | scheduled.yaml (1) | unknown | unknown | replace |
| scripts/ tests (caps, host-files, testhome, effect-*, root-reach) | `scripts/ (rest)` | 2,283 (2,193) | none for caps; Vitest for the rest | root vitest run (1) | laptop caps | unknown | review; vitest-projects.test.ts goes with the test-setup delete |
| check.yaml glue (required.mjs, config.mjs) | `.github/ci/{required,config}.*; check.yaml` | 518 (93) | GitHub ruleset requiring each job; plain workflow env | GitHub ruleset requires ci-required (1) | monorepo M8 | unknown | replace the two scripts; keep check.yaml |
| worktree.ts | `.agents/skills/lead/scripts/worktree.ts` | 259 (136) | git worktree add + pnpm install | lead skill (1) | unknown | unknown | replace with git worktree add |
| .github/ci package files | `.github/ci/{package.json,tsconfig.json,turbo.json,vitest.config.ts}` | 100 (0) | none | everything in .github/ci (0) | decision 0098 | n/a | delete when .github/ci is empty |
| lead scripts package files | `.agents/skills/lead/scripts/{package.json,tsconfig.json,turbo.json,vitest.config.ts}` | 81 (0) | none | the lead scripts (0) | decision 0098 | n/a | delete when the folder is empty |
| code-graph rule files and ledger | `layer-rules.json; boundary-rules.json; node-kinds.json; unreachable-ledger.json; patches/@demlik__code-graph*` | 1,336 (0) | knip (dead code); external tool for layers | pnpm lint (layers, boundaries, dead); check.yaml diff; build skill (1) | unknown | unknown | dead code to knip; keep layers only if they caught something |
| host.yaml | `.github/workflows/host.yaml` | 214 (0) | none (it is a workflow) | none (0) | the 2026-11-13 launchd cleanup incident | unknown | keep: runs one real test on a macOS runner |
| .oxlintrc.json (147 override blocks) | `.oxlintrc.json` | 9,298 (0) | oxlint config (standard file, custom size) | lint.ts, config.ts, plant harness, builtin-plants (0) | decision 0042 | n/a | keep, shrink: per-package configs (issue 2544), drop folder warn lists |
| @kalfa/quality/oxlint (second copy of 11 Effect rules + config builders) | `kalfa/quality/src/oxlint/` | 3,299 (1,063) | none | oxlint-plugins configs and anti-slop; kalfa/ledger (1) | unknown | unknown | keep as the one copy (diverged: no-promises differs in 71 lines) |
| @kalfa/quality/vitest (test home, seeds, stubs) | `kalfa/quality/src/vitest/` | 1,897 (1,351) | Vitest test.extend fixtures | root vitest config, scripts/testhome, 3 next programs (2) | unknown | unknown | keep (small, fixtures a person can read) |
| @kalfa/quality cli, README, glossary | `kalfa/quality/ (rest)` | 689 (39) | none | none outside (0) | unknown | n/a | delete with qstryker |
| skillscheck.sh | `.agents/skills/lead/scripts/skillscheck*` | 284 (237) | none | pnpm lint (lint:skills); AGENTS.md (1) | unknown | unknown | keep: no tool checks that a skill names a script that exists |
| hitl-loop.template.sh | `.agents/skills/diagnosing-bugs/scripts/` | 44 (0) | none | diagnosing-bugs skill (0) | upstream skill | n/a | keep: upstream template |

## The core

These six stacks hold most of the weight. Each line is a piece; the indented lines sit on top of it.

```text
StrykerJS (standard)
  @kalfa/quality/stryker                      2,620
    .github/ci plant runner and catalog       3,106
    mutation skill scripts (survivors, depth) 7,772
      mutation box (mutbox, gatequeue)        3,980
        mutation.yaml + mutation-gate.mjs     1,242
          workflow-lint/mutation.ts           (inside workflow-lint)
            mutation, build, review, tests skills

oxlint (standard)
  .oxlintrc.json, 147 override blocks         9,298
    oxlint-plugins/lint.ts + advice levels    4,040
      lint ledgers + check.yaml diff steps      929
        next/ exam ratchet                    (out of scope)
    plant.ts rule harness + builtin-plants    5,128
      46 rule tests, two copies of 11 Effect rules
        build skill's lint section, AGENTS.md

scheduled.yaml (standard GitHub schedule)
  gate.mjs + scheduled.mjs + fixtures        10,228
    "Scheduled CI is red on main" issues      (20 so far)
      sev scripts: Level reads the label      6,473
        freeze loop
          sev, sev-commander and lead skills

git + GitHub (standard)
  git/ and pr/ wrappers, botpush, publish     4,133
    stepcommit.sh + exam.py + exam-paths      1,362
      loosening.sh, plancheck.sh              3,032
        step-commit skill, called by tests, build, mutation, lead skills

workflow-lint                                 9,679
  sits on top of every workflow and gate above, one twin law each

scripts/typecheck (one typecheck per machine) 2,755
  pnpm typecheck, named in 8 skill and agent docs
```

## The order to cut

Each step removes a whole stack, so nothing left behind points at a deleted piece. Lines are what each step removes.

1. **`workflow-lint`, to actionlint and zizmor** (9,679). It goes first because it holds a law for each piece below; with
   it gone, each later cut touches only its own files.
2. **The red-main stack, to a GitHub schedule with a concurrency group** (about 16,700): the sev scripts, `gate.mjs`,
   `scheduled.mjs` and its fixtures. Decision 0100 already names the sev scripts first.
3. **The Stryker stack, to Stryker's own CLI in `mutation.yaml`** (about 18,300): `@kalfa/quality/stryker`, the plant
   runner, the mutation scripts, the mutation box and the two mutation gates. Also delete the finished l11 measurement
   (7,115).
4. **The lint stack, to plain oxlint and its RuleTester** (about 13,500): `lint.ts` and its advice level, the ledgers
   and their CI diff steps, the plant harness and `builtin-plants`, and the duplicate Effect rules and the word and style
   rules. Then shrink `.oxlintrc.json` with the per-package configs (issue 2544).
5. **The commit stack, to git and the GitHub tools** (about 10,100): `stepcommit.sh`, `exam.py`, `publish.ts` and its
   wrappers, `botpush.mjs`, `worktree.ts`, the lead's `ci/` and `flow/` run watchers (to `gh run watch`), `loosening.sh` (to CODEOWNERS on test paths) and `plancheck.sh`. The
   step-commit skill shrinks to "commit, push, open a draft pull request".
6. **The rest, piece by piece** (about 27,100): the repo-shape lint scripts to knip, syncpack and pnpm; `scripts/typecheck`
   to `turbo run typecheck`; the proof selection to `turbo --affected`; the CI reporters to Vitest and turbo built-ins;
   `@kalfa/ci` to workflow path filters; `apt.sh`; the two `.github/ci` glue scripts; the lint README cut to a
   short page; the stylelint wrapper.

The test-setup files (`vitest.config.ts`, `vitest.projects.ts`, `vitest.hostrun.ts`, eight `repo-wide.ts`) are being
deleted by another lane now. They are listed in the table and counted in the totals, but not in a step.

Each step needs the matching skill text cut in the same pull request, as 0100 asks: the tool that now holds the line
is named there.

## What this cannot tell us

- **Which pieces ever caught a real bug.** History here is squashed and shallow, and I did not read CI logs. The only
  evidence found: 20 "Scheduled CI is red on main" issues (the latest is issue 2389, 2026-11-28), not checked for whether
  the red was product or tooling; and issue 2353, which says real mutation survivors stopped reaching the tracker. A
  per-piece answer needs the full history (`git fetch --unshallow`) and a read of red CI runs.
- **The 95 custom code rules were not read one by one.** The keep call for them rests on their names: Effect shapes no
  tool knows. Some may be oxlint built-ins already. A rule-by-rule pass would settle it.
- **The RuleTester call rests on one import.** `kalfa/quality/src/oxlint/Tester.test-support.ts` already imports
  `RuleTester` from `oxlint/plugins-dev`, so the tool exists here; I did not check it covers every case `plant.ts` runs.
- **The layer rules in `layer-rules.json`** (834 lines) may hold a real line that knip cannot. I kept them for now.
- **The dependent counts are grep counts** of file names, so a few are high (a short name such as `program.ts` matches
  other files). The tree uses only links I read in headers and imports.
