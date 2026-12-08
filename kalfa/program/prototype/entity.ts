// PROTOTYPE, throwaway, never merged. Question: what if a program is written the way Effect writes a cluster Entity,
// with its face (name, args, inputs, outputs) apart from its work (one handler per input)? This file is the face API,
// built as a thin layer over today's Program so it runs on the real runtime and journal.
import { Context, Effect, Schema } from "effect";
import { Program, type State } from "../src/index.ts";

type Tagged = Schema.Top & { readonly Type: { readonly _tag: string } };
type AnyState = State.Any;

/** A message type from a list of input schemas. */
type InOf<In extends ReadonlyArray<Tagged>> = In[number]["Type"];

/** One handler per input, picked by its tag; `started` is the init, a message the runtime sends once. */
export type Handlers<In extends ReadonlyArray<Tagged>, E = any, R = any> = {
  readonly [K in InOf<In>["_tag"]]: (message: Extract<InOf<In>, { _tag: K }>) => Effect.Effect<void, E, R>;
} & { readonly started?: () => Effect.Effect<void, E, R> };

/** The value each output field shows: the state's own value. */
type OutOf<Out extends Record<string, AnyState>> = { readonly [K in keyof Out]: Effect.Success<Out[K]> };

/** The errors and the services a set of handlers needs. */
type ErrOf<H> = { [K in keyof H]-?: H[K] extends ((...a: any) => Effect.Effect<any, infer E, any>) | undefined ? E : never }[keyof H];
type ReqOf<H> = { [K in keyof H]-?: H[K] extends ((...a: any) => Effect.Effect<any, any, infer R>) | undefined ? R : never }[keyof H];

/** What a call needs when its answer comes back later as message A: Program's own `Listed`. */
type Listed<A> = Program.Listed<A>;

/** Any `Listed<X>` in R whose X is not among the inputs: a hand-off whose answer this program cannot read. */
type Unlisted<R, In> = R extends Listed<infer A> ? ([A] extends [In] ? never : R) : never;

export interface Face<
  Name extends string,
  A extends Schema.Top,
  In extends ReadonlyArray<Tagged>,
  Out extends Record<string, AnyState>,
> {
  readonly name: Name;
  readonly inputs: In;
  readonly outputs: Out;
  /** The process's args, fixed for its life. */
  readonly args: Effect.Effect<A["Type"], never, Args<Name>>;
  /** Checks a set of handlers against the inputs: one per input, no more, no fewer. */
  readonly of: <H extends Handlers<In>>(handlers: H) => H;
  /**
   * Gives the face its work: an Effect that builds the handlers. Today's runtime runs it before each message, the way
   * Effect reruns an entity's setup on each wake.
   */
  readonly toProgram: <H extends Handlers<In>, S>(
    work: Effect.Effect<H, never, S>,
  ) => [Unlisted<ReqOf<H>, InOf<In>>] extends [never]
    ? Program.Program<Name, A["Type"], InOf<In> | (typeof Started)["Type"], OutOf<Out>, ErrOf<H>, Exclude<ReqOf<H> | S, Program.Listed<any> | Args<Name>>, any>
    : { readonly error: "a hand-off answers with a message this program does not list"; readonly missing: Unlisted<ReqOf<H>, InOf<In>> };
}

/** The service a face's args are read from, one per program name. */
export interface Args<Name extends string> {
  readonly _: Name;
}

/**
 * The first message, which the runtime sends once: init is a handler like any other. Today's `Program.init` is not a
 * step, so a Tool in it dies ("used outside a step"); a message is a step, so a hand-off works.
 */
export const Started = Schema.TaggedStruct("started", {});

export const make = <
  const Name extends string,
  A extends Schema.Top,
  const In extends ReadonlyArray<Tagged>,
  const Out extends Record<string, AnyState>,
>(
  name: Name,
  options: { readonly args: A; readonly inputs: In; readonly outputs: Out },
): Face<Name, A, In, Out> => {
  // @effect-diagnostics-next-line serviceNotAsClass:off
  const ArgsService = Context.Service<Args<Name>, A["Type"]>(`prototype/args/${name}`);
  const outputSchema = Schema.Struct(Object.fromEntries(Object.entries(options.outputs).map(([k, s]) => [k, s.schema])));

  return {
    name,
    inputs: options.inputs,
    outputs: options.outputs,
    args: Effect.service(ArgsService) as any,
    of: (handlers) => handlers,
    toProgram: (work: Effect.Effect<any, never, any>) => {
      const withArgs = (args: unknown) => Effect.provideService(work, ArgsService, args as any);
      const base = Program.make(name, { args: options.args as any }) as any;

      return base.pipe(
        Program.inputs(Schema.Union([...(options.inputs as any), Started]) as any, (message: any, { args }: any) =>
          Effect.flatMap(withArgs(args), (h: any) =>
            message._tag === "started" ? (h.started ? h.started() : Effect.void) : h[message._tag](message),
          ),
        ),
        Program.outputs(outputSchema as any, function* () {
          return yield* (Effect.all(options.outputs as any) as any);
        }),
      );
    },
  } as Face<Name, A, In, Out>;
};
