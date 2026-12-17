# Plan: kalfa/cli, a store whose tracer throws changes nothing (ticket 2748)

This is the kalfa packages, the package `kalfa/cli` (`@kalfa/cli`): neither today's frozen version nor `next/`. The ticket
is https://github.com/kamp-us/tea-fabrika/issues/2748. It was found while settling the doubt
https://github.com/kamp-us/tea-fabrika/issues/2445, whose first comment holds the probe. Words: `kalfa/cli/GLOSSARY.md`
(**Store**, **Warning line**, **Exit code**).

`kalfa/cli/src/internal/store.ts:6` and `kalfa/cli/README.md:116` promise: "A store that is broken changes neither what
the run prints nor its exit code." A store whose tracer throws from `span()`, `end()` or `attribute()` breaks it today. The
probe shows a run that ends 0 with no store ending 2, or `main` dying, which its type (`Effect<0 | 1 | 2, never, ...>`)
says cannot happen. The lead's call settles the open call at `.kalfa/quests/kalfa-cli-core-PLAN.md:54`: guard the tracer
in `around`; do not narrow the promise.

The fix: `around` hands the run a guarded copy of the store's tracer. Effect only ever holds a span of ours. Each call
on it is passed on to the store's own span inside `try`, and a throw there is dropped. About 50 product lines, all in
`kalfa/cli/src/internal/store.ts`, plus two lines of README.

```ts
// The whole idea, a sketch, not type-checked. kalfa/cli/src/internal/store.ts, in `around`:
Option.match(given, { onNone: () => run, onSome: (each) => Effect.withTracer(run, guard(each)) });

// $ kalfa leak check   (with a store whose span() throws for cli.run)
// stdout, stderr and the exit code: the same as with no store
// the store got cli.find, cli.load, cli.command, cli.print and cli.exit, each ended, each with no parent, then closed
```

## Calls under 80%, read these first

Each picks how the code does what the ticket and the lead's call already say. The plan takes each lean and goes on.

- **The store sees only its own spans as parents (70%).** When Effect asks for a child of a span we hold, the guard
  hands the store the span the store made, not ours. When the store threw as it made the parent, the child goes to the
  parent's own nearest parent the store made, or to none. So the store's tree is made only of spans it made. Why:
  `@effect/opentelemetry`'s span checks `parent instanceof OtelSpan` to pick up the real OpenTelemetry span
  (`node_modules/@effect/opentelemetry/src/OtelTracer.ts:473` and `:651-658`), so a store built on it would lose its
  real parents if it got ours. The other way, handing the store the dropped span as a parent, is what OpenTelemetry's
  own non-recording span does (from memory): children point at a span id the store never got. Cost of the lean: one
  small union and one function, about 10 lines. Separable: only `forStore` changes, and K31's parent check.
- **A store's `context` hook is passed on as it is, not guarded (75%).** Effect calls a tracer's optional `context`
  around every step of every fiber (`node_modules/effect/src/internal/effect.ts:707-709`), and the hook itself runs the
  step. A `try` around it cannot tell the store's throw from the run's own, and catching then running the step again
  would run it twice. So it is left alone, and the promise does not cover a store whose `context` hook throws. No store
  here has a hook. The hook sees our span in `fiber.cache.span`; it reads ids from a span it did not make, which
  `@effect/opentelemetry` already does through `makeSpanContext` (`OtelTracer.ts:657-658`), and our span carries the
  store's own ids (the next call). What settles it: the lead's read. Separable: one line, `context: store.context`.

## How others do it

Read, unless marked "from memory".

- **Erlang/OTP `logger` (from memory).** A handler whose callback crashes is removed from the configuration, a line
  says so, and the program goes on. Taken: a fault in the place that records never stops the program. Not taken:
  removing the store after its first throw. The ticket names a guard per call, and the probe's cases where only one
  span name throws (`cli.find`) would lose every other span for one bad one.
- **Elm.** No tracing; nothing to take.
- **OpenTelemetry's error handling rule (from memory, not fetched).** The spec's error handling page says an
  implementation must not throw unhandled exceptions at run time, and an exporter's failure never fails the program.
  Taken: the guard is that rule for a store we load but did not write.
- **Effect 4.1.3, read in `node_modules/effect/src/internal/effect.ts`.** `makeSpanUnsafe` (`:6087-6150`) calls
  `tracer.span(...)` and then `span.attribute(...)` with no guard; `endSpan` (`:6243-6251`) reads `span.status._tag` and
  calls `span.end(...)`; `annotateCurrentSpan` (`:6361-6377`) reads `status` and calls `attribute`; `tracerLogger`
  (`:7007-7025`) calls `event`. Effect itself never calls `addLinks`. Effect's no-op span (`:6050-6077`) is how Effect
  gives a span that records nothing. Taken: Effect reads `status`, `parent`, `annotations`, `sampled` and `_tag` of the
  span it holds, so those must be ours and never the store's.
- **Effect's `Tracer.NativeSpan`, read in `node_modules/effect/src/Tracer.ts:705-790`.** A stable class that keeps its
  own status, attributes, events and links, and ignores a call after it has ended. Taken: our span extends it, so
  everything Effect reads is plain data of ours.
- **The repo.** `try/catch` sits in product code already (`kalfa/identity/src/internal/ed25519.ts`,
  `kalfa/ledger/src/MemoryLedger.ts`); the root `.oxlintrc.json` turns on no rule against it. `Effect.try` does not fit:
  the span calls are plain synchronous calls Effect makes from inside its own run loop, not Effects. No helper in the
  repo, Effect or npm wraps a tracer; `rg -n "Tracer.make" kalfa next/packages` finds only stores and test tracers.

## What is settled

- `rg -il "tracer|span store|kalfa.spans"` and `rg -il "never fail|swallow|broken store|exporter"` over
  `.kalfa/decisions`, `.kalfa/glossary`, `.kalfa/patterns`, `.kalfa/runbooks`: decisions 0063 and 0079, and the
  patterns `effect-swallowed-failures-leave-a-trace.md`, `effect-errors-keep-their-cause.md`,
  `effect-services-and-layers.md`, `effect-tests-run-in-it-effect.md`, `effect-differences-say-why.md`. Read each.
- Decision 0079 point 2: with the app out of reach "the spans are dropped and the command still runs". A tracer that
  throws is a store that cannot do its job, so the same rule holds.
- `effect-swallowed-failures-leave-a-trace.md` asks for a record before a drop. It is scoped to `next/`, and
  `store.ts:6` and `:98` already give the reason for this package: "the only place to record that a store failed ... is
  the store that failed." So the guard drops without a word, as a failed build does, and K27 already holds standard
  error to the run with no store. The comment beside each `catch` says so (`effect-differences-say-why.md`).
- `kalfa/cli/tsconfig.json` sets `erasableSyntaxOnly`, so the class declares its field and sets it in the constructor:
  no `constructor(readonly given: Given)`.

## The shape

A sketch, not type-checked. All in `kalfa/cli/src/internal/store.ts`; nothing new is exported from the package.

```ts
import { Data, Option, Tracer } from "effect";

// What a span Effect holds stands for in the store: the span the store made, with its ids read once, or none, when the
// store threw as it made the span or as its ids were read. `parent` is where that span's children go in the store's tree.
type Given = Data.TaggedEnum<{
  Made: { readonly span: Tracer.Span; readonly spanId: string; readonly traceId: string };
  Dropped: { readonly parent: Option.Option<Tracer.AnySpan> };
}>;

const Given = Data.taggedEnum<Given>();

type SpanOptions = Parameters<Tracer.Tracer["span"]>[0];

// Calls the store's span, and drops a throw: the only place to say a store failed is the store that failed.
const quietly = (given: Given, call: (span: Tracer.Span) => void): void => {
  if (given._tag === "Dropped") {
    return;
  }

  try {
    call(given.span);
  } catch {
    // Dropped on purpose, as a build that fails is.
  }
};

// The store's own span for a span Effect holds: the one it made, or, for one it threw for, that span's place in its tree.
// A span that is not ours (an external span from a parent process) goes to the store as it is.
const forStore = (span: Tracer.AnySpan): Option.Option<Tracer.AnySpan> =>
  span instanceof Guarded
    ? Given.$match(span.given, {
        Made: ({ span }) => Option.some(span),
        Dropped: ({ parent }) => parent,
      })
    : Option.some(span);

// A link to a span the store threw for is left out: the store has no span to point at.
const linksForStore = (links: ReadonlyArray<Tracer.SpanLink>): Array<Tracer.SpanLink> =>
  links.flatMap((link) =>
    Option.match(forStore(link.span), { onNone: () => [], onSome: (span) => [{ ...link, span }] }),
  );

/** The span Effect holds in place of the store's. Effect reads only this one; each call is passed on to the store's span. */
class Guarded extends Tracer.NativeSpan {
  readonly given: Given;

  constructor(options: SpanOptions, given: Given) {
    super(options);
    this.given = given;
  }

  // The store's ids, so a handler that hands a trace on hands on the store's.
  override get spanId(): string {
    return this.given._tag === "Made" ? this.given.spanId : super.spanId;
  }

  override get traceId(): string {
    return this.given._tag === "Made" ? this.given.traceId : super.traceId;
  }

  // Ended here first: Effect reads this span's status, so a store whose `end` throws is never ended twice.
  override end(endTime: bigint, exit: Exit.Exit<unknown, unknown>): void {
    if (this.status._tag === "Ended") {
      return;
    }

    super.end(endTime, exit);
    quietly(this.given, (span) => span.end(endTime, exit));
  }

  override attribute(key: string, value: unknown): void {
    if (this.status._tag === "Ended") {
      return;
    }

    super.attribute(key, value);
    quietly(this.given, (span) => span.attribute(key, value));
  }

  // `event` and `addLinks` the same way; `addLinks` passes `linksForStore(links)` on.
}

/**
 * The store's tracer, guarded: a throw as it makes a span drops that span, and a throw in a call on a span drops that
 * call. The run goes on as it would with no store.
 */
export const guard = (store: Tracer.Tracer): Tracer.Tracer =>
  Tracer.make({
    span(options) {
      const parent = Option.flatMap(options.parent, forStore);

      try {
        const span = store.span({ ...options, parent, links: linksForStore(options.links) });

        // The ids are read here, inside the same `try`: a getter that throws is a span the store could not make.
        return new Guarded(
          options,
          Given.Made({ span, spanId: span.spanId, traceId: span.traceId }),
        );
      } catch {
        // Dropped on purpose: this span is not sent, and its children go to its parent's place in the store's tree.
        return new Guarded(options, Given.Dropped({ parent }));
      }
    },
    // Not guarded: Effect runs every step of the fiber inside it, so a catch here could not tell the store's throw from
    // the run's own. See the call at the top of the plan.
    context: store.context,
  });
```

`around` changes in one place: `onSome: (each) => Effect.withTracer(run, guard(each))`. The header comment of
`store.ts` and the doc comment of `around` add "or whose tracer throws" beside "fails to build or to close".

Calls that only pick how the code does what the ticket says, each decided here:

- One guard per call, as the ticket says, never "drop the store after its first throw". 85%.
- Our span extends `Tracer.NativeSpan` and keeps its own status, attributes, events and links; the store's span only
  receives calls. Effect reads nothing of the store's. 80%. The cost is a second copy of each span's attributes in memory,
  for one run of a command.
- The store's ids are read once, inside `span()`'s `try`. A getter that throws is a span the store could not make. 80%.
  The other way, a guarded getter on each read, gives a span whose id can change between reads.
- A call after our span has ended is not passed on, as `NativeSpan` ignores one. 90%: Effect never makes such a call.
- `guard` is exported from `internal/store.ts` (not from the package) so K31 can drive it with Effect's own span calls
  and with the calls only a handler makes (`event`, `addLinks`). 85%.

## One value traced

`kalfa leak check` in a repo whose store's tracer throws in `span()` for `cli.run` only, base `finish/mixed`.

1. `main` reads the manifests, picks the store, loads its `layer`. `around` builds it; the context holds the store's
   tracer `T`. The run runs under `guard(T)`.
2. Effect opens `cli.run`: `guard(T).span({ name: "cli.run", parent: none, ... })`. `forStore` is not needed (no
   parent). `T.span` throws. Effect gets `Guarded(cli.run, Dropped { parent: none })`. `run.ts:105`'s
   `annotateCurrentSpan("kalfa.cli.version", ...)` reaches `Guarded.attribute`: kept on our span, not passed on.
3. Effect opens `cli.find` with parent `Some(Guarded cli.run)`. `forStore` gives `Dropped.parent`, none. `T.span` makes
   the store's span `F` with no parent. Effect gets `Guarded(cli.find, Made { span: F, ... })`.
4. `cli.load`, `cli.command`, the handler's `handler.act`, each `cli.print` and `cli.exit` go the same way: a child of a
   `Made` span gets the store's span as parent, a child of `cli.run` gets none.
5. Each span ends: our status is `Ended` first, then `F.end(...)` runs. `cli.run` ends: nothing is passed on.
6. The scope closes and the store's closing step runs. It holds every span but `cli.run`, each ended. Standard output,
   standard error and the exit code are those of the same repo with `kalfa.spans` taken off.

## Generators

New classes, each a store built by `makeStore` in `kalfa/cli/src/store.test-support.ts` with a new `throws` spec: which
call throws, and on which spans. Letters (k), (m), (r), (s), (u), (v) and (w) are free in K9 and K26 to K30 (the core plan
uses a to j, l, n to q and t).

- (k) a tracer whose `span()` throws: for every span, and only for `cli.find`, only for `cli.run`, only for `cli.exit`.
- (m) a span whose `end()` throws: for every span, and only for `cli.find`, `cli.run`, `cli.exit`.
- (r) a span whose `attribute()` throws: for every span, and only for `cli.run` (`run.ts:105`), `cli.exit` (`run.ts:92`)
  and `cli.load` (`load.ts:13`). `cli.find` is left out of (r): no code annotates it, so a throw there is never reached.
- (s) a span whose `event()` throws, and one whose `addLinks()` throws. Nothing in a `kalfa` run calls either (the probe
  saw `event` never called), so only K31 reaches them, through a handler-like program.
- (v) a span whose `spanId` or `traceId` getter throws, for every span and for one: the ids are read in `span()`'s
  `try`, so the store's span is dropped there. Only K31 reaches it: nothing in a run reads a span's ids.
- (u) for K31, the places a span's parent and links come from: a parent the store made; a parent the store threw for,
  whose own parent it made, and one whose parent is none; an external span (`Tracer.externalSpan`) as the root's parent;
  a link to each of the three. Each reaches a different branch of `forStore`.
- (w) for K31, a span a program ends by hand (`span.end(...)` on `Effect.currentSpan`) before Effect ends it. It reaches
  the `status._tag === "Ended"` check with a store whose `end()` throws.

(k), (m) and (r) are crossed in K27 with the four ways a run goes on that K27 already draws (`GOING_ON` in
`kalfa/cli/src/store.test.ts:47`: `finish/mixed`, `fail/message`, `parse/unknown-flag`, `help/root`), rotated by the seed
as every other K27 class is.

## Laws

| Law                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | Kind | Inputs                                                                                              | Plant: the wrong rule, and what goes red                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | File                                                             |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---- | --------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| K27, grown: for (k), (m) and (r), standard output, standard error and the exit code all equal the same repo's run with no store; the store's Layer began to build once and its closing step ran once. 100 runs, every class listed in `BROKEN_IDS` reached                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | test | Effect Arbitrary: the existing `seed`, every class applied to each seed                             | (k) (m) (r) remove `guard` from `around`: the probe's rows come back, `main` dies or the exit code is 2, red; (m) guard only `span()`: the `m/*` rows die, red; (r) guard `span()` and `end()` but not `attribute()`: the `r/*` rows die, red                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | kalfa/cli/src/store.test.ts, kalfa/cli/src/store.test-support.ts |
| K31, the guard: a program run under `guard(store)` (nested `Effect.withSpan` from a tree the seed draws, `annotateCurrentSpan` at each node, `event` and `addLinks` on `Effect.currentSpan`, a creation link through `Effect.linkSpans`, the root under `Effect.withParentSpan(externalSpan)` for one class) ends with its own value, never a defect; the store got every span it did not throw for in `span()` or its ids, with the same names; each such span's parent is the nearest one up the tree that the store made, or the external span, or none; each attribute, event and link reached the store's span unless the store threw for that call; each link the store got points at a span it made or at the external span; each store span got `end` exactly once. 100 runs, every class reached | test | Effect Arbitrary: the existing `seed`; (k), (m), (r), (s), (u), (v), (w), each applied to each seed | (k) take the `try` out of `span()`: the program dies, red; (k) hand the store Effect's parent as it is: a store span's parent is not one it made, red; (k) give a dropped span's children the dropped span as parent: the parent is not one the store made, red; (v) read the ids after the `try`: the program dies, red; (m) read `status` from the store's span: the store's span of the (w) node, whose `end` threw before it ended, gets `end` twice, red; (r) drop the store after its first throw: the spans after it are missing, red; (s) leave `event` or `addLinks` unguarded: the program dies, red; (s) (u) pass a link's span on as it is: the store's link points at a span it did not make, red; (u) map an external parent to none: the root's parent is missing, red | kalfa/cli/src/store.test.ts                                      |

Both laws use generated inputs, as every store law does. K31 is a test, not a type or a lint rule: the fault is a throw
at run time from code we load and did not write. No law is host-only: all run in memory on every pull request.

K9 and K28 are unchanged and must stay green. K9 checks that every span is made by the store's tracer and that parents
link by `spanId` (`ancestors` in `kalfa/cli/src/run.test-support.ts:432`); with the guard, the store gets its own spans
as parents, so K9 holds as it is. If K9 goes red, the parent mapping is wrong, not K9.

## Files

| File                                | Owner | Product lines expected | Change                                                                                                                                                                                                                       |
| ----------------------------------- | ----- | ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| kalfa/cli/src/internal/store.ts     | build | 50                     | `Given`, `quietly`, `forStore`, `linksForStore`, `Guarded`, `guard`; `around` runs under `guard(each)`; the header and `around`'s doc comment name a tracer that throws                                                      |
| kalfa/cli/README.md                 | build | docs                   | "The store", the bullet at line 116: "One whose Layer fails to build or to close, or whose tracer throws, is dropped without a word"; a throw drops only that span or that call, and a store's `context` hook is not guarded |
| kalfa/cli/src/store.test-support.ts | tests | tests                  | `makeStore` takes a `throws` spec; `brokenStores` and `BROKEN_IDS` gain (k), (m), (r)                                                                                                                                        |
| kalfa/cli/src/store.test.ts         | tests | tests                  | K27's plant comment grows; new K31                                                                                                                                                                                           |

No change to `run.ts`, `bin.ts`, `print.ts` or the glossary. The README change is prose, not a code block, so
`kalfa/cli/src/README.types.test.ts` and `Package.test.ts` (K16) need no change.

## Size

1. The guard: about 50 product lines in `kalfa/cli/src/internal/store.ts`, two README lines, K27's new classes (about
   40 test lines) and K31 (about 120 test lines). It lands whole: K27's new rows are red without the guard.

About 2 agent hours for laws, build and review, 80% sure. The doubt is K31's program: driving `event`, `addLinks`, links
and an external parent through Effect may take a round to get the expected tree right.

## New names

- `Given` (`Made`, `Dropped`), `Guarded`, `guard`, `quietly`, `forStore`, `linksForStore`: code names inside
  `internal/store.ts`, none exported from the package. No caller of the `kalfa` command sees them, so no glossary entry:
  `kalfa/cli/GLOSSARY.md` holds only words a caller sees.
- `K31`: the next free law id in `kalfa/cli` (K30 is the highest, in `bin.integration.test.ts`).
- Class ids `k/*`, `m/*`, `r/*` in `BROKEN_IDS`, and K31's own.

## Records

- `kalfa/cli/README.md`: the bullet named in Files.
- No decision record: the lead's call and decision 0079 settle the choice, and it is one function, easy to reverse.

## What this cannot tell us

- A store whose `context` hook throws: not guarded and not drawn (the call at the top).
- How a real store behaves under the guard: no `kalfa.spans` package exists yet. The parent mapping is argued from
  `@effect/opentelemetry`'s source, not run against it.
- A store that throws from a getter other than its ids (say `status` or `attributes`): Effect never reads those of the
  store's span once the guard is in, so nothing would call them; no law draws one.
- A store whose span calls are slow rather than throwing: the guard bounds no time.

## Open questions

None for the owner. The two calls at the top are the lead's to read.

Unresolved, for the lead:

- Parent of a dropped span's child = nearest made ancestor, ok? (70%)
- Leave `context` hook unguarded, ok? (75%)

## Findings

1. **The core plan still says the tracer is not guarded.** `.kalfa/quests/kalfa-cli-core-PLAN.md:54-59` (the call) and
   `:385` ("A tracer that throws inside a span call during the run ... no class draws one") read as open. This plan,
   once approved, settles both. Proof: read them on main. Whoever lands this updates those lines or leaves the old plan
   as a record of its time; the lead's call.
2. **`bin.ts` answers 2 with nothing printed when `main` dies.** The probe read it from `bin.ts`'s `teardown`, not run as
   a process. With the guard, the probe's deaths go away, but any other defect that escapes `main` still ends silent.
   Proof: the 2445 probe comment, "bin.ts then ends 2 with nothing printed". Not checked further here.
