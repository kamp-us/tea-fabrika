/**
 * THE SMALLEST VERSION: a program is two upstream `RpcGroup`s and its events.
 *
 * - `inputs`: what changes it. Each is a step, with a typed answer and a typed failure. A failure drops the step.
 * - `reads`: what may be asked of it. A read is no step and cannot write. It may take a payload.
 * - `events`: what it says.
 *
 * There is no `outputs`. An output was a read with no payload, so it is one. A read with no payload is still served
 * under its plain name, so the caller that read `active` reads `active`.
 *
 * It is wiring over candidate 2's stand-in (`../../candidate2/kalfa.ts`), and no kernel change.
 */
import { Effect, type Layer, type Schema } from "effect";
import type { Rpc, RpcGroup } from "effect/rpc";

import type { Handlers, Recover } from "../../../author/kalfa.ts";
import { Program as Candidate2, type Readers, State } from "../../candidate2/kalfa.ts";

export { State };
type Schemas = { readonly [name: string]: Schema.Codec<any, any> };

const make = <
  const Name extends string,
  R extends Rpc.Any,
  Q extends Rpc.Any = never,
  const E extends Schemas = {},
>(
  name: Name,
  options: {
    readonly inputs: RpcGroup.RpcGroup<R>;
    readonly reads?: RpcGroup.RpcGroup<Q>;
    readonly events?: E;
    readonly recover?: Recover;
  },
) => {
  const plain = (
    [...(options.reads?.requests.values() ?? [])] as unknown as ReadonlyArray<Rpc.AnyWithProps>
  ).filter(
    (rpc) => Object.keys((rpc.payloadSchema as { fields?: object }).fields ?? {}).length === 0,
  );
  const base = Candidate2.make(name, {
    ...options,
    outputs: Object.fromEntries(plain.map((rpc) => [rpc._tag, rpc.successSchema])),
  } as never) as any;
  return {
    name,
    program: base.program,
    emit: base.emit as <Tag extends keyof E & string>(
      tag: Tag,
      event: E[Tag]["Type"],
    ) => Effect.Effect<void, never, any>,
    declaration: {
      inputs: options.inputs,
      reads: options.reads,
      events: (options.events ?? {}) as E,
    },
    toLayer: <I extends { readonly inputs: Handlers<R>; readonly reads: Readers<Q> }, X>(
      build: Effect.Effect<
        I & {
          readonly inputs: { readonly [K in Exclude<keyof I["inputs"], R["_tag"]>]: never };
          readonly reads: { readonly [K in Exclude<keyof I["reads"], Q["_tag"]>]: never };
        },
        never,
        X
      >,
    ): Layer.Layer<any, never, never> =>
      base.toLayer(
        Effect.map(build as Effect.Effect<any>, (code) => ({
          ...code,
          outputs: Object.fromEntries(plain.map((rpc) => [rpc._tag, code.reads[rpc._tag]()])),
        })),
      ),
  };
};
export const Program = { make };
