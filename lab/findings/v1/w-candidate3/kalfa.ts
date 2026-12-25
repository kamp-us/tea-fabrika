/**
 * Candidate 3's stand-in: candidate 2 (`../candidate2/kalfa.ts`) with four mends, in one place.
 *
 * - `inputs` may be a LIST of groups. A name that two groups both give is refused when the program is made.
 * - A read may fail with the error its contract declares. The kernel's view has no failure channel, so the answer is
 *   carried as `Ok` or `Failed`, and the typed client (`./client.ts`) turns it back into a failure.
 * - A handler runs at most once in a step. A middleware that calls it twice makes the step die, and nothing is kept.
 * - The program carries its types, so `./client.ts` can give a caller typed asks, reads and outputs.
 */
import { Context, Effect, type Layer, Schema } from "effect";
import { Rpc, RpcGroup } from "effect/rpc";

import { Step } from "../../../candidates/joined/kalfa/index.ts";
import {
  type InStep,
  type Implementation,
  type NoMore,
  type Reading,
  type Recover,
} from "../../author/kalfa.ts";
import { Program as Second, State } from "../candidate2/kalfa.ts";

export { State };
type Schemas = { readonly [name: string]: Schema.Codec<any, any> };
type In<R extends Rpc.Any, Tag extends string> = Extract<R, { readonly _tag: Tag }>;
/** A read gives its answer, or fails with the error its contract declares. */
export type Readers<Q extends Rpc.Any> = {
  readonly [Tag in Q["_tag"]]: (
    payload: Rpc.Payload<In<Q, Tag>>,
  ) => Effect.Effect<Rpc.Success<In<Q, Tag>>, Rpc.Error<In<Q, Tag>>, Reading>;
};
/** What a guard is told of the input it stands around: its name, and its payload typed by that name. */
export type Told<R extends Rpc.Any> = {
  readonly [Tag in R["_tag"]]: { readonly input: Tag; readonly payload: Rpc.Payload<In<R, Tag>> };
}[R["_tag"]];
/** The inputs a middleware was put on, read from the contract. */
export type Under<R extends Rpc.Any, M> = R extends any
  ? Context.Service.Identifier<M> extends Rpc.Middleware<R>
    ? R
    : never
  : never;
type Groups = RpcGroup.RpcGroup<any> | ReadonlyArray<RpcGroup.RpcGroup<any>>;
type RpcsOf<G> = G extends ReadonlyArray<infer One> ? RpcGroup.Rpcs<One> : RpcGroup.Rpcs<G>;

/** What a read's output holds: its answer, or its declared failure. */
export const answerOf = (rpc: Rpc.AnyWithProps) =>
  Schema.Union([
    Schema.Struct({ _tag: Schema.tag("Ok"), value: rpc.successSchema }),
    Schema.Struct({ _tag: Schema.tag("Failed"), error: rpc.errorSchema }),
  ]);

const make = <
  const Name extends string,
  const G extends Groups,
  Q extends Rpc.Any = never,
  const E extends Schemas = {},
  const O extends Schemas = {},
>(
  name: Name,
  options: {
    readonly inputs: G;
    readonly reads?: RpcGroup.RpcGroup<Q>;
    readonly events?: E;
    readonly outputs?: O;
    readonly recover?: Recover;
  },
) => {
  type R = RpcsOf<G>;
  const groups = (
    Array.isArray(options.inputs) ? options.inputs : [options.inputs]
  ) as ReadonlyArray<RpcGroup.RpcGroup<any>>;
  // Mend 2. `RpcGroup.merge` keeps the last of two inputs with one name and says nothing. A list is checked first.
  const seen = new Set<string>();
  for (const group of groups)
    for (const tag of group.requests.keys()) {
      if (seen.has(tag))
        throw new Error(`"${name}": two groups both give the input "${tag}". Rename one of them`);
      seen.add(tag);
    }
  const inputs = groups.reduce((all, group) => all.merge(group)) as RpcGroup.RpcGroup<R>;
  const reads = [
    ...(options.reads?.requests.values() ?? []),
  ] as unknown as ReadonlyArray<Rpc.AnyWithProps>;
  // Mend 4. The read's saved answer is `Ok` or `Failed`.
  const wrapped =
    reads.length === 0
      ? undefined
      : RpcGroup.make(
          ...reads.map((rpc) =>
            Rpc.make(rpc._tag, { payload: rpc.payloadSchema as never, success: answerOf(rpc) }),
          ),
        );
  const base = Second.make(name, {
    inputs,
    ...(wrapped === undefined ? {} : { reads: wrapped as never }),
    ...(options.events === undefined ? {} : { events: options.events }),
    ...(options.outputs === undefined ? {} : { outputs: options.outputs }),
    ...(options.recover === undefined ? {} : { recover: options.recover }),
  });
  // Mend 6. One object stands for a step. A handler that is entered a second time in it dies.
  const ran = new WeakMap<object, Set<string>>();
  const once =
    (tag: string, handler: (payload: unknown) => Effect.Effect<unknown, unknown, any>) =>
    (payload: unknown) =>
      Step.CurrentStep.use((step) => {
        const tags = ran.get(step) ?? new Set<string>();
        ran.set(step, tags);
        if (tags.has(tag))
          return Effect.die(
            new Error(`"${name}": the handler of "${tag}" was run twice in one step`),
          );
        tags.add(tag);
        return handler(payload);
      });
  return {
    ...base,
    declaration: { ...base.declaration, reads: options.reads },
    /**
     * Mend 5. The code of an upstream `RpcMiddleware`, given the payload of the inputs it was put on, TYPED by the input's name. It may fail with
     * the handler's failures and with the middleware's own. The one cast upstream's type asks for lives here.
     */
    guard: <M extends Context.Key<any, any> & { readonly error: { readonly Type: unknown } }>(
      service: M,
      code: (
        next: Effect.Effect<unknown, Rpc.Error<R>, InStep>,
        told: Told<Under<R, M>>,
      ) => Effect.Effect<unknown, Rpc.Error<R> | M["error"]["Type"], InStep>,
    ): Context.Context<never> =>
      Context.make(
        service as never,
        ((effect: never, { payload, rpc }: { payload: unknown; rpc: { _tag: string } }) =>
          code(effect, { input: rpc._tag, payload } as never)) as never,
      ),
    /** The types a client reads. No value is here. */
    "~types": undefined as unknown as {
      readonly inputs: R;
      readonly reads: Q;
      readonly outputs: O;
    },
    toLayer: <I extends Implementation<R, O> & { readonly reads: Readers<Q> }, X>(
      build: Effect.Effect<
        I &
          NoMore<I, R, O> & {
            readonly reads: { readonly [K in Exclude<keyof I["reads"], Q["_tag"]>]: never };
          },
        never,
        X
      >,
    ): Layer.Layer<any, never, never> =>
      (base.toLayer as (build: unknown) => Layer.Layer<any, never, never>)(
        Effect.map(
          build as Effect.Effect<any>,
          ({ inputs: handlers, reads: readers, ...rest }) => ({
            ...rest,
            inputs: Object.fromEntries(
              Object.entries(handlers).map(([tag, handler]) => [tag, once(tag, handler as never)]),
            ),
            reads: Object.fromEntries(
              Object.entries(readers).map(([tag, reader]) => [
                tag,
                (payload: unknown) =>
                  Effect.match(
                    (reader as (payload: unknown) => Effect.Effect<unknown, unknown>)(payload),
                    {
                      onSuccess: (value) => ({ _tag: "Ok" as const, value }),
                      onFailure: (error) => ({ _tag: "Failed" as const, error }),
                    },
                  ),
              ]),
            ),
          }),
        ),
      ),
  };
};
export const Program = { make };
