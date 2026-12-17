# Plan: the turbo job stops waiting on two chained jobs, and a node_modules cache is measured (ticket 2469)

Ticket: https://github.com/kamp-us/tea-fabrika/issues/2469. Scope is the triage comment of 2026-11-30, not the original
body: the `changes`, `select` and leg jobs are gone (https://github.com/kamp-us/tea-fabrika/pull/2572), and turbo needs
full history, so items 1 and 3 of the body do not apply. Version: today's tooling, `.github/` only. Base: main at
`eee8df7`. `.github/ci/fast-times.ts` is another lane's and is not touched.

**Doubt at the top (75%).** The brief's example keeps `freeze` as its own job and runs it beside `config` (turbo needs
both). This plan instead moves the freeze check into `config` as its first step and deletes the `freeze` job. Both meet
the Done-when. The step is better on the numbers below: with two jobs side by side, turbo waits for the slower of two
runner pickups; with one job it waits for one. It also drops a runner per run. What it costs: a frozen pull request's
check list shows `config` failing (with the same "The repo is frozen" error) instead of `freeze`, and `config` gets
`pull-requests: read`. The lead can pick the brief's way with no owner question: then law CJ2 reads "every job turbo
needs has no needs of its own" and nothing else in this plan changes.

**Second doubt (60% it gets dropped).** The node_modules cache will most likely not pay. The install is a 10 s median,
and a restore has to unpack about 50,000 files (1.8 GB on disk, measured on an agent box). The measurement decides.

## What is true today

- `check.yaml` runs `freeze`, then `config` (`needs: [freeze]`), then `turbo` (`needs: [config]`). `workflows` runs
  alone. `ci-required` needs all four (`.github/workflows/check.yaml`, lines 39, 66 to 67, 92 to 93, 192).
- `turbo` must wait on `config`: its `timeout-minutes` comes from `config`'s outputs, and a step cannot set its own
  job's timeout (the comment at line 60). So `config -> turbo` is the shortest chain there can be. Only `freeze` can move.
- `freeze` has one step, `frozen?`, which only runs while the `FREEZE` variable is `true`. It needs no checkout. Its job
  has `pull-requests: read` for `gh pr view` on merge queue runs.
- `required.mjs` requires `config` and `turbo` by name and fails unless every job in `needs` ended `success`. A skipped
  job fails it. Nothing there names `freeze`.
- `.github/actions/pnpm/action.yml` caches nothing on purpose. A pnpm store cache was measured and did not pay, and
  `setup-node`'s `cache: pnpm` saved a store from every ref: 10.6 GB on 2026-11-14, 7.5 GB of it on refs other than main.
- `host.yaml` already uses `actions/cache/restore@55cc834... # v6.1.0`, and `mutation.yaml` uses `actions/cache` at the
  same pin. This plan reuses that pin.

### Measured, 14 successful check.yaml runs of 2026-11-30 (read with `gh api .../actions/runs/<id>/jobs`)

Run ids: 46389362855, 46389295482, 46389115550, 46389067753, 46389035081, 46388811358, 46388666700, 46388473510,
46388325410, 46388239676, 46388051795, 46388014731, 46387971597, 46387973686.

| What                                  | Median                                            | Range      |
| ------------------------------------- | ------------------------------------------------- | ---------- |
| first job created to turbo started    | 49.5 s                                            | 13 to 77 s |
| `freeze` pickup (created to started)  | 2 s on a quiet runner pool, 26 to 48 s under load | 2 to 48 s  |
| `config` pickup                       | 7 s                                               | 1 to 16 s  |
| `config` run                          | 5 s                                               | 5 to 11 s  |
| `./.github/actions/pnpm` step         | 9 s                                               | 8 to 15 s  |
| `pnpm install --frozen-lockfile` step | 10 s                                              | 8 to 13 s  |

So the second hop of the chain (`config`'s pickup plus run, after `freeze` ends) costs about 12 s at the median and up
to 21 s. That is what this ticket can save. The first pickup (up to 48 s) is runner queueing and stays.

## How others do it

- **Job graphs.** GitHub runs every job with no `needs` at once, and a job whose `needs` failed is skipped unless its
  `if` says otherwise (https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-syntax#jobsjob_idneeds).
  A gate that must hold back a costly job either sits in a job the costly one needs, or is the costly job's own first
  step. Here the costly job already needs `config`, so the gate goes in `config` and costs no extra hop.
- **Caching node_modules.** The `actions/cache` docs advise against it for npm: "It is not recommended to cache
  `node_modules`, as it can break across Node versions and won't work with `npm ci`"
  (https://github.com/actions/cache/blob/main/examples.md#node---npm). pnpm's own CI guide caches the store, not
  node_modules (https://pnpm.io/continuous-integration#github-actions); we measured that store cache and it lost. So a
  node_modules cache is off the known path, which is why the ticket says measure first and keep it only if it wins.
- **Save on main only.** `actions/cache` ships `restore` and `save` as separate actions for exactly this
  (https://github.com/actions/cache/blob/main/caching-strategies.md). A cache saved on the default branch is readable
  from every pull request and merge queue branch; a cache saved on a pull request is readable only by that pull request
  (https://docs.github.com/en/actions/reference/workflows-and-actions/dependency-caching#restrictions-for-accessing-a-cache).
  Entries not read for 7 days are removed, and over 10 GB the least recently read go first (same page, "Usage limits
  and eviction policy").

## The shape

### Part A: freeze becomes `config`'s first step (sketch of the new jobs; comments shortened)

```yaml
# The sev freeze, then the turbo job's numbers. While FREEZE is `true`, the first step fails in seconds for every
# pull request and merge queue group that is not a sev fix, so turbo never starts and the run cannot merge. ...
config:
  runs-on: ubuntu-latest
  # Job permissions replace the workflow's, so contents: read is listed again for the checkout.
  permissions:
    contents: read
    pull-requests: read
  outputs:
    # ... the seven outputs, unchanged
  steps:
    - name: frozen?
      if: ${{ vars.FREEZE == 'true' && github.event_name != 'push' && !contains(github.event.pull_request.labels.*.name, 'sev-fix') }}
      env:
        GH_TOKEN: ${{ github.token }}
        HEAD_REF: ${{ github.event.merge_group.head_ref }}
      run: |-
        # the same script as today's freeze job, unchanged
    - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
      with:
        sparse-checkout: .github/ci
        persist-credentials: false
    - id: resolve
      name: resolve CI_CONFIG
      env:
        CI_CONFIG: ${{ vars.CI_CONFIG }}
      run: node .github/ci/config.mjs

turbo:
  needs: [config] # unchanged

ci-required:
  needs: [config, turbo, workflows]
```

The `freeze` job is deleted. `frozen?` runs before the checkout, so a frozen run fails in about the same seconds as
today. `GH_TOKEN` stays on that one step, so `config.mjs` never sees a token. The comment above `config` keeps the
freeze text from today's freeze comment (labels, merge queue branch name, push never frozen), and the comment above
`ci-required` is checked for any job name it lists.

### Part B: the node_modules cache, in the turbo job only (sketch)

Only the turbo job, because it is the one Linux job that installs on every run. `.github/actions/pnpm` stays as it is:
it is shared with macOS jobs that save nothing.

```yaml
- uses: actions/checkout@... # unchanged
# node_modules, restored from main's copy for this exact lockfile. Saved only on a push to main (the step after
# the install), so no pull request stores its own copy. <the measured numbers go here, see "Measure">
- id: node-modules
  name: restore node_modules
  uses: actions/cache/restore@55cc8345863c7cc4c66a329aec7e433d2d1c52a9 # v6.1.0
  with:
    path: &node-modules |
      node_modules
      apps/*/node_modules
      packages/*/node_modules
      kalfa/*/node_modules
      programs/*/node_modules
      .github/ci/node_modules
      .agents/node_modules
      .agents/skills/*/scripts/node_modules
      scripts/node_modules
      next/*/*/node_modules
      fabrikalfa/node_modules
    key: node-modules-${{ runner.os }}-${{ runner.arch }}-${{ hashFiles('pnpm-lock.yaml', 'pnpm-workspace.yaml', 'package.json', '.github/actions/pnpm/action.yml') }}
- uses: ./.github/actions/pnpm
- run: pnpm install --frozen-lockfile
- name: save node_modules
  if: ${{ github.event_name == 'push' && steps.node-modules.outputs.cache-hit != 'true' }}
  uses: actions/cache/save@55cc8345863c7cc4c66a329aec7e433d2d1c52a9 # v6.1.0
  with:
    path: *node-modules
    key: ${{ steps.node-modules.outputs.cache-primary-key }}
```

Calls, each decided here:

- **Install always runs, even on a hit (90%).** `pnpm install --frozen-lockfile` is the check that the restored tree
  matches the lockfile, it re-runs the root `prepare` script, and it repairs a workspace folder the path list missed.
  Its time on a hit is part of what is measured.
- **Exact key, no `restore-keys` (80%).** A pull request that changes the lockfile installs from nothing, as today. A
  partial restore of an older tree with an empty store is an untested path for pnpm 12.16.1, and nothing here measures
  it.
- **The key hashes the lockfile, the workspace file (`allowBuilds`, patches, overrides), the root `package.json`
  (`packageManager`: the pnpm version) and the pnpm action (the Node version) (85%).** No number is written twice.
- **The path list mirrors `pnpm-workspace.yaml`'s globs, plus the root (75%).** A `**/node_modules` glob would walk
  into `node_modules/.pnpm` and pack nested folders twice. Drift is caught by law CJ4 and repaired by the install.
- **One path list through a YAML anchor (70%).** GitHub accepts anchors in workflows, and the restore and save `path`
  must match exactly or the save goes under a different cache version and is never restored. If actionlint 1.7.12 or
  zizmor 1.33.1 rejects the anchor, use a job-level `env` value with the list and `path: ${{ env.NODE_MODULES }}` in
  both steps. Law CJ3 checks the two paths are equal either way.
- **Save right after the install (85%).** Before any test, so Vitest's cache under `node_modules/.vite` and anything a
  test writes is never packed. It costs time only on pushes to main, which gate no merge.

## One value traced through

1. A pull request is pushed, `FREEZE` unset. `config` is created with `workflows` at once. Its `frozen?` step is
   skipped by its `if`; the checkout and `resolve CI_CONFIG` run (about 5 s). `config` ends `success`.
2. `turbo` is created as `config` ends, one pickup sooner than today. It restores `node-modules-Linux-X64-<hash>` from
   main if main saved it, installs (fast if the tree matches), runs its steps, and saves nothing (not a push).
3. `ci-required` reads `needs` = `{config: success, turbo: success, workflows: success}` and passes.
4. The same push while frozen: `frozen?` runs, prints the error and exits 1. `config` is `failure`, `turbo` is
   `skipped`, `ci-required` prints `config: failure, fail` and `turbo: skipped, fail`, and fails. No turbo runner was held.
5. The same, labeled `sev-fix`: `frozen?` is skipped by its `if`, and the run goes on as in step 1. A merge queue group
   for a `sev-fix` pull request runs `frozen?`, finds the label with `gh pr view`, exits 0, and goes on.
6. A push to main that changes the lockfile: the restore misses, the install runs from the registry, and `save
   node_modules` stores the tree under the new key. The next pull request on that lockfile restores it.

## Measure (on this pull request's own runs)

Part A needs no keep or drop rule, only a reading. Part B is kept only if it wins.

1. **Part A reading.** For each of this pull request's runs, read "first job created to turbo started" and `config`'s
   pickup and run, as in the table above. Report them next to the 14-run baseline. Expect the median to drop by about
   `freeze`'s run plus one job hand-off and `config`'s pickup, roughly 10 s; under load the first pickup still dominates.
2. **Part B, seed the cache.** A pull request cannot read a cache it does not save, and main has none yet. So the
   measure commit saves on every event: the save step's `if` is only `steps.node-modules.outputs.cache-hit != 'true'`,
   marked in a comment as temporary for ticket 2469. This stores one entry scoped to this pull request's ref; it is
   never read by anyone else, and GitHub removes it after 7 days unread. (The cloud proxy blocks the cache API, so an
   agent cannot delete it sooner; a person can with `gh cache delete <key>`.)
3. **Part B, hit runs.** Push at least 3 more commits (the law file, comment edits, or `git commit --allow-empty`),
   waiting for each run's install step to finish before the next push, since a newer push cancels the older run.
4. **Read, per hit run:** the `restore node_modules` step's seconds, the install step's seconds, and from the restore
   log the cache size. From the seeding run, the `save node_modules` step's seconds.
5. **Keep rule.** Keep the cache only if all hold:
   - the median over the hit runs of (restore + install) is at most 7 s, which is the baseline install median of 10 s
     less 3 s. Step times are whole seconds and the install alone moved 8 to 13 s in the baseline, so a smaller win
     cannot be told from noise;
   - every hit run's install log says the lockfile was up to date and links no packages from the network (else pnpm
     threw the tree away and the hit saved nothing);
   - the cache is at most 1 GB. Main changed `pnpm-lock.yaml` in 44 commits from 2026-11-23 to 2026-11-30
     (`gh api 'repos/kamp-us/tea-fabrika/commits?path=pnpm-lock.yaml&since=2026-11-23T00:00:00Z'`), so main will save
     a new entry most days. Old entries are never read again, so GitHub evicts them first once the repo passes 10 GB;
     at 1 GB each that leaves room for the other caches.
6. **Then the final commit.** Kept: the save step's `if` goes back to `github.event_name == 'push' && ...`, the numbers
   and run ids go in the comment above the restore step, and law CJ4 is added. Dropped: both cache steps go, and the
   numbers and run ids go into `.github/actions/pnpm/action.yml`'s comment beside the store's, so nobody tries again.
   Either way the pull request body says which, with the run URLs.

## Laws

Checked today: the `workflows` job runs actionlint 1.7.12 (with shellcheck) and zizmor 1.33.1 over every workflow;
they catch a `needs` that names no job, a cycle, a bad expression, a broad permission, an injectable `run`. No tool
checks that `ci-required` needs every job, or the shape of the chain: actionlint has no custom rules. The one repo
test that reads `check.yaml` is `.github/ci/fast-times.repo.test.ts` (FT4 and the `--files` globs), and this change
leaves the steps it reads alone. `required.test.ts` tests the judge, not the file.

So a new law is warranted, and only for what no tool holds: a job left out of `ci-required`'s `needs` never gates a
merge and nothing turns red. A new repo test, `.github/ci/jobs.repo.test.ts`, in the style of FT4: it parses
`check.yaml` with `yaml` (already a dependency of `.github/ci`) and checks sets with plain `expect`, no helper to get
wrong. It runs in the root `check` task (the `repo` project's `**/*.repo.test.ts`), which CI runs on every run.

"Lint, type or test?": the design reference says a check on code's shape is a lint rule. These are checks on a
workflow file no lint tool reads with custom rules, and FT4 is the precedent for a repo test. Test (75%).

No generated inputs: the input is one real file, and every plant is an edit to that file. There is no class of inputs
to draw from.

| Law                | Kind                                 | What holds                                                                                                                                                                                                    | Plant that turns it red                                                                                                                                      |
| ------------------ | ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| CJ1                | repo test                            | `ci-required`'s `needs`, as a set, equals every other job name in `check.yaml`, and `ci-required` has `if: always()`.                                                                                         | Drop `workflows` from `ci-required`'s `needs`; or add a job and leave it out; or remove `if: always()`.                                                      |
| CJ2                | repo test                            | `turbo` needs exactly `[config]`; `config` has no `needs`; `config`'s first step's `if` reads `vars.FREEZE`. So turbo waits on one job, and that job holds the freeze.                                        | Put back a `freeze` job and `config: needs: [freeze]`; or delete the `frozen?` step (a frozen run would start turbo); or move it after the checkout.         |
| CJ3                | repo test, only if the cache is kept | In `check.yaml` no step uses plain `actions/cache` (which saves on every ref); every `actions/cache/save` step's `if` contains `github.event_name == 'push'`; each save's `path` equals its restore's `path`. | Swap the two steps for one `actions/cache` step; or drop the push condition (the measure commit's temporary `if` is this plant); or edit one path list only. |
| CJ4                | repo test, only if the cache is kept | Each `packages:` glob in `pnpm-workspace.yaml`, with `/node_modules` added, is a line of the restore's `path`, and so is `node_modules`.                                                                      | Remove `kalfa/*/node_modules` from the path; or add a workspace glob without its path line.                                                                  |
| actionlint, zizmor | existing                             | The edited file is valid, and the new job permissions are as narrow as zizmor wants.                                                                                                                          | `pull-requests: write` on `config`, or `${{ ... }}` inlined into a `run`.                                                                                    |

CJ2 checks for the step by its `if` reading `vars.FREEZE`, not by its name, so renaming the step does not break it.

## Files

| File                              | Change                                                                                                                                                                                                                  | Product lines expected                             |
| --------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------- |
| `.github/workflows/check.yaml`    | Delete `freeze`; `frozen?` becomes `config`'s first step with `contents: read` and `pull-requests: read`; `ci-required` needs `[config, turbo, workflows]`; comments moved. If kept: restore and save steps in `turbo`. | about -15 +12 for Part A; +25 if the cache is kept |
| `.github/ci/jobs.repo.test.ts`    | New: CJ1, CJ2, and CJ3, CJ4 if kept.                                                                                                                                                                                    | 0 (test, about 60 to 90 lines)                     |
| `.github/actions/pnpm/action.yml` | Only if dropped: the measured numbers and run ids, beside the store's.                                                                                                                                                  | 0 (comment, about 6 lines)                         |

No change to `required.mjs` (it names `config` and `turbo`, not `freeze`), `config.mjs`, `fast-times.ts`, or the
sev-commander skill (its "check.yaml's first job fails in seconds" stays true).

## Checks

`pnpm format`, `pnpm lint`, `nice -n 15 pnpm exec vitest run .github/ci/jobs.repo.test.ts .github/ci/fast-times.repo.test.ts`,
and the turbo affected end check. actionlint and zizmor run in this pull request's own `workflows` job; run them locally
too if they are installed. The CI runs themselves are the measure.

## Size

1. **Part A and its laws** (lands whole): the freeze step moves, the `freeze` job goes, `ci-required`'s needs change,
   `jobs.repo.test.ts` with CJ1 and CJ2. One commit, about 30 lines of YAML and 60 of test. About 1 agent hour.
2. **Part B measure** (does not land alone): restore and save steps with the temporary save-on-every-event `if`, then 3
   or more hit runs. About 1 agent hour, mostly waiting on CI.
3. **Part B verdict** (lands whole with 1 and 2): kept, the push-only `if`, the numbers comment and CJ3, CJ4; or
   dropped, the two steps removed and the numbers in `action.yml`. About half an agent hour.

## Words

No new domain words. "node_modules cache" and "freeze" are already used as they are here.

## What this plan cannot tell us

- Whether the cache wins. The restore's speed depends on the packed size and on file count, neither measured on a
  runner yet. 60% it is dropped.
- How much Part A saves under load. The baseline's spread (13 to 77 s) comes mostly from the first pickup, which this
  change does not touch, so 3 or 4 runs on this pull request give a rough reading, not a proof.
- Whether pnpm 12.16.1 keeps a restored tree when its store is empty. The install log on the hit runs answers it.

## Findings

- **`host.yaml` restores an Electron cache that nothing saves.** Its comment says "Restored from main's, as the store
  is", but no workflow in `.github/` has an `actions/cache/save` or plain `actions/cache` step for `electron-*` keys
  (`rg -n "actions/cache" .github/` finds only `host.yaml`'s restore and `mutation.yaml`'s Stryker file), and the store
  is not cached either. So the restore can never hit. I could not list the repo's cache entries to confirm (the cloud
  proxy blocks `actions/caches`).
- **`required.mjs`'s header is stale.** It says "Since monorepo M8 check.yaml has two jobs, config and turbo", but the
  file has four jobs before `ci-required` today (three after this change). Comment only.

## Open questions

None for the owner. For the lead:

- freeze as `config`'s step, or a parallel job (brief's example)? Lean step, 75%.
