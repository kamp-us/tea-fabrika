/**
 * A stand-in where upstream owns the handler types. The author's `Handlers`, `Implementation` and the input half of
 * `NoMore` of `../../author/kalfa.ts` are gone: `group.toHandlers` checks the handlers, and the middleware `KalfaStep`
 * says, in upstream's words, that the kernel gives each handler its step.
 *
 * Inputs only: no outputs, reads, events, recover or other middleware. Those parts of the old stand-in are not about
 * handler types and would stay as they are.
 */
import { Context, Effect, type Layer, Schema } from "effect";
import { type Rpc, type RpcGroup, RpcMiddleware } from "effect/rpc";

import { Program as Joined, State, type Step } from "../../../candidates/joined/kalfa/index.ts";

export { State };
export type InStep = Step.CurrentStep | State.CurrentProcess;
/** The kernel's step. It has no code: the kernel is its code. */
export class KalfaStep extends RpcMiddleware.Service<KalfaStep, { provides: InStep }>()(
  "KalfaStep",
) {}

export const make = <const Name extends string, R extends Rpc.Any>(
  name: Name,
  declared: RpcGroup.RpcGroup<R>,
) => {
  const inputs = declared.middleware(KalfaStep);
  type Rpcs = RpcGroup.Rpcs<typeof inputs>;
  const rpcs = [...inputs.requests.values()] as unknown as ReadonlyArray<Rpc.AnyWithProps>;
  const failures = rpcs.map((rpc) => rpc.errorSchema).filter((schema) => schema !== Schema.Never);
  const program = Joined.make(name, {
    inputs: Object.fromEntries(rpcs.map((rpc) => [rpc._tag, rpc.payloadSchema])),
    replies: Object.fromEntries(rpcs.map((rpc) => [rpc._tag, rpc.successSchema])),
    events: {},
    views: {},
    ...(failures.length === 0
      ? {}
      : { error: failures.length === 1 ? failures[0]! : Schema.Union(failures) }),
  } as never) as any;
  return {
    name,
    /** The contract, with the step on it. An upstream client is made from this. */
    inputs,
    program: program as Joined.Any,
    toLayer: <H extends RpcGroup.HandlersFrom<Rpcs>, X>(
      build: Effect.Effect<H & { readonly [K in Exclude<keyof H, Rpcs["_tag"]>]: never }, never, X>,
    ): Layer.Layer<any, never, never> =>
      program.toLayer(
        Effect.gen(function* () {
          const handlers = (yield* inputs.toHandlers(build as never)) as Context.Context<never>;
          const options = {
            client: undefined,
            requestId: undefined,
            remoteParentSpan: undefined,
            headers: {},
          };
          return program.of(
            Object.fromEntries(
              rpcs.map((rpc) => {
                // Upstream's entry is read directly. `accessHandler` would put the build's context over the step's.
                const entry = Context.getUnsafe(handlers, rpc as never) as Rpc.Handler<string>;
                return [
                  rpc._tag,
                  (payload: unknown) => entry.handler(payload, { ...options, rpc } as never),
                ];
              }),
            ),
          );
        }),
      ),
  };
};
