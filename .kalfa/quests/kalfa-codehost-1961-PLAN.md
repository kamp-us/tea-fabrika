# Code hosting: read and compare synthetic ref rules (#1961)

Build the ref-rule values, a read on `/memory`, and the shared laws on the locally available main base `8fa82554b`. Leave [#1961](https://github.com/kamp-us/tea-fabrika/issues/1961) open: its public `CodeHost.get(Read.refRules(repo))` and live adapter are not part of this cut. If built, keep the result draft and unqueued. Do not stack or edit another draft.

```ts
// Sketch: test-only read, then existing value operations.
const rules = yield* MemoryHost.refRules(repo, settings.most);
for (const rule of rules.rules) {
  checks.tally(rule.requiredChecks);
  rule.differences(expected);
}
```

## Known way and boundary

[Elm](https://guide.elm-lang.org/) keeps facts in data and uses pure functions to describe changes. [Erlang/OTP](https://www.erlang.org/doc/system/design_principles.html) separates protocol from the process that holds state. Here a Schema value answers the comparison and an existing Effect Layer holds test state. There is no tea model, process, event bus, or subscription to add. [Git](https://git-scm.com/docs/git-check-ref-format) distinguishes literal ref names from refspec patterns. GitHub's [rulesets docs](https://github.com/github/docs/blob/main/content/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/about-rulesets.md) give named scopes for branches and tags, and distinguish rulesets from [older branch protection](https://github.com/github/docs/blob/main/content/repositories/configuring-branches-and-merges-in-your-repository/managing-protected-branches/about-protected-branches.md). The synthetic read carries the match text; it does not interpret GitHub or Git pattern syntax, combine overlapping rules, or decide if a push is allowed.

[ADR 0060](../decisions/0060-delivery-lands-with-git.md) leaves landing to Delivery's git push. The [settled protocol](https://github.com/kamp-us/tea-fabrika/issues/1755#issuecomment-7067348440) requires unknown limits to be shown and unchanged and old rules to be read only. [Delivery's input](https://github.com/kamp-us/tea-fabrika/issues/1755#issuecomment-7069940582) says to pass the rule's check names to `CheckSet.tally`. It does not ask Code hosting to choose which ref rule applies or decide whether to land. [ADRs 0047–0050](../decisions/0048-each-adapter-is-an-entry-point.md) keep values provider-neutral, adapters at their own entry points, and vendor translation at the edge.

**Call (99%): keep the shared read sealed.** In `kalfa/codehost/src/Read.ts`, only the private constructor creates `Read<A>` and the five existing operations, including `hostSettings`, make up `Read.Name` and required `Reads`. `CodeHost.make` dispatches every `Read<A>` through that table. Normal and grant-backed GitHub layers build it via `reads`, `guardedReads` and `hosting` in `src/github/CodeHostGitHub.ts`. A sixth slot would advertise a read both must fulfill. An optional slot, fake `denied`/empty answer, or separate public service either lies about the host or changes the agreed caller contract. Leave `Read.ts`, `CodeHost.ts`, their typed fixtures, `/github`, `Write`, settings, grants, and existing readers and writers untouched. As in [#3142](https://github.com/kamp-us/tea-fabrika/pull/3142), export only the value module from the root, nothing that can read or change host state. The only new reader and seed control are test-only `/memory` exports. No real repository, branch protection, settings, grants, or repository operations, even for sampling. No calls to ref-rule endpoints, no host writes, no GitHub fake ref-rule implementation, and no Delivery or Reconciliation integration. [#1965](https://github.com/kamp-us/tea-fabrika/issues/1965) owns writes and [#1973](https://github.com/kamp-us/tea-fabrika/issues/1973) owns the GitHub adapter; the tracker has #1973 waiting on #1965, which waits on #1961. [Reconciliation #2194](https://github.com/kamp-us/tea-fabrika/issues/2194) and [Delivery #2251](https://github.com/kamp-us/tea-fabrika/issues/2251) need the public contract and remain blocked. Change no dependency edge.

**Tools checked.** The `kalfa/codehost` lockfile importer uses patched Effect 4.1.3, `@effect/vitest` 4.1.3, Vitest 5.1.2 and TypeScript 7.0.2. The installed Effect guide and source define `Schema.Class`, `Schema.Struct`, `Schema.Literals`, `Schema.NonEmptyString`, `Schema.Int`, `Schema.isGreaterThanOrEqualTo`, `Schema.Array` and `Schema.Json`. Use `Equal.equals` on immutable sets of exact strings or account ids. Review found that `Equal.equals` reports different opaque JSON when plain objects from two realms encode identically, and throws on 10,000 nested arrays that `Schema.Json` decodes successfully. Compare opaque JSON by its own keys and array positions without recursion. Review also found that separately decoded shared subtrees could cause repeated comparisons. Compare each pair of objects once, without treating sharing as data. Reuse package patterns in `Check.ts`, `HostAccount.ts`, `Settings.ts`, `ReviewCheckTest.ts` and `CodeHost.test-support.ts`: no import of vendor or telemetry code, no new dependencies or tool.

## Shape (sketch)

```ts
// RefRule.ts, the only new root model module. Methods shown as signatures.
const RefRuleName = Schema.NonEmptyString.pipe(Schema.brand("@kalfa/codehost/RefRuleName"));
const Matches = Schema.Struct({
  include: Schema.Array(Schema.NonEmptyString),
  exclude: Schema.Array(Schema.NonEmptyString),
});
const fields = {
  _tag: Schema.Literals(["Current", "Older"]),
  name: RefRuleName,
  matches: Matches,
  mayPush: Schema.Array(HostAccount.HostAccount),
  forcePush: Schema.Boolean,
  requiredChecks: Schema.Array(Check.CheckName),
  approvals: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  unrecognizedLimits: Schema.Array(Schema.Json),
};

class RefRule extends Schema.Class<RefRule, { readonly brand: unique symbol }>("@kalfa/codehost/RefRule")(fields) {
  get readOnly(): boolean; // true exactly when _tag is Older; no independent input flag
  differences(other: RefRule): ReadonlyArray<Field>;
}
class RefRuleList extends Schema.Class<RefRuleList, { readonly brand: unique symbol }>("@kalfa/codehost/RefRuleList")({
  rules: Schema.Array(RefRule),
}) {}
```

- **Model call (95%).** Keep the exact, nonempty host rule name and match text. The protocol names ref rules and #1965 later addresses one by name; this read neither mints a separate identifier nor defines write lookup. `matches.include` and `matches.exclude` keep positive and negative selectors apart; e.g. exact `refs/heads/main`, pattern `refs/heads/release/*`, or a tag selector. This is display data, not a matcher or a validated ref name. Keep the list in seed order, including independent rows with the same name. An empty selector or account list is an observation, not a local policy inference. `mayPush` holds host accounts, including a singleton, not logins, grants, or a separate bypass. Keep each account's displayed name on a read and compare accounts by numeric id, as `HostAccount.ts` already does. `false` and `0` are real data. Do not infer eligibility, grant authority, or writable permissions from `Current` or from `readOnly: false`.
- **Comparison call (93%).** Report each unequal field once in this order: `name`, `matches`, `mayPush`, `forcePush`, `requiredChecks`, `approvals`, `unrecognizedLimits`, `readOnly`. Compare includes and excludes separately by exact membership; compare `mayPush` by id membership and `requiredChecks` by exact name membership. Reordering or repeating a member is not a changed requirement; the read still keeps observed order and repeats. The latter matters because `CheckSet.tally` preserves the ask's order and repeats in each bucket. Compare the two unknown-limit arrays structurally, in order, with object key order immaterial. The package does not know which of those array positions matter, so it must not sort, deduplicate, or treat a changed payload as equivalent. Compare `readOnly` as the public fact derived from `_tag`, not a second diff key. Comparison is pure and symmetric, not a patch, and does not decide what Reconciliation could apply.
- **Unknown data call (98%).** `unrecognizedLimits` exposes the complete opaque JSON value of each synthetic limit. The list and its encoded form, not telemetry, are what show the payload. Preserve nested keys, values, arrays, null and repeats. No string summary, vendor-name whitelist, removal, or conversion to understood constraints. Use the model's Schema for the display example and round trip; never claim byte-for-byte preservation of a future vendor response or support for non-JSON data. Use immutable inputs and store the list as a value; no mutation of inputs, values already returned, or previous host maps.

```ts
// /memory and /test signatures only, not a public Read constructor.
const setRefRules: (host: Host, repo: RepositoryPath, rules: RefRuleList) => Host;
const refRules: (repo: RepositoryPath, most: Settings.Most) => Effect.Effect<RefRuleList, ReadError, MemoryHost>;

interface RefRuleSubject<R> {
  readonly host: (settings: Settings.Values) => Layer.Layer<R>;
  readonly read: (repo: RepositoryPath, most: Settings.Most) => Effect.Effect<RefRuleList, ReadError, R>;
  readonly set: (repo: RepositoryPath, rules: RefRuleList) => Effect.Effect<void, never, R>;
  readonly fail: (error: Option.Option<ReadError>) => Effect.Effect<void, never, R>;
}
```

- **Memory read (98%).** Add an empty `HashMap<RepositoryPath, RefRuleList>` to `Host` and a pure whole-list replacement control. The law driver publishes it via existing `update` and `Result.succeed`. Give `fail`/`answer` and `Host.failing` a memory-local name union (`Read.Name | "refRules"`). The read observes `get` once, returns any injected failure unchanged, then uses the exact repository key. An unseeded key or explicitly empty list gives an empty list when no failure is injected. Memory has no independent repository catalogue for ref rules: do not derive the answer from its git store, held requests, or installations. The protocol caps every list and #2194 explicitly treats `TooMany` as a read failure. Count rule rows on that repository, including older rows and same-name rows, before returning the list. At `most` give it whole; above it fail `TooMany({ most })`, never truncate. Pass existing validated `settings.most` to the synthetic read rather than reopen `Controls`, `layer`, the cell, the base reads, or watch; the law driver passes the same settings to the Layer and synthetic read. No new setting: the reported facts, exact comparison and marker are data or protocol; `codehost.list.most` is already a setting.
- **Trace (98%).** One `codehost.refRules` span on this synthetic operation, including empty, overflow, and failure. Record only `kalfa.codehost.repository` with the exact path: the [OTel VCS registry](https://opentelemetry.io/docs/specs/semconv/registry/attributes/vcs/) offers repository name alone or a full URL, neither of which is this path. No payload, account or check names, error cause, or exception event. Use Effect's scoped `withSpanScoped` variant and close its local scope with `Exit.void`, without changing the existing settings tracer, preserving the caller's original success or typed failure. The [review finding](https://github.com/kamp-us/tea-fabrika/pull/3142#issuecomment-7321328626) shows why ordinary `Effect.fn` alone is not safe: Effect ends that span with the real `Exit` and an exporter can include failures as events. Verify the actual ended span's exit, not just attributes. Keep the span at the memory read only. A future public read uses the one `codehost.get` span, not stacked spans. [0063](../decisions/0063-every-kalfa-package-traces-every-step-and-spans-live-on-their-own-ledger-log.md) and [0079](../decisions/0079-spans-made-outside-the-app-reach-the-span-log-two-ways.md) leave routing to the program; these laws use the in-process tracer only.

## One value traced

1. Seed `example/Project` with `main-required`, a `Current` rule that includes `refs/heads/main`, excludes nothing, names one account by id `17`, says `forcePush: false`, asks for `CI`, `ci`, `lint`, `scan`, `build`, and requires two approvals. It carries the unknown JSON value `{"limit":"example-extra","detail":{"entries":[null,false,{"key":"keep-me"}]}}`. Seed an `Older` row as well, with its own selectors and values. Seed `example/project` with a different rule.
2. The read uses `example/Project` exactly. Both rows come back whole, and the older row has `readOnly: true`. Inspecting `rule.unrecognizedLimits` or encoding the value shows the full `detail.entries`, not just the label. No such text goes in the span.
3. A `CheckSet` with `CI` passed, `ci` failed, `lint` pending, `scan` none, no `build`, and an unrelated passing row gives `passed: ["CI"]`, `failed: ["ci"]`, `pending: ["lint"]`, `none: ["scan"]`, `missing: ["build"]` when given `rule.requiredChecks` directly. The unrelated row is not asked for.
4. Compare another rule that changes only `forcePush` to `true` and the nested `"keep-me"` to `"changed"`. Get `["forcePush", "unrecognizedLimits"]`. Both values and the next read are unchanged. Replacing the seed via the memory control changes only the next read for that repository.

## Generators

Use `it.effect.prop`, existing `SEED`, 100 runs, and `path`, `withMost`, `traced` and `shown` from `CodeHost.test-support.ts`. Construct each class per draw with valid data around the changed part. Assert expected keys, payload, ids and answers independently, not by rerunning the product comparator or `tally` for an oracle.

- **(a)** Complete raw rows for both tags, each with exact mixed-case name, include and exclude selectors (branch, tag, and opaque pattern), no/one/multiple accounts, both force push values, no/multiple check names, and zero/positive approvals. Give an older row nonempty known and unknown fields, so throwing it away or making it all defaults fails. Add a conflicting incoming `readOnly` to each raw row to prove it cannot override the derived fact.
- **(b)** From a valid row, omit each required field singly or substitute a wrong type. Also try an unknown `_tag`, empty name, empty match text, wrong include/exclude value with its sibling valid, and malformed account id (0) with valid name. Reach the approval checks with negative and fractional numbers and the JSON check with a non-JSON leaf inside an otherwise valid payload. Test an invalid second row after a valid first row. Also exercise a non-string required-check element. Accept exact branded check strings, including leading/trailing space, rather than impose a tighter check-name schema.
- **(c)** Fresh equal copies, no difference; one changed field at a time, both directions; all fields changed; change each side of `matches` independently, including moving a selector from include to exclude. Change only an account login at the same id (equal), then the id at the same login (different). Reorder and repeat known members (equal), change case or spacing in a selector, name or required check (different). Change only tag with every other field held equal (`readOnly` alone differs).
- **(d)** Unknown data with multiple entries including repeated ones, null, false, zero, escaped text, a nested object with a novel key, nested arrays and empty object/array. Reorder keys in a fresh object (equal); change one deep leaf, remove one occurrence, or reorder differing array entries (different). Give the fixture's display marker only to the unknown payload.
- **(e)** Exact path `example/Project`, different-case twin `example/project` with other rows, different owner with the same last component, and an unseeded path with held ordinary memory data. Explicitly set empty and unseeded paths; replace one populated list, then clear it with an empty list. Include same-name rows of both kinds. Verify old answer, neighboring paths and a second Layer made from the same initial value.
- **(f)** Small nondefault `most` values, including `1`, with valid rows numbering exactly `most` and `most + 1`. One overflow case crosses the boundary only because an older or same-name row is counted. A one-row answer with many unknown limits does not overflow, and a large neighboring repository does not count. Inject each of `HostUnavailable`, `HostRefused`, `HostUnreadable` over both an empty key and a valid overflowing list, then clear and verify recovery; use a synthetic hidden-cause marker. In the memory driver, an existing read answers while only ref rules fail.
- **(g)** Exact-name tally: a case-only pair with different states, one pending, one `None`, one missing while its trimmed or case-folded near-match exists, one asked name twice, and an extra unasked passing check. Use the returned rule name array directly with a fixed expected array per bucket, preserving asked order and repeats, and assert the name array before calling `tally`.

## Laws

| Law | Holds by | Plant that turns it red | File |
| --- | --- | --- | --- |
| RR1. Decode both rule kinds and a list with every field. Keep the exact known fields and derive `readOnly` only from kind. Reject each malformed field and malformed row. | Value test, (a), (b) | Default an omitted field; accept an empty selector or an unknown tag; use strings for accounts; allow fractional or negative approvals; take the supplied `readOnly`; silently drop an invalid row. | `RefRule.test.ts` |
| RR2. Unknown values survive model encoding, decoding, and the read, and the caller sees the complete payload in the returned and encoded rule. | Value and shared read tests, (d), (e) | Drop the extra limit or nested key, return only a kind string, serialize null as empty, deduplicate an entry, accept a non-JSON leaf, or hide the payload in read output. | `RefRule.test.ts`, `RefRuleTest.ts` |
| RR3. `differences` reports exactly the ordered unequal field names, once each, without altering either value. | Value test, (a), (c), (d) | Skip any one field; merge include and exclude; compare account login or ref/check names case-insensitively; report fresh or reordered known members as drift; compare opaque payload by reference, JSON key order, or only its label; omit the kind-derived difference. | `RefRule.test.ts` |
| RR4. Repository read returns all rows and fields, including same-name rows and the older row as read only; ref rules change only when reseeded. An empty list is success. | Shared read test, (a), (d), (e), plus two-Layer and unrelated state checks in the memory driver | Key by basename or folded case; cache an answer; invent defaults for an unset key; coalesce names; filter older rows, mark them current, or share one updated map across layers. | `RefRuleTest.ts`, `MemoryRefRule.test.ts` |
| RR5. Limit applies to the asked list of rows. A typed read failure wins over held/empty/overflow answers. Clearing it restores the normal answer or overflow. | Shared read test, (e), (f); memory also checks failure identity and the existing read | Use `>=`, cap instead of fail, ignore older rows or count their nested limits, count another repository, hide an injected error as empty or `TooMany`, or remap a refusal. | `RefRuleTest.ts`, `MemoryRefRule.test.ts` |
| RR6. `CheckSet.tally` accepts the exact names from the read as-is, and partitions them into the five expected buckets. | Shared read test, (g); compile-time call proves `ReadonlyArray<CheckName>` without a cast | Trim, fold, reorder, or deduplicate the rule's names or widen them to `string[]`; treat an unrelated check as required or confuse `None` with missing. | `RefRuleTest.ts`, `RefRule.types.test.ts` |
| RR7. Each memory read ends one `codehost.refRules` span with only its exact path and empty successful span exit; the read effect keeps the real outcome. | Memory trace test, (d), (e), (f), using `traced(Effect.result(read))`; inspect status exit and events as well as marker text | Wrap with ordinary `Effect.fn`, trace only success, add a second span, drop the path, or put unknown payload/account/check/error text in an attribute, event or ended span exit. | `MemoryRefRule.test.ts` |
| RR8. The memory reader needs `MemoryHost`; sealed read names, adapter slots and public service do not expand. Root exports the value module only, and `/test` registers every shared law. | Type checks and fixed export/completion scenarios, no generated inputs for exact keys; existing import lint and diff review | Add a ref-rule slot, a writer, a public read tag, export a memory control at root, satisfy the operation with only `CodeHost`, omit the suite registration or any completion, or import `/memory` in production. | `RefRule.types.test.ts`, `MemoryRefRule.test.ts`, existing `Package.test.ts` and lint |

Expose `REF_RULE_LAWS`, `RefRuleSubject` and a `refRules` suite from `/test` via local `RefRuleTest.ts` and the existing `lawsRun` completion pattern. Only shared read cases go in that suite; do not pin its subject to `MemoryHost` or import `/github`. Model and trace tests stay at their named sources. No host-only law: the whole cut has a stand-in, and no real host test is authorized. At build time, write laws first, show the named plants turn them red in disposable edits to this slice, then undo the plants and run focused Vitest paths, `pnpm format`, `pnpm lint` and `nice -n 15 pnpm exec turbo run test typecheck --filter=@kalfa/codehost`. Run only synthetic existing regressions. A later adapter must demonstrate the shared read laws on its own fake, not count the memory run as its evidence.

## Files

The ref rule slice touches these package paths.

| File (under `kalfa/codehost/`) | Work | Product lines expected |
| --- | --- | ---: |
| `src/RefRule.ts`, `src/index.ts` | Schema values, comparison, root value namespace only. | About 100 |
| `src/MemoryHost.ts`, `src/internal/memoryRefRules.ts` | Exact path map, pure seed control, memory-local failure name, bounded and traced read. Keep the new read and shared memory failure bookkeeping private so the entry point stays within its line limit. Preserves `get`, `update`, `layer`, `Controls`, and the five existing readers. | 60–70 |
| `src/internal/memoryRead.ts` | Settings failure lookup needs only `get("hostSettings")`, not a map limited to shared read names. | 0–2 |
| `src/RefRuleTest.ts`, `src/CodeHostTest.ts` | Adapter-neutral driver contract and laws, registration. | 0 |
| `src/RefRule.test.ts`, `src/RefRule.types.test.ts`, `src/MemoryRefRule.test.ts`, `src/Package.test.ts` | Model, boundary, memory suite, trace, and exact entry-point pins. | 0 |
| `README.md`, `GLOSSARY.md` | Explain the memory boundary and refine the Code hosting words. | 0 |

## Size

1. One whole memory-only slice: thirteen package files, about 180 added product lines plus 685 lines of tests and docs, 3–5 agent hours including red plants and review (85%). Value, read and laws land together as evidence; no public cut follows from this plan. Planning estimate: a few dollars for this single bounded pass.

## Words

Keep **Ref rule**, **Unrecognized limit**, and **Host account** in `kalfa/codehost/GLOSSARY.md`. Clarify that an unrecognized limit is shown whole with its ref rule, not just named. Add **Ref rule list**: the ref rules read for one repository, including older read-only rules. _Avoid_: branch protection list, rulesets, effective policy. **Read-only ref rule**: a ref rule of the older kind that can be seen but not changed through Code hosting. _Avoid_: disabled rule, denied, bypass. The existing word **Read** should not list ref rules as a shared public read until that cut exists.

## Findings

- [#3142](https://github.com/kamp-us/tea-fabrika/pull/3142) is in the base at `8fa82554b`. Preserve its settings read, memory controls, law registration and exact exports alongside the ref rule additions. Ref rules use a separate private scoped span to keep their outcome out of the trace without changing the settings tracer.
- [#3138](https://github.com/kamp-us/tea-fabrika/pull/3138), `5711c009` on main, replaces the private memory cell and changes `get`, `update`, `layer`, and base read binding. This slice calls `get`/`update` as they are on the base and does not change the cell or watch. Shared suite registration, export assertions and README also overlap; nothing here adds watch, consumes that cell directly or changes its laws.
- [#3140](https://github.com/kamp-us/tea-fabrika/pull/3140), `e6dac38f`, is based on #3138 at `5711c009`. Its upper diff is only its plan and `MemorySnapshotInputs.test.ts`, which uses the inherited memory watch and existing review/check fixtures. There is no upper implementation or upper `/test` export overlap. Compared with main it inherits #3138's overlap; do not stack on it, edit the lower draft, or infer that a ref-rule watch or snapshot exists. The tracker lists [#1950](https://github.com/kamp-us/tea-fabrika/issues/1950), already closed, as #1961's direct blocker, not either draft.
- No missing domain choice blocks the authorized synthetic slice. The evidence cannot establish provider translation, grants or live access, ref-pattern matching and rule precedence, a public or watched read, or preservation on a real write. Those are not implied by a passing memory suite or by the display of opaque JSON. Leave the ticket open and do not update the tracker or queue.
