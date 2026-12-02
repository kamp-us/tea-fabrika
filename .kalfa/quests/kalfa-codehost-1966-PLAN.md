# #1966: Put a host settings patch in memory

```ts
// Sketch. The same memory Layer serves both calls. The fixture starts with autoMerge: true.
const patch = { autoMerge: false };
const reply = yield* MemoryHost.putHostSettings(repository, patch);
const observed = yield* CodeHost.use((host) => host.get(Read.hostSettings(repository)));
// Test reply and observed separately against the six expected fixture values.
```

Reconcile the approved synthetic plan (`decedb27f`, `.kalfa/quests/1966-PLAN.md`) for
[#1966](https://github.com/kamp-us/tea-fabrika/issues/1966) with the landed
[#3142](https://github.com/kamp-us/tea-fabrika/pull/3142) squash `8fa82554b0c385d03f897fd08816268012a88d25`.
The public settings read now exists and the memory Layer serves it. Add only the settings patch control on
`/memory` and its laws on `/test`. Keep `CodeHost`, `Read`, `Write`, `Errors`, grants and authority unchanged.
No public settings writer, `SettingRefused`, GitHub settings or adapter change, provider, deploy or workflow
operation, ref rule, caller wiring, or change to watch, snapshots or Delivery. No cherry-pick of the draft
base or PR in this plan pass. The lead owns tracker posts. The synthetic slice does not finish #1966 or #1974.

## Sources and landed seams

- [Elm commands](https://guide.elm-lang.org/effects/) send a named effect to the runtime. There is no Elm parent
  or view to change. [OTP `gen_server`](https://www.erlang.org/doc/apps/stdlib/gen_server.html) returns the reply
  and next state from the same step. Here the existing memory cell is a `SubscriptionRef`, not the preserved
  base's `Ref`: `SubscriptionRef.modify` holds its permit while taking the state, computing `[reply, next]`
  and publishing the next value. Use that step, not a read before the update or a read to form the reply.
- The [`kalfa/codehost` lockfile importer](../../pnpm-lock.yaml) pins Effect and `@effect/vitest` 4.1.3,
  Vitest 5.1.2 and TypeScript 7.0.2. The installed Effect guide and `src/SubscriptionRef.ts`, the landed
  `Schema.decodeUnknownSync(Patch)` law, and the landed `Deferred.into`/`Effect.withSpan` read show the APIs to use.
  Use the existing `it.effect.prop`, fixture draw and native tracer assertion. No new dependency, generic JSON
  patch interpreter or recorder around the public read.
- [GitHub's repository update reference](https://docs.github.com/en/rest/repos/repos#update-a-repository) is a
  precedent for optional fields in a partial update and a full reply, not for the behavior of this stand-in.
  [#1892](https://github.com/kamp-us/tea-fabrika/issues/1892#issuecomment-7083922944) closes the model at six fields.
  [ADR 0060](../decisions/0060-delivery-lands-with-git.md) keeps landing in git. Changing a synthetic merge offer
  or auto-merge allowance does not cause a merge. [ADR 0048](../decisions/0048-each-adapter-is-an-entry-point.md)
  and [ADR 0050](../decisions/0050-a-vendor-client-is-its-own-package.md) keep provider translation in its own entry
  point, outside this slice ([#1974](https://github.com/kamp-us/tea-fabrika/issues/1974)).

| Landed seam | Reuse and boundary |
| --- | --- |
| `kalfa/codehost/src/HostSettings.ts` | Keep the existing full value and `Patch`: `mergeCommit`, `squash`, `rebase`, `defaultBranch` (git's branded `BranchName`), `deleteSourceBranch`, `autoMerge`. The Schema projects only known own keys; own `false` is valid, own `undefined` is not. Keep `differences` pure. |
| `kalfa/codehost/src/MemoryHost.ts`, `src/internal/memoryRead.ts` | `setHostSettings` seeds a frozen copy by exact `RepositoryPath`. The public `Reads.hostSettings` slot supplied by `readsFrom` and the direct `/memory` reader use the same cell and lookup. The lookup checks `failing.get("hostSettings")` before lookup and fails `HostRefused` (`missing`) for an unseeded path without injection. Keep those readers, the private controls, the Layer and the other writes. |
| `kalfa/codehost/src/Read.ts`, `src/CodeHost.ts` | `CodeHost.get(Read.hostSettings(repository))` returns a complete `HostSettings` or `ReadError`, not an option. The public span stays payload-free. Use this dispatch to observe the result of every tested patch shape; never substitute a direct memory reader, a put reply, or a cached fake. |
| `kalfa/codehost/src/Errors.ts`, [protocol #1755](https://github.com/kamp-us/tea-fabrika/issues/1755#issuecomment-7067348440) | `SettingRefused` belongs to the eventual write. Reuse `HostRefused` only on synthetic put: `missing` for an unseeded settings path, the original injected `denied` for a held target. No provider refusal or uncertain-write mapping. The existing grant action name `putHostSettings` does not expose a writer. |
| `kalfa/codehost/src/HostSettingsTest.ts`, `src/CodeHostTest.ts` | Keep HS3–HS5 and the existing memory read tests. Run HP separately. Like the landed read laws, the HP suite calls the public read itself, and the driver only supplies the real Layer, put and fixture control. Use the landed `recordLaw(name)` tally. |

## Contract and step

```ts
// Sketch, /memory only. The existing public read keeps its signature.
declare const putHostSettings: (
  repository: RepositoryPath,
  patch: HostSettings.Patch,
) => Effect.Effect<HostSettings.HostSettings, HostRefused, MemoryHost>;
```

1. Decode and own the patch once when the Effect is constructed with the existing `Patch` Schema. An invalid
   supplied value is a Schema construction error, not a host refusal. Reject before touching the cell. Keep
   the branded path argument and no writable reference to the caller's object.
2. Use a single synchronous `SubscriptionRef.modify` on the cell recovered by private controls. Look up the
   exact path in the current settings map. Absence wins over put refusal, even if a case twin has settings or
   git has a branch there. For a held target, check `Host.hostSettingsRefusal: Option<HostRefused>` (initially
   `None`) before any change, including on empty or equal patches. The driver sets it only to a `denied`
   fixture or clears it using `MemoryHost.update`, with no new setter. Return the exact failure and the same
   host on either failure. Keep this fixture separate from `failing` and generic write trouble.
3. Empty or equal returns the held instance and same host. Otherwise overlay the decoded keys on the six held
   values, construct and freeze one complete `HostSettings`, store it under the exact path, and return that
   instance from the same step. Neither reader drives the write. No second lookup of the cell, new Layer or
   new service. Preserve every other path, older answer and unrelated host field. `SubscriptionRef.modify`
   can publish the same host on a no-op; do not change the existing distinct watch or claim no cell event.
4. Trace one `codehost.putHostSettings` per valid execution, with only `kalfa.codehost.repository`. Use the
   landed direct-reader pattern: mask completion, restore interruptibility of the original work, complete a
   `Deferred` with its actual result under `Effect.withSpan`, end with void, and replay the original result
   outside the span. No payload, events or hidden cause in the ended span. The [OpenTelemetry VCS registry](https://opentelemetry.io/docs/specs/semconv/registry/attributes/vcs/)
   has a repository name and URL, not this full path, and the head is not the configured default branch.
   [ADR 0063](../decisions/0063-every-kalfa-package-traces-every-step-and-spans-live-on-their-own-ledger-log.md)
   and [ADR 0079](../decisions/0079-spans-made-outside-the-app-reach-the-span-log-two-ways.md) leave routing to
   the program. No Telemetry import. No new configuration, durable fact or wire protocol.

**Calls:** Keep the approved `/memory` and `/test` boundary (99%, #1966 comments and ADR 0048). Use the landed
public read on the same memory Layer as the independent state observation (99%, HS3–HS5). Keep the already
approved refusal fixture and exact-path-first order (98%, the preserved plan and existing `HostRefused`).

## One run

1. Seed `Group/Project` with `mergeCommit: true`, `squash: true`, `rebase: false`, `defaultBranch: main`,
   `deleteSourceBranch: true`, `autoMerge: true`. Seed `Group/project` and `Other/Project` with distinct full values.
2. Put `{ autoMerge: false }` on `Group/Project`. The reply should be frozen and match all six fixture expectations,
   including the five omitted fields. A separate public read must also match that expectation. The case twin and
   other owner keep their own expected values; a public read saved before the put still reports true.
3. Inject a put-only `denied` refusal, then put `autoMerge: true` and a different branch. It returns the injected
   error. Public reads still return the expected current target and neighbors, and `Group/pRoject` is still
   `missing`. Clear the put refusal and retry explicitly; only the two supplied values change.
4. In a separate run, inject a read-only `HostUnavailable` before the put. Public reads of both held and missing
   paths give that very error before and after a successful put. Clearing only the read fixture restores `missing`
   for the absent path and the independently expected new settings for the target.

## Generators

Reuse `hostSettingsDraw`, `hostSettingsWorld`, `SEED` and the preserved put fixture additions. Enumerate the
classes on each draw where practical. Write expected six-field records from independent fixture values before
calling put. Do not use the put reply, `Patch` decode, `differences`, product merge logic or another host
reader to compute the public read expectation.

- (a) Held exact path, held case twin, held same basename in another owner, and unseeded case variant. Patch
  each field singly, each boolean in both directions, branch to a different valid slash/mixed-case/non-ASCII
  name; also a mixed subset and all six. Assert the entire record after each operation so each omitted field
  is independently checked, including true and false held flags and nondefault branches. Use explicit
  expectations against the seed/previous expected value, not the value actually returned by any earlier put.
- (b) Empty, all equal, only inherited modeled keys, and own `false` with an inherited modeled key and own
  unknown keys, including a vendor spelling. Each uses a valid held path. Keep a pre-put read, independent
  builds from one seed, and an unrelated host fixture that cannot be derived from settings.
- (c) Unseeded case variant with a real branch in the synthetic git store, with and without put refusal.
  Held target with a valid changing multi-field patch, empty and equal patches. Repeat refusals before
  clearing and retry explicitly. Inject `denied` with and without a hidden marker cause. Publicly observe
  the exact target, both held neighbors and absence after each failure; compare to precomputed fixture values.
- (d) Malformed own `undefined`, wrong boolean type and invalid branch, other fields valid. On a separate
  valid case mutate the caller's patch after constructing the Effect. Test public reads without read faults
  after invalid construction, so missing or erroneous state is not masked.
- (e) Explicit read fixture errors: `HostUnavailable`, `HostRefused` (`denied`), `HostUnreadable` with hidden
  cause and `TooMany` with an explicit limit (injection only, not a settings list limit). Check tag, details
  and the same injected instance on held and absent paths both before and after a valid put. Also keep an
  unrelated read failure in another slot. After clearing, read expected target and neighbors and check
  `HostRefused` (`missing`, no cause) on the absent path. The unrelated read still gives its original error.
- (f) Trace changed success, unchanged success, absent target and injected refusal with hidden marker. Use
  distinctive branch/diagnostic markers. Capture only the put, outside setup and observation.

## Laws

`/test` registers `putHostSettings` and `PUT_HOST_SETTINGS_LAWS` (`HP1`, `HP2`, `HP4`); keep existing HS IDs.
The subject supplies a fresh `Layer<CodeHost | R>`, the synthetic put and a refusal fixture, not a reader.
Use `CodeHost.get(Read.hostSettings(...))` directly in the law. Reply tests and state tests use the same
independent expectation, never one as the oracle for the other. Use the memory driver for state identity,
constructor boundary and read fault details. No host-only law.

| Law | Kind and inputs | Plant that turns it red |
| --- | --- | --- |
| HP1. The full reply and independent public observation each equal all six expected values. Only supplied values and the exact path change. Older answers, other paths, unrelated state and other Layer builds keep their expected values. The memory reply and held settings are frozen; no-op keeps the held instance. | Shared property (a), (b); memory property pins identities and build isolation. | Ignore own `false`, replace rather than overlay an omitted field, admit an inherited or unknown key, store under the wrong path, mutate an earlier value, return the requested value without storing, or return the previous value after a valid update. |
| HP2. Missing and injected put refusal are distinct, preserve state and do not prevent an explicit retry. Injected refusal and its cause survive unchanged. | Shared property (c); memory driver also pins whole-host identity on failure. | Upsert, case-fold, consult injected put refusal before exact presence, write before failing, skip refusal for an empty or equal patch, consume it, or rebuild the failure. |
| HP3. Put owns its patch at construction and rejects malformed supplied values before changing state. Public read failures remain independent: injection still wins, put-only faults never leak into the public read, clearing the read slot reveals the expected settings or absence. | Memory properties (d), (e), with the put-only checks in (c) and the existing HS suite retained. | Defer copying, accept own `undefined`, bypass branch validation, implement put through the read, clear the read fault in put, make a failing public read return held/default settings, recreate its error, or clear an unrelated read slot. |
| HP4. Each valid put ends exactly one span with exact name and path, no events or exit payload. | Shared property (f); reuse `checkSettingsSpan` from `HostSettingsTest.ts`, asserting the one span name separately. | Trace only success, add a second span, include the patch or result, or end it with the original error cause. |
| HP5. Only `/memory` gains the typed synthetic control and `/test` its law registration. Landed public read types and root/write surface stay pinned; every shared HP law completes. | Type and package/tally tests, fixed interfaces and IDs, not generated. Existing boundary lint. | Widen the path or patch type, require a new service to read, add a public writer, export a fixture at root, or omit the suite or completion callback. |

Review that product code performs exactly one `SubscriptionRef.modify`, without a read/modify split or a
second observation for the reply. The properties alone do not establish race freedom. For the build, run the
laws red first and plant and revert each wrong rule. Run targeted Vitest on `HostSettings.test.ts`,
`HostSettings.types.test.ts`, `MemoryHostSettings.test.ts`, `MemoryPutHostSettings.test.ts` and `Package.test.ts`,
then `pnpm format`, `pnpm lint`, `nice -n 15 pnpm exec turbo run test typecheck --filter=@kalfa/codehost`, and
repo end checks per `AGENTS.md`. No integration test or host operation. The package's existing synthetic
GitHub regressions are unchanged.

## Files

Paths below are relative to `kalfa/codehost`.

| File | Work | Product lines expected |
| --- | --- | ---: |
| `src/MemoryHost.ts`, `src/internal/memoryHostSettings.ts` | Add the fixture field/default and one thin `/memory` put binding. Keep validation, state step and trace in the internal settings module. If needed for the file cap, move only the existing pure settings seed body there and leave its typed export at `/memory`. Pass the private cell access in, no reverse import, cell export or new service. Keep `internal/memoryRead.ts` and the public slot unchanged. | 40–70 net |
| `src/PutHostSettingsTest.ts`, `src/CodeHostTest.ts`, `src/HostSettings.test-support.ts` | Adapt the preserved shared law, completion list and seed extension. Drop the draft reader callback and use landed public dispatch; use `recordLaw`, not old `finish`. Reuse landed `checkSettingsSpan` rather than keeping the draft copy. Keep the existing tally and read registration. | 0 |
| `src/MemoryPutHostSettings.test.ts`, `src/HostSettings.types.test.ts`, `src/Package.test.ts` | Reuse viable preserved Layer seeds, put faults, identity checks and exact type/export additions. Add independent public observations to the driver; retain the landed HS checks and update only the relevant export lists. Do not copy the old-base files over the landed files. | 0 |
| `README.md`, `GLOSSARY.md` | Describe only the synthetic control and its limits in the memory section; extend the existing patch entry to compare with or apply to held values. No new domain word or public contract. | 0 |

## Size

1. One whole synthetic slice: about 40–70 net product lines in two files, 220–320 test and support lines
   in six files (adapt preserved work where it fits), and two short doc edits. Allow 3–5 agent hours including
   red plants and validation (85% sure; the main uncertainty is keeping the two capped files within budget).
   Land the state step and independent readback proof together.

## Words

Keep **Host settings patch**, the supplied values to compare with or apply to one repository's host settings.
Omitted fields ask for nothing. Comparing writes nothing. Avoid: config overlay, update request, full replacement.
Keep **Refused** and its existing reasons. Do not coin a settings refusal word or type in this slice.

## Open questions

None for this slice. The public writer, `SettingRefused` and real adapter refusal behavior are outstanding
work, not design choices needed to write the memory laws.

## Findings

- The preserved plan was committed as `.kalfa/quests/1966-PLAN.md` at `decedb27f`, not under the new filename.
  Its sibling worktree preserves an uncommitted test draft, but no put implementation. The current base is
  the landed squash, not `1f2b71abe`; #1962 is closed. Do not reapply any base commit or old read implementation.
- `MemoryHost.ts` is 998 lines and `CodeHostTest.ts` is 992 on the squash. `.oxlintrc.json` caps files at
  1,000 lines. Use the settings-only seams above, not an exemption or an unrelated split.
- Synthetic tests cannot tell us what a real host refuses, normalizes or partially applies, or which
  outcome would mean `SettingRefused`. This plan makes no live settings request and adds no code or laws.
