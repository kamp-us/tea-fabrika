/**
 * Candidate 2's stand-in: the author page of `../../author/kalfa.ts`, with one thing more. A program may declare
 * `reads`, an upstream `RpcGroup` like its inputs. A read takes a payload and gives an answer, and it is no step: it
 * needs `State.CurrentProcess` alone, so a write in it does not compile, and it leaves nothing on record.
 *
 * COPY of `x/read-fail/kalfa.ts` for `study/reads`: a read's answer and its failure also go through their declared
 * schemas (`checked` below), as an input's do when the kernel saves them.
 *
 * It stands on a five-line change to the lab kernel (`view-argument.patch`): a view may be given as a function.
 */
import { Effect, type Layer, Schema } from "effect";
import type { Rpc, RpcGroup } from "effect/rpc";

import type { Process } from "../../../../candidates/joined/kalfa/index.ts";
import {
  Program as Author,
  type Recover,
  State,
  type Implementation,
  type NoMore,
  type Reading,
} from "../../../author/kalfa.ts";

export { State };
type Schemas = { readonly [name: string]: Schema.Codec<any, any> };
type In<R extends Rpc.Any, Tag extends string> = Extract<R, { readonly _tag: Tag }>;
export type Readers<Q extends Rpc.Any> = {
  readonly [Tag in Q["_tag"]]: (
    payload: Rpc.Payload<In<Q, Tag>>,
  ) => Effect.Effect<Rpc.Success<In<Q, Tag>>, Rpc.Error<In<Q, Tag>>, Reading>;
};
/** The change, part 2 of 2: a caller's typed way to a read. The kernel's view already lets the failure through. */
export const read = <Q extends Rpc.Any, const Tag extends Q["_tag"]>(
  process: { readonly view: (view: any, argument?: unknown) => Effect.Effect<any, any> },
  _reads: RpcGroup.RpcGroup<Q>,
  tag: Tag,
  payload: Rpc.Payload<In<Q, Tag>>,
): Effect.Effect<Rpc.Success<In<Q, Tag>>, Rpc.Error<In<Q, Tag>> | Process.Trouble> =>
  process.view(`read:${tag}`, payload);

const make = <
  const Name extends string,
  R extends Rpc.Any,
  Q extends Rpc.Any = never,
  const E extends Schemas = {},
  const O extends Schemas = {},
>(
  name: Name,
  options: {
    readonly inputs: RpcGroup.RpcGroup<R>;
    readonly reads?: RpcGroup.RpcGroup<Q>;
    readonly events?: E;
    readonly outputs?: O;
    readonly recover?: Recover;
  },
) => {
  const reads = [
    ...(options.reads?.requests.values() ?? []),
  ] as unknown as ReadonlyArray<Rpc.AnyWithProps>;
  const base = Author.make(name, {
    inputs: options.inputs,
    ...(options.events === undefined ? {} : { events: options.events }),
    outputs: {
      ...options.outputs,
      ...Object.fromEntries(reads.map((rpc) => [`read:${rpc._tag}`, rpc.successSchema])),
    } as unknown as O,
    recover: options.recover ?? "refuse",
  });
  return {
    ...base,
    declaration: {
      ...base.declaration,
      outputs: (options.outputs ?? {}) as O,
      reads: options.reads,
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
      base.toLayer(
        Effect.map(build as Effect.Effect<any>, ({ inputs, outputs, reads: readers, ...rest }) => ({
          ...rest,
          inputs,
          outputs: {
            ...outputs,
            // A read is checked against its payload's schema, and then run with no step.
            ...Object.fromEntries(
              reads.map((rpc) => [
                `read:${rpc._tag}`,
                (argument: unknown) =>
                  Effect.flatMap(
                    Effect.orDie(Schema.decodeUnknownEffect(rpc.payloadSchema as never)(argument)),
                    readers[rpc._tag],
                  ).pipe(
                    Effect.flatMap((answer) => checked(rpc.successSchema, answer)),
                    Effect.catch((failure) =>
                      Effect.flatMap(checked(rpc.errorSchema, failure), Effect.fail),
                    ),
                  ),
              ]),
            ),
          },
        })) as never,
      ),
  };
};
/** A value through its schema and back: what does not fit is a defect, and what is not declared is cut. */
const checked = (schema: Schema.Top, value: unknown): Effect.Effect<any> =>
  Effect.orDie(
    Effect.flatMap(
      Schema.encodeUnknownEffect(schema as never)(value),
      Schema.decodeUnknownEffect(schema as never),
    ),
  );
export const Program = { make };
