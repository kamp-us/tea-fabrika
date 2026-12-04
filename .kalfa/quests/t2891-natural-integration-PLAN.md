# Plan: run I14's Git reference once per history (#2891)

```ts
// Sketch, I14 only. Each `againstGit` call opens its own bare repository.
const reference = yield* gitRebaseReference(texture);
const asIs = yield* againstGit(reference);
const older = yield* pathSaying("2.40.1");
const standIn = yield* underPath(older)(againstGit(reference));
```

**Call:** Share the reference answers, not a repository or a candidate result (95% sure). The current source proves 54 repeated forward `git rebase` calls over the three successful draws. This is enough to justify a matched before/after for I14. It does not explain the latest timeout or predict its wall time. This plan does not authorize a build, a GitHub write, or a new CI run.

## Evidence

[Run 46429736307](https://github.com/kamp-us/tea-fabrika/actions/runs/46429736307/job/141886101171) was on `8892c4943`. Its integration step ran about 37m51s and failed; [the run's issue record](https://github.com/kamp-us/tea-fabrika/issues/2389#issuecomment-7282037070) names #2870, not a timeout. The file timings below come from the [historical issue receipt](https://github.com/kamp-us/tea-fabrika/issues/2891#issuecomment-7282366682), not a retained artifact. They are file times, not additive leg wall times: `@kalfa/git` was 874 s wall, libfabrika 2,020 s, fabrika 1,246 s.

| Historical file | Seconds | Prior cut or boundary |
| --- | ---: | --- |
| `kalfa/git/src/ProcessRepository.integration.test.ts` | 872 | [#2856](https://github.com/kamp-us/tea-fabrika/issues/2856) records another 748 s measurement of this real-Git file; [#2869](https://github.com/kamp-us/tea-fabrika/pull/2869) targeted its stand-in sibling (43.6 → 22.7 s median wall) and optimized shared byte readers; it did not change I14. [#2742](https://github.com/kamp-us/tea-fabrika/pull/2742) cut memory seeding and split unit law files; [#2784](https://github.com/kamp-us/tea-fabrika/pull/2784) and [#2859](https://github.com/kamp-us/tea-fabrika/pull/2859) moved the shared test support without changing the claims. [#2882](https://github.com/kamp-us/tea-fabrika/pull/2882) cut repeated stderr buffering on real fetch; it is not on the I14 reference path. [#2903](https://github.com/kamp-us/tea-fabrika/pull/2903) already removed the lister's repeated reference copies in `kalfa/git/src/internal/command.ts`. |
| `next/packages/libfabrika/src/node/repositories/RepositoriesGit.identity.integration.test.ts` | 450 | #2908 landed as [#2979](https://github.com/kamp-us/tea-fabrika/pull/2979): L5 real Git 203.4 → 141.7 s over 300 full-depth draws on one box; file 250 → 177 s. The parallel-opens experiment was declined. #2978 is the separate fetch-miss negotiation lead. #3011 landed as [#3109](https://github.com/kamp-us/tea-fabrika/pull/3109) in the cleanup law (100 fixture setups 9.898 → 2.563 s); #3104's SHA-256 fixture fix landed as [#3115](https://github.com/kamp-us/tea-fabrika/pull/3115) and still awaits stock full-depth evidence. |
| `next/packages/libfabrika/src/node/gateway/Tasks.integration.test.ts` | 354 | #2907 → [#2972](https://github.com/kamp-us/tea-fabrika/pull/2972): 135,772 → 9,600 job rows decoded; #2969 → [#3102](https://github.com/kamp-us/tea-fabrika/pull/3102): 511,000 → 7 synthetic schema statements; #2970 → [#3107](https://github.com/kamp-us/tea-fabrika/pull/3107): 173,726 → 22,095 paged membership rows; #2971 → [#3113](https://github.com/kamp-us/tea-fabrika/pull/3113#issuecomment-7314117303): 854 → 116 full `entries` reads at fast depth. #2968 already owns the all-task listing repeat. |
| `next/packages/libfabrika/src/node/StartChild.integration.test.ts` | 327 | #2906 → [#2995](https://github.com/kamp-us/tea-fabrika/pull/2995), 1,255,359 → 0 checkpoint text bytes read back by saves in the matched fast workload. #2996 → [#3037](https://github.com/kamp-us/tea-fabrika/pull/3037) removes reads on empty folds; the wall difference was within noise. |
| `next/packages/libfabrika/src/node/StartChildBoundary.integration.test.ts` | 317 | [#2893](https://github.com/kamp-us/tea-fabrika/pull/2893) narrowed L6's read to the new child, 298.7 → 246.5 s locally at full depth. #2995 cuts save reads and #3037 halves the measured split-checkpoint load bytes; these are separate from #2893. |
| `next/apps/fabrika/src/build.integration.test.ts` | 307 | [#2897](https://github.com/kamp-us/tea-fabrika/pull/2897) builds once and copies the result for the same first pick: file 275.5 → 190.7 s locally at full depth. |
| `next/packages/libfabrika/src/node/dev/watch.laws.integration.test.ts` | 271 | No separately measured repeat established here. |
| `next/apps/fabrika/src/instance-wire.integration.test.ts` | 270 | No separately measured repeat established here; this file has real workerd kills. |

The natural [job 142748197620](https://github.com/kamp-us/tea-fabrika/actions/runs/46677149695/job/142748197620), on `dd225d8d3`, is different. The `turbo` step ended after 45m12s; the [issue record](https://github.com/kamp-us/tea-fabrika/issues/2389#issuecomment-7317069141) confirms the timeout. The Actions artifacts endpoint returned zero, and `.github/workflows/scheduled.yaml:158–165` allows the results upload to succeed with no files. [#3131](https://github.com/kamp-us/tea-fabrika/issues/3131) independently proved that the pinned uploader misses written reports under hidden `.turbo` by default (synthetic count 0, or 1 with hidden matching). That is an evidence-collection defect, not a runtime cause or part of this plan. An interrupted Vitest process may not have written a report at all. This gives no file or law attribution. Nearby green workflow records such as [46686339931](https://github.com/kamp-us/tea-fabrika/actions/runs/46686339931) and [46677644510](https://github.com/kamp-us/tea-fabrika/actions/runs/46677644510) skipped `tests`; they are not green full runs.

### What repeats on main at `9f5a8b136`

- [#2315](https://github.com/kamp-us/tea-fabrika/pull/2315) made I14 compare the adapter with real Git. [#2396](https://github.com/kamp-us/tea-fabrika/pull/2396) added the second adapter leg. Its [plan](kalfa-git-rebase-branch-PLAN.md#real-git-time-budget) budgeted about 75 s for the **whole second comparison**, not for its reference half alone. The I14 body and its seed/PATH helpers are unchanged between `8892c4943` and `9f5a8b136`; the product and command helpers did change, so the historical file time is not a current baseline. No per-I14 historical timing was recovered.
- `kalfa/git/src/ProcessRepository.integration.test.ts:1475–1520,1583–1604`: each of the two `againstGit(texture)` effects builds the same carrier, seeds a bare candidate, imports a separate working copy, compares the seeded IDs, pins committer/time and runs both porcelain flag sets. `gitRebased` (lines 1415–1453) takes only the working copy, its reader, the three commit IDs, flags and committer. It does not take the candidate's answer or spans. It detaches at the supplied commit on every call and aborts on conflict; both copies see the same ordered inputs.
- `kalfa/git/src/ProcessSeed.test-support.ts:431–474,480–539`: `gitIn` pins the environment, `workingCopy` imports the same history, and `pathSaying` intercepts only the `version` verb. It restores the real PATH and executes the same binary for `checkout`, `rebase`, `diff`, `rev-list`, and object reads. `kalfa/git/src/ProcessRepository.ts:495–499,1120–1123,1148–1196` shows where the reported version matters: the candidate's replay gate, not the working-copy reader's `readCommit` at either supported version. This is not a comparison between two installed Git versions.
- `kalfa/git/src/History.squash.test-support.ts:125–154` lists **nine** current cases, not the eight in the old estimate. Static source count for three completed draws without retries or shrinking: 9 cases × 2 flags × 2 legs × 3 draws = **108** forward porcelain rebase commands and 108 preceding detached checkouts. Share the two answers per case and each count becomes **54**, while the adapter still answers **54** calls on six separate bare seeds. Extra `--abort`, `diff`, `rev-list`, object-read and fixture commands are not in the forward count. This is a projected command delta, not a measured time delta.

## Known way and shape

The Git 2.40.1 `git-rebase(1)` manual describes `--force-rebase`, `--empty=keep`, and `--reapply-cherry-picks`: keep both actual command variants because they distinguish different behaviors. The shipped [Git 2.44 release notes](https://github.com/git/git/blob/master/Documentation/RelNotes/2.44.0.txt) are the version source cited by #2396. The nearby precedent for sharing invariant real setup while retaining independent candidates is [#2897](https://github.com/kamp-us/tea-fabrika/pull/2897). The Elm separation here is plain comparison of values after effects have completed; Erlang/OTP supervision has no part in this test. No new service, scheduling policy, cache, or setting is needed. ADR [0098](../decisions/0098-each-package-owns-its-own-parts.md) keeps the test with `kalfa/git`; the existing helpers are sufficient. The `kalfa/git` lockfile importer pins `effect`, `@effect/platform-node` and `@effect/vitest` to 4.1.3 and Vitest to 5.1.2. Use the same `Effect.gen`, `Effect.scoped`, `TestClock`, and property registration as the source. `Effect.Success<ReturnType<…>>` is already used in `kalfa/git/src/ProcessRepository.rebase.test.ts`.

```ts
// Sketch, private test values. Use the existing result shape, not a new schema or wire type.
type GitRebaseAnswer = Effect.Success<ReturnType<typeof gitRebased>>;
type RebaseReference = {
  readonly history: ReturnType<typeof againstGitCarrier>["history"];
  readonly ids: Effect.Success<ReturnType<typeof workingCopy>>["ids"];
  readonly cases: ReadonlyArray<{
    readonly input: ReturnType<typeof againstGitCarrier>["cases"][number];
    readonly keeping: GitRebaseAnswer;
    readonly dropping: GitRebaseAnswer;
  }>;
};
```

Build this value once at the original PATH per property draw, not across draws. Scope the working copy and its reader inside the reference effect; return only original IDs, generated input and fully read answers, never its service or directory. Run the reference cases in the existing order, using the same committer, timestamp and both flag lists. Leave `gitRebased`, `workingCopy`, and the PATH helper behavior alone. Seed a fresh bare repository for each adapter leg, check its full ID list against the reference, reset `TestClock` to the same timestamp, and run the unchanged I14 comparisons for each ordered case. Apply `underPath(older)` only to the second candidate effect, including its open. Keep both replay assertions and the real version probe (now point it at the candidate's bare repository, as I15 already does). Keep the I14 title, placement, 3 draws, seed 119120, timeout, lane, and all assertions. Do not touch I13, I15, the shared laws, fetch, configuration, or product code.

**One value through the law.** For “a commit that becomes empty”, import the generated history in one working copy. `--empty=keep --reapply-cherry-picks` produces the kept commit, while the default run drops it. Save both answers with that case and the imported IDs. The as-is adapter and the fake-2.40.1 adapter each start on separate bare copies of that history, each must still produce the kept result, and both compare against both recorded answers. A supported real Git still needs to make some I14 answer by replay; the fake-old candidate must make none by replay.

## Laws

| Law | Kind | Inputs | Plant and required red |
| --- | --- | --- | --- |
| I14: both legs preserve the same Git-relative tree, author, committer, trimmed-message comparison, conditional ID comparison, drops and sorted conflict paths. Both seeds have the reference's exact IDs. | Existing host test, `ProcessRepository.integration.test.ts` | (a), (b), (c), (d) | Keep I14's existing plants for dropping a start-empty commit, swapping author or committer, and bypassing the replay version gate. I14 still checks that a commit that becomes empty is kept (a). Removing only the replay count check stays green in both I14 projections: an empty replay answer still falls back. The existing P25 stand-in in `ProcessRepository.rebase.test.ts` catches that deletion at `(e) the count: one id fewer: the commands, in order`. Swap the two reference flag results (a); reuse a reference from another generated history (b); a wrong conflict answer when reached (c); change the normalization or skip a byte-sensitive comparison (d). |
| I14: both legs still invoke the candidate and check its own trace, with the version distinction intact. | Existing host test and matched call receipt | (a)–(d), on Git ≥2.44 for the two paths | Open the second candidate before applying the fake PATH: the replay assertion goes red on supported Git. Suppress the real leg's replay signal: its replay assertion goes red. Replace the second candidate call with the first answer or skip a case: the call receipt goes red. |
| I14 reference budget: each successful draw makes one working copy, and one forward porcelain rebase per `(case, flags)` with that copy. Each leg uses its own bare seed. | One-time matched command receipt, not a wall-clock assertion | (a)–(d), same existing three draws | Move reference construction back under both legs: 108 forward calls instead of 54. Coalesce the two flag sets: the receipt misses a flag/case pair and the empty/cherry-pick assertion goes red. |

## Generators

Use the same `textureArb` and `againstGitCarrier`, with no new examples or draw reduction. Classes are the ordered names in `AGAINST_GIT_CLASSES`:

- (a) Commit starts empty, becomes empty, or upstream already has its patch. Valid histories reach the keep/drop comparison.
- (b) Rename against a change and same rename on both sides. Both have the parents and paths needed to reach the tree and ID comparison.
- (c) Add a file in the folder the other side renamed. Preserve the real Git conflict/success answer and the existing path comparison when it conflicts; don't fabricate a conflict to reduce oracle work.
- (d) No final newline, leading blank lines, and leading space/tab lines. Valid commits reach the message, author, committer, and conditional ID comparisons.

## Measurement and acceptance gate

No tests were run in the audit. `ProcessRepository.integration.test.ts:2–3` forbids running the stock file on the laptop, including when filtered. Do not launch the stock file, the integration package, a workflow, or a paid run from this audit. Keep the stand-in and the real proof distinct: the pure trace and matched command count prove the duplication; a stub cannot establish the installed Git's actual rebase output or version gate. A later approved proof uses only I14, the same Git binary (≥2.44 for both candidate paths), Node/pnpm/Vitest versions, three draws, seed, and unchanged resources on the two revisions. Use a scratch count at the existing `ChildProcessSpawner` seam for both sides. Count forward porcelain by `rebase --force-rebase`, separately from `rebase --abort` and `replay`; attribute calls to the disposable worktree or each bare candidate. The receipt must show both variants for each case, 108 → 54 forward porcelain calls, 6 → 3 working copies, 6 → 6 candidate bare seeds, and 54 → 54 candidate rebase calls. Count the latter at the actual repository-call/trace boundary, not by counting `git replay` children. Preserve ordered checks and show the coverage and plants independently of the time measurement.

For a timing claim, use a matched, uninstrumented I14 pair repeated three times and report each duration and median on the same runner. No production, host-wide, or scheduling changes; no timeout edits. Use either an explicitly approved, signal- and network-denied disposable projection with naturally ending Git children, labeled as a projection, or approved CI-only proof. Do not run real-signal, Electron, launchctl, or live-service tests. If there is no authorized safe proof, leave timing unclaimed. Do not take this cut forward on wall-time grounds if the count or the laws miss, or if the matched wall delta is inside the observed spread. A successful I14 receipt does not close #2891: wait for three actual full natural integration legs with clear margin below 45 minutes, not green skipped workflows, and keep unreported timeouts unattributed.

## Files

| File | Change | Product lines expected |
| --- | --- | ---: |
| `kalfa/git/src/ProcessRepository.integration.test.ts` | Separate building the reference from comparing each candidate in I14; keep the private types, test, and plants at their existing seam. Keep the existing 1,695-line cap by consolidating I14's explanatory comments and repeated setup; do not edit the lint config. | 0 |

No new glossary word, dependency or setting.

## Size

1. One test-only slice: I14's reference value and both unchanged comparisons together, one test file, about 40–65 touched test lines, 1–2 agent hours plus validation if authorized. Independent review checks the count, scoping, both candidate paths and plants.

## Findings

- The old rebase plan's 75 s estimate covers a whole extra leg, including candidate work this plan retains. It cannot tell us how many seconds this cut will save on the scheduled runner.
- S40 and S45 still seed the same uncut history at different limits (`kalfa/git/src/Rebase.test-support.ts:342–517`, `kalfa/git/src/Squash.test-support.ts:398–641`). By source count, S40 seeds it seven times plus one shallow seed per draw; S45 seeds it nine times plus one shallow seed. At six draws each that is 96 uncut seeds and 12 shallow seeds. Each real seed owns a temp directory, `git init`, `fast-import`, opening and a batched tree lookup (`kalfa/git/src/ProcessSeed.test-support.ts:79–86,214–259`). #2742 measured repeated setup on **memory**, where storing an immutable history and giving each seed its own cell is safe (`kalfa/git/src/MemorySeed.test-support.ts:97–107`). The separate lead's 12 paired direct-Git batches, five independent receiver directories per batch with 36 commits and eight files each, reduced fixture Git calls 180 → 36 and median setup 124.0 → 42.8 ms per batch by seeding once and copying bytes. It checked equal refs, IDs, tree IDs, file contents, object counts, and independent ref removal. This is a synthetic mechanism receipt, not matched S40/S45 evidence. Keep that mechanism out of I14. A separate proposed seed cut would need a receipt for the actual law inputs and their fingerprints, with pristine templates scoped to the draw, settings-independent seed inputs and Git invocation, and no shared refs, config, alternates, hardlinks or object storage.
- The artifact-free timeout cannot tell us which file was slow or whether three full natural jobs will now have headroom. Other cost leads with their own tickets stay outside this cut.
