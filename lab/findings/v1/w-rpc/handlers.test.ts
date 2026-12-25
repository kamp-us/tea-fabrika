/**
 * Experiment 2. Handlers by upstream: `group.toLayer` and `group.accessHandler` in place of the stand-in's `Handlers`,
 * `Implementation` and `NoMore`. Most of this file is checked by the compiler: `npx tsc --noEmit -p findings/v1/w-rpc`.
 */
import { Context, Effect, Layer, Schema } from "effect";
import { Rpc, RpcGroup, RpcMiddleware } from "effect/rpc";
import { describe, expect, it } from "vitest";

import type { State, Step } from "../../../candidates/joined/kalfa/index.ts";

type InStep = Step.CurrentStep | State.CurrentProcess;
/**
 * The kernel's step, said in upstream's words: a middleware that PROVIDES the step to the handlers under it. It has no
 * code of its own. The kernel is its code.
 */
class KalfaStep extends RpcMiddleware.Service<KalfaStep, { provides: InStep }>()("KalfaStep") {}

class Missing extends Schema.TaggedError<Missing>()("Missing", { id: Schema.Int }) {}
const Note = Schema.Struct({ id: Schema.Int, text: Schema.String });
const plain = RpcGroup.make(
  Rpc.make("save", { payload: { text: Schema.String }, success: Note }),
  Rpc.make("archive", { payload: { id: Schema.Int }, success: Note, error: Missing }),
);
const inputs = plain.middleware(KalfaStep);

/** Something only a step can give. */
declare const write: (text: string) => Effect.Effect<number, never, InStep>;

// ---- the control: a full, right set of handlers ----
const good = inputs.toLayer({
  save: ({ text }) => Effect.map(write(text), (id) => ({ id, text })),
  archive: ({ id }) => Effect.fail(new Missing({ id })),
});
// With the middleware on the group, the Layer needs nothing: upstream took the step out of its needs.
const _needsNothing: Layer.Layer<Rpc.ToHandler<RpcGroup.Rpcs<typeof inputs>>, never, never> = good;

// ---- without the middleware, the step leaks into the Layer's needs, where it can never be given ----
const leaky = plain.toLayer({
  save: ({ text }) => Effect.map(write(text), (id) => ({ id, text })),
  archive: ({ id }) => Effect.fail(new Missing({ id })),
});
// @ts-expect-error the Layer asks for the step at build time
const _leaks: Layer.Layer<Rpc.ToHandler<RpcGroup.Rpcs<typeof plain>>, never, never> = leaky;

// ---- a missing handler is refused by upstream ----
// @ts-expect-error `archive` has no handler
inputs.toLayer({ save: ({ text }) => Effect.succeed({ id: 1, text }) });

// ---- a wrong answer and an undeclared failure are refused by upstream ----
inputs.toLayer({
  // @ts-expect-error the answer is not a Note
  save: () => Effect.succeed("no"),
  archive: ({ id }) => Effect.fail(new Missing({ id })),
});
inputs.toLayer({
  // @ts-expect-error `save` declares no failure
  save: ({ text }) => Effect.fail(new Missing({ id: text.length })),
  archive: ({ id }) => Effect.fail(new Missing({ id })),
});

// ---- SMALLEST COUNTEREXAMPLE: an undeclared handler is NOT refused by upstream ----
// No error here, and that is the finding. `NoMore` has no upstream twin.
const extra = inputs.toLayer({
  save: ({ text }) => Effect.succeed({ id: 1, text }),
  archive: ({ id }) => Effect.fail(new Missing({ id })),
  neverDeclared: () => Effect.succeed(1),
});
/** Four lines of ours put the refusal back, on top of upstream's types. */
const strict = <R extends Rpc.Any, H extends RpcGroup.HandlersFrom<R>>(
  group: RpcGroup.RpcGroup<R>,
  handlers: H & { readonly [K in Exclude<keyof H, R["_tag"]>]: never },
) => group.toLayer(handlers as H);
strict(inputs, {
  save: ({ text }) => Effect.succeed({ id: 1, text }),
  archive: ({ id }) => Effect.fail(new Missing({ id })),
  // @ts-expect-error never declared
  neverDeclared: () => Effect.succeed(1),
});

describe("handlers by upstream", () => {
  it("run time: `accessHandler` gives back a handler built by `toLayer`, and the step given at CALL time reaches it", async () => {
    const Fake = Context.Service<{ readonly n: number }>("fake-step");
    const group = RpcGroup.make(Rpc.make("next", { success: Schema.Int }));
    const layer = group.toLayer({ next: () => Effect.map(Effect.service(Fake), ({ n }) => n + 1) });
    const options = {
      client: undefined,
      requestId: 0,
      remoteParentSpan: undefined,
      headers: {},
    } as never;
    const answers = await Effect.runPromise(
      Effect.gen(function* () {
        const next = yield* group.accessHandler("next");
        // Two calls, two "steps": the service is not frozen at build time.
        const one = yield* Effect.provideService(
          next(undefined, options) as Effect.Effect<number>,
          Fake as never,
          { n: 1 } as never,
        );
        const two = yield* Effect.provideService(
          next(undefined, options) as Effect.Effect<number>,
          Fake as never,
          { n: 10 } as never,
        );
        return [one, two];
      }).pipe(Effect.provide(layer as Layer.Layer<any>)) as Effect.Effect<Array<number>>,
    );
    expect(answers).toEqual([2, 11]);
  });

  it("COUNTEREXAMPLE: `accessHandler` provides the context of BUILD time over the one of call time. A service that is there at build, as the kernel's `CurrentProcess` may be, wins over the step's", async () => {
    const Fake = Context.Service<{ readonly n: number }>("fake-step");
    const group = RpcGroup.make(Rpc.make("next", { success: Schema.Int }));
    const layer = group.toLayer({ next: () => Effect.map(Effect.service(Fake), ({ n }) => n + 1) });
    const options = {
      client: undefined,
      requestId: 0,
      remoteParentSpan: undefined,
      headers: {},
    } as never;
    const answer = await Effect.runPromise(
      Effect.gen(function* () {
        const next = yield* group.accessHandler("next");
        return yield* Effect.provideService(
          next(undefined, options) as Effect.Effect<number>,
          Fake as never,
          { n: 1 } as never,
        );
      }).pipe(
        Effect.provide(layer as Layer.Layer<any>),
        Effect.provideService(Fake as never, { n: 100 } as never),
      ) as Effect.Effect<number>,
    );
    expect(answer).toBe(101); // not 2
  });

  it("the undeclared handler is dropped in silence at run time: upstream keeps only the declared tags", async () => {
    const context = await Effect.runPromise(
      Layer.build(extra).pipe(Effect.scoped) as Effect.Effect<Context.Context<never>>,
    );
    expect([...context.mapUnsafe.keys()].some((key) => key.includes("neverDeclared"))).toBe(false);
  });
});
void _needsNothing;
void _leaks;
