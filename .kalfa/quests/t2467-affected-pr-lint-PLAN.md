# Plan: try affected-package Oxlint locally (ticket 2467)

```ts
// Sketch: local-only entry point, at the repository root.
// pnpm run lint-pr-affected --base <explicit-ancestral-commit>
type OxlintScope =
  | { readonly _tag: "affected"; readonly paths: readonly [string, ...string[]] }
  | { readonly _tag: "full"; readonly reason: string };

// Find the scope before starting lint. Both paths run the current PR pass set.
// Only affected Oxlint receives extra arguments, such as ["./kalfa/config"].
// Full selection uses `pnpm run lint-pr`, unchanged.
```

[Ticket #2467](https://github.com/kamp-us/tea-fabrika/issues/2467) still calls for affected-package lint. The fast PR
split in [#2786](https://github.com/kamp-us/tea-fabrika/pull/2786) is already in place. This plan is for today's
shared CI tooling at `fddb14c5`, serving both versions, not a change to either product. It builds one opt-in local
candidate, proves it on synthetic commits, and leaves the shipped checks in place. No workflow edits, pushes, PRs,
dispatches, raw CI logs or raw CI config. Do not change [#2501](https://github.com/kamp-us/tea-fabrika/issues/2501)
or reopen the per-package Oxlint config split in [#2425](https://github.com/kamp-us/tea-fabrika/issues/2425).

## What is true at the base

| Check | Today | Candidate |
| --- | --- | --- |
| `lint:oxlint` | Root cwd, `oxlint --deny-warnings --disable-nested-config`; the root `.oxlintrc.json` has built-in rules, ignores and path overrides | Same script, cwd, rules, ignores, warning policy and binary; add selected workspace directory arguments only |
| `lint:format` | Global Oxfmt check, including non-code files | Unchanged; formatting is not package lint |
| `lint:stylelint` | Broad CSS glob over `apps`, `packages`, `programs`, `next` | Unchanged; the root config loads plugin code under `packages/fabrika-design`, and `css-support.ts` imports shared `token-names.json`. The workspace graph alone does not prove all consumers of those inputs are covered |
| `lint:records`, `lint:runbooks`, `lint:browser`, `lint:compiler`, `lint:twin`, `lint:tokens` | Existing PR checks, not a generic set of per-package lint tasks | Unchanged, including each check's own scope |
| `lint:dead`, `lint:layers`, `lint:boundaries` | Whole-repo graph passes in actual `pnpm lint`, not `lint-pr` | Unchanged. Full fallback means full **current PR lint**, not adding these three to PR lint |
| Ledger diff and lists-only-shrink ratchet | Ledger diff follows full lint on queue/main; ratchet compares committed base and head on PRs as well | Unchanged. The candidate does not invoke or stand in for the ratchet |

Root `package.json`, `.github/workflows/check.yaml` and `.github/ci/lint.repo.test.ts` hold the shipped split. Existing
CI uses Turbo affected selection for tests and typecheck, not lint. Do not copy those tasks' legacy-directory
exclusions into this candidate: the current root Oxlint checks both versions. Pinned versions in `pnpm-lock.yaml`
and `package.json`: Turbo 2.11.13, Oxlint 1.90.0, Oxfmt 0.75.0, Stylelint 18.0.0, pnpm 12.16.1.

## Standard tools first and calls

- **Use Turbo's package graph and Oxlint's path arguments (95%).** [Turbo's pinned query reference](https://github.com/vercel/turborepo/blob/v2.11.13/apps/docs/content/docs/reference/query.mdx)
  distinguishes the package graph from affected task inputs. This repo enables `affectedUsingTaskInputs`; lint is not
  a package task. The pinned binary's `ls --filter="...[<base>...<head>]" --output=json` selected the changed leaf
  and its declared dependent in a scratch workspace. `query affected --packages` also found those packages there,
  but included `//` on an ordinary leaf change in that fixture; the reason is not an independent ownership proof.
  Use the explicit `ls` range filter plus a Git safety check. Do not change Turbo config, add per-package script
  replicas, implement a dependency graph, or add dependencies. Oxlint's pinned `--help` and its
  [CLI reference](https://oxc.rs/docs/guide/usage/linter/cli.html) show positional paths. Keep invocation at the root
  to preserve exact-path overrides. The local file-list probe below checks that property. No Elm or OTP runtime
  seam changes: this is command composition, not a new host or message protocol.
- **One slice, Oxlint only (95%).** Scope the check with a demonstrated path API and file-local rules. Do not try to
  scope Stylelint without proof for its shared inputs. Leave all other passes alone. This is a working slice, not a
  claim that every package-capable lint pass has been scoped or that the ticket can close.
- **Full PR lint if selection cannot be proved (95%).** The shell/Node adapter only proves when it is safe to hand
  directories to Oxlint; Turbo still does package and dependent selection. [0098](../decisions/0098-each-package-owns-its-own-parts.md),
  [0099](../decisions/0099-turborepo-on-pnpm-workspaces-with-a-self-hosted-cache.md) and
  [0100](../decisions/0100-skills-say-what-good-looks-like.md) rule out a second workspace map or replicated scripts.
  A fallback costs the current full PR lint run, not lost checks. This is not a tunable setting; the caller supplies
  an explicit Git base for this invocation. Do not infer a base from `origin/main`, an environment variable or CI.
- **Separate local entry point (99%).** `lint-pr-affected` is outside `lint:*`; neither shipped selector discovers it.
  Do not change shipped script bodies, workflow, ratchet, ledger, or existing workflow laws. Turning it on in CI
  requires explicit authorization in a separate change. No timing promise: the current PR check is already fast,
  and the new selection work itself costs time.

## Build contract

1. Run at the root against current `HEAD`. Only a caller-supplied full Git commit ID may narrow the run. Resolve it
   as a commit and require it to be an ancestor of the resolved `HEAD`. Missing/invalid base, shallow checkout,
   wrong root, Git error, dirty index/worktree or non-ignored untracked files cannot narrow. If the root itself
   cannot be found or the full script cannot be started, fail instead of reporting success. Git is the authority
   for history and worktree state ([`git diff`](https://git-scm.com/docs/git-diff),
   [`git status`](https://git-scm.com/docs/git-status)). Do not use human-formatted Git output.
2. Inspect the committed range with NUL-delimited raw Git diff output and rename detection off. First slice only
   narrows ordinary, regular-file additions or modifications of conventional JS/TS source (`.js`, `.jsx`, `.mjs`,
   `.cjs`, `.ts`, `.tsx`, `.mts`, `.cts`). Each must be below a unique workspace root. Do not treat dotfiles, files
   below dot-directories inside the package, or `*.config.*` / `*.setup.*` as ordinary source. Root and unowned
   files, lockfile, manifests, ignore/config/attribute files, deletes (including renames represented as delete/add),
   mode changes or symlinks, submodules, and empty ranges all mean full. Use the current root Oxlint inputs as the
   shared input boundary; a change that adds cross-package lint inputs needs its own coverage proof before the
   candidate can rely on them. A package-like directory outside the workspace is not a package.
3. Read the pinned Turbo `ls --output=json` inventory to check ownership, and its explicit dependent-expanded range
   selection to find directories to run. Validate decoded JSON and consistency before any scoped invocation:
   complete counts, unique names and canonical root-relative directory paths, no root entry in the scoped result,
   real non-symlink directories, workspace manifests with matching names; any unknown item or ambiguous manifest
   means full. A changed file belongs to its nearest package manifest, which must match the inventory by exact
   path; a nested non-workspace manifest is not evidence of ownership by the parent. Every direct owner must occur
   in the selected result; include all validated Turbo-selected dependents. Reject empty results and unusable paths;
   treat selection of the entire inventory as full rather than building a list of all directories, since root loose
   files are not workspace directories. Use a path-segment boundary, never a bare string prefix. If a preflight can
   fail, it fails to full, not to an empty Oxlint argument list advertised as affected.
4. Full branch delegates to `pnpm run lint-pr`. Affected branch runs the same PR-selected passes, substituting
   `pnpm run lint:oxlint ./<package> ...` for Oxlint only. In the affected branch, use pnpm's existing regex runner
   with the same exclusions plus exact `oxlint` for the other passes. Start both without a shell, with separate
   argv, inherited output and repository cwd; run both even if one fails. Reuse the current script bodies. As in
   `--no-bail`, aggregate failures; a nonzero exit, signal or launch error in either child fails the command.
   Do not retry a selected Oxlint diagnostic or tool failure as full. Print one local line naming the scope (paths
   or fallback reason); do not print child configuration, environments or raw selection output.

**Trace.** At clean `HEAD`, a commit changed `kalfa/config/src/example.ts`, an ordinary source file, relative to
an explicit ancestral base. Git gives one owned path. Turbo provides the changed workspace and any workspaces
that depend on it. Oxlint receives the validated directories from the root, so an error in an unchanged file in
one of those directories is still reported. It does not see a synthetic error in an unrelated package. Oxfmt and
the other PR checks still run. The same commit plus a root `.gitignore` edit runs `lint-pr` without any scope.

## Laws

| Law | Kind | What holds | Plant that turns it red |
| --- | --- | --- | --- |
| AL1 | Test, (a) | With pinned binaries, a change in A selects all of A and declared dependent C, not unrelated B. A known `no-restricted-properties` error in B fails full Oxlint but not selected Oxlint; move the error to an unchanged sibling in A or to C and selected Oxlint fails for that path. Assert argv, diagnostic paths and exit status, not time. | Run Oxlint from a package cwd, pass only changed files, drop dependent expansion, or omit directory arguments. |
| AL2 | Test, (b) | After valid history, unsupported or unowned inputs, moves and ambiguous ownership fall back to current full PR lint; an unrelated planted Oxlint error still fails. | Ignore an unowned path, allow nearest non-workspace manifest, or drop the delete/mode check. |
| AL3 | Test, (c) | Missing, invalid, non-ancestral, shallow, non-clean or indeterminate Git state never reaches scoped lint. | Infer a base, remove the clean-state or ancestor check, or treat a Git error as an empty diff. |
| AL4 | Test, (d) | With a valid diff, bad inventory or selection never narrows; empty and all-workspaces results delegate to full. | Trust a partial result missing a direct owner, accept `.` as a workspace, or skip lint on an empty result. |
| AL5 | Test, (e) | The candidate has exactly the existing PR pass set, including new eligible `lint:*` names; non-Oxlint passes do not receive package paths. Each group still runs when the other fails and the candidate fails without retry. Full runs existing `lint-pr` exactly once. | Hard-code today's other passes, scope formatting, match `oxlint` without an end anchor, swallow a launch error or retry failed scoped lint as full. |
| AL6 | Existing repo tests + diff review | Both shipped entry points and their event/ledger/ratchet split remain intact. No activation in this slice. | Replace the PR workflow command with `lint-pr-affected`, or gate the ratchet out of PRs. |
| AL7 | Test, (a) | Root flags and cwd preserve ignores and path overrides: selected file set equals full file set filtered by selected directory boundaries. A selected fixture ignored by full remains ignored. | Enable nested configs, use individual files without matching directory ignores, or switch config cwd. |

## Generators

- (a) A temporary pnpm workspace with separate A, B and C; C declares a dependency on A. Vary the error's location
  among unchanged A files, C, B and an ignored fixture, and include overlapping directory names to exercise path
  boundaries. Pin binaries, not timestamps. Include a workspace with no old package `lint` script.
- (b) Start with a valid leaf-only commit and introduce each blocker separately: root `.gitignore`, root package
  config, lockfile/workspace file, unowned source, nested non-workspace manifest, package manifest or config,
  deletion, rename, changed mode, symlink and submodule status. Test mixed root plus package changes as well as
  root-only, and identify the full branch rather than merely seeing a nonzero exit.
- (c) Vary only the history/worktree precondition: absent or unresolved base, unrelated base, shallow checkout,
  staged/unstaged/untracked edits and a Git process error. An ignored scratch file alone is not a dirty checkout.
- (d) Start with a valid inventory and positive Git diff. Substitute Turbo failure, invalid JSON, count mismatch,
  unknown/duplicate/unsafe/non-directory entries, a root entry, empty selection, missing direct owner, then all
  workspaces. Each invalidity must reach its own guard. Include a no-op range at the Git boundary separately.
- (e) Stub command execution with one record per invocation and independent failure modes. Use today's root scripts
  and add `lint:oxlint-extra` and another arbitrary fast pass to catch prefix matching and frozen lists. Prove the
  real pnpm regex/argv handling on a temp root once; no host service, real signal or Electron is needed.

## Local evidence at planning time

- Disposable Git workspaces, no install: using pinned Turbo 2.11.13, the explicit `ls` range filter returned the
  changed leaf and declared dependent, not the unrelated package. A root-only diff returned an empty `ls` list,
  proving it cannot be interpreted as “skip lint.” The query alternative returned `//` for the root-only diff;
  the lead also saw `//` for unowned/shared and root ignore changes, and an empty query result for no-op.
- In a disposable workspace using the actual root Oxlint flags/config and pnpm 12.16.1, the opt-in scratch command
  passed with a synthetic unrelated error, failed with a selected error, and full fallback failed on the unrelated
  error for no-op, unresolved base, root ignore edit and unowned source. Passing directories also caught an
  unchanged selected sibling error and retained the configured fixture ignore. The scratch guard used a deliberately
  narrow fixture path pattern; it is not the production ownership validator. Early scratch runs accidentally staged
  probe artifacts and were red; staging only the named fixture paths fixed the probe, then all six cases passed.
- The lead's read-only worktree probe ran Oxlint 1.90.0 with the existing root flags and `--debug=files`: scoping to
  `./kalfa/config`, `./.github/ci` and `./next/packages/libfabrika` yielded the same 789 paths as filtering the full
  file list to those directories. No hosted run or timing was measured. These probes are evidence for the seam,
  not evidence that the planned adapter and its laws have shipped.

## Files and size

| File | Change for the separate builder | Product lines expected |
| --- | --- | --- |
| `package.json` | Add local `lint-pr-affected`; leave all existing scripts unchanged | +1 |
| `kalfa/quality/src/oxlint/lint-pr-affected.ts` | Local adapter for scope validation and command dispatch; subprocess calls stay at this boundary | 100 to 160 |
| `kalfa/quality/src/oxlint/lint-pr-affected.test.ts` | Source-named laws with stubbed subprocesses and disposable Git fixture data | 0 (about 120 to 200 test lines) |

1. **Local Oxlint candidate and laws, lands whole:** three builder files, about 2 to 3 agent hours. Use the quality
   package's existing tooling and tests; no new published API, policy setting, or workflow edit. Repeat the pinned
   Turbo/pnpm/Oxlint fixture proof against the built adapter locally. Run its tests, existing `.github/ci/lint.repo.test.ts`,
   package typecheck, and `pnpm lint` with the normal dependency setup. Inspect `unreachable-ledger.json` afterward;
   full lint can prune it and unrelated ledger changes do not belong in this diff. Report command/run status,
   diagnostic paths, selection/fallback results and unstaged diff. Do not activate from this slice.

## Words and limits

No new glossary term: use Turbo's **affected packages**, and say **full PR lint** for the unscoped existing
`lint-pr`, not whole-repo `pnpm lint`. Avoid “skip lint” and “full lint” for a PR fallback. This plan cannot tell
whether end-to-end latency improves or when Stylelint can narrow safely. It does not supersede the original ticket's
job or queue policy, and does not authorize a workflow change. A local pass does not prove full `pnpm lint` passes.

## Findings

The predecessor plan is historical: the issue's independent review and current root scripts show nine PR passes,
not the ten in its trace. `AGENTS.md` says `pnpm lint` changes nothing, but the shipped ledger step explicitly checks
its in-place prune. Neither is changed here.
