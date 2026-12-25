/**
 * A stand-in for the proposed `@kalfa/program`, so that the author's page can be compiled and run. It is wiring, on the
 * joined kernel, and the casts are here so that the page needs none.
 *
 * A program is declared by an upstream `RpcGroup` for its inputs, with events and outputs. Its Layer RETURNS the handlers
 * and the read-only outputs together, and the return type is checked against the declaration:
 *
 * - every input has a handler, whose answer and typed failure are those of its `Rpc`
 * - every output has a read, which can fail with nothing and can need nothing but a read of state
 */
import { Effect, type Layer, Schema } from "effect";
import type { Rpc, RpcGroup } from "effect/rpc";

import { Program as Joined, State, type Step } from "../../candidates/joined/kalfa/index.ts";

export { State };

type In<R extends Rpc.Any, Tag extends string> = Extract<R, { readonly _tag: Tag }>;
type Schemas = { readonly [name: string]: Schema.Codec<any, any> };
/** What a handler may need: the step it runs in. */
export type InStep = Step.CurrentStep | State.CurrentProcess;
/** What an output may need: a read of state, and no step. So it cannot write. */
export type Reading = State.CurrentProcess;

export type Handlers<R extends Rpc.Any> = {
  readonly [Tag in R["_tag"]]: (
    payload: Rpc.Payload<In<R, Tag>>,
  ) => Effect.Effect<Rpc.Success<In<R, Tag>>, Rpc.Error<In<R, Tag>>, InStep>;
};
export type Outputs<O extends Schemas> = {
  readonly [K in keyof O]: Effect.Effect<O[K]["Type"], never, Reading>;
};
export interface Implementation<R extends Rpc.Any, O extends Schemas> {
  readonly inputs: Handlers<R>;
  readonly outputs: Outputs<O>;
}

export interface Declared<
  Name extends string,
  R extends Rpc.Any,
  E extends Schemas,
  O extends Schemas,
> {
  readonly name: Name;
  /** The public contract, as data. Nothing has to be opened to read it. */
  readonly declaration: {
    readonly inputs: RpcGroup.RpcGroup<R>;
    readonly events: E;
    readonly outputs: O;
  };
  /** The joined kernel's program under it, for a host. */
  readonly program: Joined.Any;
  readonly emit: <Tag extends keyof E & string>(
    tag: Tag,
    event: E[Tag]["Type"],
  ) => Effect.Effect<void, never, Step.CurrentStep>;
  /**
   * The Layer of the program. `I` is what the author returns. It has to have every handler and every output, and
   * `NoMore` makes one that was never declared a type error too, which a plain return type cannot.
   */
  readonly toLayer: <I extends Implementation<R, O>, X>(
    build: Effect.Effect<I & NoMore<I, R, O>, never, X>,
  ) => Layer.Layer<any, never, never>;
}
/** Every key of what was returned that the declaration does not have, as a field nothing can fill. */
export type NoMore<
  I extends { readonly inputs: object; readonly outputs: object },
  R extends Rpc.Any,
  O extends Schemas,
> = {
  readonly inputs: { readonly [K in Exclude<keyof I["inputs"], R["_tag"]>]: never };
  readonly outputs: { readonly [K in Exclude<keyof I["outputs"], keyof O>]: never };
};

const make = <
  const Name extends string,
  R extends Rpc.Any,
  const E extends Schemas = {},
  const O extends Schemas = {},
>(
  name: Name,
  options: { readonly inputs: RpcGroup.RpcGroup<R>; readonly events?: E; readonly outputs?: O },
): Declared<Name, R, E, O> => {
  const rpcs = [...options.inputs.requests.values()] as unknown as ReadonlyArray<Rpc.AnyWithProps>;
  const failures = rpcs.map((rpc) => rpc.errorSchema).filter((schema) => schema !== Schema.Never);
  const program = Joined.make(name, {
    inputs: Object.fromEntries(rpcs.map((rpc) => [rpc._tag, rpc.payloadSchema])),
    replies: Object.fromEntries(rpcs.map((rpc) => [rpc._tag, rpc.successSchema])),
    events: options.events ?? {},
    views: options.outputs ?? {},
    ...(failures.length === 0
      ? {}
      : { error: failures.length === 1 ? failures[0]! : Schema.Union(failures) }),
  } as never) as any;
  return {
    name,
    declaration: {
      inputs: options.inputs,
      events: (options.events ?? {}) as E,
      outputs: (options.outputs ?? {}) as O,
    },
    program,
    emit: program.emit,
    toLayer: (build) =>
      program.toLayer(
        Effect.gen(function* () {
          const { inputs, outputs } = yield* build as unknown as Effect.Effect<
            Implementation<R, O>
          >;
          // For a page that was not compiled: what was never declared is not served.
          const more = [
            ...Object.keys(inputs).filter((tag) => !options.inputs.requests.has(tag)),
            ...Object.keys(outputs).filter((output) => !(output in (options.outputs ?? {}))),
          ];
          if (more.length > 0)
            return yield* Effect.die(
              new Error(`"${name}" returns what it never declared: ${more.join(", ")}`),
            );
          // An output is registered here, by the wiring. The author returns it and never names it a second time.
          for (const [output, read] of Object.entries(outputs)) yield* program.view(output, read);
          return program.of(inputs);
        }),
      ),
  };
};

export const Program = { make };
