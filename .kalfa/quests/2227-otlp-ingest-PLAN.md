# 2227: Take in one OTLP JSON span file

```ts
// Sketch: the root export, used as Telemetry.ingest by a namespace import.
ingest(otlp, store)
// pull bytes -> read one complete span -> project FinishedSpan -> await store.write
// valid EOF: void; bad input: Malformed; failed write: TelemetryUnavailable
```

The core reads one trace file and keeps each finished span in the store the caller already picked. It does not open a
file, choose a store, or import Ledger. Build the settled subset against [draft #3139 at
`1ee5b374e4e8b1c6735f747ee1dd6018e54de6fe`](https://github.com/kamp-us/tea-fabrika/tree/1ee5b374e4e8b1c6735f747ee1dd6018e54de6fe/kalfa/telemetry).
The draft build must prove size-relative working memory and the observable prefix with a one-span Store. It adds no
product cap or file-atomic guarantee. Absolute limits and public residue policy remain open.

## What is settled

- [#2227](https://github.com/kamp-us/tea-fabrika/issues/2227) takes OTLP JSON bytes, keeps the original span identity,
  and adds one `telemetry.ingest` span with counts, not contents. [0063](../decisions/0063-every-kalfa-package-traces-every-step-and-spans-live-on-their-own-ledger-log.md)
  names the store boundary and rules out secrets. [0077](../decisions/0077-a-ci-job-shows-the-hosts-job-token-and-learns-one-trace.md)
  denies the job a write to the app. [0079](../decisions/0079-spans-made-outside-the-app-reach-the-span-log-two-ways.md)
  gives the app the file as a byte stream, keeps the tracer off during writes, and rules out all kalfa imports in the
  core. Its `Failure` sketch is superseded by [#1870's answer](https://github.com/kamp-us/tea-fabrika/issues/1870#issuecomment-7083188003)
  for the error name: `TelemetryUnavailable` carries the underlying failure in `reason`.
- The actual [root](../../kalfa/telemetry/src/index.ts) exports `FinishedSpan`, `tracer(store)` and the **type** `Store`.
  `Store.write(span)` returns `Effect<void>` at this pin, with no error or service and a synchronous end-hook contract.
  [Capture](../../kalfa/telemetry/src/internal/capture.ts) suspends even the call to `write`, disables tracing and uses
  `runSyncExit`, so a capture fault cannot change the caller's exit. It is not the ingest write path. There is no store
  tag, batch, transaction, or existing `Telemetry` service. [`/memory`](../../kalfa/telemetry/src/MemoryStore.ts) returns
  `{ store, read }` and clones on write and read. [`/test`](../../kalfa/telemetry/src/StoreTest.ts) exports
  `suite(name, subject)`; `subject.make` gives an independent `{ store, read }` within a scope. `MemoryStore.test.ts`
  runs that suite. Main has the glossary but not this API; the draft, not main, is the implementation base.
- `FinishedSpan` and its retention rules stay unchanged. No new setting, SDK, artifact fetch, CI or Quality wiring,
  origin stamps, sink, adapter, retry, or dedupe in this cut. [#2224](https://github.com/kamp-us/tea-fabrika/issues/2224)
  explains why a later Ledger store can dedupe on span IDs, not why core ingest or `/memory` should. The only lower
  dependency here is #2221; this plan adds no sibling order and changes no lower ref. Until the draft's hold clears,
  this lane stays draft too. All proof uses generated local bytes and stores; no real telemetry, service, credentials,
  production, or live SDK/exporter.

## How others do it

- [Elm](https://guide.elm-lang.org/architecture/) puts state in a model and advances it from inputs, keeping effects at
  the edge. Keep the reader's state with one owner and test it independently of the write effect. There is no tea app or
  process to add. [Erlang/OTP's `io:get_chars/3`](https://www.erlang.org/doc/apps/stdlib/io.html#get_chars/3) is the
  closest pull model: request the next piece, then act on the result before asking for more. No process or mailbox here.
- The [lockfile](../../pnpm-lock.yaml) pins patched Effect 4.1.3, `@effect/vitest` 4.1.3 and Vitest 5.1.2. Checked the
  installed Effect `AGENTS.md` and `src/{Stream,Channel,Effect,Schema}.ts`: `Stream.toPull` yields a scoped pull of
  nonempty arrays, `Stream.runForEach` sequences its callbacks, `Effect.withTracerEnabled(false)` is local to the effect,
  and `Effect.annotateCurrentSpan` adds attributes without creating a span. `Stream.decodeText` passes no fatal option;
  `Channel.decodeText` takes decoder options but calls the decoder in an `Effect.map` and a fatal throw is not a declared
  parse error. Use native fatal UTF-8 decoding with typed failure handling. Do not join the stream with `mkString`,
  collect it, or use `Schema.fromJsonString` on the file.
- [OTLP JSON](https://opentelemetry.io/docs/specs/otlp/#json-protobuf-encoding) is one JSON request with numeric enums,
  hex IDs, 64-bit decimal values as strings or numbers, and unknown fields ignored. The
  [trace proto](https://github.com/open-telemetry/opentelemetry-proto/blob/main/opentelemetry/proto/trace/v1/trace.proto)
  gives the nested array structure and flags. The pinned `@opentelemetry/otlp-transformer` 0.223.0
  `build/src/trace/{internal.js,json/trace.js}` produces one `resourceSpans` object envelope with nested arrays and
  span/link flags. Effect 4.1.3 `src/observability/{OtlpTracer,OtlpSerialization}.ts` writes the same array shape and
  decimal-string times, but may omit flags and carries exception text. Neither is a file decoder. Do not use either to
  emit telemetry in tests. [OTel's error conventions](https://opentelemetry.io/docs/specs/semconv/general/recording-errors/)
  keep status and `error.type` separate from error text.
- No standalone streaming JSON tokenizer was found in the repo or lockfile. Installed Effect `encoding/JsonArray.ts` can stream a
  single JSON Pointer, not every span under variable resource and scope indexes. Selecting the outer array buffers a
  whole resource, which can be the whole file. It also buffers skipped values. `Ndjson` uses different framing.
  Checked npm's [`stream-json` 3.9.0](https://registry.npmjs.org/stream-json/-/stream-json-3.9.0.tgz)
  and [`@streamparser/json` 0.0.26](https://registry.npmjs.org/@streamparser/json/-/json-0.0.26.tgz) sources: the former
  has streamed token pieces but returns a token array only after a feed succeeds; a late throw loses the earlier tokens
  in that feed. The latter's tokenizer calls back synchronously and builds an entire string or number; its buffer option
  is not a token size limit and its UTF-8 decoder is not fatal. Neither directly gives an awaited write before the next
  byte, with the same late failure boundary for every split. Use a small private byte reader for framing and traversal,
  not a new public parser or dependency. Use native JSON and Effect Schema for decoding the one span, not a hand-built
  OTLP validator. This is a mechanical call (high confidence); the cost is a reader and direct syntax tests, not a
  second format or parser package.

## Shape

The two old root entry points and their callers stay compatible. Add a defaulted failure type to the **same** Store
interface, not a new service. Keep `tracer` on `Store` (default `never`, and still synchronous by contract); ingest
accepts the fallible specialization and awaits it. `/memory` remains `Store`. Put the store contract in a shared local
`internal/store.ts` if needed to keep capture independent of ingest. An ingest adapter supplies the typed failure with
the original reason; core neither learns nor matches Ledger tags. The later Ledger adapter owns how it constructs the
wrapper from `Unreachable`, `StorageFailed` or `BadRow` and how it handles append refusals; that policy is not part of
this draft. Ingest does not silently swallow a failed write or make every defect a typed error. As usual, interruption
and defects are distinct from Effect's declared failures.

```ts
// Sketch: the existing Store, now parameterized; not a Context.Service.
interface Store<E = never> {
  readonly write: (span: FinishedSpan) => Effect.Effect<void, E>;
}

declare function ingest<R>(
  otlp: Stream.Stream<Uint8Array, never, R>,
  store: Store<TelemetryUnavailable>,
): Effect.Effect<void, Malformed | TelemetryUnavailable, R>;

// Sketch: branded Schema.TaggedError classes (the constructor shapes only).
// Malformed: safe classification and byte offset; never a JSON excerpt or raw parser exception.
const malformed = {
  reason: Schema.Literals(["utf8", "json", "otlp"]),
  at: Schema.Int,
};
// TelemetryUnavailable: opaque to core; the adapter passes the same failure object.
const unavailable = {
  reason: Schema.Defect(),
};
// TelemetryUnavailable class body: override readonly cause = this.reason;
```

The input is a provided byte stream, not an already loaded `Uint8Array`. Fallible artifact reads are a caller-boundary
concern, not `Malformed`; do not flatten a transport failure into a bad file or add a third ingest error now. See the
[error pattern](../patterns/effect-errors-keep-their-cause.md): pass the original write failure through by identity;
map input failures to a safe classification at their source, not an error that prints a value, input key or excerpt.
Do not attach `reason` or `cause` to the ingest span, even through its exit. Pinned Effect
`src/observability/OtlpTracer.ts:339-367` follows the exit's cause to build exception message and stack attributes.
Lower capture keeping only the class is not enough. Keep the original `Exit` in the operation's own scope outside
span data. Inside the span, annotate counters and report success or a safe failure with a fixed class/message,
no raw reason, cause chain or input; do not return the original `Exit` as even the span's success value. After
`withSpan` closes, replay the original exit to the caller. Use `Effect.exit` and an interruption-safe handoff
(`Effect.uninterruptibleMask` with the actual read/write restored to interruptible); no async work in the masked
handoff. Keep typed failures, defects, and interruption distinct for the caller. A sanitized traced failure is not
a new declared error of `ingest`.

### Read and project

1. Scope the pull. Visit one root object, each `resourceSpans` element object, its `scopeSpans` element objects and their
   `spans` arrays, no matter the order of keys. The [trace request proto](https://github.com/open-telemetry/opentelemetry-proto/blob/main/opentelemetry/proto/collector/trace/v1/trace_service.proto)
   has only a repeated `resource_spans` field; [ProtoJSON](https://protobuf.dev/programming-guides/json/#presence-and-default-values)
   normally omits empty repeated fields. So `{}` and `{"resourceSpans":[]}` are both empty trace files, and omitted
   nested repeated fields are empty. Known routing fields that are present must have the right shape. This file reader
   rejects a root with `resourceMetrics` or `resourceLogs` but no `resourceSpans` as a sibling signal, rather than
   silently calling it empty traces. Unknown-only root objects otherwise have the same meaning as `{}` under OTLP's
   ignore-unknown rule; their origin cannot be proved from bytes. Skip unrelated fields (including resource and scope
   metadata) without building their values, but still validate their JSON syntax. Ignore lookalike keys below skipped
   paths. Reject duplicate routing keys rather than silently counting both or reinterpreting a span already offered.
   This is one OTLP **trace file**, not an HTTP server, NDJSON, or concatenated requests.
2. Own the cursor, depth stack, JSON string/escape state, number/literal state, current fixed routing-key match and,
   only inside `spans`, one current span's byte window. Match decoded key characters, including Unicode escapes. Skip
   arbitrary other keys and scalar bodies incrementally; keep no per-object set of unknown keys or resource/scope/span
   array. Check UTF-8 on the consumed prefix with a fatal `TextDecoder` (including EOF flush). Scan bytes up to a span
   boundary, not whole incoming chunks before emitting; malformed UTF-8 past a good span must not hide that span just
   because both were supplied in one chunk. Bounded scratch windows may combine ASCII runs and carry up to one partial
   UTF-8 code point; never decode a suffix ahead of the boundary. At one span's closing brace, decode only that span,
   yield it or its typed error, and suspend traversal while its write runs. Validate delimiters, suffix and clean EOF;
   getting one good span is not success. Catch parser/decoder errors at the narrow boundary and keep only safe error
   data. End checks must not depend on upstream delivering a final nonempty chunk.
3. Use Effect Schema for one OTLP span and its event/link/attribute shapes, and validate the projection against the
   existing `FinishedSpan` shape. Read unsigned 64-bit times exactly to `bigint` from decimal strings or JSON number
   lexemes (`JSON.parse` reviver `context.source` on pinned Node 26, never from an already rounded `Number`). Use the
   lexeme only for the duration of projection; validate integral values and range before expanding any exponent.
   Decode nonzero 32-hex trace IDs and
   16-hex span IDs, canonicalized to lower case without changing the ID bits. `parentSpanId` absent or empty gives
   `null`; otherwise the parent has the same trace ID and the child's sampled bit (the parent bit is not on the wire).
   Use low bit of `flags` for the span and independently for each link; absent flags give `false`. Never consult the
   ingest process's active span or build context. `kind` absent or 0 maps to `internal` (OTLP's default), 1 to 5 map to
   the five named kinds; wrong types or unsupported codes for retained fields fail `Malformed`.
4. Keep lower-draft fields only: name, IDs, sampled, kind, exact times, outcome, span attributes, ordered events and
   ordered links with their supported attributes. Status `ERROR` becomes `_tag: "failure"`; `OK` and `UNSET`/absent are
   success in this projection unless the Effect exporter marks `effect.fiber.interrupted: true` with `UNSET` (then
   `_tag: "interruption"`). Keep a supported producer `error.type`; do not invent one from exception text or status
   message. Keep finite numbers, strings, booleans and homogeneous arrays of those, including empty arrays. Do not
   widen to bytes, maps, mixed arrays, nested arrays or nonfinite numbers. Drop an integer attribute if representing it
   as a JS number would change its value. A well-formed but unsupported value is omitted without dropping its good
   siblings; a broken known wire shape (e.g. a boolean in `stringValue`, nonobject link, invalid ID) fails. Form
   attribute records with own data keys, including `__proto__`, as capture does. Do not retain resource/scope fields,
   tracestate, raw status/message, exception details (`exception.type`, `exception.message`, `exception.stacktrace` in
   exception events), raw JSON or a writer's failure/exit object. Keep the exception event's name, time and other
   supported attributes. OTLP text has no `Redacted` marker to inspect; preserve the literal `<redacted>` as text, do
   not claim arbitrary producer strings have been scrubbed. Only the draft's established producer retention is in scope.
5. For each complete span, `yield* Effect.suspend(() => store.write(span)).pipe(Effect.withTracerEnabled(false))`,
   then advance the cursor. Instrument the outer operation only (`Effect.withSpan("telemetry.ingest")`). Count
   successfully acknowledged file spans, not attempted writes or the ingest span. Record `kalfa.telemetry.spans` and
   `kalfa.telemetry.file.size` (raw byte length) on success. On failure record the acknowledged count and
   `kalfa.telemetry.bytes.read` for the consumed prefix, never call that the file's size and never drain to learn it.
   On errors discovered at clean EOF the consumed count is the full length. Annotate on exit while the ingest span is
   still active. Honor a disabled caller tracer rather than installing or enabling one.

**One value traced through:** supply a generated span under the second scope of the first resource, with the first
scope empty. Split a four-byte character in its name, then split the decimal digits of its `startTimeUnixNano`.
The cursor carries both across pulls, projects the exact time `1700000000000000001n`, a same-trace parent and a
separately sampled cross-trace link. `error.type: "Declared"` survives, the status message does not. The selected store
gets that `FinishedSpan` once with tracing off. The outer span reports one kept span and the exact encoded byte length.

## Open owner calls for the public contract

These calls do not block building or reviewing the draft subset:

1. **What file-level behavior may callers rely on after a failure?** Lean toward the streaming-prefix contract (90%).
   In this draft a complete span can be acknowledged before a later byte fails; exercise that observable prefix with
   `/memory`, but do not promise future residue, rollback, or dedupe semantics. A failed write stops immediately;
   ingest cannot tell whether a write whose reply was lost committed. No retry here. A corrupt tail can leave visible
   spans, and a retry against `/memory` can repeat them. #2224's later resend rule is store-specific, not file atomicity.
   Alternative: **validate before any write** to leave zero on `Malformed`, using a stable replayable source or a
   scoped disk spool. This costs a second pass or disk proportional to the file, adds a source or storage capability,
   and still cannot roll back failed writes. **All-or-nothing even on write failure** needs an atomic store capability;
   the pinned API and `RemoteLedger` ([0076](../decisions/0076-a-far-read-is-a-remote-ledger-over-the-signed-in-connection.md))
   have none. No atomicity setting in this draft.
2. **May a later build reject valid spans or nesting beyond explicit ceilings?** Lean toward testing ceilings for one
   span's wire bytes and nesting, not the whole file (90%). It would reject otherwise legal inputs; the owner must
   approve what to reject and whether to report a distinct safe limit reason under `Malformed`. Calibrate against a
   memory budget and generated cases, not a guessed CI file size or an adapter-specific entry limit. The draft instead
   uses `O(current pull + nesting + one span)` working memory with no product cap or rejection path. One huge span or
   deep value can still exhaust memory. Absolute bounds without rejection need a different Store value/write contract.
   No new `[telemetry]` setting; if limits become configurable, decide their owner and defaults first.

## Generators

- (a) Independent expected `FinishedSpan`s and OTLP bytes: multiple resources/scopes (including empty arrays), all five
  kinds and default kind, valid IDs with uppercase variants, root and same-trace child, distinct sampled/cross-trace
  links, precise times on either side of `2^53`, both wire time representations, and status/error cases including
  interruption. Include attribute shapes at span, event and link, with safe siblings and a literal `<redacted>`.
- (b) Repartition the **encoded bytes**, not a JS string: one chunk, every single cut of a short fixture, byte at a time,
  random nonempty partitions of (a), empty chunks, and cuts inside UTF-8, `\u` escapes, escaped `"`/`\\`, names, numbers,
  and array/object punctuation. Use distinct byte and code-unit lengths.
- (c) Valid trace prefix then one changed guard at a time: wrong outer/known array shape, nonobject span, missing or
  invalid ID (including zero), bad parent or link ID, bad kind/status/flags type, bad timestamp/range, bad event/attribute
  shape, repeated routing key, lone/truncated UTF-8, invalid escape, broken separator, missing close, trailing garbage
  or next document, sibling signal envelopes, including malformed JSON inside otherwise skipped data. Place each applicable fault at the start
  and after a full span; try suffix and final span faults with prefix in the **same chunk** and in a later pull.
- (d) Generated source and fallible instrumented store: one independently allocated synthetic failure at a selected
  write (with a generated marker in its cause chain), Deferred barrier before the store answers, source counts/finalizer,
  hostile current span with unrelated IDs,
  and a delegating `write` probe that attempts an Effect span. Include a succeeding control and empty file envelope.
- (e) Lazy pull generator with fixed source batch/byte bounds, small spans and one giant resource/scope, then many
  resource/scope elements, and large ignored strings/arrays before and after the selected path. Scale total size by
  increasing item counts, not span size; separately vary span size and skipped nesting to account for the two
  size-relative terms, not to test a product cap. No fixture accumulates the file. The counting store checks a rolling count/digest
  and discards the span; it never calls `/memory.read` for the memory test.

## Laws and plants

| Law | Check and proof | Plant that turns it red |
| --- | --- | --- |
| I1. Keep one native-shaped record per valid span. | **Test**, shared `/test` via `/memory`: with (a), compare full independent records by ID, counts, and exact time, ordered links/events, plus absence of raw details and current IDs. `{}`, the explicit empty trace envelope and an unknown-only root each keep none. | Replace IDs with the importer context, drop a later scope, round nanoseconds, collapse links into parent, promote resource fields, retain exception text, lose `error.type`, or drop a supported sibling in (a). |
| I2. Bytes do not depend on the caller's split. | **Test**, shared suite: compare (a) and (b) across partitions for exit, kept records and raw byte size. | Decode each chunk independently, frame by line, or treat a quote in an escaped string as structure in (b). |
| I3. A malformed file really fails and exposes no input. | **Test**, shared suite and reader cases: (c) returns `Malformed`, no payload in its cause or rendered error, never writes an invalid span, validates EOF and ignored JSON. In this draft `/memory` observes the acknowledged prefix in both coalesced and split input, and no later span is offered. This asserts the draft behavior, not a public atomicity promise. Use an empty stream and a valid empty `resourceSpans` control. | Stop after the last good span, ignore EOF decoder flush, throw with parser excerpt, skip validation of ignored content, or feed the tokenizer in a way that loses a completed prefix on later bytes in (b)/(c). |
| I4. Await each write; expose the original reason and stop on failure. | **Test** with (d): a write barrier stops further consumption and write attempts; on the injected failure, get that exact `TelemetryUnavailable` and `reason`/`cause` by identity; no retry, no later write or pull; source closes. Failure with no competing input defect reaches the write guard. Interruption releases the scoped source. | Fork a write, drain ahead, swallow failure, replace its reason, retry or leak the source in (d). |
| I5. One safe ingest span, never a write span. | **Test**, shared suite: use a separate in-process observation tracer, not the target store's records as trace evidence. In (d) record tracer allocations and `References.TracerEnabled` within the decorated real write, which calls `Effect.withSpan("probe.write")`. Assert the same active tracer, `false` at every write, probe executes, zero probe allocations, one ingest allocation/end per call, exact success counts/bytes, and safe failure counters on malformed and write failure. Compare its attributes to the allowed numeric counters. Use an in-process tracer that observes the ended `status.exit`: require a failure for the failing write, with none of the caller wrapper, original reason/cause or synthetic marker (including in message, stack and rendered cause); assert raw caller error/reason identity separately per I4. Use an enabled tracer and disabled control, never a real exporter. | Remove only the write suppression, suppress the ingest span too, annotate with string length or file content, trace each successful write, or end the ingest span with the raw store error in (b)/(d). |
| I6. A larger file does not mean more live working data. | **Test** with (d)/(e), using the real reader/ingest path, not the memory store: assert one span at a time and bounded source backpressure, retained parser state and materialized span/queue size. Run the independent constrained-memory proof below. Check a huge shallow skipped value without buffering its text; separately vary one span's size and skipped nesting to account for their cost. | Join the file, buffer the one giant scope, accumulate skipped strings/keys, memoize every prior span, or use an unbounded output queue in (e). |
| I7. Preserve the API and package boundary. | **Type**: `tracer` still accepts the original `Store`, `/memory` is accepted by `ingest`, and declared ingest errors are exactly the two tags with no Ledger requirement. **Lint**: existing package `no-restricted-imports` covers all new core files, including type imports; keep them under `src/internal/` or extend the core override to a new root file. | Add a third typed failure or required service, change the old Store default, or import any `@kalfa/*` from new core code. No generator is needed. |

**Working memory proof:** give the bound in terms of the maximum incoming pull/backing buffers `C` (caller-owned),
walker nesting `D`, and the one retained span window `S`: extra live data is `O(C + D + S)` including UTF-8 scratch,
parsed/projected copies, and one in-flight write, independent of total bytes or span count. Slice while scanning, not
by queuing a copy of a large caller pull. Measure production counters at the places allocations/retentions happen;
assert a ceiling on high-water retained bytes/stack and pending records and account for backing buffers, not just view
lengths. Then run fixed-seed (e) twice in a fresh, single-fork Vitest worker on pinned Node, with calibrated
`--max-old-space-size` and `--expose-gc` on that worker and identical `C`, `D`, `S`: warm baseline, stream a small file
and a much larger file whose input and decoded span
volume each exceed the heap budget, verify count/digest, record peak/post-GC heap and `arrayBuffers`/external high-water
against baseline. Sample during traversal and stalled writes, not only after return. Record sizes, flags, headroom and
repeat results in the build receipt; set test bands from baseline plus the fixture's fixed `C`, `D`, and `S`, not from
a lucky RSS reading. Exercise at least the full-file, giant-scope and retained-record plants and show the check catches
each. A gated write proves that pulling stops, not heap size; GC and process measurements corroborate but do not replace
the retention invariant. Memory spent by a retaining store, a caller that already collected its file, and runtime noise
is not the importer bound. No host integration is needed: the worker uses generated bytes and an in-process store, no
service or file spool.

## Files

Expected implementation changes, not edits made by this plan:

| Path | Product lines expected | Job |
| --- | ---: | --- |
| `kalfa/telemetry/src/index.ts`, `src/internal/store.ts`, `src/internal/capture.ts` (within the same package) | 15–30 | Export ingest and errors, default the Store failure parameter and keep capture behavior. |
| `kalfa/telemetry/src/internal/ingest.ts` | 55–90 | Scoped pull, typed errors, safe file span exit, untraced writes. |
| `kalfa/telemetry/src/internal/otlpFile.ts` | 140–230 | Byte cursor, JSON path/framing, EOF and safe classification. |
| `kalfa/telemetry/src/internal/otlpSpan.ts` | 100–170 | Effect Schema input and narrow `FinishedSpan` projection. |
| `kalfa/telemetry/src/StoreTest.ts`, `src/Ingest.test-support.ts`, `src/internal/otlpFile.test.ts`, `src/internal/ingest.test.ts` (within the same package) | 0 | Split out named ingest laws and generators; run shared laws through existing memory harness, and targeted backpressure/memory and malformed cases with a non-retaining store. |

No new glossary words. Follow [`kalfa/telemetry/GLOSSARY.md`](../../kalfa/telemetry/GLOSSARY.md) for span, attribute,
parent, link and store. `Malformed` and `TelemetryUnavailable` are the ticket's names, not a new diagnostics protocol.

## Size

1. Projection and byte reader with generated decoding laws: two product files and one reader test, roughly 240–400
   product lines, 4–6 agent hours. No working-memory claim until its relevant laws are proved.
2. Store-compatible ingest and shared suite, including failure and trace probes: four product file edits and two test
   or support files, roughly 70–120 product lines, 3–4 agent hours. Prove the draft's observable prefix and relative
   memory bound in the same PR. Allow 1–2 agent hours for constrained-memory checks and plant evidence. A cap, replay,
   or atomic publication choice needs a revised cut and estimate before building it.

Build checks: package-owned lint, typecheck, and narrow Vitest laws through `pnpm --filter @kalfa/telemetry`, then the
repo's affected test/typecheck and `pnpm lint`. Include the one small and one large memory proof and the required plant
results with the acceptance evidence. Do not change root boundary rules to get a green check.

## Findings

- [#2221's offline try](https://github.com/kamp-us/tea-fabrika/issues/2221#issuecomment-7319997088) stopped before
  Vitest 5.1.2 resolved the literal `sdkPath`. It does not prove propagation or failure retention for real files. The
  actual build-file encoding and typical size from the future producer remain unmeasured; generated proof cannot
  answer either. Do not run another SDK or live artifact try here.
- [Draft #3139](https://github.com/kamp-us/tea-fabrika/pull/3139) records the existing B11 package-discovery failure
  ([#2501](https://github.com/kamp-us/tea-fabrika/issues/2501#issuecomment-7320334610)) and the lower retention hold.
  Local `pnpm lint` on Node 26.13.0 reproduced B11 in `lint:boundaries`; the outer check timed out in `lint:dead`.
  Neither hold is fixed here. The pinned `RemoteLedger.append` also declares refusals in addition to failures; a future
  adapter must address that seam. These are not evidence that this ingest design has run or shipped.
