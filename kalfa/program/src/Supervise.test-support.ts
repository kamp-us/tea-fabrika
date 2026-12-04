// What the laws of `Program.supervise` share: one made-up program whose init, steps and outputs die where a drawn run says, the generators, a plain
// model of a supervised process with no engine and no Effect, and the way a law runs a supervised stream to its end under the TestClock.
//
// A drawn run is the args of one process and its messages. Where a defect strikes, and how often, is in the run itself: in the args for the init and
// the outputs, in a message for its step. So two processes of one program can die in different places, and one program value serves every law.
import {
  Arbitrary,
  Cause,
  Clock,
  Deferred,
  Duration,
  Effect,
  ErrorReporter,
  Exit,
  Fiber,
  Layer,
  Option,
  type Pull,
  Schedule,
  Schema,
  Stream,
  Tracer,
} from "effect";
import { TestClock } from "effect/testing";
import { Journal, Program, State } from "./index.ts";
import { type Delivery, DeliveryId, Step } from "./Step.ts";
import type { Entry } from "./Supervisor.ts";
import { SupervisorMemory } from "./SupervisorMemory.ts";

/** The shared seed: a fixed seed makes a red run repeat. */
export const SEED = 213501;

// ---- the small tools the generators are built from

/** A whole number from `minimum` to `maximum`. */
const between = (minimum: number, maximum: number): Arbitrary.Arbitrary<number> =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum })));

/** One of the choices. */
const pick = <const A>(choices: ReadonlyArray<A>): Arbitrary.Arbitrary<A> =>
  between(0, choices.length - 1).pipe(
    Arbitrary.map((index) => {
      const found = choices[index];

      if (found === undefined) {
        throw new Error("pick drew an index outside its choices");
      }

      return found;
    }),
  );

// ---- the states

/** What the program counts: init sets it to the start, each step adds its message's number. */
const Seen = State.make("seen", { schema: Schema.Finite, defaultValue: () => 0 });

/** A number its schema cannot save when it is not finite: a step that writes `NaN` here dies after its body, when its writes are saved. */
const Mark = State.make("mark", { schema: Schema.Finite, defaultValue: () => 0 });

// ---- the defects

/** What a defect is thrown as (i): an `Error`, a schema-made tagged error, a string, a number. */
const Thrown = Schema.Literals(["error", "tagged", "string", "number"]);

type Thrown = typeof Thrown.Type;

/** A tagged error made by a schema, thrown as a defect. Its `name` is its tag. */
class Boom extends Schema.TaggedError<Boom, { readonly brand: unique symbol }>()("Boom", {
  text: Schema.String,
}) {}

/** How a body dies: on its first `times` runs, as `thrown`, with `text` or `code` as the message a record must never hold. */
const Death = Schema.Struct({ times: Schema.Int, thrown: Thrown, text: Schema.String, code: Schema.Int });

type Death = typeof Death.Type;

/** A death that never runs out. */
export const ALWAYS = 1000;

/** Where in a step a defect strikes (c): its body's Effect, a throw before the body gives one, an interrupt of itself, or the save of its writes. */
const StepWhere = Schema.Literals(["step", "throw", "interrupt", "encode"]);

type Where = typeof StepWhere.Type | "init" | "outputs";

/** Every place a defect can strike (c). */
const WHERES: ReadonlyArray<Where> = ["init", "step", "throw", "interrupt", "encode", "outputs"];

/** The typed error of a step. */
class Refused extends Schema.TaggedError<Refused, { readonly brand: unique symbol }>()("Refused", {
  id: Schema.Int,
}) {}

/** The typed error of an init. */
class InitRefused extends Schema.TaggedError<InitRefused, { readonly brand: unique symbol }>()("InitRefused", {}) {}

/** The typed error of an input. */
export class Oops extends Schema.TaggedError<Oops, { readonly brand: unique symbol }>()("Oops", {}) {}

/** One message: its number, and how its step ends: well, with a typed error, by waiting for a stop, or by a defect. */
export const Add = Schema.Struct({
  id: Schema.Int,
  n: Schema.Int,
  fault: Schema.optionalKey(Schema.Struct({ where: StepWhere, death: Death })),
  typed: Schema.optionalKey(Schema.Boolean),
  wait: Schema.optionalKey(Schema.Boolean),
});

export type Add = typeof Add.Type;

/** The args of one process: the key its bodies are counted under, the start, and how its init and its outputs end. */
export const Args = Schema.Struct({
  key: Schema.String,
  start: Schema.Int,
  init: Schema.optionalKey(Death),
  initTyped: Schema.optionalKey(Schema.Boolean),
  /** The outputs die on their first `times` runs from the step of message `from` on. */
  outputs: Schema.optionalKey(Schema.Struct({ from: Schema.Int, death: Death })),
});

export type Args = typeof Args.Type;

/** A fresh defect of the drawn kind, a new value on each call, so a law can tell one life's defect from another's. */
const defectFor = (death: Death): unknown => {
  switch (death.thrown) {
    case "error":
      return new Error(death.text);
    case "tagged":
      return new Boom({ text: death.text });
    case "string":
      return death.text;
    case "number":
      return death.code;
  }
};

/** The class a record names for a defect of the drawn kind. */
export const classOf = (thrown: Thrown): string =>
  ({ error: "Error", tagged: "Boom", string: "string", number: "number" })[thrown];

/** The class a record names for a defect at `where`: the engine makes the defect of a step that interrupts itself, and of a write it cannot save. */
const classAt = (where: Where, death: Death): string =>
  where === "interrupt" ? "Error" : where === "encode" ? "SchemaError" : classOf(death.thrown);

// ---- the world: what the bodies did, kept outside every journal

/** The most lives a law lets a process live: a run past it fails the law rather than hang. */
const LIVES = 50;

/** One thing a body did, in the order of all of them: a start, or a death with the defect it made, when the program made it itself. */
type Event =
  | { readonly _tag: "start"; readonly key: string; readonly site: string; readonly at: number }
  | {
      readonly _tag: "death";
      readonly key: string;
      readonly site: string;
      readonly at: number | undefined;
      readonly defect: Option.Option<unknown>;
    };

export interface World {
  readonly runs: Map<string, number>;
  readonly events: Array<Event>;
  readonly outputsDied: Map<string, number>;
  readonly lastStep: Map<string, number>;
  /** The delivery id each run of a body read, by `<key>/step/<id>`, in order. */
  readonly ids: Map<string, Array<string>>;
  /** Told by a waiting step on its first run, so the law knows when to stop the process. */
  readonly entered: Deferred.Deferred<void>;
}

export const makeWorld: Effect.Effect<World> = Effect.map(Deferred.make<void>(), (entered) => ({
  runs: new Map(),
  events: [],
  outputsDied: new Map(),
  lastStep: new Map(),
  ids: new Map(),
  entered,
}));

/** How often a process's body at `site` (`init`, or `step/<id>`) ran. */
export const runsOf = (world: World, key: string, site: string): number => world.runs.get(`${key}/${site}`) ?? 0;

/** Counts one more run of a body and gives its number. */
const bump = (world: World, key: string, site: string): number => {
  const run = runsOf(world, key, site) + 1;

  world.runs.set(`${key}/${site}`, run);

  return run;
};

/** The deaths of one process, in order. */
export const deathsOf = (world: World, key: string) =>
  world.events.flatMap((event) => (event._tag === "death" && event.key === key ? [event] : []));

/** Notes a death and gives the Effect that dies with its defect. */
const dying = (world: World, key: string, site: string, death: Death) =>
  Effect.flatMap(Clock.currentTimeMillis, (at) => {
    const defect = defectFor(death);

    world.events.push({ _tag: "death", key, site, at, defect: Option.some(defect) });

    return Effect.die(defect);
  });

/** The step's body, in the form that gives an Effect, so it can throw before it gives one. */
const step = (world: World, message: Add, args: Args) => {
  const site = `step/${message.id}`;
  const run = bump(world, args.key, site);
  const fault = message.fault;
  const dies = fault !== undefined && run <= fault.death.times;

  world.lastStep.set(args.key, message.id);

  // A restart loop that never yields never lets `drive` count its lives, so past the cap the body parks, and `drive` stops the run.
  if (run > LIVES) {
    return Effect.never;
  }

  if (dies && fault.where === "throw") {
    const defect = defectFor(fault.death);

    world.events.push({ _tag: "death", key: args.key, site, at: undefined, defect: Option.some(defect) });

    throw defect;
  }

  return Effect.gen(function* () {
    world.events.push({ _tag: "start", key: args.key, site, at: yield* Clock.currentTimeMillis });

    const delivery = yield* Step;

    world.ids.set(`${args.key}/${site}`, [...(world.ids.get(`${args.key}/${site}`) ?? []), delivery.id]);

    if (message.wait === true && run === 1) {
      yield* Deferred.succeed(world.entered, undefined);

      return yield* Effect.never;
    }

    yield* Seen.update((value) => value + message.n);

    if (message.typed === true) {
      return yield* new Refused({ id: message.id });
    }

    if (!dies) {
      return;
    }

    if (fault.where === "step") {
      return yield* dying(world, args.key, site, fault.death);
    }

    const at = yield* Clock.currentTimeMillis;

    world.events.push({ _tag: "death", key: args.key, site, at, defect: Option.none() });

    if (fault.where === "interrupt") {
      return yield* Effect.interrupt;
    }

    yield* Mark.set(Number.NaN);
  });
};

/** The program every law supervises, under a name of its own. */
export const flaky = (world: World, name = "flaky") =>
  Program.make(name, { args: Args }).pipe(
    Program.init(function* ({ args }) {
      const run = bump(world, args.key, "init");

      if (run > LIVES) {
        return yield* Effect.never;
      }

      world.events.push({ _tag: "start", key: args.key, site: "init", at: yield* Clock.currentTimeMillis });

      if (args.initTyped === true) {
        return yield* new InitRefused();
      }

      if (args.init !== undefined && run <= args.init.times) {
        return yield* dying(world, args.key, "init", args.init);
      }

      yield* Seen.set(args.start);
    }),
    Program.inputs(Add, (message, { args }) => step(world, message, args)),
    Program.outputs(Schema.Finite, function* ({ args }) {
      const seen = yield* Seen;
      const fault = args.outputs;
      const last = world.lastStep.get(args.key) ?? -1;
      const died = world.outputsDied.get(args.key) ?? 0;

      if (fault !== undefined && last >= fault.from && died < fault.death.times) {
        world.outputsDied.set(args.key, died + 1);

        return yield* dying(world, args.key, `outputs/${last}`, fault.death);
      }

      return seen;
    }),
  );

// ---- one process's run, and the plain model of it

/** One process: its args and its messages. */
export interface Run {
  readonly args: Args;
  readonly messages: ReadonlyArray<Add>;
}

/** What the model says one record holds, beside the program, the wait and the time. */
interface Said {
  readonly _tag: "restart" | "stop";
  readonly restarts: number;
  readonly class: string;
}

/** What the model says a supervised process does. */
interface Model {
  readonly outputs: ReadonlyArray<number>;
  readonly records: ReadonlyArray<Said>;
  /** How often each body ran: `init`, `step/<id>`. */
  readonly runs: ReadonlyMap<string, number>;
  readonly ranOut: boolean;
}

/**
 * The plain model: lives in a row, each a list of bodies. A life runs the init while it is not confirmed, then the step left unconfirmed, then
 * takes messages. A defect ends the life; the restart policy restarts it while `budget` allows, and counts again from zero when the life that
 * died had started a second body. With no defect, the outputs are the start plus each number in turn.
 */
export const model = (run: Run, budget: number): Model => {
  const runs = new Map<string, number>();
  const outputs: Array<number> = [];
  const records: Array<Said> = [];
  const { args, messages } = run;
  const count = (site: string) => {
    const found = (runs.get(site) ?? 0) + 1;

    runs.set(site, found);

    return found;
  };
  let seen = 0;
  let initDone = false;
  let next = 0;
  let pending: number | undefined;
  let outputsDied = 0;
  let used = 0;

  for (let lives = 0; lives < 10_000; lives += 1) {
    let bodies = 0;

    const stepOne = (index: number): { readonly where: Where; readonly death: Death } | undefined => {
      const message = messages[index];

      if (message === undefined) {
        throw new Error("the model stepped a message that is not there");
      }

      bodies += 1;

      const ran = count(`step/${message.id}`);

      if (message.fault !== undefined && ran <= message.fault.death.times) {
        pending = index;

        return message.fault;
      }

      pending = undefined;
      seen += message.n;

      if (args.outputs !== undefined && message.id >= args.outputs.from && outputsDied < args.outputs.death.times) {
        outputsDied += 1;

        return { where: "outputs", death: args.outputs.death };
      }

      outputs.push(seen);

      return undefined;
    };

    const died = ((): { readonly where: Where; readonly death: Death } | undefined => {
      if (!initDone) {
        bodies += 1;

        if (args.init !== undefined && count("init") <= args.init.times) {
          return { where: "init", death: args.init };
        }

        initDone = true;
        seen = args.start;
      }

      if (pending !== undefined) {
        const found = stepOne(pending);

        if (found !== undefined) {
          return found;
        }
      }

      while (next < messages.length) {
        const index = next;

        next += 1;

        const found = stepOne(index);

        if (found !== undefined) {
          return found;
        }
      }

      return undefined;
    })();

    if (died === undefined) {
      return { outputs, records, runs, ranOut: false };
    }

    if (bodies >= 2) {
      used = 0;
    }

    const named = classAt(died.where, died.death);

    if (used < budget) {
      used += 1;
      records.push({ _tag: "restart", restarts: used, class: named });
    } else {
      records.push({ _tag: "stop", restarts: used, class: named });

      return { outputs, records, runs, ranOut: true };
    }
  }

  throw new Error("the model passed its life limit");
};

/** What a run shows with no defect anywhere: the start plus each number in turn. */
export const healthy = (run: Run): ReadonlyArray<number> => {
  let seen = run.args.start;

  return run.messages.map((message) => {
    seen += message.n;

    return seen;
  });
};

// ---- the generators

/** How the input is chunked (b): one chunk, one message per chunk, or drawn sizes. */
const Chunking = pick(["one", "each", "drawn"] as const);

type Chunking = typeof Chunking extends Arbitrary.Arbitrary<infer A> ? A : never;

/** The input stream of a run, chunked as drawn. */
export const inputOf = <A>(messages: ReadonlyArray<A>, chunking: Chunking, sizes: ReadonlyArray<number>) => {
  if (chunking === "one") {
    return Stream.fromArray(messages);
  }

  if (chunking === "each") {
    return Stream.fromIterable(messages).pipe(Stream.rechunk(1));
  }

  const chunks: Array<ReadonlyArray<A>> = [];
  let at = 0;

  for (let index = 0; at < messages.length; index += 1) {
    const size = sizes[index % Math.max(sizes.length, 1)] ?? 1;

    chunks.push(messages.slice(at, at + size));
    at += size;
  }

  return Stream.fromArrays(...chunks);
};

/** One drawn run of (a), (b), (c) and (i): a step k that dies on its first d runs under `Schedule.recurs(m)`. */
export const draws = Arbitrary.all({
  m: between(0, 3),
  extra: between(0, 2),
  where: pick(WHERES),
  thrown: pick(["error", "tagged", "string", "number"] as const),
  text: between(0, 1_000_000).pipe(Arbitrary.map((n) => `secret message ${n}`)),
  code: between(900_000_000, 999_999_999),
  adds: Arbitrary.array(between(1, 9), { minLength: 1, maxLength: 5 }),
  k: between(0, 4),
  start: between(0, 99),
  chunking: Chunking,
  sizes: Arbitrary.array(between(1, 3), { minLength: 1, maxLength: 3 }),
});

export type Draw = typeof draws extends Arbitrary.Arbitrary<infer A> ? A : never;

/** The death of a drawn run, `times` deep. */
const deathOf = (draw: Draw, times: number): Death => ({
  times,
  thrown: draw.thrown,
  text: draw.text,
  code: draw.code,
});

/** Messages numbered from 0, each adding its number, with `fault` on message `k`. */
const messagesOf = (adds: ReadonlyArray<number>, k: number, fault?: Add["fault"]): ReadonlyArray<Add> =>
  adds.map((n, id) => Add.make({ id, n, ...(id === k && fault !== undefined ? { fault } : {}) }));

/**
 * The run of one process for a draw, its defect at `where`, `times` deep, under `key`. Outputs that die take one step's output each, so a run whose
 * outputs die gets enough messages after k for every death and one more.
 */
export const runOf = (draw: Draw, where: Where, times: number, key = "p"): Run => {
  const death = deathOf(draw, times);
  const k = draw.k % draw.adds.length;
  const adds =
    where === "outputs"
      ? [...draw.adds, ...Array.from({ length: Math.max(0, k + Math.min(times, 5) + 1 - draw.adds.length) }, () => 1)]
      : draw.adds;

  const args = Args.make({
    key,
    start: draw.start,
    ...(where === "init" ? { init: death } : {}),
    ...(where === "outputs" ? { outputs: { from: k, death } } : {}),
  });

  const messages =
    where === "init" || where === "outputs" ? messagesOf(adds, k) : messagesOf(adds, k, { where, death });

  return { args, messages };
};

/** The Schedule's delay (g): none, spaced by whole seconds, or exponential from a whole-second base. */
const Delay = Arbitrary.all({ kind: pick(["none", "spaced", "exponential"] as const), seconds: between(1, 60) });

type Delay = typeof Delay extends Arbitrary.Arbitrary<infer A> ? A : never;

/** A restart Schedule that allows `m` restarts in a row, with the drawn delay. */
export const scheduleOf = (delay: Delay, m: number) => {
  switch (delay.kind) {
    case "none":
      return Schedule.recurs(m);
    case "spaced":
      return Schedule.max([Schedule.spaced(`${delay.seconds} seconds`), Schedule.recurs(m)]);
    case "exponential":
      return Schedule.max([Schedule.exponential(`${Math.min(delay.seconds, 10)} seconds`), Schedule.recurs(m)]);
  }
};

/** The delay in milliseconds before the restart numbered `restarts` since the last reset. */
export const waitOf = (delay: Delay, restarts: number): number => {
  switch (delay.kind) {
    case "none":
      return 0;
    case "spaced":
      return delay.seconds * 1000;
    case "exponential":
      return Math.min(delay.seconds, 10) * 1000 * 2 ** (restarts - 1);
  }
};

/** A drawn run of (a), (g) and (i): a step that dies, a drawn delay, a drawn defect. */
export const delayed = Arbitrary.all({ draw: draws, delay: Delay });

/**
 * (h) flaky then healthy: `m + 1` messages that each die on their first `d` runs, `d` from 1 to m, spread among healthy ones; so more than m
 * defects come in all, and no more than m with no confirmed step between them. (d) a defect on every run, by a body that dies or by a write it
 * cannot save.
 */
export const spreads = Arbitrary.all({
  m: between(1, 3),
  times: Arbitrary.array(between(1, 3), { minLength: 4, maxLength: 4 }),
  healthy: Arbitrary.array(between(0, 2), { minLength: 4, maxLength: 4 }),
  where: pick(["step", "encode"] as const),
  draw: draws,
});

type Spread = typeof spreads extends Arbitrary.Arbitrary<infer A> ? A : never;

/** The run of (h): faulty messages, each with healthy ones after it. */
export const spreadRun = (spread: Spread): Run => {
  const messages: Array<Add> = [];

  for (let index = 0; index <= spread.m; index += 1) {
    const times = Math.min(spread.times[index] ?? 1, spread.m);

    messages.push(
      Add.make({
        id: messages.length,
        n: index + 1,
        fault: { where: spread.where, death: deathOf(spread.draw, times) },
      }),
    );

    for (let extra = 0; extra < (spread.healthy[index] ?? 0); extra += 1) {
      messages.push(Add.make({ id: messages.length, n: 1 }));
    }
  }

  return { args: Args.make({ key: "p", start: spread.draw.start }), messages };
};

// ---- running a supervised process

/** A tracer that keeps every span it makes, in the order made, with its links. */
export const tracing = () => {
  const made: Array<Tracer.NativeSpan> = [];

  const tracer = Tracer.make({
    span(options) {
      const span = new Tracer.NativeSpan(options);

      made.push(span);

      return span;
    },
  });

  const spans = () =>
    made.map((span) => ({
      name: span.name,
      spanId: span.spanId,
      attributes: span.attributes,
      links: span.links.map((link) => link.span.spanId),
    }));

  return { tracer, spans };
};

/**
 * Runs `effect` to its end under the TestClock, moving the clock a second at a time while it waits. A run that passes `limit` seconds, or whose
 * records pass `LIVES`, is stopped, and the law gets a defect that says so.
 */
export const drive = <A, E, R>(effect: Effect.Effect<A, E, R>, limit = 20_000) =>
  Effect.gen(function* () {
    const memory = yield* SupervisorMemory;
    const fiber = yield* Effect.forkChild(effect);

    for (let tick = 0; tick < limit; tick += 1) {
      yield* Effect.yieldNow;

      const exit = fiber.pollUnsafe();

      if (exit !== undefined) {
        return yield* exit;
      }

      if ((yield* memory.records).length > LIVES) {
        break;
      }

      yield* TestClock.adjust("1 second");
    }

    yield* Fiber.interrupt(fiber);

    return yield* Effect.die(new Error(`the run passed ${LIVES} lives or ${limit} seconds`));
  });

/** What a supervised run showed, how it ended, what the reporter heard, and the records. */
interface Observed {
  readonly outputs: ReadonlyArray<unknown>;
  readonly exit: Exit.Exit<void, unknown>;
  readonly heard: ReadonlyArray<Cause.Cause<unknown>>;
  readonly records: ReadonlyArray<Entry>;
}

/** The layers a supervised run needs: a memory journal and the memory records, made anew at each provide, so a run nested in another keeps its own. */
export const layers = Layer.fresh(Layer.merge(Journal.layerMemory, SupervisorMemory.layer));

/** Runs `effect` with a reporter that keeps each Cause it hears. */
export const hearing = <A, E, R>(effect: Effect.Effect<A, E, R>, heard: Array<Cause.Cause<unknown>>) =>
  effect.pipe(
    Effect.provide(
      ErrorReporter.layer([
        ErrorReporter.make(({ cause }) => {
          heard.push(cause);
        }),
      ]),
    ),
  );

/** A stream's elements, pushed as they come, so a run cut short still shows what it gave. */
export const into = <A, E, R>(stream: Stream.Stream<A, E, R>, outputs: Array<unknown>) =>
  Stream.runForEach(stream, (output) =>
    Effect.sync(() => {
      outputs.push(output);
    }),
  );

/** One supervised process on its input, driven to its end. The law provides `layers` and reads the records itself. */
export const supervisedRun = (
  world: World,
  run: Run,
  restart: Schedule.Schedule<unknown, Cause.Cause<never>>,
  input: Stream.Stream<Add | Delivery<Add>, unknown> = Stream.fromIterable(run.messages),
) =>
  Effect.gen(function* () {
    const outputs: Array<unknown> = [];
    const heard: Array<Cause.Cause<unknown>> = [];
    const supervised = Program.supervise(flaky(world), { restart });
    const exit = yield* drive(hearing(Effect.exit(into(input.pipe(supervised(run.args)), outputs)), heard));
    const records = yield* Effect.flatMap(SupervisorMemory, (memory) => memory.records);

    return { outputs, exit, heard, records } satisfies Observed;
  });

/** How an exit ended, with each reason as a plain value: a law compares two runs by it. */
export const shape = (exit: Exit.Exit<unknown, unknown>) =>
  Exit.isSuccess(exit) ? { _tag: "success" as const } : { _tag: "failure" as const, reasons: reasonsOf(exit.cause) };

/** Each reason of a Cause as a plain value. */
const reasonsOf = (cause: Cause.Cause<unknown>) =>
  cause.reasons.map((reason) =>
    Cause.isFailReason(reason)
      ? { fail: reason.error }
      : Cause.isDieReason(reason)
        ? { die: reason.defect }
        : { interrupt: true },
  );

/** The defects of a Cause, in order. */
export const defectsOf = (cause: Cause.Cause<unknown>): ReadonlyArray<unknown> =>
  cause.reasons.flatMap((reason) => (Cause.isDieReason(reason) ? [reason.defect] : []));

/** Each message handed in with `deliver`, under an id of its own: `d-<id>`. */
export const delivered = (messages: ReadonlyArray<Add>): ReadonlyArray<Delivery<Add>> =>
  messages.map((message) => Program.deliver(message, { id: Schema.decodeUnknownSync(DeliveryId)(`d-${message.id}`) }));

/**
 * A restart policy that keeps every input it is handed, the last one too, and allows `m` restarts in a row with no wait: so a law sees what
 * the Schedule was handed for each life that died.
 */
export const watching = (m: number) => {
  const inputs: Array<Cause.Cause<never>> = [];

  const schedule = Schedule.fromStepWithMetadata(
    Effect.succeed(
      (meta: Schedule.InputMetadata<Cause.Cause<never>>): Pull.Pull<[number, Duration.Duration], never, number> => {
        inputs.push(meta.input);

        return meta.attempt <= m ? Effect.succeed([meta.attempt, Duration.zero]) : Cause.done(meta.attempt);
      },
    ),
  );

  return { schedule, inputs };
};
