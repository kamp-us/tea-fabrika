// PROTOTYPE, throwaway, never merged. Variant A, the owner's pick: a program written the way Effect writes a cluster
// Entity. `make` declares it (name, args, inputs, outputs); `toLayer` gives its handlers, one per input, built by an
// Effect. A thin layer over today's Program, so it runs on the real runtime and journal. Here `toLayer` returns a program
// you can run directly; in the real package it would register the handlers with the runner, as Effect's does.
import { Context, Effect, Schema } from "effect";
import { Program, type State } from "../src/index.ts";
import { Started } from "./input.ts";
import {
  type ErrOf,
  type Handlers,
  type InOf,
  type NotListed,
  type OutOf,
  outputSchema,
  type ReqOf,
  type Tagged,
  type Unlisted,
} from "./shared.ts";

type AnyState = State.Any;

export type { Handlers };

export interface Declaration<
  Name extends string,
  A extends Schema.Top,
  In extends ReadonlyArray<Tagged>,
  Out extends Record<string, AnyState>,
> {
  readonly name: Name;
  readonly inputs: In;
  readonly outputs: Out;
  /** What a checker reads, with no handlers loaded: the args schema, each input by tag, each output field's schema. */
  /**
   * The answer `|` carries, as "field.case" (PLACEHOLDER name `main`): the survey's lesson 1, a declared main answer.
   * A program without one cannot stand on the left of `|`.
   */
  readonly main: string | undefined;
  readonly schemas: {
    readonly args: A;
    readonly inputs: Readonly<Record<string, Schema.Top>>;
    readonly outputs: Readonly<Record<string, Schema.Top>>;
  };
  /** The process's args, fixed for its life. */
  readonly args: Effect.Effect<A["Type"], never, Args<Name>>;
  /** Checks a set of handlers against the inputs: one per input, no more, no fewer. */
  readonly of: <H extends Handlers<In>>(handlers: H) => H;
  /**
   * Gives the program its handlers: an Effect that builds them. Today's runtime runs it before each message, the way
   * Effect reruns an entity's setup on each wake.
   */
  readonly toLayer: <H extends Handlers<In>, S>(
    work: Effect.Effect<H, never, S>,
  ) => [Unlisted<ReqOf<H>, InOf<In>>] extends [never]
    ? Program.Program<Name, A["Type"], InOf<In> | (typeof Started)["Type"], OutOf<Out>, ErrOf<H>, Exclude<ReqOf<H> | S, Program.Listed<any> | Args<Name>>, any>
    : NotListed<Unlisted<ReqOf<H>, InOf<In>>>;
}

/** The service a program's args are read from, one per program name. */
export interface Args<Name extends string> {
  readonly _: Name;
}

export const make = <
  const Name extends string,
  A extends Schema.Top,
  const In extends ReadonlyArray<Tagged>,
  const Out extends Record<string, AnyState>,
>(
  name: Name,
  options: { readonly args: A; readonly inputs: In; readonly outputs: Out; readonly main?: string },
): Declaration<Name, A, In, Out> => {
  // @effect-diagnostics-next-line serviceNotAsClass:off
  const ArgsService = Context.Service<Args<Name>, A["Type"]>(`prototype/args/${name}`);

  return {
    name,
    inputs: options.inputs,
    outputs: options.outputs,
    main: options.main,
    schemas: {
      args: options.args,
      inputs: Object.fromEntries((options.inputs as ReadonlyArray<any>).map((i) => [tagOf(i), i])),
      outputs: Object.fromEntries(Object.entries(options.outputs).map(([k, st]) => [k, st.schema as Schema.Top])),
    },
    args: Effect.service(ArgsService) as any,
    of: (handlers) => handlers,
    toLayer: (work: Effect.Effect<any, never, any>) => {
      const withArgs = (args: unknown) => Effect.provideService(work, ArgsService, args as any);
      const base = Program.make(name, { args: options.args as any }) as any;

      return base.pipe(
        Program.inputs(Schema.Union([...(options.inputs as any), Started]) as any, (message: any, { args }: any) =>
          Effect.flatMap(withArgs(args), (h: any) =>
            message._tag === "started" ? (h.started ? h.started() : Effect.void) : h[message._tag](message),
          ),
        ),
        Program.outputs(outputSchema(options.outputs) as any, function* () {
          return yield* (Effect.all(options.outputs as any) as any);
        }),
      );
    },
  } as Declaration<Name, A, In, Out>;
};

/** The tag of an input schema: the literal of its `_tag` field. */
const tagOf = (input: any): string => {
  if (Array.isArray(input.members)) return tagOf(input.members[0]); // a union of one tag, such as Process.Down
  const literal = input.fields?._tag?.ast?.literal ?? input.fields?._tag?.schema?.ast?.literal;
  if (typeof literal !== "string") throw new Error("an input must be a tagged struct");
  return literal;
};

/** Any declaration, whatever its types: what a checker reads. */
export type Any = Declaration<string, Schema.Top, ReadonlyArray<Tagged>, Record<string, AnyState>>;
