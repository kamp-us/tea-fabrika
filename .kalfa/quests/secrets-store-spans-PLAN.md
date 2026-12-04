Plancheck-Version: 3

# Plan: @kalfa/secrets, a store's spans are children of the use's span (ticket 2687)

This is today's tooling, the kalfa packages (`kalfa/secrets/`), not `next/`. The ticket is
https://github.com/kamp-us/tea-fabrika/issues/2687. It lands as one pull request.

```ts
// The whole idea. kalfa/secrets/src/internal/use.ts, `ask`, before and after.
// Before: the start's context wins on every key both hold, its ParentSpan (the ended `secrets.layer` span) too.
Effect.suspend(port).pipe(Effect.provideContext(context), ...)
// After: the caller's context wins; the start's fills only what the caller does not hold, such as a store's needs.
Effect.updateContext(Effect.suspend(port), (caller: Context.Context<never>) => Context.merge(context, caller)).pipe(...)
```

## Doubts, at the top

- **The one call with doubt (80%): the caller wins on every key, a store's own services too.** The brief asks that nothing
  else change for a store's services. With this plan, a store still gets the services the start took whenever the caller
  does not hold them, which is every case in the package today. It changes in one case only: code that provides its own
  copy of a store's service around a use. Then the caller's copy wins, as in Effect's own `Cache`, `Pool`, `Resource` and
  `HttpClient.layerMergedContext`. No pure-Effect rule can keep the start's services and also give the caller its tracer
  and references: a `Context` cannot tell at run time which keys are a store's needs (`## Calls taken`, call 1). Law T3's
  class (s2) pins the chosen rule, so a later change is a decision, not an accident. If the lead wants the start's services
  to win, the fallback is option A below, which leaves the caller's tracer and references lost. The plan says why that is
  worse.
- **The ticket's proof is a little off.** Inside a store's port today, `Effect.currentSpan` does not fail. It gives the
  ended `secrets.layer` span. `annotateCurrentSpan` is a silent no-op on an ended span, and a span a store opens has
  `secrets.layer` as its parent, not none (`## Probe run while planning`). The fault and the fix are the same.

## Searched first

- `rg -il "secrets"`, `"parent span|parentspan"`, `"provideContext|context the (layer|start) took"` over `.kalfa/decisions`,
  `.kalfa/glossary`, `.kalfa/patterns`, `.kalfa/runbooks`, `kalfa/secrets`. Read:
  - [0063](../decisions/0063-every-kalfa-package-traces-every-step-and-spans-live-on-their-own-ledger-log.md): every
    kalfa package traces every step with Effect's own `Effect.withSpan` and `Effect.fn`. A store's spans that float under
    an ended start span break "every step is traced" in a trace viewer. This plan builds 0063; it decides nothing new.
  - [0057](../decisions/0057-secrets-checks-a-proof-is-for-this-secret.md): the proof checks run before any store is
    asked. Untouched: `ask` still runs after `prove`.
  - [effect-services-and-layers](../patterns/effect-services-and-layers.md): "compose, never build", and a service
    captures a needed service with `yield*`. Secrets cannot `yield*` its stores' needs one by one: they are a generic
    `Store.Needs<S>`, so it keeps a `Context`. That stays.
  - `kalfa/secrets/README.md`, `GLOSSARY.md`, the plans `kalfa-secrets-2110-PLAN.md` and `secrets-cloudflare-PLAN.md`.
    No note says which context a store's port runs in, beyond the comment above `fetchThrough` in
    `kalfa/secrets/src/CloudflareStore.test.ts:500-504`, which this plan rewrites.
- Ticket https://github.com/kamp-us/tea-fabrika/issues/2108 (Permissions guard on a fetch), open, will touch this package
  next. Its guard wraps the fetch from the outside and does not touch `ask`. This plan changes only `ask`'s body and its
  doc comment in `use.ts`, so the two meet in no line.
- The same shape elsewhere in `kalfa/`: `kalfa/transport/src/cloudflare/Gateway.ts:180`, `:201`, `:209`, `:358` and
  `Hibernation.ts:52` run effects with `Effect.provideContext(context)` taken at layer build. Hibernation's comment says
  it is on purpose (a Durable Object event has no caller). Gateway's layer is not built under a span of its own, so no
  wrong parent is proven there. Not a finding, but worth a glance from whoever next touches transport.

## Probe run while planning

Effect is 4.1.3 with a local patch (`pnpm-lock.yaml:373`, `patches/effect@4.1.3.patch`). The patch touches
`arbitrary/model.js` and `TestConsole` only, nothing about context or tracing.

Read in `node_modules/effect/dist/` (repo `Effect-TS/effect`, the version the lockfile names):

- `internal/effect.js:1390-1393`: `provideContext(self, context)` is `updateContext(self, Context.merge(context))`, and
  `Context.merge(self, that)` lets `that` win (`Context.js:702-706`, and the doc in `Context.d.ts:1523`). So
  `merge(caller, saved)`: the saved context wins on every key both hold.
- `internal/effect.js:572-605`: a fiber reads its span, tracer, tracer switch and log levels from its context into
  `fiber.cache` when its context changes. So a merge that lets the saved `Tracer.ParentSpan` win makes the store's current
  span the start's.
- `internal/effect.js:2905-2923`: `annotateCurrentSpan` does nothing on an ended span. `currentSpan` gives any span with
  `_tag: "Span"`, ended or not.
- `internal/effect.js:2860-2887`: `withSpan` and `Effect.fn` always provide `Tracer.ParentSpan` (a no-op span when the
  tracer is off), so inside `secrets.fetch` the caller always holds that key.
- `src/Secrets.ts:79` and `:91`: the start takes `Effect.context()` inside `Effect.withSpan("secrets.layer")`, so the
  saved context holds the `secrets.layer` span as its `ParentSpan`, and the start's stack frame, `Scope` and tracer.

Two scratch probes, run with node against that Effect, not kept (no repo file):

```text
// a port that reads currentSpan, annotates, opens "store.read"; the use is withSpan("secrets.fetch") under a watching tracer
today        current: secrets.layer/Ended   store.read parent: secrets.layer   fetch attrs: []               Need: start's
omit span    current: secrets.fetch/Started store.read parent: secrets.fetch   fetch attrs: [kalfa.probe]    Need: start's
caller wins  current: secrets.fetch/Started store.read parent: secrets.fetch   fetch attrs: [kalfa.probe]    Need: start's
caller wins, the caller holds its own Need                                                                    Need: caller's
// the start under a tracer of its own, the use under another
omit span    the caller's tracer saw: [secrets.fetch]               (store.read went to the start's tracer)
caller wins  the caller's tracer saw: [secrets.fetch, store.read]
// what Layer.build saves: the start's Tracer, a Reference the start set, and ParentSpan = secrets.layer
Layer.build saved: Tracer true, Mark "start", ParentSpan secrets.layer; a plain build saves a Tracer key too
```

The `ask` sketch below was type-checked with the repo's `tsc` (7.0.2, effect-tsgo 0.63.0) in a scratch folder: it
compiles, and the result's `R` is `never`.

## How others do it

- **Effect, the makers, for exactly this case.** A Layer that keeps its build context and runs a later effect with it lets
  the caller's context win: `Effect.updateContext(effect, (input) => Context.merge(saved, input))`.
  - `HttpClient.layerMergedContext` (`dist/http/HttpClient.js:1193`): "Creates an `HttpClient` layer and merges the layer
    construction context into client response effects". The closest match: a Layer, its build context, later calls.
  - `Cache.makeWith` (`dist/Cache.js:71`), `Resource.manual` (`dist/Resource.js:67`), `Pool.makeWithStrategy`
    (`dist/Pool.js:173`), `Socket` (`dist/socket/Socket.js:693`, `:816`), `EventLog` (`dist/eventlog/EventLog.js:454`,
    `:967`), `McpServer` (`dist/ai/McpServer.js:463`), `HttpApiMiddleware` (`dist/http-api/HttpApiMiddleware.js:259`).
  - `ScopedCache.make` (`dist/ScopedCache.js:65-68`, `:83`) does the same, then drops the caller's `ParentSpan` on
    purpose: its entries outlive the call and would keep the span alive. `ask` keeps nothing after the call returns
    (`updateContext` puts the old context back on exit, `internal/effect.js:1344-1354`), so that reason does not apply.
- **Erlang/OTP.** A `gen_server` keeps its own state (its resources), and trace context comes from the caller: the
  OpenTelemetry Erlang SDK passes the caller's context in the message and the server attaches it (`otel_ctx:attach`)
  before it starts a child span. From knowledge, not re-read this session: `opentelemetry.io` is not reachable from this
  session's network.
- **OpenTelemetry's Context spec.** The active span lives in the caller's current context, and a library starts its spans
  from the context current at the call, not one stored at setup. Same caveat as above.
- **Elm** has no tracing and no ambient context, so it gives no answer here.

All three agree: resources from the owner, trace context from the caller. The plain Effect way fits the stated goal
(0063), so nothing custom.

## The options, weighed

|                                                                                                          | A: drop `ParentSpan` from the saved context at start                                                                                                                           | B: the caller's context wins in the merge (picked)                        | C: the saved context wins, then put the caller's tracing keys back |
| -------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| Where                                                                                                    | `Secrets.ts:79`, `Context.omit(Tracer.ParentSpan)`                                                                                                                             | `use.ts`, `ask` only                                                      | `use.ts`, `ask`, with a list of keys                               |
| A store's span's parent                                                                                  | the use's span                                                                                                                                                                 | the use's span                                                            | the use's span                                                     |
| The caller's tracer                                                                                      | lost: the start always saves a `Tracer` key (probe), so a store's span goes to the start's tracer, unseen by a caller that set its own (`withTracer`, a test watch, a sampler) | kept                                                                      | kept if listed                                                     |
| The caller's references (log annotations, log level, span annotations, `withTracerEnabled`, trace level) | lost wherever the start set one                                                                                                                                                | kept                                                                      | kept if listed, and the list goes stale with every Effect release  |
| The caller's `Scope` and stack frame                                                                     | the start's (the layer's scope, `secrets.layer` frame)                                                                                                                         | the caller's when it holds one                                            | the start's unless listed                                          |
| A store's services                                                                                       | always the start's                                                                                                                                                             | the start's, unless the caller provides its own copy (Doubts)             | always the start's                                                 |
| Precedent                                                                                                | `ScopedCache` drops a span, for a different reason                                                                                                                             | Effect's own `HttpClient.layerMergedContext`, `Cache`, `Pool`, `Resource` | none found                                                         |

B is picked. A fixes only the span parent and leaves the brief's second watch item (the caller's tracer and references)
broken. C is a custom list with nothing to keep it true. B is one line, the makers' own idiom, and keeps `use.ts` small
for ticket 2108.

## The shape

Only `ask` changes. A sketch, type-checked as said above:

```ts
/**
 * Asks a store's port in the caller's fiber. The caller's context wins: its span, its tracer and its references reach the
 * store, so a store's spans are children of the use's span and a store's span note lands on it. The context the start took
 * gives only what the caller does not hold, such as what the store's ports need. This is how Effect's own
 * `HttpClient.layerMergedContext` and `Cache.makeWith` run a later effect. A port that throws when called, or inside its
 * Effect, is a defect of the call, and it is re-raised as a `StoreFailed` that holds the thrown error as a hidden cause.
 */
const ask = <A, R>(
  port: () => Effect.Effect<A, Errors.StoreFailed, R>,
  context: Context.Context<R>,
  unavailable: (reason: Errors.StoreFailed) => Errors.SecretsUnavailable,
): Effect.Effect<A, Errors.SecretsUnavailable> =>
  Effect.updateContext(Effect.suspend(port), (caller: Context.Context<never>) =>
    Context.merge(context, caller),
  ).pipe(
    Effect.mapError(unavailable),
    Effect.catchDefect((defect) =>
      Effect.die(new Errors.StoreFailed({ cause: Redacted.make(defect) })),
    ),
  );
```

- `Context` moves from a type import to a value import in `use.ts`.
- All four uses already call `ask` (`use.ts:98`, `:130-134`, `:177-181`, `:202-206`), so all four get it with no other
  change. No call site changes.
- `Secrets.ts` does not change. The saved context still holds the ended `secrets.layer` span, but the caller always holds
  a `ParentSpan` inside `Effect.fn` (`internal/effect.js:2887`), so it never wins. Omitting it as well would be a second
  rule for one fault, so no.
- No new type, Schema or union. No new domain word, so nothing for `kalfa/secrets/GLOSSARY.md`.

## One value traced: a fetch of `transport/turn-key` from a store that opens a span

1. The app starts `Secrets.layer` under its root tracer. Inside `secrets.layer`, the start saves its context: the store's
   need, the `Tracer`, `ParentSpan = secrets.layer` and the start's stack frame. The `secrets.layer` span ends.
2. A request handler, inside its span `app.request`, with `Effect.annotateLogs({ request: "r1" })`, fetches
   `transport/turn-key` with its proof.
3. `Effect.fn("secrets.fetch")` opens `secrets.fetch` under `app.request` and provides it as `ParentSpan`. The route and
   the proof check pass, and the name and store are noted on the span.
4. `ask` merges: the start's context, then the caller's on top. `ParentSpan` is `secrets.fetch`, the tracer is the
   caller's, the log annotation `request: r1` is there, and the store's need, which the caller does not hold, comes from
   the start.
5. The store's `read` opens `store.read`. Its parent is `secrets.fetch`, and it goes to the caller's tracer. A note the
   store puts on the current span lands on `secrets.fetch`. A log line it writes carries `request: r1`.
6. `read` answers `Found`. `updateContext` puts the caller's context back. The version is noted, `Fetched` is recorded,
   the value comes back. The trace reads `app.request` > `secrets.fetch` > `store.read`.

Today, step 5 gives `store.read` the parent `secrets.layer`, the note is dropped, and the log line loses `request: r1` if
the start had log annotations of its own.

## Generators

T3 draws its texts from `nameTexture` (`Secrets.test-support.ts`), so the store's need label and the reference value are
new each run and a planted fixed text fails. The classes are listed and every one is reached in every run, as T1 does
with its flows.

- **(u) the use**, each a different call site of `ask`: (u1) `fetch`, (u2) `sign`, (u3) `publicKey`, (u4) `publicKeys`.
- **(t) the start's tracer**: (t1) the start is built under the same tracer the use runs under (inside the watch, as
  C6 does); (t2) the start is built under a tracer of its own and the use under the watching one (as T1's flows build
  outside the watch, and as a start and a request differ in an app).
- **(r) a caller's reference**, a test `Context.Reference` `Mark` the store's port reads: (r1) the start set `Mark` and the
  caller set another value; (r2) only the caller set it; (r3) only the start set it.
- **(s) the store's own service**, a test `Context.Service` `Need` the port reads, given to the start: (s1) the caller holds
  none of it (the caller's context is `Context.pick(Secrets.Secrets)` of the built one, so `Need` reaches the store only
  through the start); (s2) the caller provides its own `Need` with another label.

Each guarded thing has a class that passes every earlier check and reaches it: (t2) is the only class that tells B from
A; (r1) is the only one that tells B from today on a reference; (s1) is the only one that shows the start's context is
still used at all, since every existing law's caller holds the store's needs through `Layer.provideMerge`
(`Fetch.test-support.ts:156`).

## Laws

| Law                                         | Kind                                    | Inputs                                                     | What it says                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | Plant that turns it red                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| ------------------------------------------- | --------------------------------------- | ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **T3** (new, `Fetch.test.ts`, beside T1)    | test, `it.effect.prop`, 25 runs, `SEED` | drawn texts, every class of (u) × (t) × (r) × (s) each run | For each use, the stand-in store's span `test.store.<port>` is in the caller's watch exactly once, its parent is the use's span (`secrets.fetch`, `secrets.sign`, `secrets.public-key`, `secrets.public-keys`) with the same trace id, and the use's span's parent is the caller's `app.request`. The use's span carries the store's note `test.store.port`. The store read `Mark` as the caller set it, or the start's in (r3). It read `Need` as the start gave it in (s1), and the caller's in (s2). The use still ends with no kalfa attribute besides T1's and T2's three. | (1) Today's `Effect.provideContext(context)`: red on every class (parent `secrets.layer`, no note, (r1) reads the start's `Mark`, (s2) the start's `Need`). (2) Option A, `Context.omit(Tracer.ParentSpan)` at start with today's merge: red on (t2) (the span goes to the start's tracer) and (r1). (3) Run the port on the caller's context alone (drop the saved context): red on (s1) (`Need` not found, a defect) and (r3). (4) Fix only `fetch`'s call: inline the new merge in `fetch` and keep the old `ask` for the key uses: red on (u2), (u3), (u4). (5) `Context.merge(caller, context)`, the order flipped back: red as plant 1. |
| **C6** (changed, `CloudflareStore.test.ts`) | test, as today                          | as today                                                   | Unchanged assertions: the spans are `secrets.layer` and `secrets.fetch`, and the Cloudflare store has none of its own. The comment above `fetchThrough` and the plant line change (`## Files`).                                                                                                                                                                                                                                                                                                                                                                                 | New plant line: "annotate the current span with `kalfa.secrets.item` in the store's `read`". It was green before this fix (the ticket's proof) and is red after it, through `kalfaOf`'s exact three keys. The old plant "add a span `secrets.cloudflare.read`" stays and stays red.                                                                                                                                                                                                                                                                                                                                                           |
| **C7**                                      | test, as today                          | as today                                                   | Unchanged. It shares `fetchedWell` with C6.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | As today.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| **T1**, **T2**                              | test, as today                          | as today                                                   | Unchanged, and they still pass: no store in them annotates or opens a span.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | As today.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |

T3 is red on main: plant 1 is main. The laws-and-build agent commits T3 red, then makes the `ask` change.

The stand-in store for T3, a sketch, defined in `Fetch.test.ts` beside T3 (it needs `declareKeyIn` from
`Sign.test-support.ts`, which imports `Fetch.test-support.ts`, so putting it in the support file would make a cycle):

```ts
// Sketch. One store with both ports, place "store", answering like spyStore and spySigning.
class Need extends Context.Service<Need, { readonly label: string }>()(
  "@kalfa/secrets/test/Need",
) {}
const Mark = Context.Reference<string>("@kalfa/secrets/test/Mark", {
  defaultValue: () => "unset",
});

/** What the store's port saw, in order. */
const seen: Array<{
  readonly port: string;
  readonly need: string;
  readonly mark: string;
}> = [];

const port = <A>(name: "read" | "sign" | "current", answer: A) =>
  Effect.gen(function* () {
    const need = yield* Need;
    const mark = yield* Mark;
    yield* Effect.annotateCurrentSpan("test.store.port", name);
    yield* Effect.void.pipe(Effect.withSpan(`test.store.${name}`));
    seen.push({ port: name, need: need.label, mark });
    return answer;
  });
```

(u3) and (u4) both call `current`, so the span name is `test.store.current` for both; T3 runs each use in its own
watch, so one span per watch still holds.

No lint and no type law: the code shape (`Effect.provideContext` of a saved context) has deliberate uses in
`kalfa/transport/src/cloudflare/Hibernation.ts:52`, and a blocking rule needs its false alarms measured first. No
host-only law: everything runs in memory.

Why not in the store laws (`StoreTest.ts`): those run a store's ports straight in the runner's context, with no `Secrets`
and no `ask`, so they cannot see nesting. The rule belongs to the core, beside T1, and holds for every store.

## Is this a setting?

No. Which context wins is not a choice an app makes. It is the one rule that makes 0063's traces true.

## What fact is lost if it is not recorded now

None is recorded or dropped by this change. Today, a store's span notes are lost and its spans are mis-parented as they
happen. No store makes either yet (the Cloudflare and memory stores make no span), so nothing has been lost so far.

## Files

| File                                        | Change                                                                                                                                                                                                                                                                                                                                                                                      | Product lines expected   |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------ |
| `kalfa/secrets/src/internal/use.ts`         | `ask`'s body (one line) and its doc comment; `Context` becomes a value import                                                                                                                                                                                                                                                                                                               | 6 to 10                  |
| `kalfa/secrets/src/Fetch.test.ts`           | T3 and its stand-in store; the header comment names T3                                                                                                                                                                                                                                                                                                                                      | 0 (about 130 test lines) |
| `kalfa/secrets/src/CloudflareStore.test.ts` | The comment above `fetchThrough` (`:500-504`) says a store's port runs in the caller's context over the start's, so a span it made would land under `secrets.fetch`, and the list would show it; the watch still covers the start to see `secrets.layer`. The C6 plant line (`:580`) as in the laws table. The assertion text "no span of the store's own" stays: it is true of this store. | 0 (about 6 test lines)   |
| `kalfa/secrets/README.md`                   | "A store's side": one bullet: a port runs in the caller's fiber, its spans are children of the use's span, it sees the caller's tracer and references, and the services it needs come from the start unless the caller provides its own, which wins as in Effect's `HttpClient.layerMergedContext`                                                                                          | 0 (about 4 prose lines)  |

`Secrets.ts`, `Store.ts`, the stores and `StoreTest.ts` do not change.

## Size

1. One slice, one pull request: T3 committed red, then the `ask` change, the Cloudflare test comments and the README
   bullet. About 10 product lines and 140 test lines, under one agent hour. Checks: `pnpm format`, `pnpm lint`, vitest on
   `kalfa/secrets/src/Fetch.test.ts`, `CloudflareStore.test.ts`, `Sign.test.ts`, then `turbo run test --affected`,
   `pnpm check`, `pnpm typecheck`.

## Calls taken

1. **B, the caller's context wins, over A and C** (80%). Why and what it costs: `## The options, weighed` and the doubt at
   the top. A `Context` holds its keys as strings with no way to ask which are a store's needs, and `ParentSpan` is a
   `Context.Service`, not a `Reference` (`dist/Tracer.js:63`), so no "references from the caller, services from the start"
   split exists in Effect's API.
2. **The law sits beside T1 in `Fetch.test.ts`, one law over all four uses** (90%). The rule is one rule of `ask`, so one
   law with (u) makes a fix on one call site red. `Fetch.test.ts` already reaches signing (F4 imports
   `Sign.test-support.ts`).
3. **`Secrets.ts` keeps its saved `ParentSpan`** (85%). It can never win inside `Effect.fn`. Dropping it too would be a
   second rule for one fault.
4. **C6 keeps "no span of the store's own"** (90%). It is a true fact of the Cloudflare store, which reads an env and
   calls nothing. Only its explaining comment was wrong.

## What this cannot tell us

- How a real exporter shows the nested spans. T3 watches with a wrapping tracer over Effect's native one, not OTLP or
  `@kalfa/telemetry`.
- Whether any future store wants the start's `Scope` rather than the caller's. No store uses a `Scope` today. With B, a
  store that acquires a resource per call ties it to the caller's scope when there is one, which seems right, but no law
  covers it.
- A store that forks a fiber which outlives the call would keep the caller's context, span included, alive. That is the
  `ScopedCache` reason. No store forks today.
- The OTP and OpenTelemetry citations were not re-read this session: their site is not reachable from this session's
  network.

## Open questions

- Caller's own copy of store service wins: ok? (Effect's way. Else option A, losing caller tracer/refs.)

## Findings

None outside the ticket. The transport's saved-context uses were checked (`## Searched first`) and no wrong parent is
proven there.
