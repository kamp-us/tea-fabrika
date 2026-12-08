// PROTOTYPE, throwaway, never merged. Variant B: today's pipe style, with one combinator per input:
// `make(name, { args }).pipe(input(Fix, handler), input(Edited, handler), ..., outputs({ status: Now, ... }))`.
// A thin layer over today's Program: it collects the handlers, then makes one `Program.inputs` on their union.
import { Effect, Pipeable, Schema, type Types } from "effect";
import { Program, type State } from "../src/index.ts";
import { Started } from "./input.ts";
import { type NotListed, type OutOf, outputSchema, type Tagged, type Unlisted } from "./shared.ts";

declare const BuilderTypeId: unique symbol;

type Given<Args> = { readonly args: Args };
type AnyHandler = (message: any, given: Given<any>) => Effect.Effect<void, any, any>;

/** A program being written: its name, args, the inputs handled so far, and what their handlers fail with and need. */
export interface Builder<Name extends string, Args, In, E, R> extends Pipeable.Pipeable {
  readonly [BuilderTypeId]: {
    readonly name: Types.Invariant<Name>;
    readonly args: Types.Invariant<Args>;
    readonly in: Types.Covariant<In>;
    readonly error: Types.Covariant<E>;
    readonly needs: Types.Covariant<R>;
  };
  readonly name: Name;
  readonly argsSchema: Schema.Top;
  readonly inputs: ReadonlyArray<Tagged>;
  readonly handlers: Readonly<Record<string, AnyHandler>>;
}

/** The tag of a TaggedStruct input. */
const tagOf = (schema: Schema.Top): string => (schema as any).fields._tag.ast.literal;

const builder = (parts: Omit<Builder<any, any, any, any, any>, typeof BuilderTypeId | "pipe">): any =>
  Object.assign(Object.create(Pipeable.Prototype), parts);

/** Starts a program with its name and args. */
export const make = <const Name extends string, A extends Schema.Top>(
  name: Name,
  options: { readonly args: A },
): Builder<Name, A["Type"], never, never, never> => builder({ name, argsSchema: options.args, inputs: [], handlers: {} });

/** Adds one input and its handler. The handler gets the message and `{ args }`. */
export const input =
  <S extends Tagged, Args, E1 = never, R1 = never>(
    schema: S,
    handler: (message: S["Type"], given: Given<Args>) => Effect.Effect<void, E1, R1>,
  ) =>
  <Name extends string, In, E, R>(self: Builder<Name, Args, In, E, R>): Builder<Name, Args, In | S["Type"], E | E1, R | R1> =>
    builder({
      ...self,
      inputs: [...self.inputs, schema],
      handlers: { ...self.handlers, [tagOf(schema)]: handler as AnyHandler },
    });


/** Ends the program with what it shows: a struct of states. Checks that every hand-off's answer is among the inputs. */
export const outputs =
  <Out extends Record<string, State.Any>>(states: Out) =>
  <Name extends string, Args, In, E, R>(
    self: Builder<Name, Args, In, E, R>,
  ): [Unlisted<R, In>] extends [never]
    ? Program.Program<Name, Args, In | (typeof Started)["Type"], OutOf<Out>, E, Exclude<R, Program.Listed<any>>, any>
    : NotListed<Unlisted<R, In>> => {
    const handled = self.inputs.some((i) => tagOf(i) === "started") ? self.inputs : [...self.inputs, Started];
    const base = Program.make(self.name, { args: self.argsSchema as any }) as any;

    return base.pipe(
      Program.inputs(Schema.Union(handled as any) as any, (message: any, given: any) => {
        const handler = self.handlers[message._tag];
        return handler ? handler(message, given) : Effect.void;
      }),
      Program.outputs(outputSchema(states) as any, function* () {
        return yield* (Effect.all(states as any) as any);
      }),
    );
  };
