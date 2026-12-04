# 3114: Start the Git transcript in the requested object format

Ticket: [#3114](https://github.com/kamp-us/tea-fabrika/issues/3114). `next/` only. Base: `a01f98eb13ed3e9deb99465943538a557a721841`, after [#3115](https://github.com/kamp-us/tea-fabrika/pull/3115).

```ts
// Sketch: same setup for real and memory Git, no commit before the tape.
type Format = "sha1" | "sha256";

yield* setup(root, ["init", "--bare", `--object-format=${format}`, `--initial-branch=${branch}`, origin]);
yield* setup(root, ["init", `--object-format=${format}`, `--initial-branch=${branch}`, repo]);
yield* setup(repo, ["config", "--local", "remote.origin.url", origin]);
yield* setup(repo, ["config", "--local", "remote.origin.fetch", "+refs/heads/*:refs/remotes/origin/*"]);
// Verify the two formats; then run the unchanged tape and compare the whole transcript.
```

Set the format when creating each repository. Keep the origin empty and the worktree's HEAD unborn until the tape writes a commit. Do not change product code, the memory adapter, fetch negotiation, or the shared repository fixture. There is no owner question.

## Known way and evidence

Neither [Elm's update loop](https://guide.elm-lang.org/architecture/) nor [OTP supervision](https://www.erlang.org/doc/system/sup_princ.html) applies. This is starting data, not a state machine or process supervision. Git provides [`init --object-format` and `--initial-branch`](https://git-scm.com/docs/git-init/2.40.0) to create each repository explicitly. [`git remote add`](https://git-scm.com/docs/git-remote/2.40.0) is the usual way to attach a named remote to an existing worktree. Use its URL and default tracking refspec via [`git config --local`](https://git-scm.com/docs/git-config/2.40.0); those commands already work on both legs. The [Git 2.40.1 clone manual](https://git-scm.com/docs/git-clone/2.40.0) documents the same `remote.origin.url` and `remote.origin.fetch` keys. The tape does not read branch upstream config or use implicit push or pull.

- The ticket records the old exact-head failure on `4ff802e56eb507c0b74263e7fe956297414f6ddd`. The lead reproduced the one-case failure at the post-#3115 base `a01f98eb13ed3e9deb99465943538a557a721841`: full depth, actual Git **2.40.1**, seed `119120`, shrink path `0:1:1:2:2:6:3:3:3:3:3:3`. With branch `a` and cells `{ op: 18, pick: 0, flag: false }` then `{ op: 0, pick: 0, flag: false }`, both clones exit zero; op 18 prints `sha1` on real Git and `sha256` on memory Git. The common directory is normalized in the transcript, not the format. The first confirmation denied signals and network; no real signal was delivered. The lead confirmed the same failure from archived exact source in offline Linux Docker without host mounts or PID sharing, on stock Vitest 5.1.2 and the stock spawner, Node 26.13.0, lockfile SHA-256 `fec47c4f8a93c055cf26ec686b95a373af4c63cc880c8f6b992ae4a863d888af`. Use that environment for subsequent runs.
- `Git.integration.test.ts:107–108` still inits a bare origin and clones it immediately. `internal/gitMemory.ts` (`init`, `clone`, `config`) supports both explicit init forms since #3115, copies the origin format on clone even without a tip, and accepts the two local config writes. `GitLaws.test-support.ts` selects the memory and real spawners at full depth; `RepositoryOpenTest.isolateGit` keeps only executable lookup, uses an empty template directory, and restores the environment at scope exit. The `0535` depth behavior is in `next/packages/vitest/src/Depth.ts` and `.github/workflows/scheduled.yaml`. [0098](../decisions/0098-each-package-owns-its-own-parts.md) keeps this fixture and its laws in the repositories module.
- #3115 seeds a populated origin before cloning because its reader laws need a published tip and settings. A seed commit here would take away the unborn HEAD, empty-origin advertisement, initial missing-history failures, and the first push to an empty origin. Do not borrow that fixture or seed then hide those differences. Do not use a Git version fork, experimental `GIT_DEFAULT_HASH`, transport switches or synthesized CLI replies.
- A disposable command-only check for this plan used actual Git **2.40.1** with networking and signals denied and no user Git config or credentials. Old setup reproduced `sha1` for an empty SHA-256 clone. The explicit init and config setup kept both requested formats, symbolic unborn branches (`stable`, `a`), exit 128 for `rev-parse --verify HEAD`, and empty origin advertisements. A generated `a.txt` committed and pushed on each branch, produced a matching tracking tip and origin tip, gave 40/64 hex digits for SHA-1/SHA-256 commit and blob IDs, and preserved the expected URL lookup and remote removal behavior. These are command checks, not a Vitest baseline or acceptance run.

`pnpm-lock.yaml` pins Effect, `@effect/vitest` and `@effect/platform-node` to **4.1.3**, fast-check to **4.10.2**, and Vitest to **5.1.2** for libfabrika. Use the scoped `ChildProcessSpawner.spawn`, concurrent stream/exit collection and scoped temporary directory already in the test, as described in the installed Effect guide. For the fixed regression use `it.effect.runIf(GitLaws.realOnly)` as in `RepositoriesGit.fetch.integration.test.ts` and the [Effect test pattern](../patterns/effect-tests-run-in-it-effect.md). Leave the existing fast-check runner as is so the seed, shrinking and generated cases are unchanged. No new library, public type, Effect Schema, tagged union, setting, or glossary word is needed. `Format` above is just the existing two literals.

## Build shape and one session

- In `Git.integration.test.ts` replace only the empty-clone setup. Record each setup command and exit in the transcript as the old setup did. Use the existing scoped command runner; make setup stop at the first nonzero exit and identify the command and status. Keep nonzero exits in generated commands as data, not exceptions. Check both repositories' `rev-parse --show-object-format` against the requested literal before cells run, not just against one another. Keep the existing isolation, canonical path, and per-session state; both legs run the same commands in fresh directories. Do not write `.git` files directly.
- A SHA-256 session on `a` starts with both formats verified and `origin` pointing only to the scoped bare repo. Op 18 records `sha256\n<root>/repo/.git\n`. A pre-write `rev-parse --verify HEAD` returns 128 and `ls-remote --symref -- origin HEAD` returns zero with empty stdout. A generated write/add/commit makes the first commit, op 6 pushes `a`, and op 16 sees a 64-digit blob ID and its exact bytes. The ending origin advertisement names `refs/heads/a` and the same symbolic commit ID the checkout reported. SHA-1 follows the same route and carries a 40-digit blob ID.
- Preserve the test name, `GitLaws.realOnly`, `runsFor({ fast: 10, full: 100 })`, seed `119120`, existing `600_000` timeout, format/branch arbitraries and all 23 operation numbers, picks, flags, tape length 1–24 and operation bodies. Keep complete ordered equality of both transcripts, including each command and exit status, data stdout, unmodified blob/tree IDs, existing commit aliases and root normalization, and final per-file HEAD and disk observations plus local HEAD and origin advertisement. Never trim the captured data, drop nondeterministic-looking rows, add a format skip, or discard generated tapes. Git prose was not compared and remains outside the equality.

## Laws

| Law | Kind and inputs | Plant that turns it red |
| --- | --- | --- |
| Both legs start in the requested format with an unborn worktree on the requested branch and an empty local origin. A first generated write, commit and push succeeds on each format; the blob is readable with its native-width ID, the disk file and tree agree, and the origin advertises the branch and same commit. Assert those facts, not just equality between legs. | Test in `Git.integration.test.ts`, fixed rows (a), (b) through the same `session` as the property. Fixed rows guarantee both formats, early failures and a successful first push without depending on the random tape. | (a) Hard-code SHA-256 or `a`: SHA-1 or its first push fails. (b) Restore empty clone: real Git 2.40.1 fails at format or op 18. Seed a commit: the unborn HEAD/empty advertisement fails. Use an incorrect origin path or branch: origin lookup, first push or advertisement fails. Stop reading blobs: op 16 row is missing. |
| Setup failure is not a passing tape, even when both legs could produce the same exit or the command prints stdout. Setup checks do not reject deliberate failures in the tape. | Test setup and tape with (a), (b); verify the refused-setup plant (c) in a disposable diagnostic run. No injected process, extra cases, or alterations to the stock acceptance run. | (c) Make one setup command return nonzero with the preceding setup valid; the failure identifies the command and no cell runs. Move the check to all tape commands: the fixed unborn `rev-parse` refusal fails the positive rows. |
| The existing generated command transcript contract still agrees on real and memory Git. | Existing generated test (d); use real Git to judge the command behavior. | (d) For a scratch sensitivity check, perturb the code, format stdout, blob stdout/ID, tree record, or disk record on one leg without changing the actual operation; the ordered comparison must go red. Review the diff to verify the comparison and all generators remain intact, since a weaker oracle can otherwise be green. |

These are runtime tests, not type or lint rules. The memory leg is the stand-in that can show the setup and expected transcript without Git. It cannot prove Git 2.40.1 reads the explicit format or pushes a first SHA-256 commit. Only the existing integration seam with the actual binary proves that. This test exercises a naturally exiting Git process, not interruption, release signals, launchd or Electron.

## Generators

- (a) Fixed `sha1`, branch `stable`; enter op 18, verify HEAD while unborn (op 10, pick 3), query the empty origin (op 12) and read the configured URL (op 13). Continue through op 19 on `a.txt`, op 6 normal push and op 16 on `a.txt`. Check the 40-digit blob ID, exact written bytes, exit statuses and final branch/tip advertisement.
- (b) Fixed `sha256`, branch `a`; same checkpoints, with the ticket's two-cell prefix (op 18 then op 0 with pick 0 and flag false). Check the 64-digit blob ID. The first generated commit must be the first commit in either repository, not a provisional fixture commit.
- (c) Same valid setup until one Git setup command refuses, in a scratch-only plant. Compare against the expected setup failure, not against a subsequent `ls-tree` or push mismatch.
- (d) Existing two-format arbitrary, valid branch arbitrary, and 1–24 generated cells with all operations 0–22. Includes absent and present paths, file modes, symlinks, no-op and ordinary commits, revisions, revert, normal and force push, detached/linked worktrees, removed/reset remotes, and single- and multi-path tree reads. No added filters, weighting, or count changes.

## Files

| File | Change | Product lines expected |
| --- | --- | ---: |
| `next/packages/libfabrika/src/node/repositories/Git.integration.test.ts` | Explicit unborn setup, command/format checks and fixed two-format regression sharing the session | 0; about 45–70 test lines |

## Size

1. One slice: write the two fixed rows, replace the setup, keep the existing property, and record narrow acceptance. One implementation file, about 2 agent hours excluding any wait for a runner. Confidence 97% in the fixture shape from the Git 2.40.1 probe and memory source; the full stock run is not yet established.

## Validation and acceptance

- Record exact pre-change and candidate SHAs, clean source status for each evidence run, resolved real Git **2.40.1** on the same `PATH` the test subprocess inherits, Node **26.13.0** (`package.json`), OS, commands, selectors, depth, outcomes and elapsed status. Use only disposable generated repositories with no live remotes, credentials, user/system config, or inherited Git overrides. Do not run the whole integration file or integration target. Run the repo format/lint and narrow affected typecheck separately from integration. The lead's post-#3115 baseline is stock red; the older ticket run and the manual Git probe are different evidence.
- **Exact-head stock acceptance:** run the checked-in candidate source, lockfile, Vitest project, stock spawner and existing timeout in the lead's offline Linux Docker environment with no host mounts or host PID sharing. Copy in the exact source and use pinned dependencies; do not bind the worktree or mount credentials. At full depth require the named property to finish **100 generated cases** at seed `119120` on Git 2.40.1, plus both fixed format rows under their own selector. Run one selector at a time from the repo root in the container:

  ```sh
  FABRIKA_TEST_DEPTH=full nice -n 15 pnpm --filter @kampus/libfabrika exec vitest run \
    src/node/repositories/Git.integration.test.ts \
    -t '0535 memory git contract.*every generated session answers alike on memory git and real git' --reporter=verbose
  FABRIKA_TEST_DEPTH=full nice -n 15 pnpm --filter @kampus/libfabrika exec vitest run \
    src/node/repositories/Git.integration.test.ts \
    -t '0535 memory git contract.*scenario: unborn (sha1|sha256) session' --reporter=verbose
  ```

  Name the fixed rows to match that selector. Verify the reporter actually ran the named cases, not zero or skipped. The pinned stock Node spawner attempts SIGTERM on a detached child's nonzero exit, including deliberate Git refusals (`@effect/platform-node-shared` 4.1.3, `NodeChildProcessSpawner.ts`, `releaseProcess` and exit handler). Use the offline Linux container for **all subsequent contract invocations**, including baseline repeats and plant checks. Do not run the contract directly on the laptop, even under the baseline's sandbox. No real signals on the laptop, launchctl or Electron, and no host signal delivery from the container.
- **Scratch diagnostics, not acceptance:** a bare Git command probe, reduced tape, mutation, event/command trace, alternate spawner, modified watchdog or test/config edit can isolate a Git mismatch from runner cleanup or a timeout. Run any such contract invocation in the same offline container. Report which source and changes were used, what completed, and what did not. No such change belongs in the diff. A timeout, skip, or non-exiting worker is not a pass, even when a projection completes all 100 cases. If stock fails after setup, capture the first new disagreement or runner failure; do not expand this patch into a different adapter bug, runtime workaround or timeout change without review.
- Queue success does not run this integration contract. A natural schedule is evidence only for the exact tested commit and logged binary, and only when the relevant tests actually ran; do not dispatch or rerun CI for timing. No result here establishes #3104 or #3011's gates.

## Findings

- [#3104](https://github.com/kamp-us/tea-fabrika/issues/3104) is the independent T878 fetch fixture. [#3115](https://github.com/kamp-us/tea-fabrika/pull/3115) landed that repair with four-version scratch evidence, not stock full-depth L14/L15 acceptance. Its issue stays open for that evidence. This plan neither reruns nor repairs those tests.
- [#3011](https://github.com/kamp-us/tea-fabrika/issues/3011) still needs a non-skipped full-depth real L10 result on the cloud runner within its existing limit; the [first natural run](https://github.com/kamp-us/tea-fabrika/actions/runs/46661357165/job/142691470463) skipped. Fetch negotiation [#2978](https://github.com/kamp-us/tea-fabrika/issues/2978) and real interruption are not measured here. The plan cannot establish any of those results, or the candidate's stock pass before the candidate exists.
