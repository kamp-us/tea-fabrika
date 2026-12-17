# Plan: retry a config set once when its lock's folder disappears (#2363)

Fix [#2363](https://github.com/kamp-us/tea-fabrika/issues/2363) in `@kalfa/config`. If a set finds the app's folder already there and a benign writer removes it before the exclusive lock create, make the same allowed folder and try once more. Keep the current behavior for a held lock, a missing parent above the app's folder, and failures after a lock is taken. Prove this with synthetic configuration and an in-memory disk only.

```ts
// Sketch: reuse the folder and lock scopes for the second attempt, not the first attempt's ownership.
return (
  yield *
  attempt.pipe(
    Effect.retry({
      times: 1,
      while: lockParentWasMissing,
    }),
    Effect.catchTag("PlatformError", (cause) => Effect.fail(unwritten(call, cause))),
  )
);
```

Base: `9f5a8b136608f5ee59f72861448f1d9cc29bab94` on `origin/main`; branch `umut/2363-config-lock-parent`, no PR yet. This is `kalfa/` tooling, not `next/` or the frozen app. No unsettled choice for the owner. The plan is limited to benign writers. No changes to permissions, links policy, platform adapters, or real user or repo configuration; no host filesystem proof or attack demonstration.

## How others do it

- [Elm's guide to commands and subscriptions](https://guide.elm-lang.org/effects/) puts effects at the edge. This is already an Effect file operation behind `SettingGroup.set`, not a model or message change.
- [Erlang/OTP's restart intensity](https://github.com/erlang/otp/blob/OTP-28.2/system/doc/design_principles/sup_princ.md#maximum-restart-intensity) bounds recovery rather than repeating a failure forever. [0007](../decisions/0007-otp-supervision-per-program.md) applies that to programs. Here the bounded unit is one local file operation, not a child process.
- [Effect 4.1.3](https://github.com/Effect-TS/effect/blob/effect%404.1.3/packages/effect/src/Effect.ts) provides `Effect.retry({ times, while })`, which runs once before counting retries and returns the last failure when exhausted. `acquireUseRelease` pairs cleanup with each successful acquisition, including an interrupted use. Both APIs were checked in installed `effect/src/Effect.ts` and against the [config lockfile importer](../../pnpm-lock.yaml#L772). Also verified `PlatformError.reason._tag`, `FileSystem.makeDirectory`, `writeFileString` and `realPath`, `Path.dirname`, and the existing `@effect/vitest` `it.live.prop` API. The lockfile pins Effect and `@effect/vitest` 4.1.3, fast-check 4.10.2, and Vitest 5.1.2.
- [Git's `raceproof_create_file`](https://github.com/git/git/blob/v2.53.0/refs/files-backend.c#L1108-L1168) rebuilds missing directories after `ENOENT` and retries the create. Use its ordering, not its recursive leading-directory creation, larger budget, or unrelated branches. [Git's lockfile code](https://github.com/git/git/blob/v2.53.0/lockfile.c#L75-L138) separates creating the lock from any wait for a held lock. Configuration already refuses a held lock immediately, and that stays.
- The repo already has the needed pieces: `folder`, `take`, the two scopes, `RemoveEmptyDir`, `MemoryFiles.hooked`, and `race`. The npm alternative [`proper-lockfile`](https://github.com/moxystudio/node-proper-lockfile/tree/v4.1.2#design) uses a directory lock and refreshes its timestamp; it cannot preserve our file lock that carries the edited text into one rename. No helper package, patch, or new edge is needed.

## What main does and what stays

[PR #2326](https://github.com/kamp-us/tea-fabrika/pull/2326) and [PR #3121](https://github.com/kamp-us/tea-fabrika/pull/3121) are ancestors of the base. The [cleanup plan's first finding](kalfa-config-cleanup-PLAN.md#findings) still holds: [`folder`](../../kalfa/config/src/internal/disk.ts#L35-L47) treats `AlreadyExists` as success without ownership. [`take`](../../kalfa/config/src/internal/disk.ts#L63-L87) turns `NotFound` on the first `wx` into a `write` error for set. There is no recovery between those operations.

[`repoPlace` and `userPlace`](../../kalfa/config/src/internal/place.ts#L62-L103) already decide what a set may make. Keep that policy:

| Selected place                                         | What can be made again                                                                                                              |
| ------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------- |
| Repo configuration                                     | Only `<repo>/.<app>`, including a repo path given relative to the working directory.                                                |
| User configuration under `HOME`                        | Only `$HOME/.<app>`, not `HOME` itself.                                                                                             |
| User configuration under `$<APP>_HOME`                 | Nothing. The selected folder is not ours to create, even if `HOME` is also set.                                                     |
| No home                                                | No file path, no disk work. The current set failure and remove behavior stay.                                                       |
| Resolved lock parent different from the allowed folder | Nothing. Keep the existing resolved target and failure behavior; do not create a target's folder or retry against a different path. |

The path to make comes only from `Place.folder`. Compare the parent of the actual lock path to that folder with the existing `Path` service, not by a prefix match or by deriving a folder to create from the lock. `Path.join` built the allowed folder; when `realPath` falls back to the located file path, its parent is the matching folder even for a relative repo. A different resolved parent is not eligible; do not add a filesystem lookup to establish equivalence. This is the existing folder policy applied to the retry, not a new path rule for ordinary sets.

The [package rules](../../kalfa/AGENTS.md) and [0047](../decisions/0047-kalfa-is-small-libraries-usable-alone.md) keep the change in Configuration. [0084](../decisions/0084-diagnostics-is-its-own-package-below-configuration.md) and [0088](../decisions/0088-a-diagnostics-place-says-what-kind-of-place-it-is.md) keep `SettingsError`, `config/write`, and the repo or home diagnostic place as data. [0098](../decisions/0098-each-package-owns-its-own-parts.md) keeps the laws and support with this package. The existing [configuration words](../../kalfa/config/GLOSSARY.md) suffice. No new domain word or `_Avoid_` entry.

## The shape

Keep `Place`, `Call`, `Made`, `SettingsError`, and `Diagnostic.Place` as they are. No public type, Schema, setting, or span change. The only internal error that may cross from an attempt to its retry policy is the existing `PlatformError` from the exclusive create of an eligible set. Its existing `_tag` and `reason._tag` carry the decision; do not classify a `SettingsError` from its text or hidden cause.

```ts
// Sketch: names and types at the seam, not an implementation.
type Attempt = Effect.Effect<
  boolean,
  SettingsError | PlatformError.PlatformError,
  FileSystem.FileSystem
>;

// `onDisk`, after the existing one-time path resolution and no-path branch.
// Outer scope: folder(fs, call, place.folder) for set, none for remove.
// Inner scope: take(fs, call, lock, canRetry), then the existing replace and lock release.
// `canRetry` is true only for a set with an allowed matching lock parent and `made === undefined`.
// `take` lets its NotFound through as PlatformError only when canRetry. Every other result maps as now.
```

1. Look up the place and resolve the file once, as now. On each attempt, run the existing folder acquisition and its release around the existing lock acquisition, edit, and release. For an eligible set, `made === undefined` after folder acquisition means `makeDirectory` answered `AlreadyExists`; the first attempt did not create the folder. An attempt that made the folder and then fails the lock create keeps its current cleanup and failure, not a retry.
2. Retry only the unwrapped `NotFound` above. The first attempt owned neither a folder nor a lock, so its release must remove neither. On retry, run the same non-recursive `makeDirectory` before the same exclusive `wx`. A successful mkdir gives this attempt ownership; `AlreadyExists` does not. Either can be followed by a normal lock create. No sleep, backoff, path re-resolution, or retry setting: the one retry is the bound in the ticket, not a preference a repo can set.
3. After acquiring the lock, read the file under it, use the existing edit, and rename at most once. Do not retry a read, edit, write, rename, or cleanup failure. Never remove a lock the attempt did not acquire. On unsuccessful use, release the acquired lock first, then call `RemoveEmptyDir` only for a folder the attempt created. A non-empty folder stays; a cleanup refusal warns as now and does not replace the operation error. The same releases apply to interrupted use.
4. If recovery is exhausted or refused, surface the error from that attempt through the same mapping. In particular, a second lock `NotFound` has the existing missing-folder diagnostic; an `AlreadyExists` from `wx` names the held lock; a failed second mkdir uses the existing mkdir error. A successful recovery emits no intermediate failure, warning, or extra `config.set` span. No value, file text, or absolute path is added to diagnostics or telemetry. There is no new fact that needs to be stored.

Confidence: 98% in the one-retry boundary and existing diagnostics; 95% in reusing both scoped acquisitions and checking the actual lock parent. The alternative, retrying the entire public call or deriving a new folder from the resolved target, either replays more than the failed acquisition or exceeds `Place`'s policy. Neither is needed.

## One value traced

In a stand-in repo, both writers set `demo`'s `net.port`; A sets `8080`, B sets `9090`.

1. A creates `.demo`, takes `demo.toml.lock`, and has its lock write refused. It removes its own lock and waits at its folder cleanup.
2. B's `makeDirectory(.demo)` sees A's folder and answers `AlreadyExists`. At B's first `wx`, the hook holds B until A's `removeEmptyDir(.demo)` has returned `removed`. A ends with its original error.
3. B's `wx` now answers actual `NotFound` from the stand-in, not an injected failure. B has no folder or lock to release for this attempt.
4. B makes `.demo`, takes the lock, reads the empty config, writes B's edit to the lock, and renames once. B succeeds. The only new file is `.demo/demo.toml` holding `net.port = 9090`; the folder stays and no lock is left. If B's second attempt fails after it took the lock, B releases the lock and removes the folder it made only if empty.

## Generators

Use `CleanupDraw.fields`, `sceneFor`, `Reach`, and existing in-memory disk and edit helpers. Draw the app, setting, values, peer text, and fault inputs; enumerate each applicable branch per draw and mark it reached from observed outcomes and call order. Use `@effect/vitest` properties. Keep counts through `runsFor`, as the neighboring cleanup laws do.

- (a) Each allowed site (`repo`, `HOME`), with A's existing create, write and rename refusal classes. Extend `race` with a pre-lock turn used by the in-memory laws only. Gate at B's **first** `wx`, then observe completed removal (`removed`), B's first `wx` `NotFound`, and the order of both mkdir and lock attempts. Reuse the watched platform and `Deferred`s, not sleeps. Make hook waits abortable in the test harness so a missed cut fails rather than hanging.
- (b) Recovery creates the folder; B's second `wx` is refused, or B acquires the lock and its write or rename fails `NotFound`. Cross with empty folder and benign sibling arrival where reachable; also exercise a refused folder removal. Compare the final structured error with the same refusal on a fresh attempt. Use the stand-in edge for every cleanup.
- (c) Before B's second mkdir, a peer resumes using the folder. The second mkdir answers `AlreadyExists`. Draw a held lock and config text, a pre-existing empty folder followed by a refused second `wx`, and an existing valid config without a lock (use the disk laws' drawn text). The last case must read the newly arrived text under lock and preserve unrelated text.
- (d) Retry is exhausted: the second mkdir observes an existing folder and the second `wx` again answers `NotFound`; also draw a second mkdir refusal before any second `wx`. The repeated `NotFound` can be injected at that exact operation; do not use a race with unbounded contenders.
- (e) First `wx` failures other than `NotFound`: a held lock and a drawn non-missing refusal. Exercise the guarded set path with `made` absent. Also draw first `wx` `NotFound` after a successful first mkdir, to reach the ownership guard while other retry conditions hold.
- (f) Ineligible paths and operations: a missing `$<APP>_HOME` folder with `HOME` also present, an eligible repo or default-home place with an ordinary link to an existing file in a different synthetic parent, a remove with a missing folder (both a scoped-in setting and one the selected file refuses), no home, and an allowed folder whose parent is missing. The linked target's first `wx` answers synthetic `NotFound` on that target so it reaches the parent check without changing link behavior. Assert no retry mkdir, no second `wx`, and no writes to new paths; verify the no-path and first-mkdir failures stop before `wx`.

## Laws

All laws are tests of observable behavior through `SettingGroup.set` and `SettingGroup.remove`. `CL1` to `CL3` fail on the base because it never enters recovery. `CL4` extends the boundary checks: run its paired eligible case as a positive control, and plant each guard separately to prove the refusal assertions, rather than claiming those assertions already fail on main.

| Law                                              | Check and input                                  | What must hold                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | Plant that makes it red                                                                                                                                                                                                                                                                                                    |
| ------------------------------------------------ | ------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| CL1: the first lost folder is made again         | Test, (a)                                        | B's first mkdir found the folder, A actually removed it while B was held, and B's first `wx` returned `NotFound`. Only then one mkdir and one exclusive `wx` succeed. A's answer matches A alone; B's answer and one `config.set` span match a successful set. Exactly one rename publishes the pure edit of B's value, with no lock left, no other disk change, and no warning from the recovered attempt.                                                                                        | Keep the old `take` mapping for (a); skip the second mkdir for (a); retry by dropping `wx` or escaping the lock before the edit for (a).                                                                                                                                                                                   |
| CL2: only the owner cleans up the second attempt | Test, (b), (c)                                   | Failed B cleans a folder only if B made it, and only while empty, after releasing any lock it acquired. A held lock and config retain their exact bytes and the refusal names the lock. On success in the pre-existing folder, the old text is read under lock, its unrelated text remains, and only B's setting changes. On cleanup refusal one `Warn` is captured and the original failure still wins.                                                                                           | Forget ownership from the retry for (b); treat `AlreadyExists` as ownership for (c); clean up a lock B did not take for (c); skip the lock release or remove the folder before it for (b); use recursive removal or swallow the cleanup warning for (b); use empty text rather than rereading after `wx` for (c).          |
| CL3: a retry ends at its own result              | Test, (d), (b), (c)                              | Exactly one retry after first `wx` `NotFound`; no third attempt, no `wx` after a refused second mkdir, and no replay after lock acquisition. Compare the lone returned `SettingsError`, its structured `place` and reason, and presentation against the same final failure in the existing failure path, without requiring stack or exact new wording. Check the exhausted `NotFound` keeps the existing missing-folder presentation and the final cause stays hidden as in the current disk laws. | Allow a third attempt for (d); return the first failure instead of the second mkdir or held-lock failure for (d) or (c); let a post-lock write or rename `NotFound` trigger recovery for (b).                                                                                                                              |
| CL4: nothing else enters recovery                | Test, (e), (f), with (a) as the positive control | On the same eligible set, other lock refusals and an owned first folder do not retry. Ineligible paths and remove retain their original effects and diagnostic places. For remove of a missing file or folder, the existing empty edit still checks the setting and file scope; no folder is created.                                                                                                                                                                                              | Drop the `NotFound` check for (e); allow retry of a first attempt that owns its folder for (e); ignore `Place.folder` for the explicit home or compare against the display instead of actual lock parent for (f); let remove use the set retry path for (f); start retry before the no-path or first-mkdir guards for (f). |

Keep CU1 and every existing CU2 turn unchanged in meaning, including the `Warn` level from #3121. D2–D11, the public disk type laws, and CLI place and refusal laws still apply. Their existing plants are not new work. No new host-only law: the stand-in models both the missing-parent `wx` and the empty-only removal. Existing integration coverage of the adapter does not need to change or run locally for this proof.

## Files

| File                                                    | Product lines expected | What changes                                                                                                                                                                         |
| ------------------------------------------------------- | ---------------------: | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `kalfa/config/src/internal/disk.ts`                     |                  20–35 | Scope one attempt, keep the eligible lock error typed until the bounded retry ends, and reuse existing error mapping and releases.                                                   |
| `kalfa/config/src/SettingGroup.cleanup.test-support.ts` |                      0 | Extend the existing `race` with the gated pre-lock turn and targeted retry observations. Keep existing turn assertions and leave `TURNS` unchanged; the integration law iterates it. |
| `kalfa/config/src/SettingGroup.cleanup.test.ts`         |                      0 | Add the retry properties using the cleanup fixtures and existing disk support. Keep the new cases distinct from CU1 and CU2.                                                         |

No change to `place.ts`, the CLI, the `RemoveEmptyDir` edge, dependencies, configs, or test depth defaults.

## Size

1. One PR, three product-and-test files, about 20–35 product lines and 140–220 test and support lines. One whole slice: the safe restart of lock acquisition and its refusal cases. Budget about 1–2 agent hours for laws, build, and review, 80% sure; the test gates and plants are the uncertain part.

Plan step estimate: one bounded read and write pass, about 0.25 agent hours, with no separate paid model invocation. Actual model cost is unavailable in this session; no cost telemetry was exposed.

## Build and review checks

- Lead reads the plan before build. Commit laws first, see the recovery fail for the right reason on base, then record each plant (including each guard) with its first failing line in the laws commit body. Keep plants out of commits. Build the product change separately and keep the existing laws strong.
- Run `FABRIKA_TEST_DEPTH=full nice -n 15 pnpm exec vitest run kalfa/config/src/SettingGroup.cleanup.test.ts` for the changed laws. `runsFor` here is from `@kampus/vitest`, which reads `FABRIKA_TEST_DEPTH`. Run the relevant in-memory `SettingGroup.disk.*.test.ts`, `SettingGroup.types.test.ts` and CLI regression files by explicit path, plus typecheck for `@kalfa/config` and the repo lint as required by `AGENTS.md`. Do not include `.integration.test.ts`, real configuration, or a default Node cleanup edge in the synthetic proof.
- Fresh reviewer reads the full diff and law commit bodies, checks all cut points, and plants at least three laws and a guard in a scratch copy. Look hardest at the eligible `NotFound` boundary, no retry before or after lock acquisition for any other failure, second-attempt ownership, and diagnostic cause redaction. No law may be loosened without the owner's read. Lead handles any tracker post, push, and landing.

## Findings

No new out-of-scope finding established. Source inspection confirms the issue at the base but does not prove behavior beyond benign writers in the synthetic cases above. The plan runs no product tests or host filesystem trials.
