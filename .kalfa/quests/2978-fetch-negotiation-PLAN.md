# 2978: Reduce the history fetched when `Repositories.open` misses

**Do not build a negotiation change yet.** The scratch test shows that Git can send 5 objects instead of 160, but the selected clone supplies the common commit in that test. Neither the shipped reader nor the Git protocol gives us a previously authorized common commit on an ordinary single-branch miss. Preserve what the reader discloses. The only PR planned here adds the L16 regression for a blobless miss, with this plan as its contract and evidence. It references #2978 without closing it.

[Issue #2978](https://github.com/kamp-us/tea-fabrika/issues/2978), `next/` only. Branch `umut/2978-fetch-negotiation`; base `735fc983057713ddc1ff20a73ea76a6a2b5105da`, also `origin/main` at the read. No matching open PR in the live listing for this work.

```text
# Shipped behavior, unchanged by this plan
advertise origin HEAD -> (ref, advertisedCommit)
verify advertisedCommit in isolated Git over the clone's object store
  held: read the advertised commit, no fetch
  missing: fetch ref with no local negotiation tips; verify advertisedCommit again
read settings and sources at the verified commit, not at the fetched ref or checkout HEAD
```

## How others do it

- Elm's [commands and subscriptions](https://guide.elm-lang.org/effects/) leave effects with the runtime; Erlang/OTP's [design principles](https://www.erlang.org/doc/system/design_principles/des_princ.html) separate worker code from supervision. There is no new state machine or worker here. `RepositoriesGit` already owns this effect and its scopes.
- Git 2.40.1's installed `git help fetch` describes the native way: report commits reachable from local refs, or only from explicit `--negotiation-tip=<commit|glob>` arguments. Git's [protocol v2](https://git-scm.com/docs/protocol-v2/2.40.0) separates `ls-refs` (remote ref advertisement) from `have <oid>` (a statement about the client's local objects). `git help fetch`, **SECURITY**, warns that advertising object IDs exposes information. `--negotiate-only` still sends negotiation and adds an exchange; it is not a private way to discover common history. `--refetch` does the opposite of this ticket: it fetches as a fresh clone would without negotiating savings.
- Our `kalfa/git/src/ProcessRepository.ts`, `fetch` and `TRANSFER_FLAGS`, also fetches in a fresh Git directory without importing local refs. It borrows objects via alternates, uses scratch destination refs to read its result, and then stows the pack. It has no already-authorized negotiation tip to lend to libfabrika. Do not switch adapters, add a package, or port that separate transfer design here.
- Effect is already the runner: `run` uses `ChildProcessSpawner`, and both the child and temporary directory use `Effect.scoped`. The libfabrika importer pins Effect and `@effect/platform-node` at 4.1.3, `@effect/vitest` at 4.1.3, Vitest at 5.1.2, and fast-check at 4.10.2 (`pnpm-lock.yaml`). The installed Effect 4.1.3 guide confirms the existing spawner and scoped resources are the seams. No new Effect API, package, or version change is needed. Keep the existing [error pattern](../patterns/effect-errors-keep-their-cause.md), type boundary and redaction.

## What is on main

- [`RepositoriesGit.ts`](../../next/packages/libfabrika/src/node/repositories/RepositoriesGit.ts), `open` and `isolated`: the selected clone provides its canonical root, object format (`sha1` or `sha256`), common Git directory and local origin URL. Transport and object commands run in a fresh bare directory with its own configuration, sharing only the clone's object directory via `GIT_OBJECT_DIRECTORY`. The transport uses the existing global URL rewrite/authority behavior, not the selected clone's Git transport configuration. Hooks and maintenance remain disabled as today. Fetch uses `--no-tags --no-recurse-submodules --no-write-fetch-head -- <remote> <ref>`; it does not set a destination ref. The common object store gets the objects, but the selected checkout, index, refs and `FETCH_HEAD` do not change. A linked worktree shares that common object store. Opens have no shared temporary Git directory or lock.
- [`Repositories.ts`](../../next/packages/libfabrika/src/repositories/Repositories.ts), `ObjectId`, `Snapshot` and `Repositories`: the advertised `HEAD` gives the default branch and commit. `ObjectId` accepts 40- and 64-character hexadecimal IDs. The public `open(path)` takes no prior advertisement; the snapshot `key` identifies the clone and destination, not the remote authority that saw a commit. `read` and `resolve` stay pinned even after the branch moves. No new Effect Schema, tagged union, saved state, setting, or caller-visible word is needed for this plan. Git terms keep their existing source-control meanings.
- `c04dc0850` ([PR #2979](https://github.com/kamp-us/tea-fabrika/pull/2979)) shipped fetch-on-miss. [#2977](https://github.com/kamp-us/tea-fabrika/issues/2977) is closed; its proposal to detect `extensions.partialclone` and always fetch did **not** ship. The held-commit path does not lazy-fetch blobs from the selected clone's promisor remote. When a listed settings blob is missing, it returns `ReadFailed` with the blob ID in the redacted cause. T878 L15 explicitly tests that. A miss still fetches unfiltered and can supply missing blobs, including one shared with an older commit. Preserve both behaviors. Do not convert a missing blob to an absent settings file.
- Preserve failure order: a failed initial verify attempts the current fetch; a failed fetch reports `DefaultUnknown` at `fetch`. A successful fetch followed by a failed verify still refuses (`ReadFailed` from the verify), rather than selecting a different commit. A successful verify with bad output keeps the existing commit-decode refusal. A branch move during the fetch does not authorize a new pin. Do not add a network retry, make errors race for precedence, or share temp refs across calls.

## Scratch evidence

The lead ran these trials on Git **2.40.1**, using only generated commits in disposable local Git repositories over `file://`. See [the measurement on #2978](https://github.com/kamp-us/tea-fabrika/issues/2978#issuecomment-7311369829). The default branch had 32 commits, each changing a distinct 16 KiB payload blob. One history also changed the settings blob per commit; the other kept settings identical. The selected clone was one commit behind. Each leg started from a fresh equivalent store and ran the shipped `git fetch --no-tags --no-recurse-submodules --no-write-fetch-head -- <file-url> refs/heads/release` in an empty isolated bare directory, with `GIT_OBJECT_DIRECTORY` pointed at the selected scratch clone's objects. The tip leg added `--negotiation-tip=<known previous commit>` before `--`. Counts are packet trace `have` lines and raw PACK header count and bytes, not resulting object-directory size.

| Generated history and selected clone | Fetch | `have` lines | PACK objects | Raw PACK bytes | Outcome |
| --- | --- | ---: | ---: | ---: | --- |
| Changing settings, full clone | Shipped | 0 | 160 | 534,447 | Success |
| Changing settings, full clone | Tip | 16 | 5 | 16,735 | Success |
| Unchanged settings, full clone | Shipped | 0 | 98 | 532,220 | Success |
| Unchanged settings, full clone | Tip | 16 | 3 | 16,663 | Success |
| Unchanged settings, blobless clone | Shipped | 0 | 98 | 532,220 | Success; filled old payload and settings blobs |
| Unchanged settings, blobless clone | Tip | 16 | 3 | 16,663 | Connectivity refusal; both blobs still missing |

The full clone tip case transferred about 97% fewer bytes. With changing settings, the blobless clone also filled a historical blob with no tip and failed connectivity with the tip. All isolated ref sets stayed empty. A held commit and a complete commit closure are not the same fact. These are measurements of local Git, not remote latency, a CI benchmark, or permission to send the tip.

## What could safely supply a tip?

| Candidate | Result |
| --- | --- |
| The only ID that the shipped `ls-remote --symref -- <remote> HEAD` yields | On a hit no fetch is needed. On a miss that ID is missing locally, so it cannot seed a useful negotiation. Git does not advertise that commit's parent graph in `ls-refs`. |
| Local `refs/remotes/origin/<branch>`, reflog, clone `HEAD`, other refs, or private fetch namespace | Not proof of remote knowledge. A ref can be written locally or retained after the origin URL changes; the example advertises ancestor IDs too. Transport in the selected clone or copying its refs into the bare directory would also expand the configuration or disclosure boundary. Do not use these. |
| Other refs independently advertised by this origin in this open | An advertised ID can identify a candidate without trusting a tracking ref. But listing extra refs and offering only the ones held is a new local membership signal. Even if authorized, a remote with only the default branch (or other refs not held locally) has no usable tip. Do not add a query or enable this subset as the fix. |
| A prior trusted advertisement | No authorized prior commit is an input to `Repositories.open`. [`OpenRepository.prepare`](../../next/packages/libfabrika/src/node/repositories/OpenRepository.ts) calls it before `OpenRepository.open` reads or records [`RepositoryTrust`](../../next/packages/libfabrika/src/packs/RepositoryTrust.ts) history. The ledger records previously selected commit IDs, but its history is keyed by snapshot key and actor, and the snapshot key strips credential authority. A recorded selection is not proof that the current remote authority knows that commit. Storing and reusing prior advertisements would need an explicit design for scope, lifetime and authority changes. No such store or private ref is in scope. |
| Shallow or filtered fetch | These reduce what is asked for rather than proving what is already held. A depth limit can leave parents missing without sharing correct shallow state. A filter can drop objects this path currently supplies, including a settings/source blob reused by the new commit. Neither preserves the existing unfiltered miss. |

**Call (95% sure):** leave the product path untouched. In the ordinary single-ref case, the only remote-derived ID available before the fetch is exactly the missing commit. A useful native solution needs an independently authorized source of common commits that works in that case. If one is found, require evidence that the candidate and the history Git offers are within that authority, and that a partial or shallow clone cannot turn a previously successful open into a refusal. Fall back to the shipped path when evidence is absent. A setting cannot establish provenance, so do not add one.

## One value traced

The origin advances from `C` to `D`. The selected blobless clone holds `C` but lacks blob `B`, the unchanged settings file that `D` also uses.

1. The isolated advertisement yields `refs/heads/release` and `D`. The isolated verify of `D^{commit}` fails. Nothing in the advertisement establishes `C` as a negotiation tip.
2. The shipped fetch asks for the advertised branch, without a destination ref or explicit tip. The full pack can include `B`. The next verify still names `D`, not the clone's `HEAD` and not whatever came back from the fetch.
3. `ls-tree` at `D` names `B`; `cat-file` reads `B` from the shared object store. The snapshot and later reads name `D`. The checkout and tracking refs still name what they did before this open.
4. In the companion held-commit case, a fresh blobless clone already holds `D` but lacks `B`. It skips fetch and refuses with L15's `ReadFailed` naming `B`. Do not rewrite that outcome in this ticket.

## Laws

The test-only PR guards one case: L14 only checks ordinary clones on a miss and L15 checks a missing settings blob on a **hit**. Neither guards a real blobless miss with a reused settings blob. Do not assert today's pack size, packet counts or absence of all haves under a future authorized design.

| Law | Kind and seam | Inputs | Plant (turns it red) |
| --- | --- | --- | --- |
| Keep L1, L2, L8, L10, L14 and L15 unchanged | Existing tests for snapshot, faults, transport isolation, resource scope, fetch and partial hit | Existing inputs and run counts | Existing plants. No tests run or changed for this plan. |
| T878 L16: on a blobless **miss**, open pins the advertised commit and reads settings reused from an older commit without moving the selected `HEAD` or tracking refs, or populating its checkout | Test, `RepositoriesGit.fetch.integration.test.ts`; use the existing `GitLaws.realOnly` gate and Git fixture, not the L10 process fixture | (a), with the unchanged L15 scenario (b) as the paired control | (a) In a disposable checkout only, pass `C` as `--negotiation-tip=<C>` to the isolated fetch; L16 must fail after the initial miss, not in setup. For the non-mutation assertions, advancing a scratch tracking ref or checking out files in the selected clone turns the corresponding check red. (b) Always fetch on a partial hit: the existing real L15 scenario turns red. |

At the stand-in boundary L14 already proves verify-miss, fetch, verify again; L15's injected blob refusal proves it is `ReadFailed` with the object ID, not absent settings. Neither memory Git nor a spawner stub models Git's pack negotiation, filters or connectivity. Only real Git can check that a blob originally omitted from the partial clone reaches the borrowed object store. Keep any new real case as one fixed scenario at `full`, no broad real-process run locally and no expansion of `gitMemory` for this test.

## Generators

- **(a) Blobless miss.** Fixed SHA-1 fixture, not a random tape: the property is the combination of a missing commit and a settings blob reused from its parent. Enable filtering in the scratch bare origin, clone `--filter=blob:none --no-checkout` via `file://` at `C`, then push `D` from the full producer clone by changing only a different file. Before `open`, with `GIT_ALLOW_PROTOCOL` empty so no Git transport can run, prove `D^{commit}` fails `rev-parse --verify` and `git rev-list --objects --missing=print HEAD` prints `?B` for the exact settings blob ID from the full producer. Do not probe the blob with normal `cat-file` in the partial clone; its promisor could hydrate the fixture. Check that `open` succeeds with `D` and the exact generated settings text. Compare the symbolic `HEAD`, its resolved commit and all `refs/remotes/origin/*` names and targets before and after. Also prove the scratch worktree remained empty apart from `.git` and the index stayed absent; a checkout could write files without moving a ref. No need to assert that unrelated historical objects were filled.
- **(b) Blobless hit.** Keep today's real L15 setup: the partial clone is made after the settings commit exists and has no checkout. The initial verify passes; the settings blob read reaches `ReadFailed` naming that blob. No new test for this case.

A future product plan must add a separate real-Git before/after transfer test against a single-ref origin, with packet or pack evidence of savings (not elapsed time or deduplicated object-store size). It must also cover missing eligibility, partial and shallow compatibility, SHA-1/SHA-256, concurrent opens and ref/checkout non-mutation, an origin move between advertisement and fetch, and native fetch and re-verify failure. None of these authorizes a product change here.

## Files

| File | Change | Product lines expected |
| --- | --- | ---: |
| `.kalfa/quests/2978-fetch-negotiation-PLAN.md` | This plan and scratch evidence only | 0 |
| `next/packages/libfabrika/src/node/repositories/RepositoriesGit.fetch.integration.test.ts` | One partial-miss regression in the test-only PR; no test edit in this planning task | 0 (about 45–65 test lines) |
| `next/packages/libfabrika/src/node/repositories/RepositoriesGit.ts` | No change; any future product slice needs a new decision and proof | 0 |

## Size

1. **One test-only PR, about 30–45 agent minutes.** Add L16. On an eligible CI runner, run `FABRIKA_TEST_DEPTH=full pnpm exec vitest run next/packages/libfabrika/src/node/repositories/RepositoriesGit.fetch.integration.test.ts -t 'L16'` on unmodified product code and with the plant in a disposable checkout, verify green and red respectively, then run the scoped checks after removing the plant. Only disposable Git repositories and generated commits; no remote endpoints, credentials, signals, `launchctl`, Electron, or fixture writes to the operational checkout or its Git directory. The PR says `Refs #2978`, not `Closes #2978`.

No new glossary words or open owner question for this plan. Keep the ticket open unless a design meets the gate. The scratch trials cannot tell us pack savings on other graphs or protocol versions, or supply the missing authority proof.

## Findings

- The prior [#2908 plan](2908-open-cost-PLAN.md) and the closed [#2977 proposal](https://github.com/kamp-us/tea-fabrika/issues/2977) describe a possible partial-clone fix. The shipped `RepositoriesGit.ts` has only the commit check and isolated unfiltered fetch, and the real L15 checks that a held commit with a missing settings blob **refuses**. Treat improving that hit as separate work, not part of negotiation.
- Existing `RepositoriesGit.integration.test.ts` L10 can start a real Node child and interrupt it. Reading or running the new isolated fetch case does not require that test; no local L10 run is authorized here.
