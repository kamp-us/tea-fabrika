# 2221: Keep deliberate failure detail in memory

Plan for [PR 3139](https://github.com/kamp-us/tea-fabrika/pull/3139) on `local/3139-safe-failure-detail`, based on `1ee5b374e4e8b1c6735f747ee1dd6018e54de6fe`. The [owner's ruling](https://github.com/kamp-us/tea-fabrika/issues/2221#issuecomment-7331312415) permits deliberate failure detail for in-memory traces, not automatic exception capture.

Sketch: a test opts in to one known failure of one named span. The program still traces with Effect alone.

```ts
const active = tracer(memory.store, [
  {
    span: "fixture.claim",
    prototype: LeaseBusy.prototype,
    detail: {
      reason: "lease_busy",
      explanation: "Another worker holds the lease.",
      retryable: true,
    },
  },
]);
```

- Keep the span name, trace ID and parent reference already captured. Add optional structured detail only for an exact test declaration and a single typed failure. Confidence: 95%.
- Retain `error.type` as the compact class, but stop reading instance `Error.name` and don't accept a caller-written value for the capture-owned span key. Confidence: 95%.
- Prove the positive, absence, non-retention and unchanged-exit laws with a memory store and synthetic Effect spans only. No production collection, SDK try, B11 waiver or discovery work, push, release, artifact or Feed work.

## Build note

Under [2563](../decisions/2563-each-package-owns-its-own-parts.md), the shared suite invokes the new failure laws from
[`Failure.test-support.ts`](../../kalfa/telemetry/src/Failure.test-support.ts). S4 stays in `StoreTest.ts`; its reflection
trap now guards prototype inspection. The strict schema checks in S4b reject excess `detail` on success and
interruption. The [runnable synthetic trace](../../kalfa/telemetry/FailureDetail.example.md) records an actual memory
read and checks that the typed failures still reach the caller unchanged.

## Known way and current line

- [Elm's `Result` guide](https://guide.elm-lang.org/error_handling/result.html) makes `Err` carry a known error case the caller can match, rather than making readers parse a string. [Erlang/OTP Logger](https://www.erlang.org/doc/apps/kernel/logger_chapter.html#log-message) lets the producer send a structured report; it does not have to reverse-engineer a formatted line. Keep the chosen case and facts separate from the presentation. No Elm architecture or OTP process is needed here.
- [OpenTelemetry recording errors](https://opentelemetry.io/docs/specs/semconv/general/recording-errors/) retains `error.type` on failed spans; the [attribute registry](https://opentelemetry.io/docs/specs/semconv/registry/attributes/error/#error-type) favors predictable, low-cardinality types. Its [exception registry](https://opentelemetry.io/docs/specs/semconv/registry/attributes/exception/) warns that exception messages can be sensitive. This in-memory shape is not an OTLP status or exception event. Don't call Effect's `Cause.prettyErrors`; the pinned `src/observability/OtlpTracer.ts` uses it to populate messages and stacks, exactly what this ruling excludes.
- Reviewed `origin/main` (`8fa82554b`) and the lower at the stated pin. Main has the [Telemetry glossary](../../kalfa/telemetry/GLOSSARY.md); the runtime seams are new on the lower: [`FinishedSpan.ts`](../../kalfa/telemetry/src/FinishedSpan.ts), [`internal/capture.ts`](../../kalfa/telemetry/src/internal/capture.ts), [`MemoryStore.ts`](../../kalfa/telemetry/src/MemoryStore.ts), and the shared [`StoreTest.ts`](../../kalfa/telemetry/src/StoreTest.ts) instantiated by `MemoryStore.test.ts`. `NativeSpan.end` supplies an `Exit`; the capture converts it into an outcome and an `error.type` attribute, writes once with tracing off, and does not hand the raw exit to the store. The memory store clones writes and reads. The current class lookup starts at the error instance, so `error.name = syntheticMarker` bypasses the protection against copying error text.
- Read installed Effect against `pnpm-lock.yaml` (`effect` patched 4.1.3, `@effect/vitest` 4.1.3, Vitest 5.1.2). `effect/src/Tracer.ts` has `NativeSpan.end(endTime, exit)`, the span's name, and a parent which can be an `ExternalSpan` with IDs but no name. `effect/src/Cause.ts` and `src/internal/effect.ts` expose `reasons`, `Cause.isFailReason`, `Cause.hasInterruptsOnly` and `Cause.squash` (first Fail, else first Die, else an Error). `src/Schema.ts` implements `Schema.TaggedError` through `Schema.Error`: `makeClass` installs the declared name on the generated prototype. Built-in `RangeError` also has its name on its prototype. Keep that source metadata, not the instance property.
- [1807](../decisions/1807-every-kalfa-package-traces-every-step-and-spans-live-on-their-own-ledger-log.md) requires Effect-only instrumentation, no secrets, and span names and IDs as context. [1882](../decisions/1882-spans-made-outside-the-app-reach-the-span-log-two-ways.md) keeps capture writes untraced and Telemetry core, `/memory` and `/test` free of other kalfa imports. The [error pattern](../patterns/effect-errors-keep-their-cause.md) permits squash to name a span's class, not to substitute for the actual Effect cause. Keep the existing operation's exit and payload identities. Neither the [recorded offline SDK result](https://github.com/kamp-us/tea-fabrika/issues/2221#issuecomment-7319997088) nor the [B11 hold](https://github.com/kamp-us/tea-fabrika/pull/3139#issuecomment-7329089642) changes here.

## Shape and selection

Sketch, not type-checked:

```ts
const FailureDetail = Schema.Struct({
  reason: Schema.NonEmptyString,
  explanation: Schema.optionalKey(Schema.NonEmptyString),
  retryable: Schema.optionalKey(Schema.Boolean),
});

const Outcome = Schema.TaggedUnion({
  success: {},
  failure: {
    detail: Schema.optionalKey(FailureDetail),
  },
  interruption: {},
});

interface FailureDetailRule {
  readonly span: string;
  readonly prototype: object;
  readonly detail: typeof FailureDetail.Type;
}

declare const tracer: (store: Store, rules?: ReadonlyArray<FailureDetailRule>) => Tracer.Tracer;
```

1. Test composition declares reviewed, static reason/explanation text, never interpolated or loaded from runtime data. A rule asserts facts that are true for this exact declared error on this span; for example, only give `retryable` if the source's failure contract establishes it. Omit an unknown fact, don't default to `false`. This is code at the test composition seam, not a `fabrika.toml` setting: the declaration needs the source error's prototype and a review of what the source guarantees. `Schema` checks shape, not whether text is safe.
2. Snapshot the rules at `tracer` creation. Copy just `reason`, `explanation` and `retryable` into fresh data, omitting absent optional keys. Use `Schema.is(FailureDetail)` on the projection; drop an ill-shaped rule. No caster, formatter, exception callback, data bag or input-derived text is part of the interface. Use the first valid match in declaration order if the same span/prototype is declared twice.
3. On end, take the current success/interruption fast paths unchanged. On failure, compute `error.type` using the existing squash priority. Exclude the incoming `error.type` span attribute on all outcomes, and write the capture-owned value only on failure. For errors, start name lookup at `Object.getPrototypeOf(error)`, never the instance. Keep an inherited name only from a prototype's string-valued own data descriptor; stop on an accessor or non-string descriptor with `Error`. Use the existing `typeof` fallback on inspection faults and protect the walk from a repeated prototype. Do not read `constructor`, `message`, `stack`, `cause` or arbitrary `_tag` fields. The class convention trusts code-declared prototype metadata, not per-instance data; it is not a sandbox against code in the same process that replaces class prototypes or forges reflective results.
4. Look up detail only for exactly one `Fail` reason and a non-null object failure value: match by exact span name and immediate prototype identity. Use `Cause.isFailReason`, not a match against the squashed value, its display name, class text, or an instance field. Do not box primitives. Ignore uninspectable values and leave their outcome/type record intact; an unknown error, a same-named class from elsewhere, a defect, an empty cause, or a compound cause gives no detail. Don't climb prototype parents for rule matching. Do not copy a failure onto its parent or take the parent from a link. No matches means the original `{ _tag: "failure" }` shape, without a `detail` key.
5. Offer a fresh plain copy of the selected detail for each finished record through the existing write hook. Don't offer a rule, prototype, cause, exit, raw object, or Redacted value. Existing explicitly set general span attributes, event attributes, and link attributes keep their old rules (including masking `Redacted`); this is not a new general-purpose scrubber. The new path does not source detail from any of those channels.

Rejected: a callback receiving a raw error can accidentally return a nested cause or leak a secret in otherwise valid text; even an output schema cannot prove where its strings came from. A broad allowlist of error keys has the same problem and inspects properties we don't need. Pass-through exception events would satisfy neither the owner ruling nor the pinned baseline's no-exit contract. Use the existing Effect APIs, native prototype identity and schema validation; no new dependency or instrumentation helper. This first slice cannot tell two causes apart when the source exposes only the same error class for the same span. Leave detail out for that case unless every assertion in the declaration is true for both.

## Debugging example

A synthetic `fixture.reconcile` parent runs `fixture.claim`. The fixture has a `LeaseBusy` typed failure whose contract says claiming is safe to retry after contention; its raw fields include a stand-in worker identifier and a stand-in secret. A second class can share the public name `LeaseBusy` but not that contract. Both produce the same `error.type`; only the registered prototype qualifies.

1. The fixture yields `LeaseBusy` from inside `Effect.withSpan("fixture.claim")`, nested inside `Effect.withSpan("fixture.reconcile")`. It imports only Effect for the tracing.
2. The test supplies the rule above and the memory tracer. On exit the tracer sees one `Fail` and the exact registered prototype. No field on the error is read to fill the detail.
3. A read of the in-memory child has the following useful subset (illustrative IDs):

   ```text
   fixture.claim   trace T, span C, parent P
     outcome: failure
     error.type: LeaseBusy
     reason: lease_busy
     explanation: Another worker holds the lease.
     retryable: true
   fixture.reconcile   trace T, span P
   ```

4. An agent can assert `lease_busy` and follow `(traceId, parent.spanId)` to see which test step made the claim; a person reading the same record can distinguish expected contention from an unexplained same-class failure and check the retry path first. They cannot identify who holds the lease, know when it clears, or infer retryability from a missing field. The original failing Effect still yields its unchanged payload to the test.

## Laws

Extend `/test` in `StoreTest.ts`, run red on the named plant and green on the intended rule. Assert exact records or keys, not just absence of a substring. Check marker/object absence both at the `Store.write` handoff and after `/memory` read with the existing descriptor-based `contains` helper. A broken capture may leak before cloning; a store read alone would miss it. Use `@effect/vitest` `it.effect.prop` and the existing fixed run/seed settings. All cases are synthetic and run in-process; no host-only law.

| Law                                                                 | Kind and green evidence                                                                                                                                                                                                                                                                                                                  | Plant that turns it red                                                                                                                                                                                 |
| ------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| S4a: preserve authoritative class without copying the instance name | Test. Under (a), the declared and built-in class names, plain value fallbacks and compound choice match the contract; outcome and original reason identity are unchanged, and no marker is offered or kept. Forged span `error.type` is absent on success/interruption and replaced on failure.                                          | Start the prototype walk at the instance or keep the incoming failure class attribute. Read `name` by property access, remove the reflection fallback, or allow stale `error.type` on non-failures (a). |
| S4b: deliberate detail stays on the matching child                  | Test. Under (b), require exact reason, full/partial optional facts, identity, parent ID and separate link, no detail on parent or siblings, and identical caller exit. Use `Schema.decodeUnknownOption(FinishedSpan, { onExcessProperty: "error" })` to accept the real record but reject the same detail under success or interruption. | Drop the selected detail, attach it to the parent, use a link as the parent, drop `false` as absent, or add `detail` to all outcome branches (b).                                                       |
| S4c: no evidence is not a diagnosis                                 | Test. Under (c), require the unadorned old outcome and retained identity on each non-match, and no capture-induced throw.                                                                                                                                                                                                                | Always pick a rule, ignore span name, match by class name or inherited prototype, match a Die, or enrich the first Fail of a compound cause (c).                                                        |
| S4d: retain only the admitted snapshot                              | Test. Under (d), first valid rule wins; unsupported own data in the rule and all raw error fields are absent. No changed rule source, rejected rule, later write argument or earlier read can mutate a kept record; repeated end offers no second record. Existing S5/S6/S7 and M1 stay green.                                           | Spread rule input into detail, bypass schema check, use the last matching rule, resolve from mutable rules at end, reuse the same detail object for successive writes, or write a second end (d).       |

## Generators

- (a) Generate the existing span names and stand-in error markers. For each, exercise the S4 matrix plus a declared error and `RangeError` whose instance names are overridden with the marker, an instance name getter with a read counter, a prototype name accessor/non-string descriptor, and an uninspectable proxy. Use fixed adversarial shapes per generated marker so every guard is reached. The existing S4 name-trap fixture should trap `getPrototypeOf` to exercise the preserved fallback; an instance descriptor trap need not run anymore. Also set a forged `error.type` on success, failure and interruption.
- (b) Use one matching `Schema.TaggedError` under a synthetic parent and another span link; generate names/IDs and an independent marker in its message, name, stack, nested cause, arbitrary own property and Redacted value. Exercise full detail with `retryable: true`, full detail with `retryable: false`, and reason only in every generated case; exercise an unregistered sibling and assert the stored parent and link IDs are different. The declared explanation is fixture-authored, never generated from the marker.
- (c) Keep all earlier conditions true except the condition each fixture targets: no rules; wrong span with right prototype; same span with a different class of the same name; subclass with the registered ancestor; a revoked or throwing-prototype value; primitive failure with a rule for its wrapper prototype; no Fail (success, interruption, empty cause, Die of the same registered value); and more than one reason (two Fail reasons, Fail plus Die, Fail plus interrupt). The compound cases include a Fail that would match if checked alone.
- (d) Start with real matches to reach projection/snapshot: a malformed required reason, a malformed optional explanation, and a malformed optional retryability each invalidate only that rule, followed by a valid matching rule. Include two valid matches with different constant text, an extra marker-bearing property on the winning rule's input detail, and mutations of source detail after tracer creation, the first offered record before the next end, and a memory read. Generate the marker and span name; keep the assignment operations fixed for reproducibility.

## Files

| Path                                      | Change                                                                              |       Product lines expected |
| ----------------------------------------- | ----------------------------------------------------------------------------------- | ---------------------------: |
| `kalfa/telemetry/src/FinishedSpan.ts`     | Schema for optional detail on failure only                                          |                         8–14 |
| `kalfa/telemetry/src/internal/capture.ts` | Keep class metadata off the instance; local rule snapshot, selection and projection |                        45–75 |
| `kalfa/telemetry/src/index.ts`            | Export the rule type alongside the existing `tracer` seam                           |                          1–2 |
| `kalfa/telemetry/src/StoreTest.ts`        | S4a–S4d and the synthetic trace, using shared laws                                  | 0 (about 125–220 test lines) |
| `kalfa/telemetry/GLOSSARY.md`             | Define the new term below                                                           |          0 (4–6 prose lines) |

Leave `MemoryStore.ts`, package and lint config, `pnpm-lock.yaml`, and upper `972d7444`'s Ledger files alone. The upper introduces work in Telemetry's `.oxlintrc.json`, `package.json` and `Ledger*`, not in these capture seams.

## Size

1. One reviewable follow-up, about 5 files, 54–91 product lines and 3–5 agent hours. Write the planted laws first, then land the capture, schema, type export and vocabulary together. Build validation: `pnpm --filter @kalfa/telemetry test`, `pnpm --filter @kalfa/telemetry typecheck`, `pnpm --filter @kalfa/telemetry lint`, and `git diff --check`; report full lint's existing B11 separately if run, never bypass it. No changes to the SDK setup or host configuration to run these laws.

## Language

**Failure detail**:
On a failed finished span, a reason and any safe facts the test explicitly chose for the failure the source declares. It is not the failure itself.
_Avoid_: exception dump, error message, error payload

## Open questions

None for this slice. Broader general-attribute retention remains outside it. The synthetic laws cannot establish which real operations have enough source evidence to write their own rules, or what any downstream exporter might retain.

## Findings

- The existing [B11 package discovery hold](https://github.com/kamp-us/tea-fabrika/issues/2501#issuecomment-7319119991) is independent of this API. The lower PR records it and stays out of the queue; this plan neither fixes nor waives it.

## Validation

On Node 26.13.0, Telemetry passed 15 tests (14 properties at 200 cases each, and one scenario), package typecheck,
package lint and the diff check. The law commit records the four red assertions on the pinned baseline and 31 plants
that each turned the intended law red. The runnable example kept two failed child spans and one successful parent,
with detail on just the registered child, and reported `Caller failures unchanged: true`. Full repo lint still reports
only `B11 library-undeclared kalfa/telemetry -> telemetry`; the unreachable ledger passes with no new findings.
