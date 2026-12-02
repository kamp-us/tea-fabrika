# #1966: Put host settings through a dedicated writer

```ts
// Sketch. Only /memory provides the writer in this slice.
const result = yield* HostSettings.putHostSettings(repo, { autoMerge: false });
const observed = yield* CodeHost.CodeHost.use((host) => host.get(Read.Read.hostSettings(repo)));
// Compare both separately with all six expected values, not with one another.
```

Build the public core contract and its memory adapter for
[#1966](https://github.com/kamp-us/tea-fabrika/issues/1966) on retained reviewed head `bbd884518`. Keep the
[checkpoint plan](./kalfa-codehost-1966-PLAN.md) and its memory-only control intact. The writer and its laws
on GitHub belong to [#1974](https://github.com/kamp-us/tea-fabrika/issues/1974), not this slice. Neither
GitHub layer provides this writer yet. No default implementation, optional method on the read service,
caller wiring, grant or permissions change, ref rules, settings read change, real settings traffic, or
publication while the local-only [#2816](https://github.com/kamp-us/tea-fabrika/issues/2816) hold applies.

## Known way and settled seams

- [Elm commands](https://guide.elm-lang.org/effects/) describe an effect as data. Here the ask is a frozen
  `Write`, with only its writer able to carry it out. [OTP `gen_server`](https://www.erlang.org/doc/apps/stdlib/gen_server.html)
  returns the reply and next state from one step. Reuse the retained memory `SubscriptionRef.modify` step,
  not an update followed by a public read to form the reply. No tea or coordination change.
- [#1755](https://github.com/kamp-us/tea-fabrika/issues/1755#issuecomment-7067348440) decides the answer,
  `WriteError | SettingRefused`, and that only `WriteMayHaveApplied` can mean this write changed anything.
  [#1892](https://github.com/kamp-us/tea-fabrika/issues/1892#issuecomment-7083922944) closes the fields at
  `mergeCommit`, `squash`, `rebase`, `defaultBranch`, `deleteSourceBranch` and `autoMerge`. This call changes
  the host's settings, not Delivery's git-only landing ([ADR 0060](../decisions/0060-delivery-lands-with-git.md)).
- The one-service sketch in #1755 is not the current write boundary. The settled
  [protected writers](https://github.com/kamp-us/tea-fabrika/pull/2714) and
  [freeze and memory-import rules](https://github.com/kamp-us/tea-fabrika/pull/2828) give each write kind
  its own service and bind it to one Layer's adapter. Use `Kinds`, the private `#ask`, the frozen `Write`
  constructor table and `writerOf` from `src/internal/write.ts`. The local `Check.postCheck` convenience
  call is the same public shape. `CodeHost` stays read-only. A host that cannot write settings omits the
  capability altogether; it does not claim to have refused a request.
- [#3142](https://github.com/kamp-us/tea-fabrika/pull/3142) landed `Read.hostSettings`, the exact six-field
  projection, own-key `Patch` and the payload-free span pattern. The memory adapter can read exact state
  from its own cell. GitHub's read route cannot attest canonical identity; keep it unchanged. The pinned
  Effect and `@effect/vitest` are 4.1.3, Vitest 5.1.2, and TypeScript 7.0.2 in `pnpm-lock.yaml`. Reuse the
  Schema constructors, `SubscriptionRef.modify`, `Deferred`, completion mask and test assertions already
  exercised on this pin. No new library, format, setting, persistent record or dependency.

## Contract and step

```ts
// Sketch. The class, constructors and service live in existing namespaces.
class SettingRefused extends Schema.TaggedError<SettingRefused, { readonly brand: unique symbol }>()(
  "SettingRefused",
  {},
) {}

declare const putHostSettings: (
  repository: RepositoryPath,
  patch: HostSettings.Patch,
) => Effect.Effect<HostSettings.HostSettings, WriteError | SettingRefused, CodeHost.HostSettingsWriter>;
// Write.Write.putHostSettings(repo, patch): Write<"putHostSettings">
// CodeHost.HostSettingsWriter: Writer<"putHostSettings">
```

1. `HostSettings.putHostSettings` constructs the write immediately and dispatches through
   `HostSettingsWriter.use`. The write owns the branded path and the six known own patch keys, validated
   once at construction using `RepositoryPath` and the existing `Patch` Schema. Follow the
   [post-check import precedent](./kalfa-codehost-1964-PLAN.md): `HostSettings.ts` imports `Write` for the
   helper, so read `HostSettings.Patch` inside the write constructor, as `PostCheckWrite` reads
   `Check.CheckPost`. Do not build a `Patch` decoder at module initialization in `internal/write.ts`.
   The write keeps own `false`, does not copy inherited or unknown keys and rejects own `undefined` and
   other malformed supplied values before an adapter can run. Freeze the owned patch and ask, the write,
   its metadata, the class and its prototype in the landed pattern. No raw ask export. `answered` has no
   attributes; the only recorded attribute is the asked `kalfa.codehost.repository`, as for the retained
   settings span.
2. `writerOf` calls its own adapter once and executes the returned Effect once; no retry, no rebuild of the
   exit, no fallback to `/memory`. Use a settings-only masked completion in `writerOf`, following the
   landed `CodeHost.make` settings read. The original work remains interruptible, the one `codehost.putHostSettings`
   span ends with void and no events, and the original exit is replayed outside it. Leave other writers
   alone. The adapter step itself is untraced so this path does not nest the synthetic control's span.
   [ADRs 0063](../decisions/0063-every-kalfa-package-traces-every-step-and-spans-live-on-their-own-ledger-log.md)
   and [0079](../decisions/0079-spans-made-outside-the-app-reach-the-span-log-two-ways.md) leave span routing
   to the caller; the configured default branch is not `vcs.ref.head.name`.
3. Bind one writer to the cell built by `MemoryHost.layer`. Reuse the sole lookup and update step in
   `internal/memoryHostSettings.ts`: exact presence first, explicit put refusal next (also for empty or equal
   patches), then reuse the held value on a no-op or overlay supplied fields and store and return the same
   frozen full value. Keep the synthetic control, its failure instance and its trace unchanged. Share the
   untraced step with that control, not the call: let the step choose the error for the explicit put fixture
   branch. That branch presents the original `HostRefused` on the synthetic path and a bare `SettingRefused`
   on the public path. Do not translate a generic `HostRefused` by reason or text. An unseeded path is still
   `HostRefused` (`missing`), even with the fixture on; read faults still operate independently.
4. `SettingRefused` means the supplied settings patch was refused and none of it was applied. It has no
   fields beyond the tag: no public cause, setting name, proposed value, reason code or vendor text. The
   fixture is a deliberate refusal before mutation, not proof about a provider. Keep `ReadError` and
   `WriteError` unchanged. `HostUnavailable` or `HostRefused` still cover generic failures that changed
   nothing. `WriteMayHaveApplied` is not a definite refusal: preserve it and leave readback and any retry to
   the caller. No new memory uncertainty fixture or claim about how GitHub classifies refusals.

**Calls:** Use one settings capability and no stub (99%, existing writer contract). Use the bare
`SettingRefused` tag and translate only the explicit pre-mutation fixture in this cut (98%, #1755/#1966 name
it and settle its no-write meaning but specify no fields). Retain the synthetic entry point and its laws'
independent expectations (99%, reviewed checkpoint). Use the same settings span privacy as #3142 (99%).

## One run

1. Seed `Group/Project` with `mergeCommit: true`, `squash: true`, `rebase: false`, `defaultBranch: main`,
   `deleteSourceBranch: true`, `autoMerge: true`. Also seed `Group/project` and `Other/Project` differently.
2. Put `{ autoMerge: false }` through the public writer. Its full frozen reply and an independent public
   read of `Group/Project` each match the seed with only `autoMerge` changed. Both neighbors and the read
   kept from before the put still have their expected values. A second memory Layer is unchanged.
3. With the explicit put fixture set, ask to set `autoMerge: true` and a different branch. The writer returns
   `SettingRefused`, the separately observed memory state is unchanged, and an unseeded `Group/pRoject`
   still gives `HostRefused` (`missing`). Clear the fixture and explicitly put again. Only those two fields
   change. The legacy control still presents its original synthetic refusal if called with the fixture set.
4. With only the GitHub Layer, the write still requires `HostSettingsWriter`. The effect cannot run there;
   the existing settings read remains available. A caller could provide a memory writer, but it can only
   change the cell it was built with, not anything on GitHub.

## Generators

- (a) Reuse the retained `hostSettingsDraw`, `hostSettingsPutWorld`, `SEED` and the HP1 cases: each field
  singly in both directions, mixed and all six, empty/equal, own false with inherited modeled and unknown
  keys, case twin, same basename in a different owner, and absent case variant. Keep a prior read and two
  independent Layer builds. Construct all six expectations from the seed and asked patch, never from the
  product decoder or put reply. Keep the fixture's unrelated git state.
- (b) Existing HP2/HP3 scenes: explicit refusal of held changed, empty and equal patches, plus repeated
  refusal and clear. Absent target (even with a seeded git branch), with and without refusal. Keep an
  injected marker cause on a legacy refusal to show it survives that path but adds no field to the public
  error. Existing read faults run on held and absent paths before and after public put, then are cleared.
- (c) Mutate a caller patch after creating the write or helper Effect. Feed each malformed field separately
  at the public constructor; all other fields and the path are valid. Include a malformed path with a valid
  patch. Forged plain object and other-kind writes try the real dispatch with a counting adapter. Use a
  borrowed writer with two different memory Layers and check that only its own cell changes.
- (d) Stand-in exits: success with a distinctive branch, each member of `WriteError` (with marker causes),
  `SettingRefused`, and a defect with a distinctive marker. Count calls to the adapter function separately
  from starts inside its returned Effect. For interruption, signal a `Deferred` from inside that Effect,
  block it, and interrupt only after observing the start. In each case check the caller's original exit,
  including the original defect or interruption, and count one call and one start. Capture only the writer
  span, not setup or independent readback. These are dispatch and trace cases, not provider semantics.

## Laws

Use the existing `PUT_HOST_SETTINGS_LAWS` and completion callbacks. Route HP1, HP2 and HP4 through
`HostSettings.putHostSettings` and the Layer-provided `HostSettingsWriter`, not a subject callback that can
skip dispatch. The subject still supplies the Layer, seeding and the refusal fixture, never a reader.
Keep the legacy subset for the synthetic control's exact failure identity, signature and trace. Reuse
`read` and `checkSettingsSpan` in the named tests. No host-only law.

| Law | Kind and inputs | Plant that turns it red |
| --- | --- | --- |
| HP1. Full reply and independent public read each equal all six expected values. Only supplied values and the exact path change; old values, other state and other Layers are unaffected. No-op keeps held identity in memory. | Shared property (a); existing memory identity checks. | Reply with the requested value but do not store it; ignore own `false`; overlay onto the wrong path; replace an omitted field; admit inherited/vendor keys; borrow the ambient Layer's cell. |
| HP2. Missing is generic; explicit held-target refusal is the bare `SettingRefused`, changes no state and does not prevent an explicit retry. Legacy refusal and its cause still survive unchanged. | Shared property (b); memory checks unchanged whole-host identity. | Check the fixture before presence, bypass refusal on empty or equal, mutate then refuse, translate a generic `HostRefused`, add a diagnostic field, consume the fixture or discard the old control's original error. |
| HP3. The public write owns a validated ask at construction. As before, put and read faults are independent. Wrong-class and forged writes cannot reach the adapter. | Constructor, write boundary and memory tests (b), (c). Existing import lint. | Decode only on execution, let a later input mutation change the ask, bypass either brand/schema, accept own `undefined`, fail a write because a reader is failing, clear a different read fault, or recover an ask from a plain object. |
| HP4. After adapter start, each valid run calls the adapter and starts its returned Effect exactly once, on success, typed failure, defect and interruption. The caller sees the original exit; one `codehost.putHostSettings` span keeps only the exact asked path and no exit payload or events. | Shared trace property with (a), (b); core dispatch and truthful-exit tests (d). | Capture the adapter's Effect once and execute it twice under one span (success, (d): one call, two starts); retry an unclear write; map it to refusal; hide a generic failure or defect; double-trace; make the adapter uninterruptible; leak a result, error, defect or interrupt in the span. |
| HP5. Only the matching writer accepts the settings write. The public helper requires only the settings writer and returns exactly its answer and failures. `/memory` supplies the capability; the read service, unrelated writers and both GitHub Layers do not. The existing public read and control types stay pinned. | Type and fixed export/completion tests. Fixed sets of capabilities and errors are not generated. | Add the writer to a read/GitHub Layer, let a read satisfy a write, widen the failure union, publish a control or `writerOf` at root, or omit law registration or completion. |

Extend F1 in `src/MemoryHost.test.ts:717–749`: add `HostSettingsWriter.key` to both the exact Layer key
list and `writerKeys`, so the new service must expose only `write`. Keep the existing forged-key and
all-value probes and unchanged-host assertion intact. Omitting the capability or exposing another member
on it must turn F1 red.

Run the laws red and plant and revert the wrong rules before checking the build. Run focused Vitest on
`HostSettings.test.ts`, `HostSettings.types.test.ts`, `MemoryHost.test.ts`, `MemoryPutHostSettings.test.ts`,
`Write.test.ts`, the new trace/dispatch file and the exact surface/type suites below. Then `pnpm format`, `pnpm lint`,
`nice -n 15 pnpm exec turbo run test typecheck --filter=@kalfa/codehost` and the affected/repo end checks in
`AGENTS.md`. No integration traffic. Review the single shared state step in source; before/after assertions
alone do not establish atomicity.

## Files

Paths below are relative to `kalfa/codehost`.

| File | Work | Product lines expected |
| --- | --- | ---: |
| `src/CodeHost.ts`, `src/HostSettings.ts`, `src/Errors.ts` | Dedicated tag, convenience call, bare tagged error. Existing root namespaces; no new entry point. | 20–35 |
| `src/internal/write.ts` | Add the nominal ask to the existing kind table and frozen constructor. Use the settings-only span exit handling within private `writerOf`. | 55–80 |
| `src/MemoryHost.ts`, `src/internal/memoryHostSettings.ts` | Bind to the Layer cell and share the untraced state step with the unchanged direct path. Keep the new binding in the existing internal settings module rather than growing the capped memory entry point. | 15–30 net |
| `src/PutHostSettingsTest.ts`, `src/CodeHostTest.ts`, `src/MemoryPutHostSettings.test.ts` | Reuse HP and the fixture controls with typed dispatch. Retain the direct control regression checks. No new registration family. | 0 |
| `src/HostSettings.types.test.ts`, `src/CodeHost.types.test.ts`, `src/ContextMap.test.ts`, `src/MemoryHost.test.ts`, `src/Package.test.ts`, `src/Write.host-settings.test.ts` | Pin the exact surfaces, environment and empty error shape. Extend F1 without loosening its probes, apply the existing freeze/forge patterns to the settings kind and add its counted result and trace tests. The existing `src/github/CodeHostGitHub.types.test.ts` pins both Layer outputs without this writer. | 0 |
| `README.md`, `GLOSSARY.md` | Document the new capability, the refuse/unclear split and the unchanged synthetic control. State which Layer does not provide the writer. | 0 |

## Size

1. One whole core plus memory slice: about 90–145 product lines across six files, 160–250 net law and test
   lines, and two short doc edits. Allow 3–5 agent hours with plants and review (85% sure; main uncertainty
   is fitting the binding and exact type inventories under caps without reworking unrelated code). Dollar
   cost unknown. Keep the public type, its real memory implementation and its laws together.

## Words

- **Host settings writer**: the service that applies a host settings patch on one host. A host that cannot
  do it supplies no writer. _Avoid_: generic writer, settings setter, admin grant.
- **Setting refused**: a host settings patch that was refused and did not apply any of its changes.
  _Avoid_: invalid field, HTTP 422, permissions denied, may have applied.
- Extend **Write** with the settings patch. Keep **Host settings patch** and **May have applied** unchanged.

## Open questions

None for this core slice. The bare tag does not decide which provider answer can carry it or add a new
reason vocabulary. Those choices require their own evidence and are not prerequisites for the typed memory
capability.

## Findings

- **Handoff to #1974: request and reply.** The
  [versioned GitHub endpoint](https://docs.github.com/en/rest/repos/repos?apiVersion=2022-11-28#update-a-repository)
  and [published OpenAPI](https://github.com/github/rest-api-description/blob/66d1db00bc82dd9b5af7f4d8c5fd56f7c3f56913/descriptions/api.github.com/api.github.com.2022-11-28.json)
  describe a PATCH with six optional settings keys: `allow_merge_commit`, `allow_squash_merge`,
  `allow_rebase_merge`, `default_branch`, `delete_branch_on_merge`, `allow_auto_merge`. This supports an
  allowlisted request, not filling omitted keys from OpenAPI defaults. A `200` is `full-repository`: it
  requires `full_name`, `id` and `default_branch`, but not the five booleans. A complete validated reply can
  report six post-operation values and identify the repository GitHub says it answered for. It cannot
  establish the exact pre-write target or that omitted/other values were untouched. The endpoint documents
  case-insensitive names and `307`; `kalfa/github/src/GitHubLive.ts` follows redirects. Checking `full_name`
  after sending detects a bad answer but cannot prevent a redirected or aliased write. If exact target is
  required, settle pre-send identity and fail-closed redirect handling with #1974; a path preflight alone
  is subject to a rename or transfer race unless the provider binds the write to what was verified. One
  writer invocation and one adapter Effect start do not mean one HTTP send. Below that boundary the
  existing `GitHubLive.ts` can follow redirects and resend after rate limits, and `internal/login.ts` can
  resend on qualifying login refusals. #1974 must account for each transport path and prove its send
  policy at the wire boundary; HP4 does not cover it.
- **Handoff to #1974: refusal and readback.** `422` is validation failure or spam. Its `errors` array is
  optional; `code` is an open string, and `resource` and `field` are optional strings. `403` and `404` are
  generic, not settings-specific. No documented settings discriminant ties a response to a definite refusal
  of the entire patch on the exact target. [RFC 5789 §2](https://www.rfc-editor.org/rfc/rfc5789#section-2)
  requires atomic application of a failed patch document, but supplies neither GitHub's settings-specific
  discriminator nor an assurance that an unclear reply was such a failure. An independent
  `Read.hostSettings` only observes six current settings, without repository identity. It cannot attribute
  a matching value to this write, and an unchanged value cannot rule out a transient, partial or wrong-target
  mutation. Do not infer `SettingRefused` from generic status, prose, invented `422` tuples, or an unchanged
  GET. A sent request with unestablished outcome (including lost, incomplete, malformed or wrong-target
  reply) stays `WriteMayHaveApplied`, not `HostUnreadable` or a definite refusal. Keep provably unsent
  failures and documented generic no-write failures separate. No automatic replay after an unclear result.
- **Decision reserved for #1974.** If published evidence still cannot prove exact-target and patch-effect
  semantics and name a stable, definite settings refusal, leave the GitHub capability absent, or get an owner
  ruling narrowing its contract to documented observations. A narrower adapter could promise six-key
  request scope and a complete, identity-checked reply, but still needs a pre-send target/redirect rule. It
  must not promise historical side-effect proof, treat unexpected values as definite refusal, or manufacture
  a `SettingRefused`. Do not amend #1966 or map a
  vendor error here. A fake can prove what the client sent and how it decoded replies, not how GitHub applied
  them. No permission or grant changes: `administration: write` in the docs and existing permission mapping
  is evidence, not authority to use it.
- **Sibling overlap.** Local [#1961](https://github.com/kamp-us/tea-fabrika/issues/1961) reviewed head
  `1ec335ee` shares `8fa82554b` as the base. It also edits `MemoryHost.ts`, `CodeHostTest.ts`,
  `Package.test.ts`, `README.md` and `GLOSSARY.md`; its `internal/memoryRead.ts` and ref-rule changes are not
  settings-writer seams. The retained `MemoryHost.ts` is already 1,000 lines and `CodeHostTest.ts` is 999.
  Preserve both law inventories and the line cap in any later reconciliation. Do not change or stack on
  the sibling. This static plan cannot vouch for a combined unreviewed tree or any live provider behavior.
