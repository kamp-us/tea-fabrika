// PROTOTYPE, throwaway, never merged. Variant C: a program as a class, the way Effect 4 writes a service with its
// `make` beside its key: `class Coder extends Context.Service<Coder>()("Coder", { make: Effect... }) {}`. Here:
// `class Build extends Program.Class<Build>()("build", { args, inputs, outputs }, (args) => handlers) {}`.
// The class is the program's identity; `Build.program` is the runnable program. A thin layer over today's Program.
import { Effect, Schema } from "effect";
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

/** What the class gives: its name, inputs and outputs as statics, and `program`, the runnable program. */
export interface ProgramClass<
  Self,
  Name extends string,
  A extends Schema.Top,
  In extends ReadonlyArray<Tagged>,
  Out extends Record<string, State.Any>,
  H,
> {
  new (_: never): { readonly program: Name };
  readonly key: Name;
  readonly inputs: In;
  readonly outputs: Out;
  readonly program: [Unlisted<ReqOf<H>, InOf<In>>] extends [never]
    ? Program.Program<Name, A["Type"], InOf<In> | (typeof Started)["Type"], OutOf<Out>, ErrOf<H>, Exclude<ReqOf<H>, Program.Listed<any>>, any>
    : NotListed<Unlisted<ReqOf<H>, InOf<In>>>;
}

export const Class =
  <Self>() =>
  <
    const Name extends string,
    A extends Schema.Top,
    const In extends ReadonlyArray<Tagged>,
    const Out extends Record<string, State.Any>,
    H extends Handlers<In>,
  >(
    name: Name,
    options: {
      readonly args: A;
      readonly inputs: In;
      readonly outputs: Out;
    },
    /** The handlers, from the args: a plain function, no setup Effect. Today's runtime calls it before each message. */
    make: (args: A["Type"]) => H,
  ): ProgramClass<Self, Name, A, In, Out, H> => {
    const base = Program.make(name, { args: options.args as any }) as any;
    const program = base.pipe(
      Program.inputs(Schema.Union([...(options.inputs as any), Started]) as any, (message: any, { args }: any) =>
        Effect.suspend(() => {
          const h: any = make(args);
          return message._tag === "started" ? (h.started ? h.started() : Effect.void) : h[message._tag](message);
        }),
      ),
      Program.outputs(outputSchema(options.outputs) as any, function* () {
        return yield* (Effect.all(options.outputs as any) as any);
      }),
    );

    // biome-ignore lint/complexity/noStaticOnlyClass: the prototype's class is an identity with statics, as Effect's are
    return class {
      static readonly key = name;
      static readonly inputs = options.inputs;
      static readonly outputs = options.outputs;
      static readonly program = program;
    } as any;
  };
