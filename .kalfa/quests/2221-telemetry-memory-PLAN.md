# #2221: Keep finished spans in memory

```ts
// Sketch: the caller supplies the tracer; the program knows only Effect.
const work = Effect.fn("example.read")(function* () {
  return yield* Effect.succeed(42).pipe(Effect.withSpan("example.lookup"));
});

const memory = MemoryStore.make();
await Effect.runPromise(work().pipe(Effect.withTracer(Telemetry.tracer(memory.store))));
// memory.read: two finished spans; lookup's parent is read, not a link.
```

Plan one PR for [#2221 and its comment](https://github.com/kamp-us/tea-fabrika/issues/2221#issuecomment-7319026480), from `fddb14c5fe7fc951d49bce26d948ff3eaef515c9`. Build the memory store, the shared laws and one throwaway, synthetic offline Vitest `sdkPath` try. No production tracing changes, ledger/stamps, OTLP store or ingest, settings, `Traces` reader, live endpoints, CI or Quality integration. No real app inputs, host settings or environment scan. No experiment ran during planning.

## Known way and base evidence

- Elm's [commands and effects](https://guide.elm-lang.org/effects/http) keep effect execution in the runtime, not in the program's description. Erlang/OTP [Logger](https://www.erlang.org/doc/apps/kernel/logger_chapter.html#overview) lets handlers choose where events go without callers choosing the handler. These are placement analogies, not reasons to add TEA, a process, or a mailbox. Here [0063](../decisions/0063-every-kalfa-package-traces-every-step-and-spans-live-on-their-own-ledger-log.md) specifically says callers use `Effect.withSpan` and `Effect.fn` and import no Telemetry. The wiring belongs to the caller of the program.
- OpenTelemetry's [Trace SDK `OnEnd`](https://opentelemetry.io/docs/specs/otel/trace/sdk/#onend) sees a finished readable span synchronously and should not block or throw; the [Trace API](https://opentelemetry.io/docs/specs/otel/trace/api/#link) distinguishes a single parent from any number of links; [recording errors](https://opentelemetry.io/docs/specs/semconv/general/recording-errors/) calls for a status and low-cardinality `error.type`, not a message in that attribute. Our boundary is an in-process Effect span end, not an OTLP wire protocol. The memory store can work in a browser bundle; only the throwaway Vitest bootstrap needs Node.
- At this base `kalfa/telemetry/` has [only its glossary](../../kalfa/telemetry/GLOSSARY.md). [0047](../decisions/0047-kalfa-is-small-libraries-usable-alone.md), [0048](../decisions/0048-each-adapter-is-an-entry-point.md), and [0079](../decisions/0079-spans-made-outside-the-app-reach-the-span-log-two-ways.md) give a standalone core and sibling adapters with no kalfa imports in this slice. [0098](../decisions/0098-each-package-owns-its-own-parts.md) gives the package its own checks and configs. `kalfa/git/src/RepositoryTest.ts` is the local pattern: `/test` takes a subject and registers laws, not one copy per adapter. `kalfa/git/package.json` shows test runner peers optional for users of the core. The legacy `next/` `SinkSpan` in `next/packages/libfabrika/src/telemetry/Sink.ts:339–364` proves the finish-hook shape exists in our tree; its content, truncation, batching, quotas, health and record parts are not a spec for Kalfa (0063).
- Checked the complete [#1775 discussion](https://github.com/kamp-us/tea-fabrika/issues/1775) and [#1867 resolution](https://github.com/kamp-us/tea-fabrika/issues/1867#issuecomment-7081593219). The late #1775 comments point to 0079 (which replaces the SDK ownership line) and to a commit lookup outside this slice. Checked decisions, glossary map, relevant patterns/runbooks, quest text, Git history and open tracker matches for alternate wording; no superseding plan for this slice found. The branch query returned no PR and local `origin/main` and remote main matched the requested base. [Trace-red-main research](https://github.com/kamp-us/tea-fabrika/blob/6df918c54f36e00664147fa73ddc97abbea22840/.kalfa/research/trace-red-main.md#3-vitest) reports a successful scratch-file-path run on Vitest 5.0.5, not a bare package reference on 5.1.2. [Trace-across-log research](../research/otel-trace-across-log.md#4-what-effect-offers) confirms the Effect parent/link primitive; nothing about Ledger from it is needed in this build.

## Calls for this slice

- Use Effect's native tracer seam (98%). This needs no OpenTelemetry or other vendor dependency in shipped code. `pnpm-lock.yaml` and installed `effect@4.1.3` (local patch, see `patches/effect@4.1.3.patch`) agree. Read `node_modules/effect/AGENTS.md`, `src/Tracer.ts:31,95,394,454,681–787`, `src/internal/effect.ts:6037–6040,6087–6147,6242–6251`, and `src/Effect.ts` (`withTracer`, `withTracerEnabled`, `runSyncWith`). `Tracer.make` can return a small `NativeSpan` subclass; the native span already holds IDs, attributes, events, links and timing and ignores mutations after end. None of `Effect.withTracer`, the native tracer by itself (keeps nothing after the caller discards the span), or `effect/observability/OtlpTracer` (exporter, renders failure text) is a local read-back API. Installed `@effect/opentelemetry@4.1.3` is a bridge to an active OTel provider, not needed for this path. No upstream change or new dependency search is needed for these seams.
- Take an owned data snapshot after the first `end`, not a live span, raw `Exit`, or parent/link object (98%). Keep both IDs and the sampled flag on references; keep times as native `bigint` nanoseconds in this in-process shape. No JSON protocol or time conversion. Use a small private array per `/memory` instance, append once synchronously, expose a read-only snapshot of finished records. No timer, buffer drain, limit, configurable sampling or eviction. If Effect handed the tracer an actual span with `sampled: false`, preserve the flag and keep the record in this test store: the ticket says every span that ends. Tracer-off instead makes a no-op span without calling this tracer at all. Neither choice adds a setting.
- Suppress tracing at the shared store write boundary, not by making the memory implementation merely uninstrumented (98%, 0079). `Span.end` is synchronous and returns `void`. Run the store's synchronous `Effect` with `Effect.withTracerEnabled(false)` and with this very tracer provided to that execution. Without the latter, a missing guard can make an invisible native span and a false-green law. No queue, fork, nested runtime per call other than this synchronous bridge, or sleep/poll to learn whether an end landed. This seam does not prescribe async adapter delivery, retry, or I/O failure policy.
- For the one try, pass the literal `"@kalfa/telemetry/vitest"` (99% confidence this is the question; high confidence in a resolver failure from source, not yet observed). A real package fixture makes guessing unnecessary. Do not also try a file path, even as a control or fallback. That would answer a different question.

## Open owner questions

These are not settings and not covered by a prior ruling. Keep the choices open; settle any that change the public kept shape before building that part. The fixture and the unaffected laws do not need these choices.

1. Effect accepts `unknown` values in attributes, including event and link attributes. For arbitrary non-OpenTelemetry values (e.g. plain nested records/arrays, objects with accessors or cycles, symbols and class instances), what does “whole” mean: keep data-only containers with recursive scrubbing and reject/replace unsupported leaves, or keep only the agreed telemetry value domain and omit/replace other values? The old `next/` sink drops unsupported values and truncates strings, but 0063 says not to copy it. The store can remove known `Redacted` wrappers; it cannot infer which ordinary strings were already unwrapped or which text is private. A ruling should name the unsupported-value outcome and, if containers are kept, their recursion boundary. Do not retain raw objects, run user getters/formatters to serialize them, or claim detection of unwrapped secrets.
2. The ticket requires how a span ended and the class of a failure; it does not say whether to retain any extra failure detail. Should a kept span retain safe details beyond the endpoint status and `error.type`? If yes, specify which details and their content boundary first. Raw causes, error messages/stacks, return values and diagnostic internals are not implied by “whole”; they can contain secrets or content. `next/`'s split content record is for a different store, and the OTel SDK's exception rendering is not a privacy rule for `/memory`.

## Shape and one span through it

Sketch, not type-checked. Define new data shapes with Effect Schema (`Schema.Struct`, `Schema.Array`, `Schema.Record`, `Schema.Literals`, `Schema.BigInt`, `Schema.TaggedUnion`); derive types from the schemas. The sketch shows the fixed shape and the minimum end cases. The value schema below describes only the settled part, pending the questions above. No decoder for another package's wire data and no runtime `Schema.Unknown` hole in a kept record.

```ts
const SpanRef = Schema.Struct({
  traceId: Schema.String,
  spanId: Schema.String,
  sampled: Schema.Boolean,
});
// Settled minimum only: the placeholder for Redacted is a string.
const Attribute = Schema.Union([Schema.String, Schema.Finite, Schema.Boolean]);
const Attributes = Schema.Record(Schema.String, Attribute);
const Link = Schema.Struct({
  ...SpanRef.fields,
  attributes: Attributes,
});
const Event = Schema.Struct({
  name: Schema.String,
  timeUnixNano: Schema.BigInt,
  attributes: Attributes,
});
const Outcome = Schema.TaggedUnion({
  success: {},
  failure: {},
  interruption: {},
});
const FinishedSpan = Schema.Struct({
  traceId: Schema.String,
  spanId: Schema.String,
  sampled: Schema.Boolean,
  name: Schema.String,
  parent: Schema.NullOr(SpanRef),
  kind: Schema.Literals(["internal", "server", "client", "producer", "consumer"]),
  startTimeUnixNano: Schema.BigInt,
  endTimeUnixNano: Schema.BigInt,
  attributes: Attributes,
  links: Schema.Array(Link),
  events: Schema.Array(Event),
  outcome: Outcome,
});
type FinishedSpan = typeof FinishedSpan.Type;

interface Store {
  readonly write: (span: FinishedSpan) => Effect.Effect<void>;
}
interface Memory {
  readonly store: Store;
  readonly read: Effect.Effect<ReadonlyArray<FinishedSpan>>;
}
interface Subject {
  readonly make: Effect.Effect<{
    readonly store: Store;
    readonly read: Effect.Effect<ReadonlyArray<FinishedSpan>>;
  }, never, Scope.Scope>;
}
// root: tracer(store: Store): Tracer.Tracer
// /memory: make(): Memory
// /test: suite(name: string, subject: Subject): void
```

1. The harness provides `Telemetry.tracer(memory.store)` using `Effect.withTracer`. Plain Effect makes `example.read`, then its child `example.lookup`. In the law fixture the child also links to an `ExternalSpan` in a different trace; the link does not affect its parent or trace id. Use Effect's own event/attribute calls and test clock, no instrumentation wrapper at the call site.
2. On the child's first end, mark the native span ended, then take its timing plus shallow identity data for parent and links; copy the event/link arrays, their attribute collections, and any value containers the owner admits. Do not walk a parent span's attributes. Preserve ordinary scalar values without truncating; for a `Redacted` value at any kept attribute location, use `Redacted.isRedacted` before copying or rendering it and retain the key with `<redacted>` (Effect `Redacted.ts:163,209–213`; existing usage `next/.../telemetry/Sink.ts:102–118`, Diagnostics glossary's Placeholder). Never call `Redacted.value` or `Schema.Redacted`'s encoder in product capture. Producer code still owns the rule against plain secrets, prompts and messages.
3. `Exit` success, interrupt-only and failure are distinguishable. The fixed minimum for ordinary failed spans is their class in `attributes["error.type"]`, not an exception object. Use installed `Cause.hasInterruptsOnly` for the interrupt case; for the single class, `Cause.squash` (first typed failure, else first defect) and the existing class rule in `next/packages/libfabrika/src/telemetry/Trace.ts:315–319` (`Error.name`, else `typeof`). The [errors pattern](../patterns/effect-errors-keep-their-cause.md) notes this is the use of `squash` that names one class, not a typed error handler. Do not synthesize a failure class for pure interruption or success. An ordinary failure's derived class must win over a conflicting caller-supplied `error.type` to hold #2221. Keep the outward Effect result or cause unchanged.
4. Call `store.write(snapshot)` inside `Effect.suspend`; wrap that Effect in `withTracerEnabled(false)` and supply the capture tracer with `withTracer` before running it synchronously. `Store.write` is the adapter port, not a public ingestion operation. The type alone does not rule out an async `Effect`; both the memory append and the shared write probe are synchronous. `/memory` appends to its own array. When the outer span ends it is kept separately. Reads see the child after its end even if the outer span is still running. They never expose the store's live array or writable aliases into owned records. Compare convergent results by IDs; ordering beyond what each end does is not part of the shared protocol.

## Generators

Use installed `@effect/vitest` 4.1.3, Vitest 5.1.2, and fast-check 4.10.2 (the lockfile matches installed versions; `kalfa/permissions/src/Spans.test.ts` shows `it.effect.prop`). Draw values and use an explicit case table when a rare branch must run every time; no clock sleeps, global tracer mutation or external fixtures.

- (a) Distinct package/call names and repeated names with distinct spans, one and several nested or parallel completions; hold one span open with a scoped span/gate so a read occurs on either side of its end. Root with no parent, distinct local child and explicit external parent. Include a handed-in unsampled span and a disabled tracing run.
- (b) Each of the five kinds; exact distinct start, event and end nanoseconds with a deterministic clock (or supplied times for low-level lifecycle cases), multiple ordered events/links with different attributes, a same-trace and a cross-trace link, and empty collections. Long text, finite numbers, booleans and admitted arrays if any. Use independent non-secret expected data, not the product snapshot helper.
- (c) Successful result, declared error class, ordinary `Error` defect, non-Error failure/defect, compound cause with distinguishable failure and defect, interrupt-only; include a stale ordinary `error.type` on a failed span and a synthetic marker in the error payload. Each case gets past span creation and ends, and the program's exit is checked separately.
- (d) Synthetic distinct wrapped markers in span, event and link attributes, each paired with a valid sibling. After the policy ruling, include distinct nested and otherwise unsupported inputs that reach the value boundary, not only wrappers rejected at an earlier step. Check the kept data itself for no live wrapper or marker, not just its JSON output (Effect already masks `Redacted.toJSON`).
- (e) One fixed traced write probe with an explicit body counter and one depth guard around a real call to the adapter write. Without the guard under test, the first write probe makes a span whose own write attempts no second probe; detection cannot hang. Fixed because enabling that one branch is the point. Verify the probe's body ran and the surrounding normal spans were kept, with no probe span kept or even allocated by the active tracer.
- (f) Two instances and two reads, change origination data after end (event/link map and any admitted mutable container), and try changing returned data or its collection without altering the store. Use distinct markers and a second, deliberately different `end` on the same low-level span so duplicate/end-rewrite detection cannot pass by equality.

## Laws and plants

| Law | Holds with | Plant in product code that must make it red |
| --- | --- | --- |
| S1. Plain `Effect.withSpan` and named `Effect.fn` together keep each finished span once, never a started span. Disabled tracing keeps nothing; `sampled: false` is kept when the tracer actually received a span. | Shared test (a). Test program imports Effect only; harness owns Telemetry. | Keep on allocation, key by name, return early from `end` for `!sampled`, or skip the `fn` child's write. |
| S2. The root has no parent; a child keeps the actual parent's trace id and span id, and links are separate, with their identity and own attributes. A link does not reparent. | Shared test (a, b). | Default the parent to the first link, ignore explicit parent, drop link attributes, or replace a cross-trace link's trace id with the child's. |
| S3. Kind, original names/IDs/flags, times, safe attributes and ordered events/links survive the end. | Shared test (a, b). | Hardcode `internal`, round timestamps to milliseconds, take the read clock as end, drop an event or cut long safe text. |
| S4. Preserve how the span ended; failed spans carry the failure's class, not its message, even with a conflicting input key; don't rewrite the program's exit. | Shared test (c). Extra safe-detail law follows the owner's ruling, if any. | Treat any failure as success or all failures as interruptions, use `error.message`, trust the stale field, or pick the compound defect instead of its first typed failure. |
| S5. A kept attribute made from `Redacted` preserves its key but not the wrapper/value at any kept attribute location. | Shared test (d). Add branch-specific plants for the ruled value policy. | Forward the wrapper, call `Redacted.value`, omit just the masked key or skip scrubbing event or link attributes. |
| S6. The actual store write runs under the same tracer with tracing disabled locally. | Shared test (e). Wrap the real subject's `write` and delegate exactly once; observe the probe inside its span boundary and prove a working tracer before/after. | Remove `Effect.withTracerEnabled(false)`, move it to `read` or drop installation of the active tracer on the write bridge (check the probe reads that instance from `Effect.tracer` and `false` from `References.TracerEnabled`). |
| S7. End and read do not expose mutable aliases; duplicate end does not write or change the first outcome. Fresh instances are independent. | Shared snapshot/idempotence tests and memory-only fresh-instance test (f). | Keep input attribute objects, return the backing buffer, share instance state, or call the write hook on every `end`. |
| L1. Core, `/memory` and `/test` import no other kalfa package, directly or through a same-package helper; root doesn't pull in the memory/test runner. | Lint plus package manifest/export review; fixed source, not generated. Use oxlint's `no-restricted-imports` in a package-owned config/script over all package `src`, including the public `/test` source; forbid other `@kalfa/*` and cross-workspace relative imports. Use relative imports for our own files and narrow root exports. No new central rows or lint plugin. | Add a static, type-only or re-exported import of `@kalfa/diagnostics/Hidden` to any entry or helper; pull `/test` into root. Confirm the lint coverage on plants; review any dynamic nonliteral import (none needed). |
| X1. Literal `sdkPath` can load the module, join one trace and mark the failing callback, or the try identifies where it stopped. | One offline attempt, fixed header and tests to isolate the variable; protocol below. | Changing the package export target or dropping registration would break the respective assertion if execution gets there. No checked-in product code or mutation run for this experiment. |

## The single offline Vitest try (build only)

Pinned evidence: `node_modules/vitest/dist/chunks/index.6pLw0FLK.js:9319–9322` does `resolve(resolved.root, sdkPath)` then `pathToFileURL`. `dist/traces.js:28–41` imports the result and checks the default object's `shutdown`; `:90–128` extracts `TRACEPARENT` and records a thrown/rejected `Error` with status `ERROR`. `dist/chunks/cli-api.9v9AxcPO.js:13503,14088` uses the env carrier at startup and finishes the SDK; `dist/chunks/init.dGO4K2C0.js:279–285,418–429` imports in the worker, extracts its carrier and calls shutdown. `dist/chunks/run.zBhXlcZQ.js:3985–3989` wraps the test callback and `dist/chunks/index.D5jWOaqm.js:8457` supplies the name prefix. That is source evidence for the downstream path, not a result. The file-path result on 5.0.5 is prior art, not a substitute.

1. Stage one disposable scratch project (removed after recording the result). Use installed packages only: Vitest 5.1.2, OTel API 1.9.1 and the trace SDK and core 2.12.0, per `pnpm-lock.yaml` and their manifests. Make a fixture ESM package in scratch `node_modules/@kalfa/telemetry` with a normal `exports["./vitest"]` pointing at `./sdk.mjs`, and no coincidental `<scratch root>/@kalfa/telemetry/vitest` file. Prove the fixture subpath is resolvable with native Node `import.meta.resolve` from the scratch project, without importing or running Vitest. Wire the locked modules so the fixture and Vitest see the same API copy. The lock has no `@opentelemetry/context-async-hooks`; no install for the try. Reuse the scratch AsyncLocalStorage `ContextManager` approach from the 5.0.5 research, implementing the installed API's context manager contract, only in scratch.
2. The SDK fixture registers a tracer provider with a span processor that keeps its readables locally, the installed core's `W3CTraceContextPropagator`, and the async context manager. The installed `sdk-trace-base@2.12.0` `BasicTracerProvider`, `SimpleSpanProcessor` and `InMemorySpanExporter` exist (its `build/src/index-shim.d.ts`); collect locally, no network exporter or collector. Use `BasicTracerProvider({ spanProcessors: [new SimpleSpanProcessor(exporter)] })` and `trace.setGlobalTracerProvider`, with the environment isolated as below. Default export an object with `shutdown()` that dumps only the synthetic span summary before discarding it (one scratch output per runner/worker, since both can initialize the module). Include IDs/parent, span name, status and only the fixture exception's type and message; do not publish raw stacks or paths. Add a fixture load marker so an import failure is distinguishable from a successfully loaded SDK producing no spans.
3. Use one dedicated scratch config with only the fixture tests, `pool: "threads"`, one worker, no watch, no browser, no app/test setup or repo config, and `test.experimental.openTelemetry = { enabled: true, sdkPath: "@kalfa/telemetry/vitest" }`. Run the pinned CLI once via Node 26.13.0, with scratch working dir and an explicit minimal child environment, not inherited or enumerated. Build it from scratch paths and synthesized `TRACEPARENT=00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01`, a scratch `HOME`/temp if needed, and only the pinned tool paths needed to launch. One passing test, one async callback throwing `Error("synthetic callback failure")` after an await. No real endpoint, environment inspection, tokens, live host configuration or signal tests. This tests the actual local Vitest resolver and worker boundary, which a stub cannot prove; there is no permanent host integration test for this throwaway try.
4. If loaded, require a nonempty combined span set all with the given trace id, `vitest.start` parent `00f067aa0ba902b7`, and the actual `vitest.test.runner.test.callback` under the failing test with `ERROR` and the fixture exception event. Link it to the failing `run.test` parent; do not infer this from the runner's exit code or an outer span. The passing callback is the negative control for the exception. If the expected resolution fails first, record the relative import path and error, no SDK load, and propagation/callback **not exercised**. Do not run another attempt with a resolved file path, tweak Vitest, or fix another ticket. Record version, exact input form, command/exit, observation and unexercised assertions in a comment on [#2221](https://github.com/kamp-us/tea-fabrika/issues/2221) at build time, per its acceptance criterion. Send neither the scratch files nor changes to Quality or permanent `/vitest` beside the package.

## Files

| Path | Product lines expected | Work |
| --- | ---: | --- |
| `kalfa/telemetry/src/{index,FinishedSpan}.ts` | 45–80 | Finished-span schema and narrow root entry. Export the tracer and store contract without re-exporting adapters; the capture module depends on the schema, not the entry. |
| `kalfa/telemetry/src/internal/capture.ts` | 60–110 | End hook, safe snapshot, suppressed synchronous write. |
| `kalfa/telemetry/src/MemoryStore.ts` | 20–40 | Fresh memory store and snapshot read. |
| `kalfa/telemetry/src/StoreTest.ts`, `MemoryStore.test.ts`, and Effect-only fixture as needed | 0 | Export reusable contract tests using the subject, call them on memory; memory-only lifecycle law. Split by source if the suite grows. |
| `kalfa/telemetry/{package.json,tsconfig.json,vitest.config.ts,.oxlintrc.json}`, `pnpm-lock.yaml` | 0 | Package exports `.`, `./memory`, `./test` and manifest; Effect peer, test-only optional runner peers per Git and package-local checks. Add the workspace importer using existing pins. Standalone Vitest config, no Quality dependency/change and no tracing in normal test configs. |
| Scratch project outside the tracked package; #2221 comment | 0 | One run, remove the scratch project, report evidence. |

Names: use Telemetry's existing Span, Store, Parent, Link and Attribute. Do not call `/memory` a span log or an exporter. If the kept type's name needs a glossary entry, use **Finished span**: a span after its first end, with its end time and outcome. _Avoid_: raw span, row, event. Source technical names (`SpanRef`, `Subject`) are not new domain terms. No glossary change is otherwise needed.

## Size

1. Register the package, write shared laws then core and memory to green together: about 125–230 product lines, 4–6 agent hours, plus tests/config. Run `pnpm --filter @kalfa/telemetry test`, `pnpm --filter @kalfa/telemetry typecheck`, the package-owned lint command and the narrow root lint gates that reach these paths; verify the listed plants and restore each one before review. Proof is the laws on `/memory`, not a report-only sketch.
2. Carry out the one scratch try and record it on #2221: zero landed product lines, about 1–2 agent hours. Goes with this PR's evidence even if its answer is negative. Wait for the normal plan review before executing either slice or running anything on the owner's Mac.

## Findings

- **Installed Vitest resolves the bare module name as a file under the project root.** The cited resolver does not perform package `exports` resolution. This conflicts on the face of the code with using the literal string from 0079. The single try must establish the result on this pin, not select a workaround, runtime version policy or integration design. This plan cannot tell whether 5.1.2 runtime propagation/exception capture works if it never loads the SDK; it also says nothing about a real host or CI run.
