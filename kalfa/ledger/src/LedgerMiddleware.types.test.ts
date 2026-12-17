// H1, H2 and H10, the shapes of a stamp: what a tag, its layer and `wrap` take and answer, and that what a layer requires shows in the types. They are checked by the
// compiler (`tsc`, and the root `typecheck`), not by a test run: each `@ts-expect-error` below is a mistake the plan names, and it must stay a compile error.
// The helpers hold the laws' lines and take their values as parameters, so no value is declared out of thin air, and each `it` only names its helper, so the
// file also runs under vitest by path.
import { expectTypeOf, it } from "@effect/vitest";
import { Context, Effect, Layer, Option, type Schema } from "effect";

import { type NewEntry, Revision } from "./Entry.ts";
import type { Failure } from "./Errors.ts";
import { Ledger, RemoteLedger } from "./Ledger.ts";
import * as LedgerMiddleware from "./LedgerMiddleware.ts";
import * as MemoryLedger from "./MemoryLedger.ts";

// The Effect language service reports the same mistakes as the compiler on the lines below that must not compile. Its next-line switch, set between a
// `@ts-expect-error` and its line, also hides the compiler's unused-directive error, so a refusal that starts to compile would pass unseen. So the two
// checks are off for this file, where every such line is a law and each still has its `@ts-expect-error`.
// @effect-diagnostics missingEffectContext:off
// @effect-diagnostics missingEffectError:off

/** Who asked, as a test's per-call service. */
class Caller extends Context.Service<Caller, { readonly name: string }>()("test/types/Caller") {}

/** A service no tag declares. */
class Stranger extends Context.Service<Stranger, { readonly name: string }>()(
  "test/types/Stranger",
) {}

class First extends LedgerMiddleware.Service<First>()("test/types/First", { slot: "first" }) {}

class Second extends LedgerMiddleware.Service<Second>()("test/types/Second", { slot: "second" }) {}

class Asked extends LedgerMiddleware.Service<Asked, { requires: Caller }>()("test/types/Asked", {
  slot: "asked",
}) {}

/** A fill that answers nothing for every entry. */
const nothing = Effect.succeed(() => Option.none());

/** A fill that answers who asked. */
const fromCaller = Effect.map(Effect.service(Caller), (caller) => () => Option.some(caller.name));

/** A fill that answers a stranger's name: a service the tag did not declare. */
const fromStranger = Effect.map(
  Effect.service(Stranger),
  (stranger) => () => Option.some(stranger.name),
);

// H1 (amended for 2086: `wrap` gives the RemoteLedger too). Plant: give the service a `stamp: Stamp` field (the exact keys line fails); let `fill` fail with `Failure` (the error line fails, and the
// failing-fill line compiles); type `wrap`'s requirements as `Ledger` alone (the exact layer line fails).
const shapes = (entry: NewEntry, failing: Effect.Effect<LedgerMiddleware.Fill, Failure>) => {
  // A stamp is exactly a plain function of an entry to an entry.
  expectTypeOf<LedgerMiddleware.Stamp>().toEqualTypeOf<(entry: NewEntry) => NewEntry>();

  // A tag's service has exactly `fill`: an Effect that cannot fail and needs nothing, of a function of an entry to its slot's value.
  expectTypeOf<keyof LedgerMiddleware.LedgerMiddleware>().toEqualTypeOf<"fill">();
  expectTypeOf<First["Service"]>().toEqualTypeOf<LedgerMiddleware.LedgerMiddleware>();
  expectTypeOf<Effect.Error<LedgerMiddleware.LedgerMiddleware["fill"]>>().toEqualTypeOf<never>();
  expectTypeOf<Effect.Services<LedgerMiddleware.LedgerMiddleware["fill"]>>().toEqualTypeOf<never>();
  expectTypeOf<Effect.Success<LedgerMiddleware.LedgerMiddleware["fill"]>>().toEqualTypeOf<
    (entry: NewEntry) => Option.Option<Schema.Json>
  >();

  // A tag class has a static `slot` of its literal name, and its own key.
  expectTypeOf(First.slot).toEqualTypeOf<"first">();
  expectTypeOf(Asked.slot).toEqualTypeOf<"asked">();
  expectTypeOf(First.key).toEqualTypeOf<"test/types/First">();

  // A fill that can fail is no fill.
  // @ts-expect-error a fill cannot fail
  const failed = LedgerMiddleware.layer(First, failing);

  // `wrap` needs the Ledger it wraps and each tag it is given, and nothing else, gives the Ledger and the RemoteLedger, and cannot fail.
  expectTypeOf(LedgerMiddleware.wrap(First, Second)).toEqualTypeOf<
    Layer.Layer<Ledger | RemoteLedger, never, Ledger | First | Second>
  >();
  expectTypeOf(LedgerMiddleware.wrap()).toEqualTypeOf<
    Layer.Layer<Ledger | RemoteLedger, never, Ledger>
  >();

  // One tag's stamp, read now, needs that tag.
  expectTypeOf(LedgerMiddleware.stamp(First)).toEqualTypeOf<
    Effect.Effect<LedgerMiddleware.Stamp, never, First>
  >();

  // The Ledger's service is unchanged by stamps.
  expectTypeOf<keyof Ledger["Service"]>().toEqualTypeOf<
    "append" | "read" | "wait" | "follow" | "streams" | "transaction"
  >();

  return [failed, entry];
};

it("H1 type: a stamp is exactly entry => entry, a tag's service is exactly fill (an Effect with no error and no requirement), a tag has a static slot of its literal name, a fill with an error is no call, and wrap answers Layer<Ledger | RemoteLedger, never, Ledger | each tag>", () => {
  // These compile-time laws need tsc, which the lead runs after build.
  expectTypeOf(shapes).toBeFunction();
});

// H2. Plant: type `layer`'s requirement as `never` (the exact layer line fails, and the program without `Caller` compiles); type `fill`'s requirement as
// `unknown` (the stranger line compiles).
const requirements = () => {
  // A layer needs exactly what its tag declares: a tag that declares nothing gives a layer that needs nothing.
  expectTypeOf(LedgerMiddleware.layer(Asked, fromCaller)).toEqualTypeOf<
    Layer.Layer<Asked, never, Caller>
  >();
  expectTypeOf(LedgerMiddleware.layer(Asked, nothing)).toEqualTypeOf<
    Layer.Layer<Asked, never, Caller>
  >();
  expectTypeOf(LedgerMiddleware.layer(First, nothing)).toEqualTypeOf<Layer.Layer<First>>();

  // A fill that needs a service its tag did not declare is no call.
  // @ts-expect-error the tag does not declare Stranger
  const stranger = LedgerMiddleware.layer(Asked, fromStranger);
  // @ts-expect-error a tag that declares nothing takes a fill that needs nothing
  const undeclared = LedgerMiddleware.layer(First, fromCaller);

  const program = Effect.flatMap(Effect.service(Ledger), (ledger) => ledger.transaction(() => 1));
  const wrapped = LedgerMiddleware.wrap(Asked).pipe(Layer.provide(MemoryLedger.layer()));
  const withTag = wrapped.pipe(Layer.provide(LedgerMiddleware.layer(Asked, fromCaller)));

  // Without the tag's layer the program still needs it.
  // @ts-expect-error the program needs Asked's layer
  const noTag = Effect.runSync(Effect.provide(program, wrapped));
  // With the tag's layer and without what it requires, the program still needs Caller.
  // @ts-expect-error the program needs Caller
  const noCaller = Effect.runSync(Effect.provide(program, withTag));

  // With both, it needs nothing.
  const both = Effect.provide(
    program,
    withTag.pipe(Layer.provide(Layer.succeed(Caller, Caller.of({ name: "the app" })))),
  );

  expectTypeOf(both).toEqualTypeOf<Effect.Effect<number, Effect.Error<typeof program>>>();

  return [stranger, undeclared, noTag, noCaller];
};

it("H2 type: what a layer requires shows in the types: layer(tag, fill) needs exactly what the tag declares, a fill that needs another service is no call, and a program on wrap without the tag's layer, or without what that layer requires, is no Effect that needs nothing", () => {
  // These compile-time laws need tsc, which the lead runs after build.
  expectTypeOf(requirements).toBeFunction();
});

// H10 (2086, after 2084 landed). Plant: type `wrap` as `Layer<Ledger, ...>` (its exact line fails, and the RemoteLedger program needs RemoteLedger); give
// `wrapRemote` a requirement of `Ledger` (its exact line fails, and the stub line needs a Ledger).
const remoteWraps = (stub: Layer.Layer<RemoteLedger>) => {
  // `wrap` gives both keys and needs the Ledger; `wrapRemote` gives the RemoteLedger and needs the RemoteLedger, and no Ledger.
  expectTypeOf(LedgerMiddleware.wrap(First, Asked)).toEqualTypeOf<
    Layer.Layer<Ledger | RemoteLedger, never, Ledger | First | Asked>
  >();
  expectTypeOf(LedgerMiddleware.wrapRemote(First, Asked)).toEqualTypeOf<
    Layer.Layer<RemoteLedger, never, RemoteLedger | First | Asked>
  >();

  const firstLayer = LedgerMiddleware.layer(First, nothing);
  const reading = Effect.flatMap(Effect.service(RemoteLedger), (ledger) =>
    ledger.wait("s", Revision.make(0)),
  );

  // Read code that asks for the RemoteLedger behind `wrap` needs nothing more.
  const behindWrap = Effect.provide(
    reading,
    LedgerMiddleware.wrap(First).pipe(Layer.provide(Layer.merge(MemoryLedger.layer(), firstLayer))),
  );

  expectTypeOf(behindWrap).toEqualTypeOf<Effect.Effect<Revision, Failure>>();

  // `wrapRemote` over a stub that gives only the RemoteLedger needs nothing more.
  const overStub = Effect.provide(
    reading,
    LedgerMiddleware.wrapRemote(First).pipe(Layer.provide(Layer.merge(stub, firstLayer))),
  );

  expectTypeOf(overStub).toEqualTypeOf<Effect.Effect<Revision, Failure>>();

  // A program that asks for the Ledger is no program on `wrapRemote`: it gives no Ledger.
  const writing = Effect.flatMap(Effect.service(Ledger), (ledger) => ledger.transaction(() => 1));
  const onStub = LedgerMiddleware.wrapRemote(First).pipe(
    Layer.provide(Layer.merge(stub, firstLayer)),
  );
  // @ts-expect-error wrapRemote gives no Ledger
  const noLedger = Effect.runSync(Effect.provide(writing, onStub));

  return [noLedger];
};

it("H10 type: wrap gives the Ledger and the RemoteLedger and needs the Ledger, wrapRemote gives the RemoteLedger and needs the RemoteLedger and no Ledger, read code behind either needs nothing more, and a Ledger program on wrapRemote is no call", () => {
  // These compile-time laws need tsc, which the lead runs after build.
  expectTypeOf(remoteWraps).toBeFunction();
});
