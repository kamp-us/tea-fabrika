/**
 * A program: a named piece of work with named states, run as a stream of messages.
 *
 * **Details**
 *
 * A program is declared with `make`, then given what it reads with `inputs` and what it shows with `outputs`, each once, and at most one
 * `init`, which runs once when a process starts, before its first message. Calling the program with its args gives a function from the
 * input stream to the output stream. The stream needs a `Journal` and whatever the init and the steps use, and nothing per state. A step's
 * typed error drops its writes and goes to Effect's `ErrorReporter`, with the step's `Program.Step` in the reporting fiber's context, and the
 * process goes on; a defect, a step that interrupts itself among them, ends the stream, and a typed error beside a defect is a defect too, as `Effect.orDie` makes it: same value, same place among
 * the step's reasons. A failed init stops the start: no step runs, its typed errors fail the stream, and anything else ends it as a
 * defect. The stream's error is the input's and the init's, so a `mapError` or `tapError` on the stream never sees a step's error.
 *
 * Each message a step handles has a delivery id and metadata, which the step reads with `yield* Program.Step` and nothing else can: the run
 * provides it, so it is in no requirement of the stream. A plain value gets a new id when it arrives; `deliver` hands one in.
 *
 * A program lists no states, so two declarations of one name are found when their types differ (the run call does not compile) and
 * otherwise at the first touch of the second one, as a defect: `program <program>: two states are named <state>`.
 */
import {
  type Cause,
  Effect,
  Function,
  Pipeable,
  Result,
  Schedule,
  Schema,
  Stream,
  type Types,
} from "effect";

import {
  type Declaration,
  declare,
  hasDeclarationFields,
  type InvalidProgram,
  type MatchingNeeds,
  type Needs,
  type Options,
} from "./internal/declaration.ts";
import type { RetryServices } from "./internal/deferred.ts";
import { deny, isDenied } from "./internal/guard.ts";
import {
  type ArgsOf,
  type Implementation,
  type InitErrors,
  type InputsOf,
  type OutputsOf,
  partsFrom,
  type Setup,
  type SetupServices,
  type StepErrors,
} from "./internal/implementation.ts";
import {
  type Args,
  hasArgs,
  type Parts,
  partsOf,
  register,
  registerSupervised,
  runnableOf,
} from "./internal/parts.ts";
import { type InitError, runProcess } from "./internal/process.ts";
import type { Message } from "./internal/step.ts";
import { type Policy, runSupervised } from "./internal/supervise.ts";
import { beforeRetry } from "./internal/tool.ts";
import type { Journal } from "./Journal.ts";
import type * as State from "./State.ts";
import type { Delivery, Step } from "./Step.ts";
import type { Supervisor } from "./Supervisor.ts";

export {
  type Declaration,
  type Description,
  inspect,
  derive,
  InvalidProgram,
  type Operation,
  type Provider,
} from "./internal/declaration.ts";
export { Schema };

/** A safe integer greater than zero. */
export const PositiveInt = Schema.Int.check(Schema.isGreaterThan(0));

/** Text containing a non-whitespace character. Preserves the text as supplied. */
export const NonBlankString = Schema.String.check(Schema.isPattern(/\S/u));

/**
 * A full commit id, as git prints it: 40 lowercase hex digits. A script hands a checked commit only to an input with this very check, or to one
 * that takes any text. An equal check written again is refused.
 */
export const CommitId = Schema.String.check(Schema.isPattern(/^[0-9a-f]{40}$/u)).annotate({
  identifier: "commit",
});

/**
 * One or more full commit ids. A script hands such a list only to an input with this very check: an equal check written again is refused, and so is
 * a plain list. Its type is any list, so a caller may hand over one it made first.
 */
export const CommitIds = Schema.Array(CommitId).check(Schema.isMinLength(1));

const Actor = Schema.Struct({
  name: Schema.NonEmptyString,
  to: Schema.optionalKey(
    Schema.Struct({
      name: Schema.NonEmptyString,
      id: Schema.NonEmptyString,
      computer: Schema.NonEmptyString,
      room: Schema.NonEmptyString,
    }),
  ),
});
/**
 * An actor's name, as a line gives it with `@`: `--by @scribe` is `{ name: "scribe" }`. Plain text does not fit.
 * A host that looked the name up adds `to`, the process it meant then.
 */
export const ActorName = Schema.declare(Schema.is(Actor), { identifier: "ActorName" });

const retryDelay = Schedule.min([
  Schedule.exponential("100 millis", 1.5),
  Schedule.spaced("5 seconds"),
]).pipe(Schedule.jittered);

/**
 * Repeat an idempotent request while the answer is pending. Keep the original
 * delivery id in the request. The interruptible schedule caps the delay only.
 * A defect still reaches the supervisor.
 *
 * @category combinators
 */
export const retryWhile = <A, B extends A>(
  request: () => Effect.Effect<A>,
  pending: (answer: A) => answer is B,
): Effect.Effect<Exclude<A, B>> =>
  Effect.suspend(() => {
    let first = true;
    return Effect.suspend(() => {
      const check = first ? Effect.void : beforeRetry;
      first = false;
      return Effect.andThen(check, request);
    }).pipe(
      // A tool that may not run fails at once, not after the next delay.
      Effect.catchIf(isDenied, () => deny),
      Effect.filterOrFail((answer): answer is Exclude<A, B> => !pending(answer)),
      Effect.retry(retryDelay),
      Effect.orDie,
    );
  });

export { Clock, DateTime, Duration } from "effect";
export { emit } from "./internal/step.ts";
export { ask, AskWait, Refused } from "./internal/refused.ts";
export { refusal } from "./internal/schemas.ts";
export { Service } from "effect/Context";
export { Follow, FollowReply, FollowRequest } from "./internal/observation.ts";
export { type Effect, gen } from "effect/Effect";
export { implement, type Implementation, type Setup } from "./internal/implementation.ts";
export { RoomWords, say, sayWait, waitsFrom, wordsFrom } from "./internal/words.ts";
export { DeliveryId, type Delivery, deliver, Metadata, Step } from "./Step.ts";

/**
 * Marks a program, with its name, args, input and output types as invariants, so a second `inputs` or `outputs` does not fit, and the
 * errors of its steps, which the stream does not carry.
 */
declare const ProgramTypeId: unique symbol;

/** Marks a program that has no init. */
declare const NoInitTypeId: unique symbol;

/** Marks a clash of state names. */
declare const ClashTypeId: unique symbol;

/** Marks a supervised program, with its name, so no combinator that takes a program takes it. */
declare const SupervisedTypeId: unique symbol;

/** Marks a message a program must list among its inputs. */
declare const ListedTypeId: unique symbol;

/**
 * What a call needs when its answer comes back later as a message `A`: that `A` is among the program's inputs. No layer provides it;
 * `inputs` removes it for every message its schema takes, and `init` too when the inputs came first, so a program that does not list `A`
 * keeps it, and its run call does not compile.
 *
 * @category models
 */
export interface Listed<out A> {
  readonly [ListedTypeId]: Types.Covariant<A>;
}

/**
 * Any program or supervised program, whatever its types: what a start takes.
 *
 * @category models
 */
export type Any = Plain | { readonly [SupervisedTypeId]: unknown };

/**
 * Any program that is not supervised, whatever its types: what a host with no supervisor takes.
 *
 * @category models
 */
export type Plain = { readonly [ProgramTypeId]: unknown };

/**
 * The init slot of a program that has none.
 *
 * @category models
 */
export interface NoInit {
  readonly [NoInitTypeId]: true;
}

/**
 * The init slot of a program that has one, with the errors its init can fail with.
 *
 * @category models
 */
export interface HasInit<E> {
  readonly error: Types.Covariant<E>;
}

/**
 * A program: its name, its args, the messages it reads, the outputs it shows, the errors of its steps, what they require, and whether it
 * has an init.
 *
 * @category models
 */
export interface Program<Name extends string, Args, In, Out, E, R, I = NoInit>
  extends Pipeable.Pipeable {
  readonly [ProgramTypeId]: {
    readonly name: Types.Invariant<Name>;
    readonly args: Types.Invariant<Args>;
    readonly in: Types.Invariant<In>;
    readonly out: Types.Invariant<Out>;
    readonly error: Types.Covariant<E>;
    readonly init: Types.Invariant<I>;
  };
  /**
   * Starts one process, with its args when the program declares them. The function it gives runs on an input stream of messages, each plain
   * or handed in with `deliver`, and its stream
   * needs `Journal` and what the init and the steps use, and no state. Its error is the input's and the init's: the steps' errors `E` are
   * reported, not carried.
   */
  (
    ...args: [Args] extends [never] ? [] : [args: Args]
  ): <E2, R2>(
    input: Stream.Stream<In | Delivery<In>, E2, R2>,
  ) => Stream.Stream<Out, E2 | InitError<I>, Exclude<R, State.Any | State.Write> | R2 | Journal>;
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

/** What init, a step and outputs are given beside the message: the args, when the program declares them. */
type Given<Args> = [Args] extends [never] ? Record<never, never> : { readonly args: Args };

type ServicesIn<Eff> = Eff extends Effect.Effect<any, any, infer R> ? R : never;

type ErrorsIn<Eff> = Eff extends Effect.Effect<any, infer E, any> ? E : never;

/** What a step needs from the run's caller: its services but `Step`, which the run provides to each step. */
type StepServices<R> = Exclude<R, Step>;

/** What a program needs once its inputs are `In`: every `Listed` of a message among them is met. */
type Unlisted<R, In> = Exclude<R, Listed<In>>;

/** What a process shows: its outputs, without the labels the run puts on each step's end. */
const shownOnly = (stream: ReturnType<typeof runProcess>) =>
  stream.pipe(
    Stream.filterMap((one) => (one._tag === "shown" ? Result.succeed(one.value) : Result.failVoid)),
  );

const build = (made: Parts): any =>
  register(
    Object.assign(
      (...args: ReadonlyArray<Args>) =>
        (input: Stream.Stream<Message, unknown, unknown>) =>
          shownOnly(
            runProcess(
              made,
              { args: args[0], hasArgs: hasArgs(made), argumentCount: args.length },
              input,
            ),
          ),
      Pipeable.Prototype,
    ),
    made,
  );

/**
 * Makes a callable program, or declares its four schema maps, startup actions and service requirements.
 * Include the services of each deferred answer in the declaration's `needs`, even for an answer-only handler.
 *
 * @category constructors
 */
export const make: {
  <const Name extends string, const Spec extends Options>(
    name: Name,
    options: Spec & { readonly needs: MatchingNeeds<Spec> },
  ): Declaration<Name, Spec>;
  <const Name extends string>(name: Name): Program<Name, never, never, never, never, never>;
  <const Name extends string, A extends Schema.Top>(
    name: Name,
    options: { readonly args: A },
  ): Program<Name, A["Type"], never, never, never, never>;
} = (name: string, options?: { readonly args: unknown }): any =>
  hasDeclarationFields(options)
    ? declare(name, options)
    : build({
        name,
        args: options?.args as Schema.Top | undefined,
        input: undefined,
        init: undefined,
        step: undefined,
        output: undefined,
        outputs: undefined,
      });

type Pair<D extends Declaration, S extends Setup<D>> = {
  readonly declaration: D;
  readonly implementation: Implementation<NoInfer<D>, S>;
};

type Bound<D extends Declaration, S extends Setup<D>, Name extends string> = Result.Result<
  ClashOr<
    SetupServices<S>,
    Program<
      Name,
      ArgsOf<D>,
      InputsOf<D>,
      OutputsOf<D>,
      StepErrors<S>,
      Needs<D>,
      HasInit<InitErrors<S> | InvalidProgram>
    >
  >,
  InvalidProgram
>;

/**
 * Checks the exported declaration and implementation, and registers them as a callable program.
 * A host may supply a qualified registration name. The declaration keeps its local name.
 *
 * @category constructors
 */
export const bind: {
  <const D extends Declaration, const S extends Setup<D>>(
    entry: Pair<D, S>,
    options?: undefined,
  ): Bound<D, S, D["name"]>;
  <const D extends Declaration, const S extends Setup<D>, const Name extends string>(
    entry: Pair<D, S>,
    options: { readonly name: Name },
  ): Bound<D, S, Name>;
  <const D extends Declaration, const S extends Setup<D>, const Name extends string>(
    entry: Pair<D, S>,
    options: { readonly name: Name } | undefined,
  ): Bound<D, S, D["name"] | Name>;
} = (entry: unknown, options?: { readonly name: string }): any =>
  Result.map(partsFrom(entry), (parts) =>
    build(options === undefined ? parts : { ...parts, name: options.name }),
  );

/** The qualified registration and original declaration of a bound executable. */
export const binding = (program: Any) => {
  const { name, declaration } = runnableOf(program).parts;
  return { name, declaration };
};

/**
 * Declares what a program reads: one schema for its messages, and the step that handles each, as a generator or as a function that gives
 * an Effect. A step may read its delivery with `yield* Program.Step`, which the run provides, so it leaves the step's requirements here. A
 * program has one.
 *
 * @category combinators
 */
export const inputs: {
  <M extends Schema.Top, Args, Eff extends Effect.Effect<any, any, any>>(
    schema: M,
    step: (message: M["Type"], given: Given<Args>) => Generator<Eff, void, never>,
  ): <Name extends string, Out, E, R, I>(
    self: Program<Name, Args, never, Out, E, R, I>,
  ) => ClashOr<
    R | StepServices<ServicesIn<Eff>>,
    Program<
      Name,
      Args,
      M["Type"],
      Out,
      E | ErrorsIn<Eff>,
      Unlisted<R | StepServices<ServicesIn<Eff>>, M["Type"]> | RetryServices<M>,
      I
    >
  >;
  <M extends Schema.Top, Args, E1, R1>(
    schema: M,
    step: (message: M["Type"], given: Given<Args>) => Effect.Effect<void, E1, R1>,
  ): <Name extends string, Out, E, R, I>(
    self: Program<Name, Args, never, Out, E, R, I>,
  ) => ClashOr<
    R | StepServices<R1>,
    Program<
      Name,
      Args,
      M["Type"],
      Out,
      E | E1,
      Unlisted<R | StepServices<R1>, M["Type"]> | RetryServices<M>,
      I
    >
  >;
} =
  (schema: Schema.Top, step: (message: any, given: any) => any) =>
  (self: object): any =>
    build({
      ...partsOf(self),
      input: schema,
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
export const outputs: <
  O extends Schema.Top,
  Args,
  Eff extends Effect.Effect<any, never, State.Any>,
>(
  schema: O,
  output: (given: Given<Args>) => Generator<Eff, O["Type"], never>,
) => <Name extends string, In, E, R, I>(
  self: Program<Name, Args, In, never, E, R, I>,
) => ClashOr<R | ServicesIn<Eff>, Program<Name, Args, In, O["Type"], E, R | ServicesIn<Eff>, I>> =
  (schema: Schema.Top, output: (given: any) => any) =>
  (self: object): any =>
    build({
      ...partsOf(self),
      outputs: schema,
      output: (given) => Effect.gen(() => output(given)),
    });

/**
 * Declares what runs once when a process starts, before its first message, as a generator or as a function that gives an Effect. It is
 * handed `{ args }` when the program declares them, may set states and use services, and the first step reads what it wrote. A failure
 * stops the start: its typed errors fail the stream, and no step runs. No output follows it. A program has at most one.
 *
 * @category combinators
 */
export const init: {
  <Args, Eff extends Effect.Effect<any, any, any>>(
    body: (given: Given<Args>) => Generator<Eff, void, never>,
  ): <Name extends string, In, Out, E, R>(
    self: Program<Name, Args, In, Out, E, R, NoInit>,
  ) => ClashOr<
    R | ServicesIn<Eff>,
    Program<Name, Args, In, Out, E, Unlisted<R | ServicesIn<Eff>, In>, HasInit<ErrorsIn<Eff>>>
  >;
  <Args, E1, R1>(
    body: (given: Given<Args>) => Effect.Effect<void, E1, R1>,
  ): <Name extends string, In, Out, E, R>(
    self: Program<Name, Args, In, Out, E, R, NoInit>,
  ) => ClashOr<R | R1, Program<Name, Args, In, Out, E, Unlisted<R | R1, In>, HasInit<E1>>>;
} =
  (body: (given: any) => any) =>
  (self: object): any =>
    build({
      ...partsOf(self),
      init: (given) => {
        const made = body(given);

        return Effect.isEffect(made) ? made : Effect.gen(() => made);
      },
    });

/**
 * A supervised program: it runs like its program, and its stream needs the `Supervisor` too. No combinator takes it: it is given no more
 * inputs, outputs or init, and is supervised once.
 *
 * @category models
 */
export interface Supervised<Name extends string, Args, In, Out, E, R, I> extends Pipeable.Pipeable {
  readonly [SupervisedTypeId]: {
    readonly requirements: Types.Covariant<R>;
    readonly name: Types.Invariant<Name>;
    readonly args: Types.Invariant<Args>;
    readonly in: Types.Invariant<In>;
    readonly out: Types.Invariant<Out>;
    readonly error: Types.Covariant<E>;
    readonly init: Types.Invariant<I>;
  };
  /**
   * Starts one supervised process, with its args when the program declares them, on an input stream of messages, each plain or handed in
   * with `deliver`, as the program's run call takes them. Its stream needs what the program's needs, the `Supervisor`
   * and what the restart policy uses, and its error is the input's and the init's.
   */
  (
    ...args: [Args] extends [never] ? [] : [args: Args]
  ): <E2, R2>(
    input: Stream.Stream<In | Delivery<In>, E2, R2>,
  ) => Stream.Stream<
    Out,
    E2 | InitError<I>,
    Exclude<R, State.Any | State.Write> | R2 | Journal | Supervisor
  >;
}

/**
 * What `supervise` takes: the restart policy, a `Schedule` handed each defect's whole `Cause`, as `Stream.retry` hands its Schedule each error.
 *
 * @category models
 */
export interface SuperviseOptions<RS> {
  readonly restart: Schedule.Schedule<unknown, Cause.Cause<never>, never, RS>;
}

/**
 * Supervises a program with a restart policy. A process that ends on a defect starts again on its own journal, once the
 * Schedule's delay has passed, and the step that died runs again first. When the Schedule ends, the stream fails with that defect's `Cause`.
 * A typed error, the input's own failure and a stop from outside never restart anything. Each restart and each stop is a record of the
 * `Supervisor`, and each restart is a `program.restart` span. The Schedule counts again from zero once a restarted process gets past the step it
 * ran again. Each process counts its own restarts.
 *
 * @category combinators
 */
export const supervise: {
  <RS>(
    options: SuperviseOptions<RS>,
  ): <Name extends string, Args, In, Out, E, R, I>(
    self: Program<Name, Args, In, Out, E, R, I>,
  ) => Supervised<Name, Args, In, Out, E, R | RS, I>;
  <Name extends string, Args, In, Out, E, R, I, RS>(
    self: Program<Name, Args, In, Out, E, R, I>,
    options: SuperviseOptions<RS>,
  ): Supervised<Name, Args, In, Out, E, R | RS, I>;
} = Function.dual(2, (self: object, options: { readonly restart: Policy }): any => {
  const made = partsOf(self);

  return registerSupervised(
    Object.assign(
      (...args: ReadonlyArray<Args>) =>
        (input: Stream.Stream<Message, unknown, unknown>) =>
          shownOnly(
            runSupervised(
              made,
              { args: args[0], hasArgs: hasArgs(made), argumentCount: args.length },
              input,
              options.restart,
            ),
          ),
      Pipeable.Prototype,
    ),
    made,
    options.restart,
  );
});

/** Give a flow its checked event contract. `committed` runs after each saved step and again on recovery, with the args. Send only from the saved state. */
export const flow =
  <R, A>(declaration: Declaration, committed: (given: Given<A>) => Effect.Effect<void, never, R>) =>
  <N extends string, I, O, E, S, B>(
    program: Program<N, A, I, O, E, S, B>,
  ): Program<N, A, I, O, E, S | R, B> =>
    build({
      ...partsOf(program),
      declaration,
      committed: (given) => committed(given as Given<A>),
    });
