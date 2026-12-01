# #1962: Read host settings and name what differs

```ts
// Sketch, synthetic only. No CodeHost or GitHub settings read is exposed.
yield* MemoryHost.update((host) => Result.succeed(MemoryHost.setHostSettings(host, repo, held)));
const current = yield* MemoryHost.hostSettings(repo);
current.differences({ autoMerge: false }); // ["autoMerge"] when the held value is true
```

Plan one memory-only slice on `fddb14c5f` for [#1962](https://github.com/kamp-us/tea-fabrika/issues/1962). Build the six-field value, its pure comparison, a test control, and adapter-shared read laws with tracing. Leave #1962 open under this cut: its public `Read.hostSettings(repo)` criterion is not satisfied by memory evidence. See **Open questions** for the staging decision. No live host access, GitHub stub, GitHub routes, credentials, settings writer, ref rules, watch, snapshot, or caller integration.

## Approved cut

Proceed with the memory-only draft. The public `Read.hostSettings(repo)` and cross-adapter acceptance stay unmet, and #1962 stays
open. Put the single traced operator directly in `MemoryHost.ts`; there is no second reader to share a wrapper with. This replaces the
internal wrapper in the sketch and file list below. Keep its span name and attribute allowlist.

## How others do it

[Elm HTTP's `expectJson`](https://github.com/elm/http/blob/2.0.0/src/Http.elm) takes a decoder and delivers a typed `Result`, not a bag of provider fields. There is no Elm model or parent to grow here. [OTP's `gen_server`](https://github.com/erlang/otp/blob/master/lib/stdlib/src/gen_server.erl) separates a synchronous call from the process state that answers it. A single immutable memory value per read is enough here; there is no new process or mailbox. Effect's installed 4.1.3 [`AGENTS.md`](../../node_modules/effect/AGENTS.md) likewise uses Schema for values and typed service boundaries for effects. Keep the existing `Ref` and `Effect.fn` rather than introduce a resolver, stream, or telemetry dependency.

[GitHub's repository API reference](https://docs.github.com/en/rest/repos/repos#get-a-repository) describes repository settings as fields on a repository value, not commands or a merge decision. [#1892](https://github.com/kamp-us/tea-fabrika/issues/1892) and the [settled protocol](https://github.com/kamp-us/tea-fabrika/issues/1755) pick the six fields we care about and explicitly drop the rest. [ADR 0060](../decisions/0060-delivery-lands-with-git.md) keeps landing with git, including when host auto-merge is on. ADRs [0071](../decisions/0071-delivery-moves-a-change-requests-branch-so-the-host-shows-it-merged.md) and [0082](../decisions/0082-deliverys-wait-for-the-host-never-blocks-a-landing.md) concern what Delivery observes, not what this read does. ADRs [0048](../decisions/0048-each-adapter-is-an-entry-point.md) and [0050](../decisions/0050-a-vendor-client-is-its-own-package.md) keep any future host translation in its adapter, not the core.

## Boundary on main

| Seam | What exists and what follows |
| --- | --- |
| `Read.ts`: `Name`, `Reads`, `Read<A>` | Four names and four required slots. The private constructor and `#from` make each read nominal and preserve its exact answer type. `Read.from` needs a full `Reads`. Adding a name alone does not give `Read.hostSettings` anywhere to dispatch. |
| `CodeHost.ts`: `CodeHost`, `make` | `get` alone, with one `codehost.get` span and typed dispatch. Every `CodeHost` must accept every `Read<A>`, regardless of its Layer. The list limit counts lists, not a settings object. |
| `github/CodeHostGitHub.ts`: `reads`, `guardedReads`, `hosting`, `layer`, `granted` | Normal and grant-backed Layers share the required reads table. `guardedReads` names each supported slot and checks grant scope before a request. A required fifth slot would need both tables and the typed test fixtures (`truthfulReads`, `nothingHeld`, `CodeHost.types.test.ts`) to change. There is no settings reader to fill it. |
| `CodeHost.ts`: `RepositoryVariables`, writer tags; `CodeHostGitHub.repositoryVariables` | The optional-service precedent is a separate Context tag and explicitly supplied Layer; ordinary `layer` and `granted` do not furnish it. It does not put optional operations on `CodeHost`. This shows how absence can stay in the Effect environment, not a fake host refusal. It does not decide that settings are permanently optional. |
| `MemoryHost.ts`: `Host`, `empty`, `fail`, `answer`, `get`, `update`, `layer` | An immutable host value behind a private cell; `update` applies one step and `get` reads the current value. `failing` keys read names; extend its name type only inside `/memory`. The existing `requireHeld` rule for checks/reviews refuses a missing target instead of inventing data. The git store and access grant installation state are not a catalogue of settings. |
| `CodeHostTest.ts`, `ReviewCheckTest.ts`, `MemoryReviewCheck.test.ts` | `/test` exports separate subject contracts and suites; a memory driver supplies the controls. Follow this pattern without changing original C or RC laws. A fifth public `Read.Name` would also affect `Subject.fail` and C5, whose local asks cover only the original reads. |

**Design choice (98%): keep `Read.Name`, `Read.Reads`, `Read.Read`, `CodeHost`, `make`, and `/github` unchanged.** #1955's earlier plan used denied compatibility slots, since replaced in `reads` and `guardedReads`; that would advertise an unsupported generic read here and is out of scope. An optional slot inside `Reads` still lets the base caller ask and forces absence into the result or error channel. A separate public read service like `RepositoryVariables` would make support explicit, but changes the caller contract in #1962/#1755. Do not introduce that public service as an implementation convenience. Instead stage one typed operation behind `/memory` with an internal, provider-neutral tracing seam and an adapter-neutral law subject. The public model can be reused in the eventual protocol without making the synthetic read usable through `CodeHost`.

## Shape (sketch)

```ts
// HostSettings.ts, exported as the HostSettings module at the root.
const fields = {
  mergeCommit: Schema.Boolean,
  squash: Schema.Boolean,
  rebase: Schema.Boolean,
  defaultBranch: Ref.BranchName,
  deleteSourceBranch: Schema.Boolean,
  autoMerge: Schema.Boolean,
};

export class HostSettings extends Schema.Class<HostSettings, { readonly brand: unique symbol }>(
  "@kalfa/codehost/HostSettings",
)(fields) {
  differences(patch: Patch): ReadonlyArray<Field>; // body omitted
}

export type Field = keyof typeof fields;
export const Patch = Schema.Struct({
  mergeCommit: Schema.optionalKey(fields.mergeCommit),
  squash: Schema.optionalKey(fields.squash),
  rebase: Schema.optionalKey(fields.rebase),
  defaultBranch: Schema.optionalKey(fields.defaultBranch),
  deleteSourceBranch: Schema.optionalKey(fields.deleteSourceBranch),
  autoMerge: Schema.optionalKey(fields.autoMerge),
});
export type Patch = typeof Patch.Type;
```

`mergeCommit`, `squash` and `rebase` are independent offers, not an enum and not Delivery's chosen style. `defaultBranch` is git's exact branded branch name, not a commit, a ref conversion, or proof the branch exists. `deleteSourceBranch` means deletion after merge. `autoMerge` is the host's repository-level allowance, not an individual request's state or permission to call merge. The value has exactly six data fields, all required. Use the Schema struct's ordinary projection to drop excess keys; neither model uses an index signature, catch-all, or vendor metadata. Patch fields can be absent, but an explicitly present `undefined` is not a patch value. `differences` walks the six field names in declaration order, collecting each present, unequal field once with exact equality. It never enumerates caller keys, changes values, or applies a patch. An empty patch is valid. Use an explicitly typed field list if needed for index access, with no assertions.

```ts
// internal/hostSettingsRead.ts: one fixed answer type; not a package export.
export const make: <R>(
  read: (repo: RepositoryPath) => Effect.Effect<HostSettings, ReadError, R>,
) => (repo: RepositoryPath) => Effect.Effect<HostSettings, ReadError, R>;

// /memory: signatures only; existing Layer and cell stay unchanged.
export const setHostSettings: (host: Host, repo: RepositoryPath, value: HostSettings) => Host;
export const hostSettings: (repo: RepositoryPath) => Effect.Effect<HostSettings, ReadError, MemoryHost>;

// /test: the subject supplies its own synthetic state and read, no dependency on /memory.
export interface HostSettingsSubject<R> {
  readonly host: () => Layer.Layer<R>;
  readonly read: (repo: RepositoryPath) => Effect.Effect<HostSettings, ReadError, R>;
  readonly set: (repo: RepositoryPath, value: HostSettings) => Effect.Effect<void, never, R>;
  readonly fail: (error: Option.Option<ReadError>) => Effect.Effect<void, never, R>;
}
```

- **Storage and misses (95%).** Add `Host.hostSettings`, an initially empty `HashMap<RepositoryPath, HostSettings>`. `setHostSettings` puts one complete value with a copied, frozen `HostSettings` instance, and production code cannot import the control by the existing memory lint boundary. No branch lookup, access grant, default value, or dependency on a held change request. Use the existing `update` control to publish the next host. The read takes one `get`, checks the injected `hostSettings` failure first, then looks up the exact path. An unseeded path fails `HostRefused({ reason: "missing" })`, not an invented `main`, no settings, or a `TooMany`. Existing errors propagate unchanged. No retry, page, or list-limit check. Scope the name `Read.Name | "hostSettings"` to `MemoryHost`'s failure map and `fail`/`answer`; base read names do not change.
- **Trace (98%).** The internal `make` uses `Effect.fn("codehost.hostSettings")` once around the operation. It writes only `kalfa.codehost.repository` with the exact repository path, the existing Code hosting spelling. The [OpenTelemetry VCS registry](https://opentelemetry.io/docs/specs/semconv/registry/attributes/vcs/) defines `vcs.repository.name` as name only, not a group-qualified path, `vcs.repository.url.full` as a URL, and `vcs.ref.head.name` as the current ref, not a default-branch setting. Do not invent any of those values. No settings values, failure cause, error message, credentials, or events. This is the memory-only operation's name, not a second span for `CodeHost.get`. If a future settled cut dispatches through `CodeHost.get`, use its one `codehost.get` span and the `hostSettings` read name, not both wrappers. No Telemetry import or exporter; [0063](../decisions/0063-every-kalfa-package-traces-every-step-and-spans-live-on-their-own-ledger-log.md) and [0079](../decisions/0079-spans-made-outside-the-app-reach-the-span-log-two-ways.md) leave span routing to the program.
- **Tools and versions.** The `kalfa/codehost` importer in `pnpm-lock.yaml` pins Effect and `@effect/vitest` at 4.1.3, Vitest at 5.1.2, TypeScript at 7.0.2. Use the existing `@kalfa/git/Ref` schema import (see `ChangeRequest.ts`), `Schema.Class`, `Schema.Struct` and `Schema.optionalKey`. Checked installed `Schema`/`SchemaAST` and ran a no-file probe: struct/class projection drops an unknown key and the optional key decoder rejects explicit `undefined`. Use established `it.effect.prop`, Effect `Arbitrary`, `traced`/`shown`, `lawsRun` and the per-suite completion pattern. No dependency, package entry point, test runner, lint rule, or npm helper to add.
- **Is this a setting?** The six values are facts held by a host, not `fabrika.toml` or `Settings.Values` inputs. The field set, exact comparison, absent-repository behavior, and trace allowlist are protocol or test-boundary choices, not knobs. No durable data is lost: this read keeps no records. Its values, patch and repository path are plain data once encoded; a browser does not need Node or a vendor client to use the value contract. No new wire protocol this time.

## One value traced

1. A memory test sets `example/Project` to `mergeCommit: true`, `squash: true`, `rebase: false`, `defaultBranch: "release/Next"`, `deleteSourceBranch: false`, `autoMerge: true` (use `BranchName` to construct the branch). `example/project` can independently hold different settings.
2. The read asks `example/Project`. Its one span names the repository path; one observation of the cell finds no injected failure and returns exactly the six stored values. Neither the branch name nor the booleans go to the span.
3. The patch supplies `squash: true`, `deleteSourceBranch: true`, `autoMerge: false`. Comparison gives `["deleteSourceBranch", "autoMerge"]` in declared order. Omitted fields and equal `squash` are not named. `autoMerge: false` is a real proposed value. Nothing on the memory host changes just because this patch was compared.
4. If the test replaces the settings for that path, the next read sees the replacement; a previously returned value and the other path do not change. An injected refusal wins over a held answer and is not turned into drift or a default value.

## Generators

Use the package's deterministic property options (`SEED`, 100 runs); explicitly reach each listed class for every draw rather than relying on chance coverage. Use `CodeHost.test-support.ts` for path and tracer fixtures.

- (a) Complete settings with independent booleans, including all off and all on, and valid short branch names with a slash, mixed case and non-ASCII. Build exact expected six-key objects independently of product field enumeration.
- (b) Empty patch, every field singly equal and singly changed, both directions for each boolean, and mixed supplied-equal, supplied-different and omitted fields. Include all six changed, shuffled input keys, and default branches differing only by letter case. Omitted means no own key.
- (c) Complete raw value and patch with a seventh key such as `mergeQueue`, including an extra-only patch. Also pass a structurally wider typed patch to `differences` to reach the comparison itself without the Schema projection shielding it.
- (d) For each required value key, omit only that key, then substitute a wrong type with all other keys valid. For each patch key, include it with explicit `undefined` or a wrong type. For default branch separately exercise type-correct but rejected strings (empty, `HEAD`, `x..y`), so branch validation is reached after the string check.
- (e) An exact repository, its differently cased twin with different settings, an unset path with the same last component under another owner, and an unset path even though a change request or git store for it is held (last class in the memory driver, not a requirement of a generic adapter fixture). Make independent layer builds from the same seed. Read before/after replacement without rebuilding the first layer.
- (f) An injected `HostUnavailable`, `HostRefused`, and `HostUnreadable` on valid paths (held and unseeded); recovery clears only that injection. Exercise a legacy read while the injection is set in the memory driver. Attach only a synthetic redacted marker to one failure, and use a distinct synthetic marker in the default branch. No token-shaped fixture or real secret.

## Laws

| Law | Kind and generator | Plant that turns it red | Where |
| --- | --- | --- | --- |
| HS1. Encode/decode exact six required fields without coercing, normalizing, or keeping extras. Patch keys are optional but their values, if present, are valid. | test, (a), (c), (d) | Make any value field optional, use Boolean coercion, accept `undefined` in the patch, use plain `Schema.String` for the branch, or preserve excess properties. The independent key and per-field invalid cases fail. | `HostSettings.test.ts` |
| HS2. Differences are the exact ordered field names for unequal supplied values, with no changes to either input. | test, (b), (c) | Use a truthiness check (`true` to `false` fails), compare case-insensitively, include equal or absent keys, report in patch insertion order, read extra patch keys, skip any one field, or mutate an input. | `HostSettings.test.ts` |
| HS3. A read returns exactly the six stored values for its exact repository. Unseeded fails `missing`. After replacement, a fresh read returns the new value while the old answer and neighboring repository stay unchanged. | adapter-shared test, (a), (e) | Key by basename or fold case, provide defaults for missing, reuse the first answer, or update the wrong repository. | `HostSettingsTest.ts` |
| HS4. Injected read failures win over both held and absent answers; the read returns the same failure in the memory subject, and clearing it restores the prior answer or absence. | adapter-shared test, (e), (f); shared contract asserts tag/reason and recovery, memory separately checks identity | Look up before consulting failure, return a value/default on error, remap a refusal to `HostUnreadable`, rebuild an injected error in memory, or leave the injection set. | `HostSettingsTest.ts`, `MemoryHostSettings.test.ts` |
| HS5. Every read ends one `codehost.hostSettings` span, on success, missing, and injected failure; exact path attribute only, no events or marker. | adapter-shared test, (a), (e), (f); record the `Effect.exit` with the existing in-process tracer | Trace only the success path, add a second span, rename the span, attach `defaultBranch` or the hidden cause, drop the path or emit an event. | `HostSettingsTest.ts` |
| HS6. Memory reads do not derive settings from git or a change request, do not mutate older `Host` values or other Layers, and do not interrupt an existing read when settings alone fail. | test, (e), (f); also verify copied/frozen stored value | Derive `defaultBranch` from a held branch, mutate the previous map/value, share state across builds, or let `hostSettings` failure affect `changeRequests`. | `MemoryHostSettings.test.ts` |
| HS7. Exact model/patch keys; branded path and branch; memory read needs `MemoryHost`, and base `CodeHost`/`Reads` and the sealed read constructors expose no settings operation. No new writer. | type, compile-time assertions and negative examples, not generated | Widen a brand to string, require patch keys, change the answer to a bag, make the memory read runnable with only `CodeHost`, or add `hostSettings` to any pinned base API. | `HostSettings.types.test.ts` |
| HS8. The memory driver registers and completes every shared law. No product entry point exposes the synthetic control or reader. | scenario test, finite package export and completed-law lists, not generated | Drop the suite call or one completion, export the synthetic operation at the root, or omit the `HostSettings` model module from the root. | `MemoryHostSettings.test.ts`, existing `Package.test.ts` |
| HS9. No type assertions, vendor/Node/Telemetry imports in the new product code, or production import of memory controls. | existing lint/boundaries, not data inputs | Add a type assertion or import `/memory` from product code; existing lint must fail without a config edit. Check GitHub and Telemetry absence in the reviewed diff. | Existing lint and diff review |

No host-only test. Run the new law files by path, then `pnpm format`, `pnpm lint`, and `nice -n 15 pnpm exec turbo run test typecheck --filter=@kalfa/codehost` at build time. Check each plant in a disposable product edit and undo it. Run the existing GitHub **synthetic** regressions with the normal package suite; do not run `.integration.test.ts`, add a settings fixture to the GitHub suite, or claim it passed an HS law.

## Files

| File | Planned work | Product lines expected |
| --- | --- | ---: |
| `kalfa/codehost/src/HostSettings.ts`, `index.ts` | Six-field Schema class, patch and comparison; root model module only. | 50–65 |
| `kalfa/codehost/src/internal/hostSettingsRead.ts` | Typed traced read wrapper with one safe attribute. | 10–15 |
| `kalfa/codehost/src/MemoryHost.ts` | Map, pure control, name scope and `get`-based synthetic read. No change inside `layer`, `update` or the existing reads. | 25–40 |
| `kalfa/codehost/src/HostSettingsTest.ts`, `CodeHostTest.ts` | Shared subject and laws, thin `/test` registration using the existing pattern. | 0 |
| `kalfa/codehost/src/HostSettings.test.ts`, `HostSettings.types.test.ts`, `MemoryHostSettings.test.ts`, `Package.test.ts` | Value/type laws, memory driver and completion checks. Update the exact root, `/memory` and `/test` export lists; pin the model module's runtime keys (`HostSettings`, `Patch`). | 0 |
| `kalfa/codehost/README.md`, `GLOSSARY.md` | Explain the synthetic-only slice and the host setting words. | 0 |

## Size

1. One whole memory evidence slice after staging approval: about 85–120 product lines, six test/suite files including the two existing entry-point files, and two docs. Allow 3–5 agent hours including plants and review (85% sure; tracing failure identity and type fixtures are the main uncertainty). Keep the model, proof and safe boundary together; a stand-alone value would prove nothing about a read.

## Words

Keep **Host setting** in Code hosting's glossary and clarify that `HostSettings` is the closed six-field view, not the Configuration context or a ref rule. Add these entries in the eventual build if not already defined there:

- **Host settings patch**: the supplied values to compare with one repository's host settings. Omitted fields ask for nothing, and comparing the patch writes nothing. _Avoid_: config overlay, update request, write.
- **Default branch**: the branch name the host designates as default for that repository. _Avoid_: main (unless that is its name), target branch, head ref.
- **Host auto-merge**: the repository setting that allows the host itself to merge a change request. _Avoid_: Delivery landing, merge queue, armed change request.

## Open questions

**Owner decision before a build:** May #1962 proceed as a memory-only slice that leaves `Read.hostSettings(repo)` and ticket closure for a later public cut? Lean yes (98%): it preserves the agreed caller protocol without advertising a read in a Layer that cannot fulfill it. If not, hold the public cut until a real adapter can satisfy the contract or the owner explicitly changes it to a separate service. No choice about the six fields, patch or landing behavior is open. Do not close #1962 or unblock its downstream tickets by claiming the synthetic evidence is the public read.

## Findings

- **#3138 remains separate and held.** Comparing its reviewed head `5711c009b` against `fddb14c5f` shows file overlap in `MemoryHost.ts`, `CodeHostTest.ts`, `Package.test.ts` and `README.md`. The watch draft changes the private `Controls` cell, `get`, `update`, `layer`, and introduces `readsFrom` and `watch`. This plan adds state and a read that uses the existing `get`/`update` boundary, not those implementations or watch dispatch. `/test` overlap is `SuiteOptions`/completion registration and its export pins, not watch laws. `ContextMap.test.ts`'s `nothingHeld` and the watch type tests need no change here since `Reads` and the memory Layer are unchanged. Recheck those seams only if the base changes; do not stack or adapt to the draft now.
- **#1959 remains separate and held.** The visible upper commit `857a7046d` on `umut/codehost-snapshots-1959` adds its plan only. That plan is pinned above an earlier #3138 head `fa87c2d4e`; its proposed `MemorySnapshotInputs.test.ts` uses `MemoryHost.watch`, `update`, `point`, `change` and the existing review/check driver, and proposes no shared `/test` export. Shared seams are the memory module and its state/update boundary, not snapshot semantics or a changed public read. Neither held item is a dependency of this slice; the tracker lists #1950 as #1962's direct blocker and main already has its typed read seam.
- **Only the plan was checked in this pass.** Repository lint reached `lint:dead` after its other checks passed, then hit the command timeout. No product code or laws were written or run.
- **What the evidence cannot tell us.** The shared laws would establish synthetic read behavior only. They cannot show that any real host supplies the same shape, what scope a future host read needs, or whether a caller can reach it through `CodeHost`. They say nothing about watch or snapshot support.
