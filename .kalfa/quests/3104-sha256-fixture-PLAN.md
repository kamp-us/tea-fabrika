# 3104: Seed the Git fixture before cloning

Ticket: https://github.com/kamp-us/tea-fabrika/issues/3104. `next/` only. Base: `71151785e3bce1811e03940555777e971f18e80a`, after [#3109](https://github.com/kamp-us/tea-fabrika/pull/3109).

```ts
// Sketch: the same setup on both Git legs and for both object formats.
const format: "sha1" | "sha256" = "sha256";
yield* git(root, ["init", "--bare", `--object-format=${format}`, "--initial-branch=release", origin]);
yield* git(root, ["init", `--object-format=${format}`, "--initial-branch=release", seed]);
// Write the existing settings and source in seed, then add and commit them.
yield* git(seed, ["push", origin, "release"]);
yield* git(root, ["clone", origin, selected]);
const commit = yield* git(selected, ["rev-parse", "HEAD"]);
```

Use a populated local origin and stop setup at the first failed Git command. Do not change `Repositories.open`, fetch negotiation ([#2978](https://github.com/kamp-us/tea-fabrika/issues/2978)), L10 interruption or timing ([#3011](https://github.com/kamp-us/tea-fabrika/issues/3011)), L17, or any existing law's generators, seed, assertions, depth or time limits. There is no owner question.

## Known way and checked versions

Neither [Elm's update loop](https://guide.elm-lang.org/architecture/) nor [OTP supervision](https://www.erlang.org/doc/system/sup_princ.html) applies: this is setup data, not a state machine or a change to process supervision. Git's own [clone tests at v2.40.1](https://github.com/git/git/blob/v2.40.1/t/t5601-clone.sh) create commits before asserting the cloned files. Use [`git init --object-format` and `--initial-branch`](https://git-scm.com/docs/git-init/2.40.0) to name the format and branch at creation, then [`git clone`](https://git-scm.com/docs/git-clone/2.40.0) to check out the populated remote's branch and configure `origin`. This keeps the fixture an actual clone. Do not rely on empty-clone transport switches, `init.defaultObjectFormat`, manual edits to Git's internal config, or `GIT_DEFAULT_HASH`: the last worked in a local probe but [Git's own manual](https://git-scm.com/docs/git/2.40.0#Documentation/git.txt-codeGITDEFAULTHASHcode) calls it experimental and says not to rely on it for clone.

| Version | What the evidence establishes |
| --- | --- |
| Git 2.38.0 | Ran `git --version` on a disposable upstream build. `kalfa/git/README.md` and `kalfa/git/src/ProcessRepository.ts` (`OPEN_NEEDS`) document 2.38 as the `@kalfa/git/process` floor. `RepositoriesGit.ts` uses its own command adapter, not that layer, and has no separate version gate. Use 2.38.0 as the lower compatibility check, not as a new libfabrika runtime contract. |
| Apple Git 2.39.3 (Apple Git-146) | The laptop's Apple binary. Both this and 2.40.1 also appear as real command outputs in `next/packages/libfabrika/fixtures/hands/git-version.json`, not as version stand-ins. |
| Git 2.40.1 | The laptop's first Git on `PATH` and the ticket's failing binary. The lead observed both full-depth real L14 and L15 on exact main fail with SHA-256 counterexamples and `DefaultUnknown`. Require green on this actual binary, not on a shim that prints its version. |
| Git 2.56.1 | Logged by the [recent scheduled integration job](https://github.com/kamp-us/tea-fabrika/actions/runs/46594159818/job/142459141673) on `ubuntu-26.04`, and by [the existing turbo runner job](https://github.com/kamp-us/tea-fabrika/actions/jobs/142682081759). A disposable upstream build also reports this version. `scheduled.yaml` uses `ubuntu-latest`, not a pinned Git matrix. The [first natural run after #3109](https://github.com/kamp-us/tea-fabrika/actions/runs/46661357165/job/142691470463) skipped the tests. No existing job is proof of this fix. |

This plan ran the proposed init, commit, local push and clone in ordinary offline scratch repositories for both formats on all four binaries. For SHA-1 `stable` and SHA-256 `release`, selected and origin tips agreed, the selected branch and tracking ref agreed with the origin, both checkout files matched, the IDs were 40 and 64 hex digits respectively, and a subsequent selected-to-origin push worked. With the original order on both binaries, path, `file://`, `--no-local` and a `-c init.defaultObjectFormat=sha256` probe all returned `sha1` for an empty SHA-256 origin; the wrong-format clone's push exited 128, with empty stdout and `fatal: the receiving end does not support this repository's hash algorithm` on stderr.

Effect, `@effect/platform-node` and `@effect/vitest` are **4.1.3** in `pnpm-lock.yaml`; fast-check is **4.10.2**, Vitest **5.1.2**. The installed `effect/src/process/ChildProcessSpawner.ts` implements `string` by reading stdout and draining stderr but never observing `handle.exitCode`; `exitCode(command)` would spawn a second process, not inspect the first one. This plan ran the exact-main `git` export with a typed stand-in returning the observed status 128 and stderr: it spawned once and succeeded with `""`. The [Effect guide and local pattern](../patterns/effect-tests-run-in-it-effect.md) use scoped children and `it.effect`; `Git.integration.test.ts` already shows one scoped `spawn` with concurrent stdout, stderr and exit collection. Reuse that idiom locally, not a new package or another CLI wrapper. [0098](../decisions/0098-each-package-owns-its-own-parts.md) keeps the fixture and its laws in this module.

## Build shape and one example

- Keep `fixture(format: "sha1" | "sha256", branch: string)` and the returned `{ fs, path, root, origin, repo, person, branch, commit }`. Keep `makeTempDirectoryScoped` and `RepositoryOpenTest.isolateGit(root)`, including restoring the environment before directory release. The new `seed` checkout is private to this scope and is not returned or reused across cases. Both the bare origin and seed get the requested format and branch. The seed writes exactly `fabrika-version = "0.0.0"\n` and `committed source` at the existing paths, commits them, pushes directly to the local bare origin, then the ordinary clone creates `selected` with the same settings, source, origin and tracking branch. Return the selected clone's `HEAD`, not a guessed ID.
- In `RepositoriesGit.test-support.ts`, keep the `git(cwd, args)` call shape, env and trimmed stdout on success. Use one `spawner.spawn` inside an inner `Effect.scoped`, then collect stdout and stderr as text and await the same handle's exit code concurrently. Check the code before returning any stdout. Fail the fixture Effect on nonzero with the command, code and trimmed stderr; leave spawn/stream errors in the failure channel. Exit zero with stderr is still a success. Expected refusals in the laws already use raw handles or `spawner.exitCode`, for example `holds` in L14; leave those deliberate probes alone. The new setup is seven Git calls rather than six, once per existing fixture invocation (once per L10 leg after #3109). Correct the shared comment; existing estimates already pad opens. Keep existing timeouts, including L10's 60 s, and do not turn elapsed time into a new law.
- `internal/gitMemory.ts` is reachable only through `Git.ts` from `GitLaws.test-support.ts`. Its `init` currently only accepts `--bare`, while its populated local clone and path push already work. Add only the equivalent fixture form of `init --object-format=… --initial-branch=… <target>` without `--bare`: create/register a non-bare store under `target/.git` and its worktree at the canonical target with unborn HEAD at the requested branch and an empty index. Keep bare init, unsupported commands, clone, push and dispatch as they are. Do not make simulated empty clone infer like a particular old Git. Both legs now execute the same setup without new flags or a real-only branch in the fixture.
- No new schema, `_tag` union, glossary term, protocol or setting. The existing format literals and Git command status are enough; this is fixed test setup, not a `fabrika.toml` choice.

For one SHA-256 L14 tape, both explicit `init` commands create `release`; the seed commits the two files and pushes that first commit before `selected` exists. The clone sees a real advertised tip, checks out the same commit and records the local origin. A later `pushedElsewhere` move can make `selected` miss that tip without changing any fixture semantics. L14 still tests the fetch and trace assertions. For L15, the fixture instead lets setup create and advertise a new settings commit before the targeted blob read is refused. A refused seed push stops before clone or open and reports a fixture command error, not `DefaultUnknown`.

## Laws

| Law | Kind and inputs | Plant that must turn it red |
| --- | --- | --- |
| The shared fixture returns a clone of a populated origin in the requested format, at the requested branch and commit, with unchanged checkout bytes and configured local origin. | Test, new `RepositoriesGit.fixture.integration.test.ts`, `GitLaws.gits`; fixed (a), (b) cover the two formats without sampling. Assert origin and clone formats, the advertised symbolic branch plus tip (`ls-remote --symref`), selected `HEAD`, local branch and remote-tracking tip, and both files. Use supported Git commands and scope the roots. | (a) Force SHA-256 for every fixture: SHA-1 guard fails. (b) Switch back to cloning the empty bare origin: red on real 2.40.1 before reader open, at the wrong-format push. Hard-code `release`, drop the push, or omit a file: branch, setup or contents fail. |
| The helper gets both streams and exit from one Git process and uses the exit code, not the presence or absence of output, to decide success. A setup refusal stops subsequent setup. | Test with finite `ChildProcessSpawner.makeHandle` stand-ins (c), (d), no real child. Wrap with `Recorder.layer` if asserting call counts/order. Use a failed push handle, not an injected spawn Effect failure, so the exit check must run. | (c) Switch back to `.string`, or accept nonzero with nonempty stdout: refusal becomes success. Ignore stderr: diagnostic fails. Allow clone after the refused push: recorded commands fail. Spawn once for each result: single-spawn check fails. (d) Reject stderr on code zero or return stdout untrimmed: success value fails. |
| T878 L14 and generated L15 keep their existing behavior on real Git at full depth as well as memory. The real SHA-1 blobless L15 scenario and L16 also stay green. | Existing tests in `RepositoriesGit.fetch.integration.test.ts`. Keep seed `119120`, both generated format choices, 1–4 L14 moves (20 fast / 200 full), the L15 body generator (10 fast / 100 full), the exact fetch command and trace assertions and L15's `ReadFailed` cause naming the blob. The distinct SHA-1 scenarios stay fixed. | (b) Restore the original fixture order on real 2.40.1: both generated real tests go red on SHA-256 during setup. Do not patch the reader to hide that failure or accept a different error. |

These laws measure runtime outcomes, so lint and types alone cannot hold them. The stand-in proves exit handling without starting a child. It cannot prove hash detection in Git's clone; that needs the named real binaries, offline. Follow [the Recorder pattern](../patterns/a-law-watches-calls-with-a-recorder.md) for any new service call observation. Leave the preexisting fetch recorder unchanged.

## Generators

- (a) Fixed SHA-1, branch `stable`; the complete fixture succeeds and returns a 40-digit ID. Keeps the SHA-1 control independent of `release`.
- (b) Fixed SHA-256, branch `release`; the complete fixture succeeds and returns a 64-digit ID. Also reaches the unchanged generated SHA-256 reader cases.
- (c) Valid setup up to push, which returns status 128 and the known diagnostic with empty stdout. Also use nonzero with nonempty stdout to catch output-based acceptance. Check that no clone or HEAD resolution follows the failed push. Do not confuse this with a failed spawn.
- (d) Status 0 with padded stdout and a benign stderr message. Checks success independently of the failure guard.

## Files

| File (under `next/packages/libfabrika/src/node/repositories/`) | Change | Product lines expected |
| --- | --- | ---: |
| `RepositoriesGit.test-support.ts` | Seed before clone and check command exit and stderr | 0 (about 30–45 test-support lines changed) |
| `internal/gitMemory.ts` | Add just the worktree init shape the fixture needs | 0 (about 15–25 test-adapter lines changed) |
| `RepositoriesGit.fixture.integration.test.ts` | Fixed fixture and helper laws with ordinary data and a finite stand-in | 0 (about 75–105 test lines) |

## Size

1. One slice: fixture laws, checked command helper, shared seeded path and narrow memory counterpart. About 2 agent hours of build and narrow checks, 3 implementation files, zero product lines. Selection and validation on the four binaries are part of the slice. Confidence 97% in the Git setup from the probes and 95% in the helper check from the source and stand-in. Full-depth exact-head results are not yet known.

## Validation and acceptance

- Build and review on disposable local origins with generated commits only. No GitHub repositories as test inputs, user/system config, hooks, network transports, real signal, launchctl or Electron on the laptop. Keep all temporary paths scoped and remove any scratch projection after it exits. Use the repo-pinned Node 26.13.0 for Vitest. Log the resolved Git binary version and verify that fixture subprocesses inherit the same `PATH`, not merely that the interactive shell prints the expected version.
- Laptop-safe: run only the new stand-in and memory fixture laws, memory L14/L15 at fast and full, and named memory SHA-1 controls in `RepositoriesGit.integration.test.ts` or the identity file as needed. Do not run the full repository integration suite or unfiltered `RepositoriesGit.integration.test.ts`; full real L10 is excluded. Run formatting, lint and affected typecheck without invoking broad host tests.
- For the real full-depth proof, the named selector from the package is:

  ```sh
  FABRIKA_TEST_DEPTH=full nice -n 15 pnpm --filter @kampus/libfabrika exec vitest run \
    src/node/repositories/RepositoriesGit.fetch.integration.test.ts \
    -t 'real git.*L1[45]:' --reporter=verbose
  ```

  Require both real generated cases to pass at 200 and 100 cases on the actual **2.40.1**, with their formats and assertions unchanged. Repeat on **2.38.0**, **Apple 2.39.3** and **2.56.1**. Also record the real SHA-1 blobless scenarios with a separate selector (`L15 scenario:|L16 scenario:`). Verify the fixture's red and exit plants separately; report whether the failure was at setup, not at a weakened reader assertion.
- Do not run the real leg on the laptop outside an enforced signal and network deny sandbox, even under that selector. Installed `@effect/platform-node-shared@4.1.3` `NodeChildProcessSpawner.ts` (`releaseProcess` and the `exit` handler, lines 677–716) can send real process-group signals, including on a completed nonzero Git probe. The lead verified that macOS `sandbox-exec` with `(version 1) (allow default) (deny signal) (deny network*)` starts Node and refuses even signal-0 between its parent and child with `EPERM`. Run the exact named cases in that sandbox with the stock spawner and actual Git, or on an approved off-laptop machine with offline origins. If neither is available, an isolated scratch spawner that only waits for naturally exiting Git children can give real-Git fixture evidence; label it a projection, not proof of the stock spawner. None of these checks is interruption evidence, and no harness change belongs in the diff. Do not dispatch or rerun CI for timing. Queue CI excludes the integration files; natural scheduled CI uses full depth and its own Git, and neither a green queue nor a skipped schedule substitutes for the named proof.

## Findings

- `Git.integration.test.ts` (the separate 0535 command transcript contract) constructs its own empty-origin fixture and generates SHA-256 sessions. In `internal/gitMemory.ts`, clone copies `origin.format` even when no tip exists; real 2.40.1 returned SHA-1 in that exact empty-origin shape. The lead reproduced the transcript failure under the signal and network deny sandbox at `4ff802e56` and recorded it in [#3114](https://github.com/kamp-us/tea-fabrika/issues/3114). That contract and memory clone semantics are not repaired by this ticket.
- The real-child L10 result and scheduled timeout headroom remain with [#3011](https://github.com/kamp-us/tea-fabrika/issues/3011). The fixture probes say nothing about process release, cloud timing, or the outbound negotiation policy in [#2978](https://github.com/kamp-us/tea-fabrika/issues/2978).
