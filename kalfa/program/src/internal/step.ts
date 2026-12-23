import { Cause, Context, Effect, type Exit, Option, Schema, Tracer } from "effect";

import type * as State from "../State.ts";
import { Metadata, Step } from "../Step.ts";
import { type Declaration, isFinal } from "./declaration.ts";
import { refusable, Refusable } from "./guard.ts";
import { behind, hostWork } from "./hostWork.ts";
import { Ended as Reason } from "./schemas.ts";
import type { Ref } from "./schemas.ts";
import { InTool, type Self, SelfKey, UseKey } from "./self.ts";
import type { Changes, Link, Timer } from "./timers.ts";
import { type Uses, UsesKey, usesContext } from "./tool.ts";

/** What the input stream carried. The program's types say what it is; the stream is typed by the program. */
export type Message = unknown;

/** What a step's declarations reach through the context, while it runs. */
class BufferKey extends Context.Service<BufferKey, StepBuffer>()("@kalfa/program/StepBuffer") {}

/**
 * Why a step failed, with the whole `Cause` it failed with, untouched. The run reads it back from the sink that hears every report of
 * the engine under it, and decides by that `Cause` what the process does.
 */
export class StepFailed extends Schema.TaggedError<StepFailed, { readonly brand: unique symbol }>()(
  "StepFailed",
  {
    cause: Schema.Defect(),
  },
) {}

/**
 * Which declaration first used each state name in one process. A second, different declaration with a name already used is a defect at its
 * first touch: the types see two declarations of one name and one type as the same, and a program lists no states, so nothing at the start
 * could know them.
 */
export class Names {
  readonly program: string;
  readonly owners = new Map<string, State.Any>();

  readonly declaration: Declaration | undefined;
  readonly flow: boolean;
  constructor(program: string, declaration?: Declaration, flow = false) {
    this.declaration = declaration;
    this.flow = flow;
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

/** A state's codec for the journal: its value to and from the JSON form the log keeps as text. */
const jsonOf = <A>(schema: Schema.Codec<A, unknown, never, never>) => Schema.toCodecJson(schema);

/**
 * The values one step, or one outputs run, works on. It starts from the Model's values in their JSON form, keeps the step's own writes in a
 * buffer so a read sees them first, and encodes them when the step ends well.
 */
export class StepBuffer {
  readonly program: string;
  readonly names: Names;
  readonly model: Readonly<Record<string, unknown>>;
  readonly body: "init" | "step" | "outputs";
  finish = false;
  readonly events: Publication[] = [];
  // biome-ignore lint/suspicious/noExplicitAny: each entry holds the value type of its own state, and a map cannot say so
  readonly writes = new Map<string, { readonly state: State.Any; readonly value: any }>();
  /** The timers this body started and did not cancel, in start order. */
  readonly started: Array<Timer> = [];
  /** The refs this body canceled that it did not start. */
  readonly canceled = new Set<Ref>();
  /** How often this run of the body asked for the same thing, by the request. */
  private readonly asked = new Map<string, number>();
  /** The body's own span, read once when it begins: the link each timer it starts keeps. */
  span: Link | undefined;

  constructor(names: Names, model: Readonly<Record<string, unknown>>, body: StepBuffer["body"]) {
    this.program = names.program;
    this.names = names;
    this.model = model;
    this.body = body;
  }

  /**
   * The value a state has now: this step's write, else the Model's value decoded from its JSON form, else the first value. A saved value
   * that no longer fits the schema is a defect here, at its first read, and not before.
   */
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

        return Schema.decodeUnknownEffect(jsonOf(state.schema))(this.model[state.name]).pipe(
          Effect.orDie,
          hostWork,
        );
      }),
    );
  }

  /** Keeps a write for the end of the step. Outputs have no right to write: that is a defect past the types. */
  write<N extends string, A>(state: State.State<N, A>, value: A): Effect.Effect<void> {
    if (this.body === "outputs") {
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

  /** Which of this run's equal requests this one is, from 1. A body run again counts the same way. */
  count(request: string): number {
    const nth = (this.asked.get(request) ?? 0) + 1;
    this.asked.set(request, nth);
    return nth;
  }

  /** Keeps a started timer for the end of the body, linked to the body's span. */
  start(timer: Timer): void {
    this.started.push(this.span === undefined ? timer : { ...timer, link: this.span });
  }

  /** Keeps a cancel for the end of the body: a timer this body started is dropped at once, and any other ref leaves the Model then. */
  cancel(ref: Ref): void {
    const index = this.started.findIndex((timer) => timer.ref === ref);

    if (index === -1) {
      this.canceled.add(ref);
    } else {
      this.started.splice(index, 1);
    }
  }

  /** What the body did to the timers, or nothing when it touched none. */
  timers(): Changes | undefined {
    return this.started.length === 0 && this.canceled.size === 0
      ? undefined
      : { started: [...this.started], canceled: [...this.canceled] };
  }

  /** The writes in their JSON form. A value its schema cannot encode is a defect, and nothing of the step is saved. */
  encoded(): Effect.Effect<Record<string, Schema.Json>> {
    return Effect.forEach(
      [...this.writes.values()],
      ({ state, value }) =>
        Schema.encodeEffect(jsonOf(state.schema))(value).pipe(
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

/** The buffer a timer call reaches: a step's or an init's, never an outputs run's, which writes nothing. None outside them. */
export const timerBufferIn = (context: Context.Context<never>): StepBuffer | undefined => {
  const found: unknown = Context.getOrUndefined(context, BufferKey);

  return found instanceof StepBuffer && found.body !== "outputs" ? found : undefined;
};

/** A supplied Step alone never makes an init or a projection an input handler. */
export const finish: Effect.Effect<void, never, Step> = Effect.contextWith(
  (context: Context.Context<Step>) => {
    const buffer: unknown = Context.getOrUndefined(context, BufferKey);
    if (!(buffer instanceof StepBuffer) || buffer.body !== "step")
      return Effect.die(new Error("only a step can finish a process"));
    buffer.finish = true;
    return Effect.void;
  },
);

/** One state call as a span of its own, in the span of the step or the outputs run it ran in. */
const call = <A>(
  name: string,
  state: State.Any,
  context: Context.Context<never>,
  run: (buffer: StepBuffer) => Effect.Effect<A>,
) => {
  const buffer = bufferIn(context);

  return run(buffer).pipe(
    Effect.withSpan(name, {
      attributes: { "kalfa.program.name": buffer.program, "kalfa.program.state": state.name },
    }),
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
): Effect.Effect<void> =>
  call("program.set", state, context, (buffer) => buffer.write(state, value));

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

/**
 * The context a step gets: its buffer, its delivery under `Program.Step`, its tool uses and the process it belongs to. An init has no
 * delivery, no uses and no `Self`, so neither `Program.Step`, a tool nor a process call works there.
 */
const stepContext = (
  buffer: StepBuffer,
  delivery: StepDelivery | undefined,
  uses: Uses | undefined,
  self: Self | undefined,
): Context.Context<unknown> => {
  const withDelivery =
    delivery === undefined
      ? bufferContext(buffer)
      : Context.add(bufferContext(buffer), Step, delivery);
  const withUses =
    uses === undefined ? withDelivery : Context.merge(withDelivery, usesContext(uses));

  return self === undefined
    ? withUses
    : Context.add(withUses, SelfKey, {
        ...self,
        ...(delivery
          ? { source: structuredClone(self.source ?? delivery.metadata), delivery: delivery.id }
          : {}),
      });
};

/**
 * A caller's context without what belongs to its step or its span: what a child it starts inherits. The child's run provides its own step
 * keys, and its run span is a root of its own. The call's public type says the caller holds what the child needs, so the run, its types
 * erased, takes it as all it needs.
 */
export const withoutStep = (context: Context.Context<never>): Context.Context<unknown> =>
  Context.merge(
    erased,
    Context.omit(
      BufferKey,
      Step,
      UsesKey,
      SelfKey,
      InTool,
      UseKey,
      Refusable,
      Tracer.ParentSpan,
    )(context),
  );

/**
 * Runs this with these services and no others: the code of one program, called by another or by a host. What it leaves to clean up runs right
 * after it, with the same services. It takes a function, since a schema runs its plain checks as soon as it is asked to read or write.
 */
export const runsWith =
  (services: Context.Context<never>) =>
  <A, E>(use: () => Effect.Effect<A, E>): Effect.Effect<A, E> =>
    Effect.updateContext(
      Effect.scoped(Effect.suspend(use)),
      (): Context.Context<never> => services,
    );

/** An empty context, typed as one that holds what an erased run needs: merged onto the caller's, it says so. */
const erased: Context.Context<unknown> = Context.makeUnsafe<unknown>(new Map());

/** What a program's step or outputs body is, once erased: it takes the message or nothing, and the values it is given. */
export type Body = (input: Message, given: object) => Effect.Effect<unknown, unknown, unknown>;

/**
 * What a step starts from: the one message and the states, both in their JSON form, its delivery, its tool uses and its process; an init has
 * none of the last three.
 */
interface StepInput {
  readonly message: Schema.Json;
  readonly states: Readonly<Record<string, Schema.Json>>;
  readonly delivery: StepDelivery | undefined;
  readonly uses: Uses | undefined;
  readonly self: Self | undefined;
}

/** What a step or an init ended with: its writes in their JSON form, and what it did to the timers, if anything. */
interface Ended {
  readonly writes: Record<string, Schema.Json>;
  readonly timers?: Changes;
  readonly finish?: true;
  readonly events?: readonly Publication[];
}

/** What a step ended with, or the `Cause` it failed with, untouched. */
type Stepped = Exit.Exit<Ended, unknown>;

/** How one run of a body is told apart: its span (`program.step` or `program.init`), and whether the run started it again from its journal. */
interface Run {
  readonly span: "program.step" | "program.init";
  readonly recovered: boolean;
  /** The span of the step or init that started the timer this step handles, when it is a timeout's. */
  readonly link?: Link | undefined;
  readonly request?: Link | undefined;
}

/**
 * One step, or the init: decodes the message from its JSON form, runs the author's body on a buffer over the Model it starts from, with its
 * delivery as `Program.Step`, in its span, which names the delivery id and ends with the body's own exit, and gives that exit. When it ends
 * well it answers the writes in their JSON form, all at once. A message that no longer decodes is a defect of the step. A step the run started
 * again from its journal says so on its span.
 */
export const runStep = (
  names: Names,
  body: Body,
  given: object,
  input: StepInput,
  read: (message: Schema.Json) => Effect.Effect<Message, unknown, unknown>,
  run: Run,
): Effect.Effect<Stepped, never, unknown> => {
  const buffer = new StepBuffer(
    names,
    input.states,
    input.delivery === undefined ? "init" : "step",
  );
  const attributes = {
    "kalfa.program.name": names.program,
    ...(input.delivery === undefined ? {} : { "kalfa.program.delivery": input.delivery.id }),
    ...(run.recovered ? { "kalfa.program.recovered": true } : {}),
  };

  const spanOf = Effect.map(Effect.currentSpan.pipe(Effect.option), (span) => {
    buffer.span = Option.getOrUndefined(
      Option.map(span, ({ traceId, spanId }) => ({ traceId, spanId })),
    );
    if (input.uses !== undefined) input.uses.span = buffer.span;
  });
  const links = [run.link, run.request].flatMap((link) =>
    link === undefined ? [] : [{ span: Tracer.externalSpan(link), attributes: {} }],
  );

  // Suspended, so a body that throws before it gives its Effect is a defect of the step, in its span, with the rest.
  return Effect.andThen(spanOf, hostWork(Effect.orDie(read(input.message)))).pipe(
    // Inside `refusable`, so the program's context holds the work that a refusal ends.
    Effect.flatMap((message) =>
      refusable(
        Effect.contextWith((context: Context.Context<unknown>) =>
          Effect.provideContext(
            Effect.suspend(() => body(message, given)),
            behind(context),
          ),
        ),
      ),
    ),
    Effect.provideContext(stepContext(buffer, input.delivery, input.uses, input.self)),
    Effect.andThen(() => buffer.encoded()),
    Effect.map((writes): Ended => {
      const timers = buffer.timers();

      return {
        writes,
        ...(timers === undefined ? {} : { timers }),
        ...(buffer.events.length ? { events: [...buffer.events] } : {}),
        ...(buffer.finish ? { finish: true } : {}),
      };
    }),
    Effect.withSpan(run.span, { attributes, links }),
    Effect.exit,
  );
};

/**
 * Whether a failed step's `Cause` is a typed error the process goes on from: a typed error, alone or beside an interrupt, and no defect. A
 * defect anywhere, or a step that only interrupted itself, ends the process.
 */
export const isTyped = (cause: Cause.Cause<unknown>): boolean =>
  Cause.hasFails(cause) && !Cause.hasDies(cause);

const named = { name: Schema.NonEmptyString, data: Schema.Json };
export const Event = Schema.TaggedUnion({
  event: named,
  ending: named,
  ended: { reason: Reason },
});
type Event = typeof Event.Type;
// Native answers use their own command metadata. One flow wake can carry several authors.
export const Publication = Schema.Union([
  Event,
  Schema.Struct({ event: Event, metadata: Metadata }),
]);
type Publication = typeof Publication.Type;

/** Buffer one checked copy. The successful answer owns the entire batch, including finish. */
export const emit = <D extends Declaration, K extends keyof D["events"] & string>(
  declaration: D,
  name: K,
  data: NoInfer<D["events"][K]["Type"]>,
): Effect.Effect<void, never, Step> => publish(declaration, name, data);

/** Tells on what a step of this flow told. Its schema is that step's own code, so it runs with nothing of the flow. */
export const republish = (
  declaration: Declaration,
  name: string,
  data: unknown,
  metadata: Metadata,
) => publish(declaration, name, data, metadata);

const publish = (
  declaration: Declaration,
  name: string,
  data: unknown,
  metadata?: Metadata,
): Effect.Effect<void, never, Step> =>
  Effect.contextWith((context: Context.Context<Step>) =>
    Effect.gen(function* () {
      const buffer = bufferIn(context);
      if (
        buffer.body !== "step" ||
        buffer.finish ||
        (metadata !== undefined && !buffer.names.flow) ||
        buffer.names.declaration !== declaration ||
        !Object.hasOwn(declaration.events, name)
      )
        return yield* Effect.die(new Error("invalid publication"));
      const field = declaration.events[name]!;
      const apart = metadata === undefined ? Effect.suspend : runsWith(Context.empty());
      const strict = { onExcessProperty: "error" } as const;
      const value = structuredClone(
        yield* apart(() =>
          Schema.encodeUnknownEffect(Schema.toCodecJson(field), strict)(data).pipe(Effect.orDie),
        ),
      );
      yield* Schema.decodeUnknownEffect(Schema.Json)(value).pipe(Effect.orDie);
      yield* apart(() =>
        Schema.decodeUnknownEffect(Schema.toCodecJson(field), strict)(value).pipe(Effect.orDie),
      );
      if (buffer.finish) return yield* Effect.die(new Error("step already finished"));
      const final = isFinal(field);
      const event: Event = { _tag: final ? "ending" : "event", name, data: value };
      buffer.events.push(
        metadata === undefined ? event : { event, metadata: structuredClone(metadata) },
      );
      if (final) buffer.finish = true;
    }),
  );

/** A runtime outcome is available only to the installed flow handler. */
export const propagate = (reason: typeof Reason.Type): Effect.Effect<void, never, Step> =>
  Effect.contextWith((context: Context.Context<Step>) => {
    const buffer = bufferIn(context);
    if (buffer.body !== "step" || buffer.finish || !buffer.names.flow)
      return Effect.die(new Error("invalid flow outcome"));
    buffer.events.push({ _tag: "ended", reason });
    buffer.finish = true;
    return Effect.void;
  });
