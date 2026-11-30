/**
 * A program: a named piece of work with named states, run as a stream of messages.
 *
 * **Details**
 *
 * A program is declared with `make`, then given what it reads with `inputs` and what it shows with `outputs`, each once. Calling the
 * program with its args gives a function from the input stream to the output stream. The stream needs a `Journal` and whatever the steps
 * use, and nothing per state. A step's typed error drops its writes and goes to Effect's `ErrorReporter`, and the process goes on; a
 * defect, a step that interrupts itself among them, ends the stream. The stream's error is the input's alone, with one exception, as in
 * `Effect.orDie`: a defect beside a typed error ends the stream with the step's `Cause` untouched, so that typed error is still in it,
 * and a `mapError` or `tapError` on the stream may see it.
 *
 * A program lists no states, so two declarations of one name are found when their types differ (the run call does not compile) and
 * otherwise at the first touch of the second one, as a defect: `program <program>: two states are named <state>`.
 */
import { Effect, Pipeable, type Schema, type Stream, type Types } from "effect";
import { type Args, type Parts, runProcess } from "./internal/process.ts";
import type { Message } from "./internal/step.ts";
import type { Journal } from "./Journal.ts";
import type * as State from "./State.ts";

/**
 * Marks a program, with its name, args, input and output types as invariants, so a second `inputs` or `outputs` does not fit, and the
 * errors of its steps, which the stream does not carry.
 */
declare const ProgramTypeId: unique symbol;

/** Marks a clash of state names. */
declare const ClashTypeId: unique symbol;

/**
 * A program: its name, its args, the messages it reads, the outputs it shows, the errors of its steps and what they require.
 *
 * @category models
 */
export interface Program<Name extends string, Args, In, Out, E, R> extends Pipeable.Pipeable {
  readonly [ProgramTypeId]: {
    readonly name: Types.Invariant<Name>;
    readonly args: Types.Invariant<Args>;
    readonly in: Types.Invariant<In>;
    readonly out: Types.Invariant<Out>;
    readonly error: Types.Covariant<E>;
  };
  /**
   * Starts one process, with its args when the program declares them. The function it gives runs on an input stream, and its stream
   * needs `Journal` and what the steps use, and no state. Its error is the input's: the steps' errors `E` are reported, not carried.
   */
  (
    ...args: [Args] extends [never] ? [] : [args: Args]
  ): <E2, R2>(
    input: Stream.Stream<In, E2, R2>,
  ) => Stream.Stream<Out, E2, Exclude<R, State.Any | State.Write> | R2 | Journal>;
}

/**
 * What a program becomes when two of its states share a name and differ in type. No run call takes it.
 *
 * @category models
 */
export interface StateClash<Name extends string> {
  readonly [ClashTypeId]: Types.Invariant<Name>;
  readonly clash: `two states are named ${Name}`;
}

type StateNames<R> = R extends State.State<infer N, any> ? N : never;

/** The names that two different state types in `R` share. */
type Clashes<R> = {
  [N in StateNames<R>]: Types.IsUnion<Extract<R, State.State<N, any>>> extends true ? N : never;
}[StateNames<R>];

/** The program, or a `StateClash` when two of its states share a name and differ in type. */
type ClashOr<R, P> = [Clashes<R>] extends [never] ? P : StateClash<Clashes<R>>;

/** What a step and outputs are given beside the message: the args, when the program declares them. */
type Given<Args> = [Args] extends [never] ? Record<never, never> : { readonly args: Args };

type ServicesIn<Eff> = Eff extends Effect.Effect<any, any, infer R> ? R : never;

type ErrorsIn<Eff> = Eff extends Effect.Effect<any, infer E, any> ? E : never;

const parts = new WeakMap<object, Parts>();

const build = (made: Parts): any => {
  const program = Object.assign(
    (...args: ReadonlyArray<Args>) =>
      (input: Stream.Stream<Message, unknown, unknown>) =>
        runProcess(made, { args: args[0], hasArgs: made.hasArgs }, input),
    Pipeable.Prototype,
  );

  parts.set(program, made);

  return program;
};

const describe = (program: object): Parts => {
  const found = parts.get(program);

  if (found === undefined) {
    throw new Error("not a program made by Program.make");
  }

  return found;
};

/**
 * Starts a program with a name, and with args when it takes them: values a process is started with, which stay fixed for its life.
 *
 * @category constructors
 */
export const make: {
  <const Name extends string>(name: Name): Program<Name, never, never, never, never, never>;
  <const Name extends string, A extends Schema.Top>(
    name: Name,
    options: { readonly args: A },
  ): Program<Name, A["Type"], never, never, never, never>;
} = (name: string, options?: { readonly args: Schema.Top }) =>
  build({ name, hasArgs: options !== undefined, step: undefined, output: undefined });

/**
 * Declares what a program reads: one schema for its messages, and the step that handles each, as a generator or as a function that gives
 * an Effect. A program has one.
 *
 * @category combinators
 */
export const inputs: {
  <M extends Schema.Top, Args, Eff extends Effect.Effect<any, any, any>>(
    schema: M,
    step: (message: M["Type"], given: Given<Args>) => Generator<Eff, void, never>,
  ): <Name extends string, Out, E, R>(
    self: Program<Name, Args, never, Out, E, R>,
  ) => ClashOr<R | ServicesIn<Eff>, Program<Name, Args, M["Type"], Out, E | ErrorsIn<Eff>, R | ServicesIn<Eff>>>;
  <M extends Schema.Top, Args, E1, R1>(
    schema: M,
    step: (message: M["Type"], given: Given<Args>) => Effect.Effect<void, E1, R1>,
  ): <Name extends string, Out, E, R>(
    self: Program<Name, Args, never, Out, E, R>,
  ) => ClashOr<R | R1, Program<Name, Args, M["Type"], Out, E | E1, R | R1>>;
} =
  (_schema: Schema.Top, step: (message: any, given: any) => any) =>
  (self: object): any =>
    build({
      ...describe(self),
      step: (message, given) => {
        const made = step(message, given);

        return Effect.isEffect(made) ? made : Effect.gen(() => made);
      },
    });

/**
 * Declares what a program shows: one schema and one generator that only reads states. Several outputs are one struct.
 *
 * @category combinators
 */
export const outputs: <O extends Schema.Top, Args, Eff extends Effect.Effect<any, never, State.Any>>(
  schema: O,
  output: (given: Given<Args>) => Generator<Eff, O["Type"], never>,
) => <Name extends string, In, E, R>(
  self: Program<Name, Args, In, never, E, R>,
) => ClashOr<R | ServicesIn<Eff>, Program<Name, Args, In, O["Type"], E, R | ServicesIn<Eff>>> =
  (_schema: Schema.Top, output: (given: any) => any) =>
  (self: object): any =>
    build({ ...describe(self), output: (given) => Effect.gen(() => output(given)) });
