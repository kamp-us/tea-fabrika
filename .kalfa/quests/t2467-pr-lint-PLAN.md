# Plan: a pull request's lint skips the three whole-repo passes; the merge queue and main still run them (ticket 2467)

Ticket: https://github.com/kamp-us/tea-fabrika/issues/2467. Scope is the triage comment of 2026-11-30, not the original
body: on `pull_request` the lint step takes at most about 20 s, and `lint:dead`, `lint:layers` and `lint:boundaries`
run on `merge_group` and on push to main only. The owner's decision in the ticket body stands: whole-repo lint passes
run only in the merge queue. Version: today's tooling (`.github/`, the root `package.json`), plus two skill lines.
Base: main at `eee8df7`. Lands after https://github.com/kamp-us/tea-fabrika/pull/2781. `.github/ci/fast-times.ts` is
another lane's and is not touched.

**The answer in one block (sketch).** No new job. The turbo job's one `lint` step becomes two steps gated by the event,
and the root gets one new script that names the pull request's passes:

```yaml
- name: lint
  if: github.event_name == 'pull_request'
  run: pnpm run lint-pr # every lint:* pass but the three code-graph ones: about 5 s
- name: whole-repo lint
  if: github.event_name != 'pull_request'
  run: pnpm lint # unchanged: every pass, lint:dead last, about 100 s
- name: dead exports ledger committed
  if: github.event_name != 'pull_request'
  run: git diff --exit-code -- unreachable-ledger.json
- name: lists only shrink # unchanged, every event
```

```jsonc
"lint": "pnpm run --no-bail \"/^lint:(?!dead$)/\"; s=$?; pnpm run lint:dead && exit $s",  // unchanged
"lint-pr": "pnpm run --no-bail \"/^lint:(?!(dead|layers|boundaries)$)/\"",                 // new
```

## What is true today

- `check.yaml`'s `turbo` job runs `pnpm lint` as one step on every event (`.github/workflows/check.yaml`, lines 131
  to 136), then `dead exports ledger committed` (`git diff --exit-code -- unreachable-ledger.json`, line 138), then
  `lists only shrink` (`ratchet.ts`, lines 141 to 144).
- `pnpm lint` (root `package.json`, line 11) runs every `lint:*` script but `lint:dead` at once with `--no-bail`, then
  `lint:dead` alone (alone since https://github.com/kamp-us/tea-fabrika/pull/2757, for memory), and fails if either
  half failed. 12 passes: `records`, `runbooks`, `oxlint`, `format`, `layers`, `boundaries`, `browser`, `dead`,
  `compiler`, `twin`, `tokens`, `stylelint`.
- `lint:dead`, `lint:layers` and `lint:boundaries` are the three `code-graph .` passes: each builds the whole repo's
  import graph (`scanned 2432 files` in the logs). `lint:dead` also prunes `unreachable-ledger.json` in place, which is
  what the ledger step diffs (the comment at line 133).
- `ratchet.ts` reads each list file "at the base and at the committed `HEAD`, never the working tree"
  (`next/apps/fabrika/src/exam/ratchet.ts`, lines 4 to 6). It does not read `lint:dead`'s output and does not need it.
- The original ticket's per-package oxlint (https://github.com/kamp-us/tea-fabrika/issues/2425) was closed as not
  planned. It is not needed: whole-repo `oxlint` takes 1.0 s (below).

### Measured: 44 successful check.yaml runs of 2026-11-30, 08:43 to 09:21 UTC

All runs after #2757 (the current `lint` script): 28 `pull_request`, 9 `merge_group`, 7 `push`. Read with
`gh api repos/kamp-us/tea-fabrika/actions/workflows/check.yaml/runs?status=success`, then
`.../actions/runs/<id>/jobs` and `.../actions/jobs/<turbo job id>/logs`. Each pass's seconds are from its
`. lint:<name>$` line to its `. lint:<name>: Done` line; `lint:dead` from its `$ GOMEMLIMIT=...` line to its
`unreachable ledger:` line. One more run (46385674264) was on a branch from before #2757 and is left out of the rest
figure.

| What                                                              |          p50 |          p95 |          max |
| ----------------------------------------------------------------- | -----------: | -----------: | -----------: |
| `lint` step, whole                                                |        101 s |        127 s |        139 s |
| `lint:dead`                                                       |         89 s |        112 s |        123 s |
| `lint:layers`                                                     |       10.0 s |       12.8 s |       16.2 s |
| `lint:boundaries`                                                 |       10.1 s |       12.6 s |       17.8 s |
| the other 9 passes, each                                          | 0.6 to 1.9 s | 0.8 to 2.7 s | 2.8 to 5.2 s |
| the parallel half (step start to `lint:dead` start)               |       11.8 s |       14.7 s |       15.6 s |
| **the other 9 passes, wall (step start to their last `Done`)**    |    **4.7 s** |    **6.3 s** |    **7.0 s** |
| turbo job pickup (created to started)                             |          2 s |         28 s |         37 s |
| turbo job setup before its `turbo` step (checkout, pnpm, install) |         28 s |         32 s |         34 s |

Per pass p50: `oxlint` 1.0, `format` 1.7, `records` 1.9, `runbooks` 1.9, `twin` 1.4, `compiler` 1.3, `browser` 1.1,
`stylelint` 0.9, `tokens` 0.6 s. Run ids are in the 44 listed by that query with `created_at > 2026-11-30T08:43:00Z`.

So the pull request's lint, without the three code-graph passes, is about 5 s at the median and 7 s at worst: well
under 20 s, as a step. Even with `layers` and `boundaries` kept, it would be about 12 to 15 s; they move anyway,
because the owner's decision covers every whole-repo pass.

## How others do it

- **Light checks on the pull request, the full set in the queue.** rust-lang/rust splits its CI jobs into `pr`
  ("Jobs that run on each push to a pull request") and `auto` ("Main CI jobs that have to be green to merge a commit
  into the default branch"), run by its merge queue bot
  (https://github.com/rust-lang/rust/blob/main/src/ci/github-actions/jobs.yml). This is the "not rocket science rule"
  that bors and GitHub's merge queue both serve: main stays green because the queue tests the merged result, so the
  pull request run only needs fast feedback. This plan is that split, at step level.
- **The event gate is GitHub's own.** A step's `if` reads `github.event_name`; `check.yaml` already uses it
  (`cancel-in-progress`, the freeze step). GitHub's merge queue takes required checks only from a `merge_group` run,
  which `check.yaml` already listens to (its comment at lines 19 to 21). I could not open docs.github.com from this
  session (the host is not on the session's network list), so that rule is cited from `check.yaml`'s own comment, not
  re-read.
- **pnpm's own script selection.** `pnpm run "/<regex>/"` runs every script whose name matches, at once; the current
  `lint` script already uses it, and the logs show it starting four passes together. No new script file is needed.
- **Turbo, considered and not used.** Turbo could run each pass as a root task (`//#lint:dead`) and cache it. The three
  code-graph passes read every file, so their cache key changes on every commit and never hits; the other nine take 5 s
  in total. A turbo task per pass adds config and buys nothing. Turbo stays as it is.

## Calls, each decided here

- **A step in the turbo job, not a job of its own (85%).** A separate job pays the pickup (2 s median, 28 s p95) and
  the same 28 s of checkout, pnpm and install before it lints for 5 s, and holds one more runner per run. As a step it
  costs 5 s inside a job that is already set up. A new job would also have to join `ci-required`'s `needs` (law CJ1 of
  #2781), and a job that skips on pull requests would fail `required.mjs`, which fails on `skipped` on purpose. A
  step needs neither.
- **The queue and main run `pnpm lint` itself, unchanged (90%).** Not a second, narrower "repo" script. So what the
  queue runs is exactly what an agent runs locally, and the only new selection is the pull request's. If `lint-pr` is
  ever wrong, the queue still runs every pass: a mistake there costs speed or a late failure, never a broken main.
- **A new pass runs on pull requests by default (90%).** `lint-pr` excludes the three by name and takes every other
  `lint:*`. A new fast pass needs no edit to reach pull requests; a new slow whole-repo pass is slow on pull requests
  until someone adds it to the exclusion. That fails toward checking more, not less.
- **The script is named `lint-pr` (70%, trivial).** It cannot start with `lint:`: `lint`'s own regex would select
  it and run every pass twice. `lint-pr` says where it runs. `lint-fast` is the other choice; either is fine.
- **The ledger step moves with `lint:dead`: `merge_group` and push only (90%).** Without `lint:dead` nothing prunes
  the file, so on a pull request the diff always passes and proves nothing. Cost: a pull request that removes the last
  use of a ledgered export, and does not commit the pruned ledger, now fails in the queue instead of on the pull
  request. An agent that runs `pnpm lint` before it reports (the build skill's checks) prunes and commits it.
- **`ratchet.ts` stays on every event (85%).** The ticket body put it queue-only as "whole-repo", but it is not: it
  diffs four list files between the base and the committed head in about 1 s, and reads no lint output. On a pull
  request it is exactly the right check (did this pull request add a row?), and the earliest place to see it.
- **Order unchanged.** The lint steps stay after `turbo` and `check`, as today. Moving lint first would stop the tests
  on a format error; not this ticket's call.
- **No step time limit for the pull request lint.** `check.yaml` writes no number (each comes from `config.mjs`), and
  a limit would need a new `CI_CONFIG` key. The job's limit still covers it. Left out.

## One value traced through

1. A pull request changes one file in `kalfa/git/src/`. `check.yaml` runs on `pull_request`; `config`, then `turbo`.
2. `turbo` installs, runs the affected tests and typecheck, then `check`.
3. Step `lint`: its `if` is true. `pnpm run lint-pr` selects 10 scripts (`lint:records` ... `lint:stylelint`, not
   `dead`, `layers`, `boundaries`), runs four at a time, all pass in about 5 s.
4. Steps `whole-repo lint` and `dead exports ledger committed`: their `if` is false; GitHub shows them skipped. A skipped
   step does not fail the job.
5. `lists only shrink` runs as today against the pull request's base.
6. `ci-required` passes on `config`, `turbo`, `workflows` success. The pull request is queued.
7. The `merge_group` run: step `lint` is skipped; `whole-repo lint` runs `pnpm lint`, all 12 passes, `lint:dead`
   last, about 100 s; the ledger step diffs the pruned file; the ratchet runs against the group's base.
8. Say the change left an export unused. Step 7's `lint:dead` fails, `turbo` fails, `ci-required` fails, and GitHub
   takes the pull request out of the queue. Its lane fixes it (drop the export, or run `pnpm lint` and commit the
   ledger) and queues again.

## Laws

Checked today: actionlint 1.7.12 and zizmor 1.33.1 (the `workflows` job) check that the edited `check.yaml` is valid.
No tool checks which lint passes run on which event, or that the queue still runs every pass. That is what can go
quietly wrong: drop the whole-repo step, or narrow `lint`'s regex, and the queue stops running `lint:dead` with
nothing red.

**Lint, type or test?** These are checks on a workflow file and on `package.json` scripts; no lint tool reads either
with custom rules. #2781's `jobs.repo.test.ts` and `fast-times.repo.test.ts` (FT4) are the precedent for a repo test
that parses `check.yaml` with `yaml`. Test (75%).

One new file, `.github/ci/lint.repo.test.ts`, not #2781's `jobs.repo.test.ts`: that file is about the job graph and is
not on main yet, and a separate file cannot conflict with it. It runs in the root `check` task (the `repo` project,
`**/*.repo.test.{ts,tsx}` in the root `vitest.config.ts`), on every CI run. It parses `.github/workflows/check.yaml`
with `yaml` (a dependency of `.github/ci` already) and reads the root `package.json` with `readFileSync`.

A step's `if` is compared after trimming a surrounding `${{ ... }}` and spaces, so either spelling passes.

| Law | Kind                | What holds                                                                                                                                                                                                                                                                                                                                                                                                                                | Plant that turns it red                                                                                                                                                                                                                                                                                                                                                    |
| --- | ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| LS1 | repo test           | In job `turbo`, exactly one step runs `pnpm run lint-pr`, and its `if` is `github.event_name == 'pull_request'`; exactly one step runs `pnpm lint`, and its `if` is `github.event_name != 'pull_request'`; no other step's `run` names `lint`.                                                                                                                                                                                            | Delete the `whole-repo lint` step (the queue loses `lint:dead`); or drop its `if` (pull requests run 100 s again); or change the pull request step to `pnpm lint`.                                                                                                                                                                                                         |
| LS2 | repo test           | The step whose `run` is `git diff --exit-code -- unreachable-ledger.json` comes after the `pnpm lint` step and has the same `if`.                                                                                                                                                                                                                                                                                                         | Move the ledger step above `whole-repo lint` (it then diffs an unpruned file and always passes); or drop its `if`.                                                                                                                                                                                                                                                         |
| LS3 | repo test           | The step that runs `ratchet.ts` has no `if` that reads `github.event_name`.                                                                                                                                                                                                                                                                                                                                                               | Add `if: github.event_name != 'pull_request'` to `lists only shrink`.                                                                                                                                                                                                                                                                                                      |
| LS4 | repo test, property | For every script name drawn from (a) to (d), with each pattern taken from between `"/` and `/"` in the script's text and read as `new RegExp(...)`, as pnpm reads `run "/<regex>/"`: `lint-pr` selects it exactly when it is a `lint:` name other than the three; `lint` selects it, or runs it by name (`pnpm run lint:dead`), exactly when it is a `lint:` name. Also, over the real `package.json`, the two selections are those sets. | `lint-pr`'s pattern back to `^lint:(?!dead$)` (layers and boundaries on pull requests: (b) is red); drop the group's `$`, `^lint:(?!dead\|layers\|boundaries)` (`lint:deadline` skipped: (c) is red); `lint`'s pattern narrowed to `^lint:(?!dead$\|layers$)` (the queue loses `lint:layers`: (b) is red); drop the `^` from `lint-pr` (`xlint:foo` selected: (d) is red). |

LS1 to LS3 use no generated inputs: each input is one real file, and each plant is an edit to it. LS4 does, because
the regexes must hold for passes added later, not just today's 12 names.

**The one thing LS4 assumes**, that pnpm 12.16.1 matches a script name with `new RegExp(<text between the
slashes>)`: pnpm 12 ships as a native binary, so its source could not be read here. The proof on a stand-in is cheap
and runs on the laptop: once built, run `pnpm run lint-pr` and see exactly the nine passes start and none of the three
(the step log on the pull request's own run shows the same). Write the result in the laws commit body.

## Generators

- (a) Any `lint:<name>` with `<name>` drawn from `[a-z][a-z-]{0,15}` and not one of `dead`, `layers`, `boundaries`.
  Must be in both selections. Reaches LS4's "every other pass runs on a pull request" check.
- (b) Exactly `lint:dead`, `lint:layers`, `lint:boundaries`. Never in `lint-pr`'s; always in `lint`'s (by its regex or,
  for `lint:dead`, by name).
- (c) One of the three with a suffix drawn from `[a-z0-9-]{1,8}`, such as `lint:deadline`, `lint:layers2`. Passes (a)'s
  prefix check and reaches the `$` anchor: must be in both selections.
- (d) Names that are not passes: drawn from `[a-z:-]{1,20}` filtered to not start with `lint:`, plus `xlint:foo`,
  `lint`, `lint-pr`. In neither selection; reaches the `^` anchor and the self-selection case (`lint-pr` must not
  select itself).

## Skill lines

Written by the `writing-for-agents` skill. Each one plain sentence; the text below is the meaning, the builder may
tighten it.

- **`AGENTS.md`, "Checks", under the code block:** "On a pull request, CI's lint skips the three passes that read the
  whole repo (`lint:dead`, `lint:layers`, `lint:boundaries`); the merge queue and main run them. So a green pull
  request does not prove `pnpm lint`: run it yourself before you call the work done."
- **`.agents/skills/laws-and-build/SKILL.md`, "Checks and commits":** "Run `pnpm lint` before you report: a green pull
  request lint skips the whole-repo passes, and an unused export or a stale dead-exports ledger then fails only in the
  merge queue."
- **`check.yaml`'s comments:** the header's "(lint runs once, at the root)" becomes "(lint runs at the root: on a pull
  request every pass but the three whole-repo ones, in the queue and on main all of them)"; the comment above the lint
  steps says the same and cites the ticket.

`AGENTS.md`'s "`pnpm lint  # changes nothing`" is left alone here; see Findings.

## Files

| File                                     | Change                                                                                                                                                                                     | Product lines expected          |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------- |
| `package.json`                           | Add `lint-pr`. `lint` unchanged.                                                                                                                                                           | +1                              |
| `.github/workflows/check.yaml`           | The `lint` step becomes `lint` (pull request, `pnpm run lint-pr`) and `whole-repo lint` (other events, `pnpm lint`); the ledger step gets the same `if`; header and step comments updated. | about +8 -4                     |
| `.github/ci/lint.repo.test.ts`           | New: LS1 to LS4.                                                                                                                                                                           | 0 (test, about 80 to 110 lines) |
| `AGENTS.md`                              | One sentence under "Checks".                                                                                                                                                               | 0 (prose, 2 lines)              |
| `.agents/skills/laws-and-build/SKILL.md` | One sentence in "Checks and commits".                                                                                                                                                      | 0 (prose, 2 lines)              |

Not touched: `required.mjs` (no new job), `config.mjs` (no new number), `fast-times.ts` and its test (they read the
`turbo` run steps, not the lint step), `.oxlintrc.json`.

### Where it meets the other open pull requests

- **https://github.com/kamp-us/tea-fabrika/pull/2781** (lands first). It deletes the `freeze` job, moves its step into
  `config`, changes `ci-required`'s `needs` to `[config, turbo, workflows]`, adds `jobs.repo.test.ts` (CJ1: `ci-required`
  needs every other job), and may add `restore node_modules` / `save node_modules` steps around the turbo job's install.
  This plan edits none of those lines: only the turbo job's lint steps (today lines 131 to 138) and the header comment
  (line 5). No text conflict is expected; rebase on main after it merges. CJ1 still holds, because no job is added.
  If #2781's cache steps land, LS1 to LS3 are unaffected (they find steps by `run`, not by position, except LS2's
  "after", which compares the two lint-related steps only).
- **https://github.com/kamp-us/tea-fabrika/pull/2779** (oxlint `max-lines`). It changes only `.oxlintrc.json`.
  `lint:oxlint` stays a pull request pass, so its new rule runs on pull requests as it would today. No clash.

## Checks

`pnpm format`; `pnpm lint`; `nice -n 15 pnpm exec vitest run .github/ci/lint.repo.test.ts`; `pnpm run lint-pr` once
(the stand-in proof above); `nice -n 15 pnpm exec turbo run test typecheck --affected` at the end. actionlint and
zizmor run in this pull request's own `workflows` job.

## Measure (this pull request's own runs)

Done-when is a time, so it is read on CI, not tested:

1. On this pull request's last green run, read the `lint` step's seconds (`gh api .../actions/runs/<id>/jobs`). Done
   when it is at most 20 s. Expect about 5 s.
2. On the first `merge_group` run, check that `whole-repo lint` ran all 12 passes and the ledger step ran (the step
   log), and that `lint` was skipped.
3. Put both run URLs and the seconds in the pull request body.

## Size

1. **The laws** (lands with 2): `lint.repo.test.ts`, LS1 to LS4, each seen red on today's `check.yaml` and
   `package.json` (LS1 and LS4 red because `lint-pr` does not exist yet), each plant run once. About 1 agent hour.
2. **The build** (lands whole with 1): `lint-pr`, the two steps, the ledger `if`, comments, the two skill lines, the
   stand-in run of `pnpm run lint-pr`. About half an agent hour, plus one CI round to read the times.

## Words

No new domain words. "Whole-repo pass" is used as the ticket uses it: a lint pass that reads every file's imports
(the three `code-graph .` passes). _Avoid_: "slow lint", "repo lint" (they say how it feels, not what it reads).

## What this plan cannot tell us

- How often a pull request will now be ejected from the queue by `lint:dead`, `lint:layers` or `lint:boundaries`.
  Today every such failure shows on the pull request; nothing counts them. If it is often, the ledger step or
  `lint:dead` may need to come back to pull requests, at about 90 s each.
- Whether pnpm 12.16.1 reads the regex exactly as JavaScript does. The stand-in run answers it once.
- The time numbers are one morning of runs (44). The rest figure (5 s) has little room to move; `lint:dead`'s does.

## Findings

- **`AGENTS.md` says `pnpm lint` "changes nothing", but it writes a file.** `check.yaml`'s comment (line 133) says
  "`pnpm lint` prunes its entries whose finding is gone", and the next step exists to catch that write in
  `unreachable-ledger.json`. Not run here to confirm; the two texts disagree either way.
- **`required.mjs`'s header is stale** (also found by #2781's plan): it says check.yaml "has two jobs, config and
  turbo"; it has four before `ci-required` today.
- **The ticket body's file list is out of date.** `oxlint-plugins/parallel.ts`, `oxlint-plugins/lint.ts` and
  `.github/ci/workflow-lint.ts` no longer exist on main, and `lint:promise-types` and `lint:kind` are gone (#2639).
- **The ticket's risk line cites `land.ts`**, which decision 0095 removed; a queue ejection is now the lane's to fix
  like any red check.

## Open questions

None for the owner: the owner's decision and the triage comment decide everything here. For the lead:

- lint as a step, not own job? Lean step, 85%.
- ratchet on every event, not queue only? Lean every event, 85%.
