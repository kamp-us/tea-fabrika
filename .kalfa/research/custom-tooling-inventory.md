---
summary: An inventory of today's custom tooling (CI scripts, lint plugins, root scripts, skill scripts, kalfa/quality and kalfa/ci), with lines, the standard tool each replaces, what sits on top of it, where it came from and a keep or cut call; the core stacks drawn as a tree and an order to cut them so whole stacks fall; refreshed 2026-12-06 at b468154a5 with what moved since, the rows to add and the checks that had no row
---

# How deep the custom tooling goes, and where its core is

## Refreshed on 2026-12-06 at `b468154a5`

A week after the first read (`07e29a8`, 2026-11-29), 398 commits later. Same method: every tracked file under each row's
paths, counted with `wc -l` on the tree, tests and fixtures split out the same way. Recounting the old tree with my
file patterns reproduces the original numbers, except 8 to 11 lines in four skill script folders (probably Markdown the
original left out) and 57 lines in the oxlint runner row. The clone now has full history, so "Came from" in the CSV is
the earliest commit that added a file of the row, and each deleted row names the pull request that deleted it. Ticket:
https://github.com/kamp-us/tea-fabrika/issues/3449.

What moved:

1. **The 40 original rows held 138,644 lines (73,425 in tests). The same pieces hold 25,708 (16,729 in tests) today.**
   That is 112,936 lines fewer, 81% less.
2. **20 rows are deleted** (94,749 of the original lines). 18 are changed: 15 shrank, 3 grew (the CI config glue,
   `@kalfa/quality/vitest`, the code-graph rule files). 2 are untouched (`apt.sh`, `hitl-loop.template.sh`).
3. **Most of it landed on 2026-11-29**, the same day as the first read: pull requests 2614, 2623, 2625, 2632, 2639,
   2652 and 2654. In the original's "order to cut": steps 1 (`workflow-lint`), 3 (the Stryker stack), 4 (the lint
   stack) and 5 (the commit stack) are done. Step 2 is half done: the sev scripts are gone, but `gate.mjs`, `scheduled.mjs` and
   their fixtures (9,825 lines) stay. Step 6 is partly done (the typecheck lock, the repo-shape lint scripts, the proof
   selection and two reporters are gone).
4. **`pnpm lint` has 12 passes, down from 21.** Gone: skills, workflows, law-ids, versions, reach, kind, promise-types,
   node-kinds, manifests. `oxlint-plugins/` is gone whole (192 files, 45,157 lines). `.oxlintrc.json` is 609 lines, down
   from 9,298, and loads no custom plugin.
5. **19 rows are added** (listed below): 10 pieces that did not exist at `07e29a8` (4,410 lines) and 9 that existed but
   had no row (6,758 lines). With them, today's tooling is **36,876 lines, 23,354 in tests**. Not counted: the kalfa
   product packages (the whole `kalfa/` folder grew from 146,612 to 416,342 lines).
6. **Some of it grew back.** `check.yaml` went from 174 to 238 lines, the CI config glue from 518 to 1,198, and six new
   repo tests (1,240 lines) hold laws for how CI and the packages are wired (job graph, lint passes per event, test
   depth, the integration split, release notes), the habit that made `workflow-lint`. The red-main issue count went from 20
   to 27 (newest 3441, 2026-12-06, open).
7. **Decided on the map (2026-12-06):** `lint:browser` and `lint:twin` are deletes. `lint:tokens` is out of scope.
   `lint:boundaries` moves back onto code-graph.

## Refresh: every original row, then and now

Lines are `total (tests and fixtures)`. "Was" is the original read at `07e29a8`; "Now" is `b468154a5`. The rows keep the
original order.

| Piece | Was | Now | Status | What happened |
|---|---|---|---|---|
| sev scripts | 6,473 (3,398) | 0 (0) | deleted | Deleted 2026-11-29 in PR 2625: a FREEZE repository variable and one step in check.yaml replace the scripts. The sev and sev-commander skills stay. |
| step-commit (stepcommit.sh, exam.py, exam-paths.json) | 1,362 (990) | 0 (0) | deleted | Deleted in PR 2623 (plain git commits), with exam-paths.json and the rest in PR 2614 and PR 2654. |
| publish, bot push, pr/ and git/ wrappers | 4,133 (2,160) | 0 (0) | deleted | Deleted in PR 2623, PR 2625 and PR 2654. |
| worktree.ts | 259 (136) | 0 (0) | deleted | Deleted in PR 2654. |
| mutation box (mutbox, gatequeue, boxnode, Dockerfile) | 3,980 (2,008) | 0 (0) | deleted | Deleted in PR 2632 (mutation testing as one plain Stryker job) and PR 2654. |
| mutation skill scripts (survivors, depth, range, sample, heartbeat...) | 7,772 (4,711) | 0 (0) | deleted | Deleted in PR 2632. The `.claude/skills/mutation` link now points at a folder that is gone. |
| @kalfa/quality/stryker (plant and survivor runner) | 2,620 (1,590) | 0 (0) | deleted | Deleted in PR 2632. `stryker.config.json` (13 lines) is the only Stryker setup left. |
| CI plant runner and catalog | 3,106 (1,501) | 0 (0) | deleted | Deleted in PR 2632. |
| l11 exercise | 7,115 (1,705) | 0 (0) | deleted | Deleted in PR 2652, as the original called for. |
| full-run gate and report (gate.mjs, scheduled.mjs, fixtures, scheduled.yaml) | 10,228 (8,697) | 9,825 (8,616) | changed | Still here. `scheduled.yaml` 495 to 217 lines, `scheduled.mjs` 726 to 682, `gate.mjs` unchanged; the gate test is now a repo test. The GitHub schedule plus concurrency swap has not happened. 27 "Scheduled CI is red on main" issues now (20 before), newest 3441 on 2026-12-06. |
| branch proof selection (proof, receipt, program, selection-gone) | 3,030 (1,988) | 631 (471) | changed | 3,030 to 631. `proof`, `receipt`, `list` and `selection-gone` are deleted (PR 2614, PR 3302). `program.ts` and `step-env.ts` stay. |
| CI reporters (progress, slow-test, fast-times) | 2,745 (1,829) | 1,345 (956) | changed | 2,745 to 1,345. The progress reporter is deleted (PR 2732) and the slow-test reporter too (PR 2783). `fast-times.ts` grew from 242 to 389 lines and its test is now a repo test of 956 lines. |
| check.yaml glue (required.mjs, config.mjs) | 518 (93) | 1,198 (746) | changed | 518 to 1,198, up. The config job grew: `config.json`, `config-value.mjs`, a 509-line `config.test.ts` and a 144-line integration test. `check.yaml` grew from 174 to 238 lines (freeze step, release job, actionlint and zizmor job, lists-only-shrink step). |
| mutation CI gates (mutation-gate, mutation-runs) | 1,242 (545) | 87 (0) | changed | 1,242 to 87. The gate and run scripts and the heartbeat and survivors workflows are deleted (PR 2632). `mutation.yaml` is one plain job, 225 to 87 lines. |
| apt.sh | 510 (313) | 510 (313) | unchanged | Same files, same lines. |
| host.yaml | 214 (0) | 187 (0) | changed | 214 to 187 lines. Same job and same suites. |
| workflow-lint | 9,679 (5,962) | 0 (0) | deleted | Deleted in PR 2625. actionlint and zizmor run as one job in `check.yaml` (PR 2627). See the `cirepo` row: repo tests now hold shape laws for the workflows again. |
| .github/ci package files | 100 (0) | 93 (0) | changed | 100 to 93 lines. |
| oxlint runner (lint.ts, advice levels, config readers) | 4,040 (2,886) | 0 (0) | deleted | Deleted in PR 2639 (lint is plain oxlint). |
| lint ledgers | 929 (232) | 35 (0) | changed | 929 to 35. The agents and next ledgers and the ledger code are deleted (PR 2639). Left: `compiler-ledger.json` (1), `unreachable-ledger.json` (22) and a new `boundary-ledger.json` (12). |
| .oxlintrc.json (147 override blocks) | 9,298 (0) | 609 (0) | changed | 9,298 to 609. Plain oxlint with its recommended rules (PR 2639). No custom plugin is loaded. `pnpm lint` still passes `--disable-nested-config`; two packages already carry their own config (see `pkglint`). |
| repo-shape lint scripts (exact-versions, workspace-reach, test-kind, law-ids, law-shape, package-deps...) | 14,203 (9,043) | 0 (0) | deleted | Deleted in PR 2639 with all of `oxlint-plugins/` (192 files, 45,157 lines). `pnpm lint` no longer has the versions, reach, kind, law-ids, node-kinds, manifests or promise-types passes. I did not check whether another check covers them. |
| rule test harness (plant.ts, builtin-plants, one-rule, tracked-text) | 5,128 (2,757) | 0 (0) | deleted | Deleted in PR 2639. |
| oxlint-plugins/README.md | 1,504 (0) | 0 (0) | deleted | Deleted in PR 2639. |
| custom code rules (Effect, errors, style, words) | 18,622 (10,330) | 0 (0) | deleted | Deleted in PR 2639. The word and style rules went too; the 11 Effect rules live on only in `@kalfa/quality/oxlint`. |
| @kalfa/quality/oxlint (second copy of 11 Effect rules + config builders) | 3,299 (1,063) | 2,144 (1,063) | changed | 3,299 to 2,144. The nine config builders are deleted (PR 2684). The 11 Effect rules stay. No oxlint config loads this plugin today (no config names it in `jsPlugins`). |
| @kalfa/quality/vitest (test home, seeds, stubs) | 1,897 (1,351) | 2,930 (2,138) | changed | 1,897 to 2,930, up 1,033. Added: `GlobalSetup`, `RunFolder`, a larger `Home`, a larger `Base`, and fixtures. It is now the base of the root Vitest config. |
| @kalfa/quality cli, README, glossary | 689 (39) | 400 (0) | changed | 689 to 400. The CLI and the Stryker pieces are deleted (PR 2632). The boundaries runner is counted in its own row, `boundaries`. |
| stylelint wrapper and CSS token rules | 1,431 (747) | 676 (126) | changed | 1,431 to 676. The stylelint wrapper is deleted (PR 2639); `pnpm lint:stylelint` calls the stylelint CLI. The six token rules moved to `packages/fabrika-design/src/stylelint/` (PR 2639). |
| code-graph rule files and ledger | 1,336 (0) | 1,786 (0) | changed | 1,336 to 1,786, up. `layer-rules.json` 834 to 997, `boundary-rules.json` 130 to 144, `node-kinds.json` 24 to 45, the code-graph patch 348 to 600. (`unreachable-ledger.json` is counted in the ledger row, as the original numbers did.) |
| @kalfa/ci docs-only classifier | 623 (299) | 410 (280) | changed | The docs-only classifier is 410 lines in 3 files, same job. The package around it grew from 623 to 20,647 lines: a CI service and a GitHub build host. That is product code, not a check, and is not counted here. |
| scripts/typecheck (one typecheck at a time per machine) | 2,755 (1,629) | 1,211 (604) | changed | 2,755 to 1,211. The lock is deleted (PR 2715). `scripts/typecheck.ts` and its pieces stay; CI runs `turbo run typecheck` instead. |
| scripts/ tests (caps, host-files, testhome, effect-*, root-reach) | 2,283 (2,193) | 1,546 (1,416) | changed | 2,283 to 1,546. Deleted: `caps`, `host-files`, `typecheck-lock` and `vitest-projects` tests. New: four `code-graph-tsgo-*` files (746 lines) that test how code-graph and tsgo exit. |
| BEING DELETED: root vitest config, projects, hostrun, 8 repo-wide.ts | 724 (52) | 41 (0) | changed | 724 to 41, as planned (PR 2614). The root `vitest.config.ts` is 41 lines; `vitest.projects.ts`, `vitest.hostrun.ts` and all eight `repo-wide.ts` are gone. `*.repo.test.ts` files and one `repo` project replaced them. |
| loosening.sh (exam content compare) | 1,611 (1,163) | 0 (0) | deleted | Deleted in PR 2654. |
| lead ci/ and flow/ (Runs, preflight, host) | 1,356 (661) | 0 (0) | deleted | Deleted in PR 2614 and PR 2654. |
| plancheck.sh | 1,421 (1,117) | 0 (0) | deleted | Deleted in PR 2654. |
| skillscheck.sh | 284 (237) | 0 (0) | deleted | Deleted in PR 2654. `pnpm lint` has no `lint:skills` pass now. |
| lead scripts package files | 81 (0) | 0 (0) | deleted | Deleted in PR 2654. |
| hitl-loop.template.sh | 44 (0) | 44 (0) | unchanged | Same file. |

## Refresh: rows to add

Checks and tooling that run today and had no row. "Not there" means the piece did not exist at `07e29a8`; otherwise the
original left it out. The CSV carries these rows too.

| Piece | Was | Now | Status | Note |
|---|---|---|---|---|
| mutants.ts (changed lines to mutate) | not there | 647 (461) | new | Added 2026-11-30 (PR 2761). Picks the changed lines Stryker should mutate; `mutation.yaml` runs it. Also an inline awk step in `mutation.yaml`. |
| .github/ci repo tests (job graph, lint events, depth, integration split, changesets, release) | not there | 1,240 (1,240) | new | Six repo tests that read `check.yaml`, `scheduled.yaml` and `package.json` and check their shape: job graph, which lint passes run on which event, test depth, the integration split, release notes. The same habit as `workflow-lint`, in plain tests. Run by `pnpm check`. |
| lead-quiet.yaml (hourly alarm when the cloud lead log goes quiet) | not there | 78 (0) | new | Added 2026-11-29 (PR 2647). An hourly workflow with an inline `gh` and `jq` script that opens an issue when the cloud lead log goes quiet. |
| publish.yaml and .changeset (release notes, publish, test release) | not there | 157 (0) | new | Added 2026-12-04 (PR 3297). Changesets release note check, publish on merge, and a pkg.pr.new test release. Standard tools; the job is in `check.yaml`. |
| text-rules.yaml and .gitleaks.toml (gitleaks) | not there | 58 (0) | new | gitleaks with one config file (PR 2639 added the workflow). Standard tool. |
| actionlint and zizmor config | not there | 9 (0) | new | The config for actionlint and zizmor (PR 2627). Standard tools; they replace `workflow-lint`. |
| stryker.config.json | not there | 13 (0) | new | The one Stryker config left (PR 2632). |
| kalfa/records (lint:records, lint:runbooks) | 1,987 (1,099) | 1,560 (720) | listed | Behind `lint:records` and `lint:runbooks`. The original left it out. 1,987 to 1,560 lines. It reads Markdown through micromark, a standard parser. |
| @kalfa/quality/boundaries (lint:boundaries) | not there | 648 (436) | new | Added 2026-12-02. `lint:boundaries` now runs this custom runner, not `code-graph --boundaries`. The map says it moves back onto code-graph. |
| lint:compiler (exam/compiler.ts) | 56 (0) | 126 (66) | listed | `pnpm lint:compiler`. The check itself lives in `next/` (`libfabrika/compiler`, not counted). |
| lint:twin (exam/twin.ts) | 1,084 (364) | 1,084 (364) | listed | `pnpm lint:twin`. The map decided: delete. Starting the local stage proves the same thing. |
| lists-only-shrink ratchet (exam/ratchet.ts) | 904 (551) | 904 (551) | listed | The "lists only shrink" step in `check.yaml`. Its own header lists `unreachable-ledger.json` and the `.agents/tsconfig.json` excludes, and says the next and agents ledgers were deleted with ticket 2619. |
| exam rows.ts and its repo test | 314 (203) | 314 (203) | listed | `rows.ts` and `rows.repo.test.ts`, run by `pnpm check`. |
| alchemy-lifecycle repo test | 264 (264) | 264 (264) | listed | A repo test of 264 lines, run by `pnpm check`. |
| lint:browser (browser-check.ts) | 135 (0) | 135 (0) | listed | `pnpm lint:browser`. The map decided: delete. It guards frozen code that gets no features. |
| lint:tokens (fabrika-design build) | 2,284 (1,355) | 2,313 (1,384) | listed | `pnpm lint:tokens`. Out of scope for the map: decision 0115 puts token tooling in `@kalfa/design`. |
| kalfa/effect-peers (low-end Effect tests) | not there | 1,415 (936) | new | Added 2026-12-04 (PR 3236). A peers catalog that tests the low end of Effect; `LowEnd.repo.test.ts` (191 lines) checks the pin, the peer ranges and the low-end catalog agree. Run by `pnpm check`. |
| per-package oxlint configs and lint scripts (kalfa/ledger, kalfa/telemetry) | not there | 145 (0) | new | Two packages carry their own `.oxlintrc.json` and a `lint` script. Neither `pnpm lint` nor CI runs those scripts: turbo has no `lint` task and the root `pnpm run` is not recursive. |
| turbo.json (//#check and //#lint:dead tasks) | 25 (0) | 58 (0) | listed | `//#check` and `//#lint:dead` live here. 25 to 58 lines. Standard tool config. |

## Refresh: every check that runs today

Read from `package.json`, `turbo.json`, `vitest.config.ts` and `.github/workflows/`. Nothing was run.

The Row column uses the `id` column of the CSV.

| Check | Run by | Row |
|---|---|---|
| `kalfa records check` (`lint:records`) and `kalfa records check runbook` (`lint:runbooks`) | `pnpm lint`, `lint-pr`, `lint-queue`, `lint-prose`; CI lint | `records` (added) |
| plain oxlint, `--deny-warnings --disable-nested-config` (`lint:oxlint`) | `pnpm lint`, `lint-pr`, `lint-queue` | `oxlintrc` |
| oxfmt `--check` (`lint:format`) | same | none: standard tool, `.oxfmtrc.json` is 49 lines |
| stylelint CLI (`lint:stylelint`) | same | `css` |
| `code-graph --layers` (`lint:layers`) | `pnpm lint`, `lint-queue`; not on pull requests | `codegraph` |
| custom runner `kalfa/quality/src/boundaries/bin.ts` (`lint:boundaries`) | same | `boundaries` (added) |
| `code-graph --unreachable` (`lint:dead`) | `pnpm lint` last; scheduled.yaml `dead-exports` job with a ledger diff | `codegraph`, `ledger` |
| `lint:compiler` | `pnpm lint`, `lint-pr`, `lint-queue` | `compiler` (added) |
| `lint:twin` | same | `twin` (added, delete) |
| `lint:browser` | same | `browser` (added, delete) |
| `lint:tokens` | same | `tokens` (added, out of scope) |
| `pnpm check`: the Vitest `repo` project, turbo `//#check` | laptop; check.yaml `turbo` job; scheduled.yaml `test` shard | the 12 `*.repo.test.ts` files: `fullrun`, `reporters`, `cirepo`, `mutants`, `effectpeers`, `examrows`, `alchemyrepo` |
| `turbo run test --affected` and `typecheck --affected`, per package | check.yaml `turbo` job | product tests; `qvitest` is their base |
| lists-only-shrink ratchet (`exam/ratchet.ts`) | check.yaml step | `ratchet` (added) |
| the sev freeze step (the `FREEZE` variable), about 20 lines of inline shell | check.yaml `config` job | no row of its own; it replaced the sev scripts |
| CI config (`config.mjs`, `config-value.mjs`, `config.json`) and `ci-required` (`required.mjs`) | check.yaml, scheduled.yaml | `checkglue` |
| fast-times table | check.yaml | `reporters` |
| actionlint and zizmor | check.yaml `workflows` job | `wfconfig` (added) |
| Changesets release note check and pkg.pr.new test release | check.yaml `release` job | `releasewf` (added) |
| gate, test shards (with `apt.sh`) and red-main report | scheduled.yaml | `fullrun`, `apt` |
| Stryker on the changed lines | mutation.yaml | `mutci`, `mutants`, `stryker` |
| gitleaks | text-rules.yaml | `textrules` (added) |
| cloud lead log alarm | lead-quiet.yaml, hourly | `leadquiet` (added) |
| publish on merge | publish.yaml | `releasewf` (added) |
| one real launchd test on macOS | host.yaml | `host` |
| per-package `lint` scripts in `kalfa/ledger` and `kalfa/telemetry` | nothing: turbo has no `lint` task and `pnpm run` at the root is not recursive | `pkglint` (added) |
| the `@kalfa/quality/oxlint` plugin | nothing: no oxlint config names it in `jsPlugins` | `qoxlint` |

One loose end: `.claude/skills/sev` and `.claude/skills/mutation` are links to folders that no longer exist.

## Refresh: what this cannot tell us

- **Which pieces ever caught a real bug.** Still unknown for every row. That needs CI run logs, which I did not
  read. The one signal found: 27 "Scheduled CI is red on main" issues, newest 3441, not checked for whether the red was product
  or tooling.
- **"Came from" is the earliest commit that added any file of the row.** Its subject names a pull request that may be
  about something wider. Rows that already named a decision or ticket keep that text in the CSV.
- **Nothing was run.** I did not run `pnpm lint` or `pnpm check`. The check list is read from files, so a check wired
  in some way I did not read (a hook, a skill step) is missing.
- **The deleted repo-shape passes** (versions, reach, kind, law-ids, node-kinds, manifests, promise-types) are gone from
  `pnpm lint`. I did not check whether a standard tool or a repo test now covers each one.
- **Not counted:** the kalfa product packages, `next/` product code (beyond the `exam/` checks), `kalfa/markdown` and
  `kalfa/cli`, which `kalfa records` and the `kalfa` command lean on.
- **The original's own caveats** (rule-by-rule reading, the RuleTester call, the layer rules) are moot or unchanged: the
  95 custom rules and the plant harness are deleted, and the layer rules are still kept.

## The original read, 2026-11-29 at `07e29a8`

Everything below is the first read, kept as written. Where it disagrees with the sections above, the sections above win.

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
