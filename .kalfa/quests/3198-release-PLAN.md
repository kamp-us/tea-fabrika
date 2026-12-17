# Plan: ticket 3198, release kalfa packages with Changesets, a publish job and pkg.pr.new

Ticket https://github.com/kamp-us/tea-fabrika/issues/3198. Version: today's tooling (`kalfa/`, the repo root's release
config and `.github/`). Decided design: the release answer
(https://github.com/kamp-us/tea-fabrika/issues/3180#issuecomment-7402380318), its addendum on the first release
(https://github.com/kamp-us/tea-fabrika/issues/3180#issuecomment-7402413986) and the readiness bar
(https://github.com/kamp-us/tea-fabrika/issues/3181#issuecomment-7402706696), lines 7 and 10 most. Stacked on ticket
3199's branch (https://github.com/kamp-us/tea-fabrika/pull/3240), read against its plan,
`3199-diagnostics-ready-PLAN.md`, and its "Handoff for 3198". Installed today: pnpm 12.16.1, node 26.13.0, tsdown
0.23.8. Read but not installed: `@changesets/cli` 3.1.0 (with `@changesets/config` 4.1.0,
`@changesets/assemble-release-plan` 7.1.0, `@changesets/apply-release-plan`, `@changesets/git` 4.0.2) and
`pkg-pr-new` 0.0.95, from their npm tarballs. Nothing was published, packed or installed.

## The answer

- **Changesets 3.1.0** is a root dev tool with `.changeset/config.json`. `privatePackages` is `{ version: false, tag:
  false }`, written out though it is Changesets 3's default, so a private package is never versioned. A note for a
  private package (today: codehost, github, program, transport) stays in `.changeset/` untouched until that package
  drops `private`; `changeset version` deletes only notes that name no skipped package (read in
  `@changesets/apply-release-plan`). `format: false` (the repo formats no Markdown; the version pull request runs
  `pnpm format`). `changedFilePatterns` lists what ships, so a test-only change and the version pull request itself
  need no note.
- **The note check** is Changesets' own `changeset status --since=<base>`, a step of a new `release` job in
  `check.yaml`, so `ci-required` holds it. demlik's only note check is tea's API ratchet (`api:ratchet`, built on
  code-graph), which is package-specific and custom; not copied.
- **The test release** is one `pnpm exec pkg-pr-new publish --pnpm --comment=off './kalfa/*'` in that same job, on
  pull requests from this repo. Its `pnpm pack` runs each published package's `prepack` (tsdown, publint, attw,
  `onlyImport`), so it is also the first CI build of `@kalfa/diagnostics`, as 3199 planned.
- **The publish job** is `.github/workflows/publish.yaml`, on a push to main that changes a `kalfa/*/package.json`, and
  on `workflow_dispatch`. It runs `pnpm exec changeset publish --no-git-tag` under npm trusted publishing, in a GitHub
  environment named `npm`. No token.
- **`publish-pending.mjs`: replaced**, by `changeset publish`. Every job the script does is done by Changesets, pnpm
  12 or tsdown; the one it drops (building from the version commit) is named below with its cost.
- **The file name is `publish.yaml`, final.** It names what the job does, not the tool, so it survives a tool change;
  it matches demlik's, so the owner registers both orgs' packages the same way. The trusted-publisher registration pins
  it and the environment name `npm`.
- **No LICENSE in this ticket.** A license is the owner's legal pick and its notice names a copyright holder, which
  AGENTS.md keeps for "a license notice the law requires". The owner's lean is MIT (as demlik). It is the first line of
  the owner's checklist, before any hand publish.
- **The first version bump is its own pull request**, as the ticket says: `changeset version` gives diagnostics
  `0.1.0`, and that merge is the one the owner hand-publishes.

## Doubts first

1. **pkg.pr.new posts no comment (70%, the owner's pick).** `--comment=off`, as Effect's `snapshot.yml` does: with
   the default, the pkg.pr.new App would comment on every pull request in this repo, and most touch no kalfa package.
   The install URLs are in the step's log. A comment is something a person sees, so this waits on the owner; the flag
   is one word to flip.
2. **The publish job runs only when a kalfa `package.json` changes (75%).** A version can change only there, so other
   merges start no run and no red noise while a new package waits for its hand publish. The cost: a run that failed for
   a passing reason (npm down) is retried only by `workflow_dispatch`, where demlik retried on every push.
3. **The merge queue does not build the packages (75%).** pkg.pr.new runs on `pull_request` alone, so a merge queue
   group never packs. tsdown reads only the package's own files, which the pull request's run built; two pull requests
   that each change diagnostics in one group could still break it, and that shows on main's next publish run. The
   fallback is a `pnpm pack` step on `merge_group`, about ten lines.

## What I read

- **Ticket and inputs.** 3198; 3180's answer and addendum; 3181's bar; 3199's comments and plan; 3179's map title.
- **This repo.** `package.json`, `pnpm-workspace.yaml` (catalogs, `minimumReleaseAgeExclude`), every
  `kalfa/*/package.json`, `kalfa/diagnostics/{package.json,tsdown.config.ts}`, `.changeset/*.md`,
  `.github/workflows/{check,text-rules}.yaml`, `.github/actions/pnpm/action.yml`, `.github/ci/{required.mjs,
  jobs.repo.test.ts, lint.repo.test.ts, depth.repo.test.ts}`, `.github/{zizmor.yml,actionlint.yaml}`, `.oxfmtrc.json`,
  `vitest.config.ts`, `kalfa/AGENTS.md`, `kalfa/GLOSSARY.md`, `.kalfa/glossary/GLOSSARY-MAP.md`.
- **The publish list.** `pnpm -r ls --depth -1 --json` over the 50 workspace packages: `@kalfa/diagnostics` is the only
  one without `private: true`. cli, config, github and markdown carry `publishConfig` but stay private, so nothing
  publishes them.
- **Decisions.** `rg -il` for "changeset", "trusted publish", "npm publish", "pkg.pr.new", then "publish" and
  "release": [0095](../decisions/0095-landing-relies-on-ci-and-the-merge-queue.md) (landing is CI plus the merge queue),
  [0051](../decisions/0051-every-version-lives-in-the-catalog.md) (every version in the catalog),
  [2563](../decisions/2563-each-package-owns-its-own-parts.md), [2602](../decisions/2602-skills-say-what-good-looks-like.md)
  (standard tools first), [3196](../decisions/3196-kalfa-packages-reach-cloudflare-through-the-platform.md) (kalfa is
  published). None settles anything here beyond what the inputs say. `GLOSSARY-MAP.md` lines 134 to 136: Delivery's
  **changeset is a commit**, so this plan calls Changesets' file a **release note** (see Words).
- **demlik** (via `gh api`): `.github/workflows/{publish,build}.yaml`, `scripts/publish-pending.mjs` (about 500 lines
  now, not 100), `scripts/release-version.mjs`, `.changeset/{config.json,README.md}`, root `package.json`.
- **Changesets 3.1.0 source.** `config` (schema, defaults, `alsoSkipDependentsOfSkipped`), `assemble-release-plan`
  (`getRelevantChangesets`, `flattenReleases`, `determineDependents`), `apply-release-plan` (which notes it deletes),
  `cli/dist/{status,version,publish,getPublishPlan,versionablePackages}.mjs`, `git` (`getChangedPackagesSinceRef`,
  `globMatchSome`), `cac` 7 (how `--no-git-tag` parses).
- **pnpm 12.16.1.** `pnpm publish --help`, `pnpm pack --help`, `pnpm change --help`, its `CHANGELOG.md`, and the
  strings in its native binary.
- **pkg-pr-new 0.0.95 source** (`index.ts`, `environments.ts`).
- **Effect** (via `gh api`): `.github/workflows/{release,snapshot}.yml`, `.changeset/config.json`, root `package.json`.
- **npm's trusted-publishing docs** (https://docs.npmjs.com/trusted-publishers).

## How others do it

- **Elm and Erlang/OTP: not read this session.** Both registries (Elm's package site, Hex) refuse to replace a
  published version, the property the "skip a version already on npm" rule leans on. This is from memory, not cited;
  nothing below depends on it.
- **Effect** (the closest maker, and the bar's model for peers and pkg.pr.new): Changesets 3.1.0 with
  `"privatePackages": false` and `"format": false` (`.changeset/config.json`); `release.yml` publishes on push to main
  with `permissions: {}` at the top and `id-token: write` on the job, through `changeset publish`; `snapshot.yml` runs
  `pnpm exec pkg-pr-new publish --pnpm --comment=off ./packages/* ...` once, and puts fork pull requests behind an
  approval environment before it does. Effect uses `changesets/action` to open its version pull request; this repo
  cannot (Actions may not open pull requests here, 3180's answer), so the version pull request goes through the
  pipeline.
- **demlik** (our base): Changesets 2 config, a hand-run `release:version` script per package, and `publish.yaml`
  calling `publish-pending.mjs` (verdict below). Its `publish.yaml` comment explains two walls this plan no longer
  meets: npm under 11.5 has no OIDC, and `pnpm publish` used to shell out to npm and forward `--no-git-checks`. pnpm 12
  publishes natively: its binary carries `ACTIONS_ID_TOKEN_REQUEST_URL`, `/-/npm/v1/oidc/token/exchange/package/` and
  "Automatic provenance generation", and its changelog adds OIDC to `pnpm dist-tag` and checks an id token's audience.
- **npm** (https://docs.npmjs.com/trusted-publishers): a GitHub registration takes the workflow file name and an
  optional environment name; "Use deployment environments to add approval requirements"; provenance is automatic under
  trusted publishing; `repository.url` must match the repository exactly (diagnostics has it, from 3199).
- **Changesets' own note check** is `changeset status --since=<ref>`: it exits 1 when a versionable package changed
  and no note was added since the ref (`cli/dist/status.mjs`).

## `publish-pending.mjs`: replaced, feature by feature

| What the script does (and why demlik added it)                                               | Here                                                                                                                                                                                                                                                                                                                                     |
| -------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Finds versions not on npm (the Detect step)                                                  | `changeset publish` asks `pnpm info` for each non-private, non-skipped package and plans only versions npm lacks (`getUnpublishedPackages`).                                                                                                                                                                                             |
| Tries every package, never stops at the first failure (demlik #372)                          | Changesets publishes one dependency chunk in parallel and collects every failure in it, then stops before later chunks. A later chunk is a dependent, which should not ship before its dependency anyway.                                                                                                                                |
| Settles "cannot publish over" by comparing npm's `dist.integrity` with the packed tarball    | Changesets reads that refusal as `failed:already-done` and skips the package, green. It loses the byte comparison. The concurrency group runs one publish at a time, and with the `package.json` path filter a second run comes only from a dispatch, so the stale-packument repeat demlik saw is rare.                                  |
| Runs `verify:exports` before packing (demlik's v0.1.1 incident)                              | tsdown's publint, attw and `onlyImport` run in `prepack`, which `pnpm publish` runs. Readiness bar lines 4 and 9.                                                                                                                                                                                                                        |
| Upgrades npm to 11.5 and publishes a tarball with `npm publish` (the `--no-git-checks` wall) | Gone. pnpm 12 does OIDC itself; Changesets runs `pnpm publish --access --tag --no-git-checks --json` per package when pnpm is 11 or newer (`getPublishTool`).                                                                                                                                                                            |
| Builds each package from its **version commit**, not HEAD (demlik #354, #357, #367)          | **Dropped.** The publish runs on the merge that changed the version, so HEAD is the version commit unless a run failed and later code merged before the rerun. Then the rerun ships that later code under the old version's notes. The owner reruns by dispatch, so they see the gap. Cost accepted for about 500 fewer lines; 80% sure. |
| One summary line per package                                                                 | Changesets prints the published list and the failed list, each failure with its code.                                                                                                                                                                                                                                                    |

`pnpm publish -r` was the other standard choice. It also skips private packages and versions already on the registry
(`--force` is the flag that overrides that), with OIDC and provenance. `changeset publish` wins on two points: it reads
the duplicate refusal as a skip, and it is the tool the decision already picked, so no second release command exists.
It calls `pnpm publish` underneath, so OIDC is pnpm's either way. 85% sure.

demlik's `release-version.mjs` (one package per version pull request) is not copied either: plain `changeset version`
versions each published package with notes to its own next number, and Changesets' own `--ignore` holds one back when
a release must wait. 80% sure.

## The shape

### `.changeset/config.json` (new)

```json
{
  "$schema": "https://unpkg.com/@changesets/config@4.1.0/schema.json",
  "access": "public",
  "baseBranch": "main",
  "changelog": "@changesets/cli/changelog",
  "changedFilePatterns": [
    "src/**",
    "docs/**",
    "README.md",
    "tsdown.config.ts",
    "!**/*.test.ts",
    "!**/*.test-support.ts"
  ],
  "commit": false,
  "fixed": [],
  "format": false,
  "ignore": [],
  "linked": [],
  "privatePackages": { "version": false, "tag": false },
  "updateInternalDependencies": "patch"
}
```

- `changedFilePatterns` are relative to each package and match the bar's published files: `src` without tests, `docs`,
  the README, plus the build config. `package.json` and `CHANGELOG.md` are left out, so the version pull request
  (which changes only those and deletes notes) passes the check. A dependency change with no source change needs no
  note; it is rare and the reviewer sees it.
- JSON cannot hold comments, so each line's why lives in `.changeset/README.md`.
- What Changesets then enforces on its own, for every command (`alsoSkipDependentsOfSkipped`): a published package
  whose `dependencies` or `peerDependencies` name a private workspace package fails with "Invalid tree". So a package
  cannot go public before what it needs at run time. Dev dependencies are not counted, so diagnostics' dev dependency on
  `@kalfa/quality` is fine.
- A note that names both a private and a published package fails every command ("Found mixed changeset"). A note that
  names a package not in the workspace fails too.

### `.changeset/README.md` (new, about 35 lines)

How to add a release note (`pnpm exec changeset`, or the file by hand), when one is needed (a change to a published
package's shipped files), how to cut a version pull request (`pnpm exec changeset version`, `pnpm format`, open it
through the pipeline), what the publish job does, and the three owner steps for a package's first release. Plus the why
of each config line above.

### Root `package.json` and the catalog

Root `devDependencies` gain `"@changesets/cli": "catalog:"` and `"pkg-pr-new": "catalog:"`. `pnpm-workspace.yaml`'s
catalog gains, each with a one-line comment:

```yaml
# The release tool for published kalfa packages: notes in .changeset/, `changeset version`, `changeset publish`.
"@changesets/cli": 3.1.0
# Each pull request's test release of the published kalfa packages (check.yaml, the release job).
pkg-pr-new: 0.0.95
```

Both are older than any release-age floor (3.1.0 from 2026-11-27, 0.0.95 from 2026-11-28). No root script: the
commands are `pnpm exec changeset ...`. Note that `pnpm change` is pnpm 12's own command (Findings 1), not this one.

### `check.yaml`: the `release` job

```yaml
# The release checks (ticket 3198). A pull request or queue group that changes a published kalfa package's shipped
# files carries a release note (Changesets' own `status --since`). A pull request from this repository then gets one
# test release of every published kalfa package on pkg.pr.new; its `pnpm pack` runs each package's prepack (tsdown with
# publint, attw and onlyImport), so this is also CI's build of those packages. A fork's pull request gets no test
# release, so a fork's code is never served under this repository's name.
release:
  needs: [config]
  runs-on: ubuntu-latest
  steps:
    - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
      with:
        fetch-depth: 0
        filter: blob:none
        persist-credentials: false
    - uses: ./.github/actions/pnpm
    - run: pnpm install --frozen-lockfile
    - name: release note
      if: github.event_name != 'push'
      env:
        BASE: ${{ github.event.pull_request.base.sha || github.event.merge_group.base_sha }}
      run: pnpm exec changeset status --since="$BASE"
    - name: test release
      if: github.event_name == 'pull_request' && github.event.pull_request.head.repo.full_name == github.repository
      run: pnpm exec pkg-pr-new publish --pnpm --comment=off './kalfa/*'
```

- `needs: [config]`, so a frozen repo (the `FREEZE` variable) runs no test release. CJ2 (turbo needs config alone) is
  untouched.
- `ci-required.needs` becomes `[config, turbo, workflows, release]`; CJ1 already fails without it. `required.mjs`'s
  `required` list stays `config, turbo`, as it has for `workflows`.
- No `timeout-minutes`: the `workflows` job has none either, and check.yaml writes no number (its header). A hung
  pkg.pr.new upload would hold a runner to GitHub's default; a config key is the fix if that is ever seen.
- `--pnpm` is required: `npm pack` would leave `catalog:` and `workspace:` specifiers in the tarball. `'./kalfa/*'`
  is pkg-pr-new's own glob; it skips private packages ("skipping ... because the package is private") and directories
  with no `package.json` (`kalfa/effect-peers`).
- The workflow header comment gains one line naming the new job.

### `.github/workflows/publish.yaml` (new)

```yaml
# Publishes each published kalfa package whose package.json version is not on npm yet (ticket 3198). Changesets asks
# npm for each package that is not `private`, skips a version npm already has (and reads npm's "cannot publish over"
# as that skip), and runs `pnpm publish` for the rest, which packs through each package's prepack (tsdown and its
# checks). pnpm 12 does npm trusted publishing (OIDC) itself, with provenance, so the repository holds no npm token.
# A version changes only in a package.json, so only that change starts a run; `workflow_dispatch` reruns one.
#
# The file name and the `npm` environment are pinned by every package's trusted-publisher registration on npmjs.com:
# renaming either breaks them all. The environment's branch rule (main only) is what stops a branch that edits this
# file from publishing. A new package's first version is published by hand, since npm offers the registration only on
# a package that exists (.changeset/README.md).
name: publish

on:
  push:
    branches:
      - main
    paths:
      - kalfa/*/package.json
  workflow_dispatch:

permissions: {}

concurrency:
  group: publish
  cancel-in-progress: false

jobs:
  publish:
    if: github.ref == 'refs/heads/main'
    runs-on: ubuntu-latest
    timeout-minutes: 20
    environment: npm
    permissions:
      contents: read
      id-token: write
    steps:
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
        with:
          persist-credentials: false
      - uses: ./.github/actions/pnpm
      - run: pnpm install --frozen-lockfile
      - name: publish
        run: pnpm exec changeset publish --no-git-tag
```

- `--no-git-tag`: cac reads any `--no-<name>` as `<name>: false` (its parser, line 382), so Changesets makes no local
  tag that nothing would push.
- The environment: GitHub makes `npm` on the first run if it does not exist, with no rule. The owner adds the rule.
  The attack it closes: any session that can push a branch (agents push here all day) edits `publish.yaml` on that
  branch to trigger on its own push; the job gets an OIDC token for this repo and this file name, and npm accepts it,
  since npm checks the file name and the environment, not the branch. With the environment registered and limited to
  main, that run cannot enter `npm`. The `if` on the job only stops a dispatch from another branch of the unedited file.
- The pnpm action caches nothing, so zizmor's cache-poisoning audit for a release job has nothing to flag.
- No pull request ever runs this file: `ci-required` does not need it and no `pull_request` trigger exists.

### `kalfa/GLOSSARY.md`

"Published package" loses its wrong last sentence (Changesets 3 skips private packages by default) and gains "this
repo's Changesets config says so explicitly". Three new words, under Words.

## One value traced through

A pull request changes `kalfa/diagnostics/src/Hidden.ts`, based on main at commit B.

1. `check.yaml`, `release` job, event `pull_request`. `BASE` is B. `changeset status --since=B`: `git merge-base B
   HEAD` is B; `git diff --name-only B` lists `kalfa/diagnostics/src/Hidden.ts`; relative to the package it is
   `src/Hidden.ts`, which matches `src/**` and no negated pattern, so diagnostics is changed. Diagnostics is not
   private, so it is versionable. No `.changeset/*.md` was added since B, so: "Some packages have been changed but no
   changesets were found", exit 1. The job fails, `ci-required` fails, the pull request cannot merge.
2. The author adds `.changeset/kalfa-diagnostics-hidden-name.md` with `"@kalfa/diagnostics": patch`. Status now finds
   one note: exit 0.
3. `test release`: pkg-pr-new globs `./kalfa/*`, skips every private package, runs `pnpm pack --pack-destination ...`
   in `kalfa/diagnostics`, whose `prepack` runs tsdown (a publint error would exit 1 here and fail the job), uploads
   the tarball, and logs `https://pkg.pr.new/kamp-us/tea-fabrika/@kalfa/diagnostics@<sha>`.
4. The pull request merges. No `kalfa/*/package.json` changed, so `publish.yaml` does not run.
5. Later, a version pull request: `pnpm exec changeset version` reads every note. Diagnostics' notes give the highest
   bump (here `minor` from its first-release note), so `0.0.0` becomes `0.1.0`, `CHANGELOG.md` is written, and its
   notes are deleted. The codehost, github, program and transport notes name skipped packages and stay. `pnpm format`.
   Its check: only `package.json` and `CHANGELOG.md` changed, neither matches `changedFilePatterns`, exit 0.
6. It merges; the push changes `kalfa/diagnostics/package.json`, so `publish.yaml` runs in `npm`. `changeset publish`:
   `pnpm info @kalfa/diagnostics` finds no package, so `0.1.0` is planned; `pnpm publish` fails (npm has no such
   package to register a trusted publisher on). Red, expected, no version used (3180's addendum).
7. The owner publishes `0.1.0` by hand from a checkout at that merge, registers the trusted publisher (this repo,
   `publish.yaml`, environment `npm`), sets the environment's branch rule, then dispatches `publish`: `pnpm info` lists
   `0.1.0`, "No unpublished projects to publish.", green.
8. The next version pull request (`0.1.1`) merges, the run publishes it with OIDC and provenance. A rerun skips it.

## Laws

Two test files in `.github/ci`, both `*.repo.test.ts` (the root's `repo` project, which `pnpm check` runs in CI): they
read files outside any package, so turbo's per-package cache must not hold them.

**`release.repo.test.ts`: the two workflow files.** Like CJ1 and CJ2, the input is the one real file, so there is no
class of inputs to draw; each plant is an edit to that file.

| Law | Kind | What it says                                                                                                                                                                                                               | Plant that turns it red                                                                                    |
| --- | ---- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| R1  | test | `publish.yaml` exists at that path, triggers on push to `main` and `workflow_dispatch` only, and its push filter is `kalfa/*/package.json`.                                                                                | Rename it to `release.yaml`; add `pull_request`; drop `branches`.                                          |
| R2  | test | No token: workflow `permissions` is `{}`; the job's is exactly `contents: read` and `id-token: write`; no step or job `env` names `secrets.`, `NODE_AUTH_TOKEN` or `NPM_TOKEN`; checkout has `persist-credentials: false`. | Add `NODE_AUTH_TOKEN: ${{ secrets.NPM_TOKEN }}`; move `id-token: write` to the top; add `contents: write`. |
| R3  | test | The job runs in environment `npm`, only on `refs/heads/main`, one at a time (`cancel-in-progress: false`), and its last step runs exactly `pnpm exec changeset publish --no-git-tag`.                                      | Drop `environment`; drop the `if`; set `cancel-in-progress: true`; drop `--no-git-tag`.                    |
| R4  | test | `check.yaml`'s `release` job needs `config` alone; its note step runs `changeset status --since="$BASE"` on every event but `push`, with `BASE` from the pull request's or group's base.                                   | Make it `needs: [config, turbo]`; drop `--since`; set its `if` to `pull_request` only.                     |
| R5  | test | `pkg-pr-new publish` appears in exactly one step of all workflows, with `--pnpm` and `'./kalfa/*'`, under an `if` that requires `pull_request` and the head repo being this repo.                                          | Drop `--pnpm`; add a second call; drop the fork clause.                                                    |

CJ1 (existing) holds `ci-required` needing the new job.

**`changesets.repo.test.ts`: Changesets under this repo's real config.** Each case writes a small workspace to a temp
directory (a root `package.json`, a `pnpm-workspace.yaml`, packages, and a copy of the real `.changeset/config.json`),
makes a git repo with a `main` commit, applies the case's change on a branch, and runs the installed CLI
(`@changesets/cli/bin.js`, resolved from the repo root, run with `process.execPath`). Git runs with `-c user.name -c
user.email` and `GIT_CONFIG_GLOBAL` pointed at an empty file. No generated inputs: each case spawns the CLI and git
(about a second), and the classes below are the whole set of things the config decides; a generator would draw the
same classes with slower runs. Each case is one row of an `it.each` table.

| Law | Kind | What it says                                                                                                                                                                                                                                                                        | Plant that turns it red                                                                                                                                            |
| --- | ---- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| C1  | test | `status --output` releases, with a bump other than `none`, only non-private packages, over classes (p), (q), (r).                                                                                                                                                                   | `privatePackages: { "version": true }`: (q) releases the private package, (r) bumps the private dependent.                                                         |
| C2  | test | `status --since=main` exits 1 for (u) and (z), 0 for (v), (w), (x), (y).                                                                                                                                                                                                            | Delete `changedFilePatterns`: (v) and (w) exit 1. Add `"package.json"` to it: (w) exits 1. Drop `docs/**`: (z) exits 0.                                            |
| C3  | test | Every command refuses (s), (m) and (n), exit 1 with Changesets' own message.                                                                                                                                                                                                        | `privatePackages: { "version": true }`: (s) passes. (m) and (n) are Changesets' own guards with no plant in our code; they pin that a bump of the tool keeps them. |
| C4  | test | The real repo's notes and packages: a temp workspace with every workspace `package.json` copied at its own path, the real `pnpm-workspace.yaml` and every real `.changeset/*.md`; `status --output` succeeds and every release with a bump is a non-private package under `kalfa/`. | Add `"@kalfa/codehost": minor` to the diagnostics note (a mixed note, exit 1); `privatePackages: { "version": true }`.                                             |
| C5  | test | Every non-private workspace package lives under `kalfa/` (from `pnpm -r ls --depth -1 --json`), since `changeset publish` and pkg.pr.new publish every non-private package.                                                                                                         | Drop `private: true` from `next/packages/<any>/package.json`.                                                                                                      |

Why C4 copies the repo instead of running in it: in CI the checkout has no local `main`, and `status` without
`--since` diffs against `baseBranch`; `--since=HEAD` would also filter the notes down to none.

Proven by hand, as pull request evidence, not as a law: `pnpm exec changeset publish-plan` in the worktree (it reads
npm and publishes nothing) lists `@kalfa/diagnostics@0.0.0` as not on npm. That proves Changesets parses pnpm 12's
`pnpm info --json` answer for a missing package. If it errors instead, the publish job still goes red on a never
published package, but the evidence says which. `pnpm exec changeset status` in the worktree shows the four private
notes skipped. Never `changeset publish`, `pnpm publish` or `pkg-pr-new` on the laptop.

## Generators

The classes the C laws reach, each a fixed case (see why above). Every check that guards data (the skip rule, the
file patterns, the tree check, the mixed-note check) has a class that passes the earlier checks and reaches it.

- (p) a note naming a published package. Reaches the plan as a release.
- (q) a note naming a private package under `kalfa/`. Passes the "in the workspace" check, reaches the skip rule.
- (r) a note naming a published package that a private package depends on at run time (`workspace:*`). Reaches
  `determineDependents` and the skip rule there.
- (s) a published package with a runtime dependency on a private package. Reaches the config's tree check.
- (m) one note naming a published and a private package. Reaches the mixed-note check.
- (n) a note naming a package not in the workspace.
- (u) a change to a published package's `src/X.ts`, no note.
- (v) a change to a published package's `src/X.test.ts` only, no note. Reaches the negated pattern.
- (w) the version pull request's shape: `package.json` version bumped, `CHANGELOG.md` added, a note deleted.
- (x) a change to a published package's `src/X.ts` with a note for it.
- (y) a change to a private package's `src/X.ts`, no note. Reaches the skip rule in `getVersionableChangedPackages`.
- (z) a change to a published package's `docs/index.md`, no note.

## Files

| File                                 | Change                                          | Product lines expected    |
| ------------------------------------ | ----------------------------------------------- | ------------------------- |
| `.changeset/config.json`             | new                                             | 15                        |
| `.changeset/README.md`               | new                                             | 35 (prose)                |
| `package.json`                       | two root dev dependencies                       | 2                         |
| `pnpm-workspace.yaml`                | two catalog entries with comments               | 4                         |
| `pnpm-lock.yaml`                     | regenerated                                     | generated                 |
| `.github/workflows/check.yaml`       | `release` job, `ci-required.needs`, header line | 30                        |
| `.github/workflows/publish.yaml`     | new                                             | 45 (half comment)         |
| `.github/ci/release.repo.test.ts`    | new, R1 to R5                                   | 0 product, about 140 test |
| `.github/ci/changesets.repo.test.ts` | new, C1 to C5 and the temp-workspace helper     | 0 product, about 220 test |
| `kalfa/GLOSSARY.md`                  | fix "Published package", add three words        | 12 (prose)                |

Nothing in `kalfa/*/src` changes. `kalfa/diagnostics` is untouched: its version stays `0.0.0` until the version pull
request.

## Size

About 3 agent hours: one hour for the C laws' harness, the rest small.

1. **Changesets.** Catalog and root dev dependency, `.changeset/config.json`, `.changeset/README.md`, the glossary,
   and `changesets.repo.test.ts` (C1 to C5), with the `status` and `publish-plan` evidence. Lands whole: nothing in CI
   calls Changesets yet.
2. **The release job.** pkg-pr-new in the catalog and root, the `release` job in `check.yaml`, `ci-required.needs`,
   and R4, R5. Lands whole: this pull request's own CI run is its first test release and runs the note check on itself
   (it changes no published package, so it needs no note).
3. **The publish job.** `publish.yaml` and R1 to R3. Lands whole: on merge it does not run (no `kalfa/*/package.json`
   changes in this pull request), and it cannot publish until the owner's steps.

The pull request body carries the `publish-pending.mjs` verdict (the table above) and ends with the owner's checklist:

- [ ] Pick the license for published kalfa packages (lean: MIT, as demlik). If MIT: a `LICENSE` file and `"license":
      "MIT"` in each published package, in its own pull request, before any hand publish.
- [ ] Merge a version pull request (`pnpm exec changeset version`, `pnpm format`), opened through the pipeline.
      Expect `publish` to go red on its merge for each new package: npm has nothing to register yet.
- [ ] `@kalfa/diagnostics`: from a checkout at that version merge (`git switch --detach <merge sha>`, `pnpm install
      --frozen-lockfile`), run `pnpm --filter @kalfa/diagnostics publish --access public --no-git-checks` (a detached
      checkout fails pnpm's branch check otherwise). Then on npmjs.com, the package's Settings, Publishing: add a GitHub
      Actions trusted publisher with organization `kamp-us`, repository `tea-fabrika`, workflow `publish.yaml`,
      environment `npm`.
- [ ] In this repo's Settings, Environments, `npm`: limit deployment branches to `main`.
- [ ] Dispatch `publish` once; it should say no unpublished packages, green.

Each later package adds one line like the diagnostics one, in the pull request that drops its `private`.

## Words

For `kalfa/GLOSSARY.md`:

**Release note**:
A file in `.changeset/` that names one or more published packages, the bump each gets (`patch`, `minor`, `major`) and
the text its changelog entry gets. Changesets reads it; `changeset version` turns it into versions and deletes it.
_Avoid_: changeset (Delivery's word for a commit), change file, change intent

**Version pull request**:
The pull request that runs `changeset version`: it raises each published package with release notes to its next
version, writes the changelogs and deletes the notes it used. Its merge is what the publish job ships.
_Avoid_: release pull request, release PR, version bump

**Test release**:
One pull request's build of every published package on pkg.pr.new, installable by URL and never on npm.
_Avoid_: snapshot, preview, canary, pre-release

## What this cannot tell us

- Nothing here was run against npm or pkg.pr.new. Whether pnpm 12's OIDC exchange and provenance work in this repo's
  runner is known only from its binary's strings and changelog, and Effect publishing the same way on pnpm 11; the
  first real run proves it, after the owner's steps.
- Whether Changesets 3.1.0 reads pnpm 12's `pnpm info --json` error for a missing package as "not published" (its code
  checks `ERR_PNPM_PACKAGE_NOT_FOUND`, `E404` and `ERR_PNPM_FETCH_404`). `publish-plan` in slice 1 answers it.
- How long pkg.pr.new adds to each pull request's CI. One package today; it grows with each package that goes public.
- `changeset status` counts any note added since the base, even one for another package: a pull request that changes
  diagnostics and adds a note only for codehost passes. That is Changesets' own rule; closing it would be custom code.

## Open questions

1. pkg.pr.new comment on each pull request: off (my lean, 70%) or one updated comment? Off is built; flip
   `--comment=off` to drop the flag.

Answered myself, each with the note it follows:

- Private packages' notes: kept, not versioned (`privatePackages`, Changesets source). 95%.
- File name `publish.yaml`: final, see The answer. 90%.
- `publish-pending.mjs`: replaced by `changeset publish`; `pnpm publish -r` was the runner-up. 85%.
- LICENSE not in this ticket; owner's first checklist line (3199's handoff already lists it). 80%.
- The `npm` environment with a main-only rule (npm's docs recommend environments; the attack story above). 80%.
- Version bump in its own pull request (the ticket says so). 80%.
- Fork pull requests get no test release (Effect gates forks too). 80%.
- Path filter on the publish job (doubt 2). 75%.
- No build in the merge queue (doubt 3). 75%.

## Findings

1. **pnpm 12 ships its own release flow.** `pnpm change` records "change intents", `pnpm change check` "validates
   pending change intents in `.changeset/`" (pnpm `CHANGELOG.md`), and `pnpm version -r` applies them. It could one day
   replace Changesets with the tool already installed. Today it does not fit: its changelog says "`pnpm version` now
   applies pending bumps to private workspace packages", which would version codehost and the others. Worth a look when
   Changesets next needs a bump; nothing to do now. Also: an agent typing `pnpm change` gets pnpm's command, not
   Changesets'.
2. **`required.mjs`'s header is stale.** It says "check.yaml has two jobs, config and turbo"; check.yaml has three
   (`workflows` too) and gets a fourth here. The code is right (CJ1 checks `needs`); only the comment is behind.
3. **demlik's `publish.yaml` comment says the job "never pushes to main" but keeps `persist-credentials: true` and
   `fetch-depth: 0`** on its checkout, so a token with `contents: read` sits in `.git/config` for every step, including
   `pnpm install`'s scripts. Read-only, so low harm; zizmor's artipacked audit names it. A one-line fix there.
