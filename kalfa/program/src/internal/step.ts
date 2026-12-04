import { Context, Effect, Schema } from "effect";
import type * as State from "../State.ts";
import { Step } from "../Step.ts";

/** What the input stream carried. The program's types say what it is; the stream is typed by the program. */
export type Message = unknown;

/** What a step's declarations reach through the context, while it runs. */
class BufferKey extends Context.Service<BufferKey, StepBuffer>()("@kalfa/program/StepBuffer") {}

/**
 * Why a step failed, with the whole `Cause` it failed with, untouched. The run reads it back from the sink that hears every report of
 * the engine under it, and decides by that `Cause` what the process does.
 */
export class StepFailed extends Schema.TaggedError<StepFailed, { readonly brand: unique symbol }>()("StepFailed", {
  cause: Schema.Defect(),
}) {}

/**
 * Which declaration first used each state name in one process. A second, different declaration with a name already used is a defect at its
 * first touch: the types see two declarations of one name and one type as the same, and a program lists no states, so nothing at the start
 * could know them.
 */
export class Names {
  readonly program: string;
  readonly owners = new Map<string, State.Any>();

  constructor(program: string) {
    this.program = program;
  }

  claim(state: State.Any): Effect.Effect<void> {
    const owner = this.owners.get(state.name);

    if (owner === undefined) {
      this.owners.set(state.name, state);

      return Effect.void;
    }

    return owner === state
      ? Effect.void
      : Effect.die(new Error(`program ${this.program}: two states are named ${state.name}`));
  }
}

/**
 * The values one step, or one outputs run, works on. It starts from the Model's encoded values, keeps the step's own writes in a buffer so
 * a read sees them first, and encodes them when the step ends well.
 */
export class StepBuffer {
  readonly program: string;
  readonly names: Names;
  readonly model: Readonly<Record<string, unknown>>;
  readonly writable: boolean;
  // biome-ignore lint/suspicious/noExplicitAny: each entry holds the value type of its own state, and a map cannot say so
  readonly writes = new Map<string, { readonly state: State.Any; readonly value: any }>();

  constructor(names: Names, model: Readonly<Record<string, unknown>>, writable: boolean) {
    this.program = names.program;
    this.names = names;
    this.model = model;
    this.writable = writable;
  }

  /** The value a state has now: this step's write, else the Model's decoded value, else the first value. */
  current<N extends string, A>(state: State.State<N, A>): Effect.Effect<A> {
    return this.names.claim(state).pipe(
      Effect.andThen(() => {
        const written = this.writes.get(state.name);

        if (written !== undefined) {
          return Effect.succeed<A>(written.value);
        }

        if (!(state.name in this.model)) {
          return Effect.sync(state.defaultValue);
        }

        return Schema.decodeUnknownEffect(state.schema)(this.model[state.name]).pipe(Effect.orDie);
      }),
    );
  }

  /** Keeps a write for the end of the step. Outputs have no right to write: that is a defect past the types. */
  write<N extends string, A>(state: State.State<N, A>, value: A): Effect.Effect<void> {
    if (!this.writable) {
      return Effect.die(new Error(`program ${this.program}: outputs cannot write ${state.name}`));
    }

    return this.names.claim(state).pipe(
      Effect.andThen(
        Effect.sync(() => {
          this.writes.set(state.name, { state, value });
        }),
      ),
    );
  }

  /** The writes in their saved form. A value its schema cannot encode is a defect, and nothing of the step is saved. */
  encoded(): Effect.Effect<Record<string, unknown>> {
    return Effect.forEach(
      [...this.writes.values()],
      ({ state, value }) =>
        Schema.encodeEffect(state.schema)(value).pipe(
          Effect.orDie,
          Effect.map((encoded) => [state.name, encoded] as const),
        ),
      { concurrency: 1 },
    ).pipe(Effect.map((pairs) => Object.fromEntries(pairs)));
  }
}

const bufferIn = (context: Context.Context<never>): StepBuffer => {
  const found: unknown = Context.getOrUndefined(context, BufferKey);

  if (found instanceof StepBuffer) {
    return found;
  }

  throw new Error("a state was used outside a step or an outputs run");
};

/** One state call as a span of its own, in the span of the step or the outputs run it ran in. */
const call = <A>(
  name: string,
  state: State.Any,
  context: Context.Context<never>,
  run: (buffer: StepBuffer) => Effect.Effect<A>,
) => {
  const buffer = bufferIn(context);

  return run(buffer).pipe(
    Effect.withSpan(name, { attributes: { "kalfa.program.name": buffer.program, "kalfa.program.state": state.name } }),
  );
};

/** What `yield* state` does. */
export const readState = <N extends string, A>(
  state: State.State<N, A>,
  context: Context.Context<never>,
): Effect.Effect<A> => call("program.read", state, context, (buffer) => buffer.current(state));

/** What `state.set(value)` does. */
export const writeState = <N extends string, A>(
  state: State.State<N, A>,
  value: A,
  context: Context.Context<never>,
): Effect.Effect<void> => call("program.set", state, context, (buffer) => buffer.write(state, value));

/** What `state.update(f)` does: `f` runs on what the step sees now. */
export const updateState = <N extends string, A>(
  state: State.State<N, A>,
  f: (value: A) => A,
  context: Context.Context<never>,
): Effect.Effect<void> =>
  call("program.update", state, context, (buffer) =>
    buffer.current(state).pipe(Effect.andThen((value) => buffer.write(state, f(value)))),
  );

/** The context a step or an outputs run gets: its buffer, under the key every declaration reads. */
export const bufferContext = (buffer: StepBuffer): Context.Context<unknown> =>
  Context.makeUnsafe<unknown>(new Map([[BufferKey.key, buffer]]));

/** A step's delivery: its id and its metadata, as `Program.Step` gives them. */
export type StepDelivery = Step["Service"];

/** The context a step gets: its buffer, and its delivery under `Program.Step`. An init has no delivery, so no `Program.Step`. */
const stepContext = (buffer: StepBuffer, delivery: StepDelivery | undefined): Context.Context<unknown> =>
  delivery === undefined ? bufferContext(buffer) : Context.add(bufferContext(buffer), Step, delivery);

/** What a program's step or outputs body is, once erased: it takes the message or nothing, and the values it is given. */
export type Body = (input: Message, given: object) => Effect.Effect<unknown, unknown, unknown>;

/** The values the step started from, the one message, and its delivery; an init has none. */
interface StepInput {
  readonly message: Message;
  readonly states: Readonly<Record<string, unknown>>;
  readonly delivery: StepDelivery | undefined;
}

/** The span a step or an init runs in. */
type StepSpan = "program.step" | "program.init";

/**
 * One step, or the init: runs the author's body on a buffer over the Model it starts from, with its delivery as `Program.Step`, in its span
 * (`program.step` or `program.init`), which names the delivery id and ends with the body's own exit. When it ends well it answers the writes
 * in their saved form, all at once. Every failure, a typed error, a defect or an interrupt, keeps nothing and dies with `StepFailed`, which
 * holds the `Cause` whole.
 */
export const runStep = (
  names: Names,
  body: Body,
  given: object,
  input: StepInput,
  span: StepSpan = "program.step",
): Effect.Effect<{ readonly writes: Record<string, unknown> }> => {
  const buffer = new StepBuffer(names, input.states, true);

  // Suspended, so a body that throws before it gives its Effect is a defect of the step, in its span, with the rest.
  return Effect.suspend(() => body(input.message, given)).pipe(
    Effect.provideContext(stepContext(buffer, input.delivery)),
    Effect.andThen(() => buffer.encoded()),
    Effect.map((writes) => ({ writes })),
    Effect.withSpan(span, {
      attributes:
        input.delivery === undefined
          ? { "kalfa.program.name": names.program }
          : { "kalfa.program.name": names.program, "kalfa.program.delivery": input.delivery.id },
    }),
    Effect.catchCause((cause) => Effect.die(new StepFailed({ cause }))),
  );
};
