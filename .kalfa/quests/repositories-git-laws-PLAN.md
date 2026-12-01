# 3011: Make the Git cleanup law cheaper and hold the read type guard

Ticket: https://github.com/kamp-us/tea-fabrika/issues/3011. `next/` only. Main at planning: `e8a6583b824b`.

```ts
// Sketch, test only. One seed per L10 Git leg, one new clone per tape.
// A normal committed directory reaches the existing guard; keep production code as is.
const pinned = yield* repositories.open(selected);
yield* pinned.read("docs"); // ReadFailed; no cat-file for this read
```

- Keep L10's success, refusal and interruption, both Git legs, seed `119120`, tapes of 1 to 4 naturals, and 10 fast / 100 full tapes per selected leg. Do less setup, not less checking. Do not raise the 60 s timeout.
- Keep the `not a blob` guard. Hold it with a public `Repository.read` of an ordinary committed directory. Do not change the regular-file check in `open` or its tests.
- Do not change `RepositoriesGit.ts`, Git in memory, shared timeouts, CI depth, or the other repository fixtures or their counts. [#3104](https://github.com/kamp-us/tea-fabrika/issues/3104) owns the shared SHA-256 fixture failure. [#2978](https://github.com/kamp-us/tea-fabrika/issues/2978) owns fetch negotiation.

## How others do it

Elm's update loop and Erlang/OTP's supervisors do not enter this change: no new state machine or process policy. Use Effect's existing scoped acquisition and interruption, already used by `RepositoriesGit` in `run` and `isolated`, with an explicit `Deferred` handoff in the law. The repo's [Effect test pattern](../patterns/effect-tests-run-in-it-effect.md) uses a stand-in and waits for an event, not a delay. Keep real children only where testing the platform release matters. No mocks of globals, new dependency or test runner.

Git already clones a populated local origin and checks out its default branch (`git clone -h`, local clone option). `git ls-tree -h` documents path selection and `-z` records. A local probe on Git 2.40.1 confirmed the relevant behavior below, rather than relying on the shape of a made-up reply. Memory Git implements local clone from a populated origin, copies its reachable objects and checks out its default branch, and its `ls-tree` path lookup returns tree entries (`internal/gitMemory.ts`, `clone`, `lookup`, `ls-tree`). Keep both implementations under the same repository law. [0098](../decisions/0098-each-package-owns-its-own-parts.md) puts the laws here, not in a repo-wide fixture or test config.

Versions from `pnpm-lock.yaml` and installed source: Effect, `@effect/platform-node` and `@effect/vitest` 4.1.3, fast-check 4.10.2, Vitest 5.1.2. `effect/src/process/ChildProcessSpawner.ts` gives the provided service's `make`, `makeHandle`, scoped `spawn` and `isRunning`; `Effect.acquireRelease`, `Effect.scoped`, `Fiber.interrupt`, `Deferred` and `Stream.never` are present. Keep L10's current fast-check property and shrinking so the same seed still gives the same tapes. Use `it.effect` for the new fixed read law. No new schema, tagged union, caller word or `fabrika.toml` setting: the types, service and tests already own these choices.

## L10: spend less on setup

Today `RepositoriesGit.integration.test.ts` starts from `fixture("sha1", "stable")` inside each tape. `RepositoriesGit.test-support.ts` creates a scoped root, isolates Git, makes an empty bare origin, clones it, adds and commits the settings and source, pushes, then resolves the commit. This is six Git calls before any case. Every cell restores the origin, even when it never changed. The memory leg is **not** safe to run locally on main: for an interruption it replaces the first Git child with a real Node interval, and memory Git delegates non-Git commands to NodeServices. The real leg has the same signal-bearing case. The file also has a separate `injected reader prefixes` property which never starts a child.

Build the Git layer once for each L10 property, keeping the existing generator. In one outer `Effect.scoped`, make the seed with the existing SHA-1 fixture once. Keep its isolated environment and populated `origin.git` alive for that leg. Do not modify that origin after setup. Every callback (including a shrink) gets a new scoped tape root, `person` folder and `selected` clone from the seed's absolute local origin path. Use that same built layer through the tape and through cleanup checks: a fresh memory layer would not know its origin. No sharing tape state, running tapes concurrently, or checking the seed checkout instead of the tape clone. Keep the existing 60 s per-test limit including seed setup.

Keep the per-cell tracked filesystem and child wrapper. Keep refusal via `remote set-url` to a missing absolute path under the tape root; restore it only for that cell, in a scope that restores even on failure, before the next cell. Do not re-point the origin for success or interruption. Add outcome checks: success returns the seed's pinned commit with its settings present; refusal is `RepositoriesError` with reason `DefaultUnknown`; interrupt waits for acquisition and observes interruption. Keep `held === 0`, at least one child acquired, every recorded child stopped, every recorded isolated directory gone, and the tape root gone after its scope closes. Assert nonempty isolated-directory observations for success and refusal; do not claim the original interruption reaches an isolated directory (it replaces the first local Git command). The seed root is also scope-owned and must be gone at the end of the leg.

Make the memory leg's interruption safe: hand the tracked wrapper a stand-in acquired with `Effect.acquireRelease`. It returns a handle whose stdout never completes and whose `isRunning` reflects acquisition and release. Signal `entered` only after acquiring and recording that handle; `Fiber.interrupt` waits for release. Never delegate the stand-in to NodeServices. Retain the real Node interval and OS-child checks in the full-depth real leg, in the integration file. The stand-in proves scope cleanup, not that Node terminates a real subprocess. Only the latter needs a CI host. Keep the existing separate injected reader property intact (20 fast / 200 full), and leave L1 and both L2 properties with their existing assertions, layers and 200-run counts.

### Full-depth setup evidence and target

On 12-logical-core Darwin arm64, Git 2.40.1, the lead measured 100 serial isolated SHA-1 scratch fixtures using local paths and the six setup commands: **9.898 s wall**. Git command subtotals: init 0.912 s, clone 1.774 s, add 0.687 s, commit 1.340 s, push 4.071 s, rev-parse 0.575 s. A second local scratch sample on that machine ran the same six commands once and then 100 fresh clones from the populated origin: **2.563 s wall** (0.089 s for seed setup), 106 Git calls vs 600. These are separate fixture-only samples, not Effect or Vitest timings, not the cost of the Node interruption path, and not a comparison against the issue's 4-core box.

`fc.sample(fc.array(fc.nat(), { minLength: 1, maxLength: 4 }), { seed: 119120, numRuns: 100 })` gave 100 tapes / 252 cells: 82 success, 83 refusal, 87 interruption. Thus one successful full-depth real-leg traversal has this top-level Git command budget by source (excludes Git's own children, shrinking, and the 87 Node replacements):

| Cost | Main | Planned |
| --- | ---: | ---: |
| Seed and clone setup | 600 | 106 |
| Successful opens, 8 each (advertised commit already present) | 656 | 656 |
| Refused opens, 5 each (fails at local `ls-remote --symref`) | 415 | 415 |
| Origin changes (83 set, then 252 or 83 restores) | 335 | 166 |
| Total | 2,006 | 1,343 |

That removes 663 Git calls per successful full leg, about a third, without skipping an open or interruption. Verify actual counts through the existing spawner seam or a scratch trace on a safe leg; do not add a hard timing or command-count gate to the product law. Record fixture-only cost separately from whole-property duration and report the tool versions, machine and test depth.

Historical cloud evidence is mixed. [#3011](https://github.com/kamp-us/tea-fabrika/issues/3011) reports a 60 s timeout at full depth on a 4-core box. A later [scheduled integration job](https://github.com/kamp-us/tea-fabrika/actions/runs/46594159818/job/142459141673) on pre-fix main `303acc824ef0` logged L10 at 3.426 s in memory and 19.581 s in real Git (by suite order). All nine tests in the file passed; the job failed elsewhere. These are historical measurements, not an A/B comparison with this plan or a reliable reproduction of the reported timeout. The local measurements establish setup cost and a likely saving, not the cloud timeout's sole cause or enough headroom under cloud load.

## Read: one value traced

1. In a disposable SHA-1 clone with a local bare origin, commit an ordinary `docs/intro.txt` along with regular `.fabrika/fabrika.toml`, then push to the origin's `stable` branch. The isolated Git commands over `selected/.git/objects` found the advertised commit with `rev-parse --verify <commit>^{commit}`. The three-path settings list returned a regular blob at the right name; no legacy paths were listed.
2. Call `Repositories.open(selected)`. It reads the regular settings blob and returns a pinned `Repository`. Start the read's command observation after this succeeds; the settings read legitimately uses `cat-file`.
3. `pinned.read("docs")` sends `ls-tree -z <commit> -- docs`. The scratch result was `040000 tree <40 lowercase hex>\tdocs\0` (observed `449252fac5c0df41e329786c5a512454dd437724`). It has a NUL, the requested path, recognized mode and type, and valid ID. `entries` accepts it and `entry` is non-null; unlike a non-blob at the settings path, this reaches `blob(found)`'s type guard. The result is `RepositoriesError` with reason `ReadFailed` without calling `cat-file`.
4. `pinned.read("docs/intro.txt")` has a `100644 blob` record and returns its committed bytes; `pinned.read("missing")` has no record and returns `null`. In the probe `cat-file blob <docs tree id>` exited 128. Therefore `ReadFailed` alone is not evidence for the guard: deleting it could still fail for the wrong reason. Check the command boundary, not private error text.

Proof commands, run on scratch paths with no network, hooks, signals, launchd or Electron: `git init --bare --initial-branch=stable`, `git clone`, `git add`, `git commit`, `git push origin stable`, `git ls-remote --symref`, `git rev-parse --verify`, then `git --no-replace-objects --literal-pathspecs ls-tree -z <commit> -- <path>` and `git cat-file blob <tree-id>` with `GIT_OBJECT_DIRECTORY` set to the selected clone's objects in a separate bare Git directory. The probe establishes normal directory reachability only, not gitlinks or crafted records. The unchanged L2 settings fault list already exercises tree, commit and symlink records at the settings path; those go through the settings check first and are not evidence for this guard.

## Laws

| Law | Kind and inputs | Plant (turns it red) |
| --- | --- | --- |
| T878 L10: success, refusal and interruption release each acquired Git child and scoped directory | Test, `RepositoriesGit.integration.test.ts`; unchanged generated tape and counts on both Git legs. (a)–(c) below. | (a) Pin the wrong object or drop the settings read: snapshot check fails. (b) Fall back to the local commit when the origin will not answer: the refusal check fails. (a), (b) or (c) Detach an acquired child or directory from the scopes that close with the open: release checks fail; (c) skip joining interruption or release the stand-in only on normal exit: retained handle/counter or interruption check fails. Memory is the stand-in for scope behavior; the real leg also detects a still-running OS child. |
| T878 L17: a pinned directory entry is refused before a blob read | Test, `RepositoriesGit.integration.test.ts`, both `GitLaws.gits` legs. Fixed (d)–(f) rather than generated: one normal mode/type pair suffices, the neighboring controls distinguish absence and success, and no random path text is needed. | (d) Delete `found.type !== "blob"`: the observed read sends `cat-file blob`, even though it still refuses. Return `null` for the directory: `ReadFailed` assertion fails. (e) Reject all entries: committed bytes check fails. (f) Treat a missing entry as an error: `null` check fails. |
| T878 L2: settings refusal stays separate | Test, existing fixed 200-run fault and legacy tapes; no changes. | Existing regression plant: drop the root `fabrika.toml` refusal and legacy world 0 wrongly succeeds. The injected tree, commit and symlink settings cases still assert refusal; they do not by themselves isolate which guard refused. |

Use a pass-through spawner recorder for L17. For (d) assert that the read's `ls-tree` was for the requested path at the pinned commit, that it refused with the typed reason, and that it issued no `cat-file`. Read the two controls independently so the file's allowed `cat-file` cannot hide a forbidden one. Do not stub a Git failure to manufacture reachability. For review, temporarily remove only the blob-type guard, run L17 on safe legs, and restore the guard. A wrong call to `cat-file` must be the observed break. These are runtime laws about Git results and scope release, not lint or type checks.

## Generators

- (a) `cell % 3 === 0`: intact local origin advertising the held commit. Open traverses listing and settings blob, then scopes close.
- (b) `cell % 3 === 1`: valid selected clone, but its origin points to the missing local path. It passes location, format, origin and URL lookup before `ls-remote --symref` refuses. No fallback.
- (c) `cell % 3 === 2`: intact origin, but the first command acquires a held child. Wait for `entered`, then interrupt. This is not a temp-directory interruption case.
- (d) `docs`: at the pinned commit, valid ordinary tree record, not settings, reaches the type guard.
- (e) `docs/intro.txt`: valid regular blob, reaches `cat-file` and returns bytes.
- (f) `missing`: no entry, exits at the absence check with `null`.

## Files

| File (under `next/packages/libfabrika/src/node/repositories/`) | Change | Product lines expected |
| --- | --- | ---: |
| `RepositoriesGit.integration.test.ts` | L10 fixture lifetime and safe memory interruption; L17 using the ordinary directory and its controls | 0 (about 100–140 test lines changed) |
| `RepositoriesGit.test-support.ts` | Reuse the existing SHA-1 creation for the seed; factor only the small L10 scoped clone helper if needed | 0 (up to 20 test-support lines) |

## Size

1. L10: one seed per leg, fresh tape clone, refusal-only origin updates and a safe interruption handle in memory. Keep the real host branch, cases and counts. About 1.5 agent hours, 1–2 files.
2. L17: ordinary committed directory, blob and absent controls, and guard-deletion proof. About 1 agent hour, 1 file. Neither slice needs a product/API or owner decision. Confidence 95% for guard reachability and fixture shape; cloud wall time remains to be measured.

## Validation and acceptance

- Planning evidence: recorded scratch Git CLI probe and fixture timings above. With Node 26.13.0, `FABRIKA_TEST_DEPTH=fast nice -n 15 pnpm --filter @kampus/libfabrika exec vitest run src/node/repositories/RepositoriesGit.integration.test.ts -t 'injected reader prefixes' --reporter=verbose` passed 1 test, skipped the other 4; no old L10 was run at either depth. `git rev-parse HEAD origin/main` matched at planning.
- Build, laptop: after the stand-in change, use the same package command with `-t 'memory git.*L10:|injected reader prefixes|L17:'`, first at `FABRIKA_TEST_DEPTH=fast`, then `full`. Confirm the actual names selected, including 100 full memory tapes, both full L17 Git legs, and **no real L10**. Run the unchanged L2 in memory by name if checking settings regressions. All origins in these checks are scratch paths or canned stand-in responses; no network, real signal, launchd or Electron. Do not run the unfiltered integration file, package integration suite, or another broad host target on the laptop. For build validation, format, lint and typecheck the affected package without running an unsafe host target.
- Required PR and merge-queue CI runs at fast depth; libfabrika `test` excludes `.integration.test.*`, so required CI does not execute these laws. The existing [scheduled integration workflow](../../.github/workflows/scheduled.yaml) runs `test:integration` with both depth variables `full`. When a natural run covers the built revision, report the real L10 result and wall time under the unchanged 60 s timeout, with the machine and load if known. Do not force or dispatch a workflow solely for this timing. Until full real Git evidence exists, record the signal-bearing L10 result and cloud headroom as residual acceptance, not passed on the strength of a laptop sample, memory property or queue result. If it still times out, report where work remains and measure it before proposing another cut; do not inflate the timeout or reduce the cases.

## Findings

- The [SHA-256 fixture ticket](https://github.com/kamp-us/tea-fabrika/issues/3104) documents an empty-origin clone choosing SHA-1 on Git 2.40.1, with a later push refusing. L10 uses SHA-1 only. Do not count a full-file SHA-256 failure as L10 evidence or repair the shared fixture here.
- The [fetch negotiation ticket](https://github.com/kamp-us/tea-fabrika/issues/2978) documents the empty temp bare repo offering no existing refs on a fetch miss. The L10 success fixture already holds the advertised commit; its refusal cannot reach fetch. Neither this count nor the directory probe tells us anything about download policy.
