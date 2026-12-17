# #1962: Complete the host settings read

## Amendment: reconcile with main

[#3138](https://github.com/kamp-us/tea-fabrika/pull/3138), [#3066](https://github.com/kamp-us/tea-fabrika/pull/3066), and
[#3140](https://github.com/kamp-us/tea-fabrika/pull/3140) landed on main. Keep main's `reads(ask, guard)` and its existing
read and write guard behavior. Keep the snapshot input proof from #3140 without adding snapshot work. Memory `get`
reads the existing cell and the synthetic `/memory` watch reads the snapshot it observed. The generic watch can now
reach settings, so HS5 checks only this read's watch: the caller still gets the values and original failure, and its one
native `codehost.watch` span keeps neither. No root or GitHub watch is added or changed.

The [review](https://github.com/kamp-us/tea-fabrika/pull/3142#issuecomment-7329732766) found that interrupting a
blocked GET could end `codehost.get` with the actual interruption. Keep the public settings span inside the completion
mask, with only the work restored to the caller's interruptibility. HS5 checks interruption during synthetic send and
a forced scheduler yield in the direct memory read. The caller is still interrupted; the public and direct settings
read spans end with void success and the vendor span has no failure cause. Normal reads and writes keep their tracing.

```ts
// Sketch: the same read on both adapters, with the authority already supplied.
const read = Read.hostSettings(repository); // Read<HostSettings>
const current = yield * CodeHost.use((host) => host.get(read));
current.differences({ autoMerge: false }); // ["autoMerge"] if the host said true
```

Complete the read on [draft PR #3142](https://github.com/kamp-us/tea-fabrika/pull/3142) from
`1f2b71abe`. The [prior review](https://github.com/kamp-us/tea-fabrika/pull/3142#issuecomment-7322113631)
clears only the memory slice. Keep its own-key, storage and span privacy laws. Add the typed public read from
[#1755](https://github.com/kamp-us/tea-fabrika/issues/1755), use the six fields from
[#1892](https://github.com/kamp-us/tea-fabrika/issues/1892), and run the same read laws through the public call
on memory and on the GitHub adapter over synthetic HTTP. No live settings request or authority change, settings
writer, caller integration, ref rules, watch or snapshots.

[#1974](https://github.com/kamp-us/tea-fabrika/issues/1974) owns the GitHub GET and PATCH; this plan uses its GET
portion as the adapter proof on the existing draft, not as completion of #1974. Its PATCH, writer laws and
[#1966](https://github.com/kamp-us/tea-fabrika/issues/1966) stay untouched. Do not change issue dependencies,
close or queue anything in this plan pass.

## How others do it

[Elm HTTP's `expectJson`](https://github.com/elm/http/blob/2.0.0/src/Http.elm) uses a decoder and returns a typed
result, not a half-decoded value. [OTP's `gen_server`](https://github.com/erlang/otp/blob/master/lib/stdlib/src/gen_server.erl)
separates the typed question from the state that answers it. There is no Elm parent, new process, stream or
mailbox here. Take one observation from the existing memory cell or one logical GitHub call. Use Effect Schema
and the existing `Read` dispatch and GitHub client, not an alternate transport. The `kalfa/codehost` and
`kalfa/github` importers in `pnpm-lock.yaml` use Effect and `@effect/vitest` 4.1.3, Vitest 5.1.2 and TypeScript 7.0.2;
GitHub's route types come from `@octokit/openapi-types` 29.0.1. [ADRs 0048](../decisions/0048-each-adapter-is-an-entry-point.md)
and [0050](../decisions/0050-a-vendor-client-is-its-own-package.md) keep provider words in the adapter.

[GitHub's GET repository docs](https://docs.github.com/en/rest/repos/repos?apiVersion=2022-11-28#get-a-repository)
list Metadata (read) for admission with a fine-grained login, and say that viewing merge-related settings requires
`contents:read` and `contents:write`. Its
[official OpenAPI at the client's `2022-11-28` version](https://github.com/github/rest-api-description/blob/66d1db00bc82dd9b5af7f4d8c5fd56f7c3f56913/descriptions/api.github.com/api.github.com.2022-11-28.json)
uses `full-repository` for GET 200. Only `default_branch` is required among the six. The five booleans are optional
without a per-field permission or presence promise. The route's referenced `full-repository-default-response`
example contains all six. These are different pieces of evidence: the example shows a complete response is in the
contract; the schema admits a narrower response. Neither establishes which login or repository will return each
optional field or why any particular 200 omitted it. Schema `example` values are not defaults.

**Call (98%):** A 200 that yields all six valid fields succeeds. Any unreadable or incomplete 200 fails
`HostUnreadable`, without filling defaults, coercing, returning partial settings, or inferring a permission refusal.
Non-success outcomes use `Client.readError` as they do on other reads. Metadata admission alone is not a successful
settings read, and the published contents requirement is not a reason to ask for write authority.
[Reconciliation #2195](https://github.com/kamp-us/tea-fabrika/issues/2195) explicitly calls a failed read unknown;
it does not require a complete settings value from a read-only grant.

## Boundary on main and the draft

| Seam                                                          | What exists and what changes                                                                                                                                                                                                                                                                                       |
| ------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `kalfa/codehost/src/Read.ts`                                  | Four required slots and a private, typed `#from`. Add one required `hostSettings(repository)` slot, name and constructor. The result is a single value, with no list limit.                                                                                                                                        |
| `kalfa/codehost/src/CodeHost.ts`                              | `get` wraps the returned value or failure in `codehost.get`. Give only the settings read a payload-free completion; leave the other reads' tracing and behavior as built. `CodeHost` still has only `get`.                                                                                                         |
| `kalfa/codehost/src/MemoryHost.ts`                            | The draft stores and freezes a copy in an exact-path map, injects a typed failure before lookup, and has a payload-free direct `/memory` read. Share the lookup, not the span, with the new `Reads` slot. Retain the tested direct reader and controls. The slot observes the same cell once, never another Layer. |
| `kalfa/codehost/src/github/{Routes,CodeHostGitHub,Client}.ts` | `reads` and `guardedReads` are required tables in `hosting`; `layer` uses the supplied GitHub login and `granted` substitutes the supplied grant on login routes. Declare one GET with the six-field success Schema and dispatch through `ask` and `readError`.                                                    |
| `kalfa/codehost/src/github/Permissions.ts`                    | Ordinary `read` already includes `contents: read` and other read permissions. `push`, not ordinary `read`, asks for `contents: write`; `putHostSettings` is an administration write. Change none of these.                                                                                                         |
| `kalfa/codehost/src/{CodeHostTest,HostSettingsTest}.ts`       | `/test` already has HS3–HS5 and completion tracking. Run them via `CodeHost.get(Read.hostSettings(...))`, with only the seeding and faults supplied by the adapter driver. Existing typed `Reads` fixtures need an explicit slot; existing C/RC laws keep their original scope.                                    |

**Authority (98%):** `guardedReads` runs the ordinary `guard(repository, ["read"])` before the GET; failure is the
existing `HostRefused` `grant` or `expired`, with zero requests. Use only the login already on the supplied
`GitHub` service or the already supplied grant; the operation never acquires, retries with a different login,
writes, or widens authority. As with existing reads, the vendor client still manages its own transport and login
lifecycle. [ADR 0104](../decisions/0104-a-grant-records-what-the-host-really-opens.md) keeps the check and record on
what a grant actually opens, not on inferred response fields. Neither change `NEEDS`, `gives`, `opened` or the
proof check nor require `push`, `putHostSettings` or administration. An ordinary grant can pass its local guard
and still get an incomplete 200 or a refusal from GitHub. Existing sufficiently authorized login plus a complete
body is enough to implement the read. Guaranteeing success for ordinary read-only grants would conflict with
this evidence and would require a separate owner decision on authority or the value contract; do not make it a
requirement here.

**Repository (95%):** Pass the asked path exactly through `split` and the normal route; do not fold case, trim,
cache under a different path, or compare only the last component. Grant checks and memory lookup remain exact.
As in the existing GitHub change request and check reads, GitHub resolves the route's repository. OpenAPI marks
owner and repo names case-insensitive and documents a 301; the existing live client handles redirects. The
six-field schema cannot independently establish canonical identity or distinguish a redirect from a complete final
reply. Do not add `full_name`, a second lookup, or special redirect behavior. The GitHub fake proves exact
request routing, not that GitHub distinguishes case-only names. Keep the case-twin isolation law in memory.

## Shape (sketch)

```ts
// Read.ts, inside the existing sealed Read class:
static hostSettings(repository: RepositoryPath): Read<HostSettings> {
  return new Read(
    "hostSettings",
    { "kalfa.codehost.repository": repository },
    (reads) => reads.hostSettings(repository),
  );
}

// github/Routes.ts, adapter only:
const GetHostSettings = GitHub.route("GET /repos/{owner}/{repo}", {
  successStatus: 200,
  success: Schema.Struct({
    allow_merge_commit: Schema.Boolean,
    allow_squash_merge: Schema.Boolean,
    allow_rebase_merge: Schema.Boolean,
    default_branch: Ref.BranchName,
    delete_branch_on_merge: Schema.Boolean,
    allow_auto_merge: Schema.Boolean,
  }),
});
```

Build `HostSettings` from these exact fields in model order: `mergeCommit`, `squash`, `rebase`, `defaultBranch`,
`deleteSourceBranch`, `autoMerge`. Do not read other repository fields into the model or use the patch Schema as
the answer Schema. JSON decoding provides own properties; unknown fields are discarded. `HostSettings.ts` and
its `Patch` stay unchanged. An inherited patch field is absent, an own `undefined` fails patch decoding and
encoding, and an own `false` is a valid proposal. `differences` stays pure and in declaration order.

**Tracing (95%):** Follow the draft's `Effect.withSpan` + `Deferred.into` + `Effect.asVoid` pattern in `CodeHost.make`
for the settings path. End one `codehost.get` span with `kalfa.codehost.read: "hostSettings"` and the exact
`kalfa.codehost.repository` only, no events or exit payload, then replay the original result outside the span.
Do not route through the already-traced exported memory reader. Use the installed Effect APIs, not a new tracer
or exporter. [ADR 0063](../decisions/0063-every-kalfa-package-traces-every-step-and-spans-live-on-their-own-ledger-log.md)
requires the step to be traced and secrets to stay out; [ADR 0079](../decisions/0079-spans-made-outside-the-app-reach-the-span-log-two-ways.md)
leaves routing to the program. `vcs.repository.name` is a name, not this full path, and `vcs.ref.head.name` is
not the configured default branch ([OpenTelemetry VCS registry](https://opentelemetry.io/docs/specs/semconv/registry/attributes/vcs/)).

`GitHub.call` uses `Effect.fn("github.call")`: the native span can retain the decoded settings in its exit, or a
`GitHubError` reason with a `SchemaError` holding host input, including a raw unparseable body. GitHub's existing
C9 promises no values in the span but checks attributes and rendered failures, not the exit object. Projecting
unused fields on success or redacting only the outer `HostUnreadable` cannot protect both exits.

Harden the existing private `run` in `kalfa/github/src/GitHub.ts`, not the public call API or a settings-only
route option. Keep its `github.call` span, method, route, HTTP status and existing limit attributes. Capture the
real `Exit` inside the span into a `Deferred` with `Effect.exit` and `Deferred.done`, and replay it outside. End
with void success or, if work failed, a failure with `Cause.empty` under `Effect.withSpan`; consume only this
synthetic span outcome outside before awaiting the real result. Protect completion but leave the actual call
interruptible. An installed Effect 4.1.3 in-process probe verified void success and failure with zero reasons
in native spans while the caller receives its original success, failure or interruption without hanging. Pin
that behavior with the existing in-process call harness. This preserves the native success/failure status and allowlisted metadata, but drops
exception detail from `github.call` tracing by design. The `codehost.get` settings span retains the draft's
void-completion behavior, so it records timing and identity, not the result status. Do not drop tracing, edit
paging or HTTP transport, or change auth, redirects, retries, error mapping or outputs. `readError` still keeps
its hidden cause for deliberate caller inspection. Check every native span, not just rendered marker text.

These choices are protocol and privacy bounds, not `fabrika.toml` settings. No new durable data is stored. The
value and typed read can be used in a browser; only the existing adapter supplies transport and authority.
[ADR 0060](../decisions/0060-delivery-lands-with-git.md) still keeps landing with git, regardless of the observed
auto-merge allowance.

## One value traced

1. Ask for `Example/Project`. The ordinary layer leaves the supplied login in place. The granted layer first
   checks `read` on that exact path at the current time, then uses that same grant if allowed.
2. A synthetic 200 supplies the three merge offers `true`, `true`, `false`, `default_branch: "release/Next"`,
   `delete_branch_on_merge: false`, and `allow_auto_merge: true`, plus unrelated fields. The adapter returns
   exactly six validated values. The span ends with the read name and repository path, not the branch or booleans.
3. Comparing `{ deleteSourceBranch: true, autoMerge: false }` gives those two names in declaration order and
   changes nothing on the host. On another call, if the same 200 omits only `allow_auto_merge`, that call fails
   `HostUnreadable` with no settings or drift result; no alternate login or request is attempted.

## Generators

Use the existing `SEED`, 100 draws and independent expected objects in the HS tests. Use the recorded fake layered
on `@kalfa/github/test` as in `ReviewChecks.test-support.ts`; fixture GET route and raw response are independent
of the product Schema. Explicitly reach each class, not by chance.

- (a) Complete settings: independent booleans, all off, all on and valid mixed-case, slash and non-ASCII branches.
  Extra response keys and a synthetic marker in an unrelated field. Include overlapping repository basenames with
  different owners and values, path case in the actual request, and replacement between reads.
- (b) Existing value and patch cases: each key absent, equal and different, both boolean directions, all six
  changed, shuffled keys, branch case, extra and inherited known keys, own `undefined` and wrong types. Do not
  replace these tests with the wire tests.
- (c) On 200, omit each field singly, substitute each with `null` and a wrong type with all other fields valid,
  reject a present but invalid branch (`""`, `"HEAD"`, `"x..y"`), and include default-branch-only and malformed JSON
  bodies. A valid `false` must not fall into a missing-field case. Use a distinct synthetic marker in an invalid
  value, raw malformed body, and provider error text, none token-shaped.
- (d) Held and absent target; inject unavailable, refused and unreadable outcomes, then clear each injection.
  GitHub uses fake 503, 403 and malformed 200, with 404 for absence. Separately cover 401, 404/410, rate limit with
  no wait, transport failure and unexpected successful status. These reach the route with the normal login.
- (e) Memory only: exact and differently cased twins, git and change request in the absence of settings, separate
  Layers from one seed, legacy read during settings failure; exercise the direct `/memory` read as well.
- (f) Existing synthetic grant fixtures, never an actual credential or grant request: no `read`, wrong path,
  wrong case, expired (including the expiry instant), and an in-time matching `read` with no write action. Invalid
  cases all have the other guard conditions satisfied. For the last, test both a complete fixture and an omitted
  field. Record the request/auth mode without rendering a secret, with no fallback request. This is not a claim
  that a real `read` grant returns the complete fixture.

## Laws

| Law                                                                                                                                                                                                                                                             | Kind and classes                                                                                                      | Plant that turns it red                                                                                                                                      | Where                                                                                              |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------- |
| HS1, HS2. Exactly six required model keys; patch decode, encode and difference consider only known own keys. Differences are exact, ordered and pure.                                                                                                           | Existing properties, (a), (b).                                                                                        | Make a field optional, preserve extras, admit own `undefined`, use `in` or truthiness instead of `Object.hasOwn`, or change the declared order.              | `HostSettings.test.ts`                                                                             |
| HS3. Public read returns exactly the repository's current settings. Missing fails `missing`; a replacement leaves the old answer and neighbors unchanged.                                                                                                       | Shared property, (a), (d); case-twin isolation stays memory-specific (e).                                             | Use the last path component or wrong owner, invent defaults, cache a previous answer, or bypass the public dispatch in a driver.                             | `HostSettingsTest.ts`, `MemoryHostSettings.test.ts`, `github/CodeHostGitHub.host-settings.test.ts` |
| HS4. Failure wins over a held or absent answer; clear it and the prior answer or absence returns. Memory returns the original injected error.                                                                                                                   | Shared and memory properties, (d), (e).                                                                               | Swallow a 403 or decode failure, consult held settings before failure, or rebuild memory's error.                                                            | Same as HS3                                                                                        |
| HS5. Public settings reads complete one `codehost.get` span with only read name and path, no event or result/error payload. The GitHub child, when sent, has only existing transport metadata and a payload-free exit. Direct memory privacy remains unchanged. | Shared and memory properties, (a), (c), (d), (e), and granted refusal in (f); inspect every native span's ended exit. | Resume the real result inside either span, disable the child, annotate a branch, emit an event, or use the traced direct memory reader in the slot.          | Same as HS3                                                                                        |
| HS6. Memory reads never infer settings from git/changes, mutate older values, share state across builds or affect legacy reads.                                                                                                                                 | Existing memory property, (e).                                                                                        | Derive a branch from git, share the cell, or reuse a legacy failure name.                                                                                    | `MemoryHostSettings.test.ts`                                                                       |
| HS7. Sealed public constructor and fifth required slot give exactly `HostSettings` through `get`; branded arguments and exact value/patch fields remain, and no writer appears.                                                                                 | Compile-time contracts, finite signatures, not generated.                                                             | Widen to a string or bag, make the slot optional, omit it from an adapter, expose a writer or need memory/GitHub at the call site.                           | `HostSettings.types.test.ts`, `Read.types.test.ts`, `CodeHost.types.test.ts`                       |
| HS8. Both drivers complete every shared law; production root exposes no synthetic controls or vendor route.                                                                                                                                                     | Scenarios, finite law and export lists, not generated.                                                                | Drop a driver, a completion, or move a test or vendor control into the root.                                                                                 | Both driver files, `Package.test.ts`                                                               |
| HS9. Core imports no GitHub, Node, Telemetry or memory controls, with no type assertions to fit the read.                                                                                                                                                       | Existing lint and boundary rules; diff review.                                                                        | Add a restricted import or type assertion. Never change lint config.                                                                                         | Existing checks                                                                                    |
| HS10. One logical GET on the exact encoded route only, no payload, pagination or fallback; 200 succeeds only with six correctly typed fields.                                                                                                                   | GitHub property, (a), (c), (d).                                                                                       | Make a boolean optional or default it, infer `denied` from omission, swap mappings, take an invalid branch, or ask for another endpoint or page.             | `github/CodeHostGitHub.host-settings.test.ts`                                                      |
| HS11. Local guard and remote failures remain distinct; read errors preserve the existing tag/reason and keep hidden diagnostics outside traces.                                                                                                                 | GitHub property, (c), (d), (f).                                                                                       | Send before the guard, use `push` or administration, fall back to the normal login on refusal, or turn 403 into `HostUnreadable` or a cut 200 into `denied`. | Same as HS10                                                                                       |
| GitHub C9. `call` retains its span name, existing metadata and native success/failure status, but no value or error in the exit. Caller results and interruption still work.                                                                                    | Existing C9 properties plus one controlled interruption while synthetic send is blocked; finite lifecycle class.      | End the span with the actual result, return a synthetic exit to the caller, ignore interruption, or discard the `github.call` span.                          | `kalfa/github/src/GitHub.test.ts`                                                                  |

No host-only law. Use synthetic HTTP only, through the real adapter and client decoding, with no live request.
At build time run focused test files, `pnpm format`, `pnpm lint`, and
`nice -n 15 pnpm exec turbo run test typecheck --filter=@kalfa/codehost --filter=@kalfa/github`. Check the plants in disposable edits,
including the two trace boundaries separately. Do not run `.integration.test.ts` or grant/settings operations
against a host.

## Files

| File                                                                                                                                     | Planned work                                                                                            | Product lines expected |
| ---------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- | ---------------------: |
| `kalfa/codehost/src/{Read,CodeHost}.ts`                                                                                                  | Required typed slot; payload-free settings path inside `get`.                                           |                  25–45 |
| `kalfa/codehost/src/MemoryHost.ts`                                                                                                       | Reuse one untraced settings lookup from both entry paths. Keep direct trace and controls.               |                  10–20 |
| `kalfa/codehost/src/github/{Routes,CodeHostGitHub}.ts`                                                                                   | Exact GET response Schema, translation and guarded slot.                                                |                  25–40 |
| `kalfa/codehost/src/{HostSettingsTest,MemoryHostSettings.test,github/CodeHostGitHub.host-settings.test}.ts`                              | Both public drivers, keep direct memory privacy, wire/guard/trace laws and completion.                  |                      0 |
| `kalfa/codehost/src/{CodeHost.test-support,CodeHost.types.test,Read.types.test,HostSettings.types.test,ContextMap.test,Package.test}.ts` | Supply the required slot in hand-built fixtures, update type pins, keep export/legacy laws.             |                      0 |
| `kalfa/github/src/GitHub.ts`, `kalfa/github/src/GitHub.test.ts`                                                                          | Private `call` span hardening and C9 native exit law. No client API change.                             |                  15–25 |
| `kalfa/codehost/{README,GLOSSARY}.md`                                                                                                    | Replace synthetic-only read wording, document the complete-value/failure boundary; no new domain words. |                      0 |

## Size

1. One whole read completion slice: about 75–130 product lines in six files, existing shared and memory tests,
   one adapter suite, the vendor C9 extension and supporting fixture updates, two docs. Allow 4–7 agent hours
   including plants and review (85% sure; the main cost is proving both tracer exits and the existing guard via
   the adapter fake). Do not land a public read with an adapter stub or split off the proof.

## Open questions

None needed for the bounded read. No new authority or different public contract is needed to return complete
answers and type unreadable ones. This does not approve any live verification, change to grant policy, or PATCH.

## Findings

- The existing tracker sequence has #1974 blocked by #1966, and #1966 blocked by #1962. The GET proof is scoped
  here without marking #1974 done or changing that queue. The writer remains separate.
- Drafts touching shared memory and test/doc seams were not dependencies. The original public read, GitHub adapter
  and route seams matched main at `7af03089e`; the amendment above records the reconciliation after the base moved.
- Published material and synthetic tests cannot establish field visibility for an actual login or repository, or
  the cause of any omission in a 200. The six-field contract also cannot attest to GitHub's canonical path after
  alias or redirect resolution. No live repository settings were read.
