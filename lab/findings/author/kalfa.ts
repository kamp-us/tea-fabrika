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
import { Cause, Context, Effect, type Layer, Schema } from "effect";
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
   * Says that an object is this program's implementation, and changes nothing. Written around the returned object, it
   * gives every handler its payload's type, so the author does not write that type again.
   */
  readonly of: <const I extends Implementation<R, O>>(implementation: I & NoMore<I, R, O>) => I;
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

/**
 * What stands on record for an input whose answer could not be saved, or whose handler died. With it, the process goes
 * on. `kept` says whether the step's writes were kept.
 */
export class Unanswerable extends Schema.TaggedError<Unanswerable>()("Unanswerable", {
  input: Schema.String,
  problem: Schema.String,
  kept: Schema.Boolean,
}) {}
const Unanswered = Schema.Struct({
  _tag: Schema.tag("Unanswerable"),
  input: Schema.String,
  problem: Schema.String,
  kept: Schema.Boolean,
});
/**
 * What to do with an answer that does not fit its schema.
 * - `stop`: nothing. The kernel cannot save it, and the process stops. This is the kernel's own behavior.
 * - `refuse`: the answer is checked inside the step. A bad one is a typed failure, and nothing of the step is kept.
 * - `keep`: the step's writes and events are kept, and what is on record as the answer says that there was none.
 * A handler that dies is treated as `refuse` in both of the last two: nobody knows how far it got.
 */
export type Recover = "stop" | "refuse" | "keep";

const make = <
  const Name extends string,
  R extends Rpc.Any,
  const E extends Schemas = {},
  const O extends Schemas = {},
>(
  name: Name,
  options: {
    readonly inputs: RpcGroup.RpcGroup<R>;
    readonly events?: E;
    readonly outputs?: O;
    readonly recover?: Recover;
  },
): Declared<Name, R, E, O> => {
  const rpcs = [...options.inputs.requests.values()] as unknown as ReadonlyArray<Rpc.AnyWithProps>;
  const recover = options.recover ?? "stop";
  const failures = [
    ...rpcs.map((rpc) => rpc.errorSchema).filter((schema) => schema !== Schema.Never),
    // Upstream's middleware: its failure joins the failures of every input it is put on.
    ...new Set(rpcs.flatMap((rpc) => [...rpc.middlewares].map((middleware) => middleware.error))),
    ...(recover === "stop" ? [] : [Unanswerable]),
  ];
  const fits = (schema: Schema.Top, value: unknown) =>
    Schema.encodeUnknownExit(Schema.toCodecJson(schema) as never)(value);
  /** Checks a handler's answer inside its step, by the strategy. */
  const guarded =
    (rpc: Rpc.AnyWithProps, handler: (payload: unknown) => Effect.Effect<unknown, unknown, any>) =>
    (payload: unknown) =>
      handler(payload).pipe(
        Effect.catchDefect((defect) =>
          Effect.fail(
            new Unanswerable({
              input: rpc._tag,
              problem: `died: ${defect instanceof Error ? defect.message : String(defect)}`,
              kept: false,
            }),
          ),
        ),
        Effect.flatMap((answer) => {
          const exit = fits(rpc.successSchema, answer);
          if (exit._tag === "Success") return Effect.succeed(answer);
          const problem = String(Cause.squash(exit.cause))
            .split("\n")
            .slice(0, 2)
            .join(" ")
            .slice(0, 160);
          return recover === "keep"
            ? Effect.succeed({ _tag: "Unanswerable", input: rpc._tag, problem, kept: true })
            : Effect.fail(new Unanswerable({ input: rpc._tag, problem, kept: false }));
        }),
      );
  const program = Joined.make(name, {
    inputs: Object.fromEntries(rpcs.map((rpc) => [rpc._tag, rpc.payloadSchema])),
    // With `keep`, what is on record for an input is its answer, or the note that there was none.
    replies: Object.fromEntries(
      rpcs.map((rpc) => [
        rpc._tag,
        recover === "keep" ? Schema.Union([rpc.successSchema, Unanswered]) : rpc.successSchema,
      ]),
    ),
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
    of: (implementation) => implementation,
    toLayer: (build) =>
      program.toLayer(
        Effect.gen(function* () {
          const { inputs, middleware, outputs } = yield* build as unknown as Effect.Effect<
            Implementation<R, O> & { readonly middleware?: Context.Context<any> }
          >;
          // Upstream's middleware runs around the handler of each input it was put on, inside that input's step. Its
          // code is a service, taken from what the author provided to this construction.
          const provided = Context.merge(
            yield* Effect.context<never>(),
            (middleware ?? Context.empty()) as Context.Context<never>,
          );
          const around = (
            rpc: Rpc.AnyWithProps,
            handler: (payload: unknown) => Effect.Effect<unknown, unknown, any>,
          ) =>
            [...rpc.middlewares].reduce(
              (inner, middleware) => (payload: unknown) =>
                (
                  Context.getUnsafe(provided, middleware as never) as (
                    effect: unknown,
                    options: unknown,
                  ) => Effect.Effect<unknown, unknown, any>
                )(inner(payload), {
                  rpc,
                  payload,
                  client: undefined,
                  requestId: undefined,
                  remoteParentSpan: undefined,
                  headers: {},
                }),
              handler,
            );
          for (const rpc of rpcs)
            for (const middleware of rpc.middlewares)
              if (Context.getOption(provided, middleware as never)._tag === "None")
                return yield* Effect.die(
                  new Error(
                    `"${name}": the middleware "${middleware.key}" of the input "${rpc._tag}" has no code. Provide its layer to the construction`,
                  ),
                );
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
          const handlers = Object.fromEntries(
            rpcs.map((rpc) => [rpc._tag, around(rpc, (inputs as Record<string, any>)[rpc._tag])]),
          );
          if (recover === "stop") return program.of(handlers);
          return program.of(
            Object.fromEntries(rpcs.map((rpc) => [rpc._tag, guarded(rpc, handlers[rpc._tag]!)])),
          );
        }),
      ),
  };
};

export const Program = { make };
