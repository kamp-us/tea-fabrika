# Ledger read diagnostics (#2418)

[Issue and comments](https://github.com/kamp-us/tea-fabrika/issues/2418) · `@kalfa/ledger` · base `ca31fc32a952a5328062fdc61f0422a898a6c41f`

For a plain read's invalid `after` or malformed `types`, name the bad part and what it needs. Do not inspect, convert, or include the rejected value when building either message. Keep the current guards, order, and outcomes.

```ts
// Sketch: existing signatures, existing checks, fixed failure text for these two cases.
declare function badAfter(after: Revision): Option.Option<string>;
declare function readTypesChecked(
  options: ReadOptions | undefined,
): Result.Result<ReadOptions["types"], string>;
// Collect read("sample", 0, { types: [Symbol("sample-type")] }) past the types:
// dies with Error("types must be a list of names")
```

## Known way

[Elm Json.Decode](https://github.com/elm/json/blob/1.1.3/src/Json/Decode.elm#L487-L580) tracks the field or index separately from the value. Use that distinction, not its rendering of the JSON. [Erlang/OTP](https://github.com/erlang/otp/blob/OTP-28.0/lib/stdlib/src/erl_stdlib_errors.erl#L986-L994) assigns error text to the argument position. [Node's `ERR_INVALID_ARG_TYPE`](https://github.com/nodejs/node/blob/v26.0.0/lib/internal/errors.js#L1395-L1465) names the argument and expected type; skip its `Received` text here.

The lockfile pins patched Effect 4.1.3, `@effect/vitest` 4.1.3 and Vitest 5.1.2. The installed Effect guide and `src/{Schema,Result,Effect,Cause}.ts` support the existing `Schema.is`, `Result.try`, `Effect.die`, and exit assertions. The nearest repo helper is already in use: `Checks.shown` wraps `Inspectable.toStringUnknown`, which formats the value and explicitly falls back to `String(u)` (`effect/src/Inspectable.ts`). Catching the failure does not remove the attempt or the output. An npm formatter such as [`safe-stable-stringify`](https://www.npmjs.com/package/safe-stable-stringify) still solves serialization, not this problem. Use literals, no new helper, schema, import, dependency, or setting.

## Scope and call

- On this base, `take` and `takeRaw` are test helpers that collect `read` ([test support](../../kalfa/ledger/src/Ledger.test-support.ts#L751-L788)). There is no separate `take` guard in `MemoryLedger.ts`. [A4](../../kalfa/ledger/src/laws/suite.ts#L237-L309) already tests the names of `after` (t), an unreadable `options` and malformed `types` (v), typed `EmptyTypes`, and an empty result for a refused stream (u). Name-only assertions do not catch successful formatting that echoes input. The lead saw labels survive and literal synthetic strings appear at this base. The issue's README line has moved: [plain read](../../kalfa/ledger/README.md#L39-L45), [step read](../../kalfa/ledger/README.md#L121-L131), and [wait](../../kalfa/ledger/README.md#L80-L81) hold the contract. No README edit needed.
- [Shared checks](../../kalfa/ledger/src/internal/checks.ts#L94-L144): drop the `: got …` suffix from `badAfter` and the malformed `types` failure in `readTypesChecked`, leaving the current part and requirement text. Keep `Schema.is(Revision)`, the guarded `Schema.Array(Schema.String)` check, the single options property read under `Result.try`, and the `undefined` and empty-list branches. Do not tighten acceptance to plain options records or to append's entry-name rules.
- [Provider](../../kalfa/ledger/src/internal/provider.ts#L750-L808) serves Memory, SQLite, and the Ledger object; the [Cloudflare stub](../../kalfa/ledger/src/cloudflare/Stub.ts#L166-L224) shares the plain read guards before its object call. Keep that boundary ([0048](../decisions/0048-each-adapter-is-an-entry-point.md)). Leave `readTypes(options)` and its unreadable-options message unchanged. The [step and admission handle](../../kalfa/ledger/src/internal/provider.ts#L428-L451) has its own `types` check and message, including the empty-list throw; leave them unchanged ([0011](../decisions/0011-ledger-step-is-plain-function.md), [0078](../decisions/0078-admissions-join-as-a-list-and-run-on-every-entry.md)).
- **Call (high confidence):** keep the diagnostic-only effect of shared `badAfter` on invalid `wait` in the provider and stub, and on invalid `after` in a step read. Do not split the helper, change those methods, or add separate tests for them. Paging, tracing, wire decoding, `badPrefix`, and `shown` stay as they are. No owner call.

Trace: collecting a read of `sample` with `after = 0` and `types = [Symbol("sample-type")]` passes the revision check. Reading `options.types` succeeds; the existing string-array check fails. The plain read dies with a new `Error` naming `types`, without typed failure, storage read, object call, or formatting the value. `[]` would pass the array check and yield the same typed `EmptyTypes` as before; inside the step it still throws an `Error` naming `types`.

## Laws

Use a supplemental `MemoryLedger.read.test.ts` on the exact base before the product edit, then after. Select only that file for focused evidence; existing A4 includes throwing fixtures. Use `it.effect`, `takeRaw`, and a fresh, empty `MemoryLedger.layer`. Read the actual `Error.message` from the die cause and verify no typed failure. Use case names or indexes in assertions, not rendered values. Review the two message expressions for absence of formatting or inspection: passive samples can prove no echo for those samples, not that a formatter was never attempted.

| Law                                                                                                                                          | Kind / input   | Plant that turns it red                                                                                                                    |
| -------------------------------------------------------------------------------------------------------------------------------------------- | -------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| A4 supplement: invalid `after` or malformed `types` dies with a fixed message naming the part, without input or a rendering fallback.        | Test, (t), (v) | Restore `shown` or append the rejected string: red on (t) or (v). Clamp `after` or allow a non-string item: red on the corresponding case. |
| A4 companion: `after` wins when both arguments are wrong; with a valid `after`, `[]` still fails as typed `EmptyTypes` with its own message. | Test, (p), (e) | Check `types` before `after`: red on (p). Treat `[]` as omitted or make it a defect: red on (e).                                           |

A2/A3 already hold valid reads. Keep existing A4 and the related step, wait and stub laws. Do not add callback inputs, traps, or an integration test. No live ledger or data.

## Generators

Use fixed representatives: literals hit each branch and give a known no-echo marker without generated history. All cases use a valid synthetic stream name.

- (t) Invalid `after`: a marker string, a null-prototype record, and a described Symbol; omit options.
- (v) Valid `after = 0`; malformed `types`: a marker string, a null-prototype record, a Symbol, and a list with a Symbol item. Earlier checks pass.
- (p) Invalid `after` with malformed `types`.
- (e) Valid `after = 0`, `types: []`.

Keep `Ledger.test-support.ts` and shared A4 unchanged, including the existing null-prototype `after` and nested null-prototype `types` cases. `MemoryLedger.read.test.ts` covers all passive cases above directly, without extending or iterating the shared tables ([0098](../decisions/0098-each-package-owns-its-own-parts.md)).

## Files

| Path under `kalfa/ledger/src/` | Product lines expected | Work                                                               |
| ------------------------------ | ---------------------: | ------------------------------------------------------------------ |
| `internal/checks.ts`           |                    2–4 | Fixed `after` and malformed `types` messages.                      |
| `MemoryLedger.read.test.ts`    |                      0 | Passive A4 supplement and companion scenario, about 50 test lines. |

No new Ledger glossary words. No changed public type or error class.

## Size

1. One slice, two files, about 55 changed lines and half an agent hour. Select the passive law before and after the two message edits. The lead owns execution of checks and acceptance. Planning budget estimate: about 10k input / 3k output tokens, target under $1; no rate or runtime cost surfaced.

## Findings

The provider's initial read span annotates `after` before `badAfter` ([provider](../../kalfa/ledger/src/internal/provider.ts#L750-L762)). This plan does not assess or change telemetry output. The focused law proves the exception text and result on synthetic input, not what a tracer does or how a live adapter behaves.
