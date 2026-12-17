import type { FencedJournal } from "@demlik/tea/persistence";
// What the journal laws share: three states (a plain number, a number kept as text, a date), the program built on them that counts each run
// of each step's body, a plain fold of the same steps with no engine and no Effect, the generators, and the ways a law runs one life of a
// process on a place it opened: to its end, or cut from outside. The package names no app's words, so every state here is made up.
//
// A drawn run is a list of messages, each a list of operations and how its step ends, plus where the first life is cut. Every message has a
// date field, so every message reaches the journal's text in its JSON form (f), and the date state is written in one life and read in the next
// (e). Each law adds the steps its classes need on top of the drawn ones, so no run can pass on less.
import {
  Arbitrary,
  Cause,
  Deferred,
  Effect,
  ErrorReporter,
  Exit,
  Fiber,
  Layer,
  Option,
  Predicate,
  Schema,
  Stream,
  Tracer,
} from "effect";

import { openOn, type Saved, storeFor } from "../internal/journal.ts";
import { Journal, type Opened } from "../Journal.ts";
import * as Program from "../Program.ts";
import * as State from "../State.ts";
import { type Delivery, DeliveryId, Metadata, Step } from "../Step.ts";

/** The shared seed: a fixed seed makes a red run repeat. */
export const SEED = 212901;

// ---- the small tools the generators are built from

/** A whole number from `minimum` to `maximum`. */
export const between = (minimum: number, maximum: number): Arbitrary.Arbitrary<number> =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum })));

/** One of the choices. */
export const pick = <const A>(choices: ReadonlyArray<A>): Arbitrary.Arbitrary<A> =>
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

/** A plain number: its JSON form is itself. */
export const Count = State.make("count", { schema: Schema.Finite, defaultValue: () => 0 });

/** A number kept as text: its JSON form differs from its value. */
export const Text = State.make("text", { schema: Schema.FiniteFromString, defaultValue: () => 0 });

/** A date: its plain encoded form is a `Date`, which is not JSON, and its JSON form is text (e). */
export const When = State.make("when", { schema: Schema.Date, defaultValue: () => new Date(0) });

/** The count's name with another schema, which a saved number does not fit (g). */
const CountText = State.make("count", { schema: Schema.String, defaultValue: () => "" });

// ---- the messages

const Op = Schema.Struct({
  target: Schema.Literals(["count", "text", "when"]),
  /** `addRun` adds the number of the body's run, so a body run again writes something else, as outside work may. */
  kind: Schema.Literals(["read", "add", "addRun"]),
  value: Schema.Int,
});

type Op = typeof Op.Type;

/**
 * How a step ends: well; with a typed error every time (`fail`) or on its first run only (`failOnce`); with a defect every time (`die`) or on
 * its first run only (`dieOnce`); on its first run, by telling the law it waits and waiting for a stop from outside, and on any later run
 * well (`wait`) or with a typed error (`waitFail`); or, on its first run, by telling the law it waits and waiting until the law lets it go,
 * then well, and well at once on any later run (`hold`).
 */
const Ending = Schema.Literals([
  "ok",
  "fail",
  "failOnce",
  "die",
  "dieOnce",
  "wait",
  "waitFail",
  "hold",
]);

type Ending = typeof Ending.Type;

/** One message: its operations, how its step ends, and a date, whose plain encoded form is not JSON (f). */
export const Move = Schema.TaggedStruct("move", {
  id: Schema.Int,
  ops: Schema.Array(Op),
  ending: Ending,
  at: Schema.Date,
});

export type Move = typeof Move.Type;

/** What the outputs show: the three states, the date as its time. */
const Totals = Schema.Struct({ count: Schema.Finite, text: Schema.Finite, when: Schema.Finite });

/** What the outputs of the program with the changed count show: the two states it can still read. */
const Rest = Schema.Struct({ text: Schema.Finite, when: Schema.Finite });

/** The typed error a step ends with. */
export class Refused extends Schema.TaggedError<Refused, { readonly brand: unique symbol }>()(
  "Refused",
  {
    id: Schema.Int,
  },
) {}

/** The defect a step dies with, as text, so a law compares it by value. */
export const defectFor = (id: number): string => `defect ${id}`;

// ---- the programs

/** One run of one step's body: which message, which run of it, and what it read. */
interface Ran {
  readonly key: string;
  readonly run: number;
  readonly reads: Array<number>;
}

/** What the bodies of a law's programs did, kept outside every journal: how often each step's body ran, every run in order, and the hold. */
interface World {
  readonly runs: Map<string, number>;
  readonly ran: Array<Ran>;
  /** Told by a waiting step on its first run, so the law knows when to cut. */
  readonly entered: Deferred.Deferred<void>;
  /** Opened by the law to let a held step (`hold`) go on. */
  readonly release: Deferred.Deferred<void>;
}

export const makeWorld: Effect.Effect<World> = Effect.map(
  Effect.all([Deferred.make<void>(), Deferred.make<void>()]),
  ([entered, release]) => ({ runs: new Map(), ran: [], entered, release }),
);

/** The key a body run is counted under: the program's name and the message's id. */
const keyOf = (program: string, id: number): string => `${program}/${id}`;

/** How often a step's body ran. */
export const runsOf = (world: World, program: string, id: number): number =>
  world.runs.get(keyOf(program, id)) ?? 0;

/** Where in the order of all body runs the given run of a step's body came, or -1 when it never ran. */
export const placeOf = (world: World, program: string, id: number, run: number): number =>
  world.ran.findIndex((found) => found.key === keyOf(program, id) && found.run === run);

/** How a step ends once its operations are done. */
const end = (world: World, message: Move, run: number): Effect.Effect<void, Refused> => {
  switch (message.ending) {
    case "ok":
      return Effect.void;
    case "fail":
      return Effect.fail(new Refused({ id: message.id }));
    case "failOnce":
      return run === 1 ? Effect.fail(new Refused({ id: message.id })) : Effect.void;
    case "die":
      return Effect.die(defectFor(message.id));
    case "dieOnce":
      return run === 1 ? Effect.die(defectFor(message.id)) : Effect.void;
    case "wait":
      return run === 1
        ? Deferred.succeed(world.entered, undefined).pipe(Effect.andThen(Effect.never))
        : Effect.void;
    case "waitFail":
      return run === 1
        ? Deferred.succeed(world.entered, undefined).pipe(Effect.andThen(Effect.never))
        : Effect.fail(new Refused({ id: message.id }));
    case "hold":
      return run === 1
        ? Deferred.succeed(world.entered, undefined).pipe(
            Effect.andThen(Deferred.await(world.release)),
          )
        : Effect.void;
  }
};

/** What one operation adds: its value, or the run's number for `addRun`. */
const amount = (op: Op, run: number): number => (op.kind === "addRun" ? run : op.value);

/** A date `by` milliseconds after `at`. */
const shifted = (at: Date, by: number): Date => new Date(at.getTime() + by);

/** What a body does with one operation on the count: the counting program reads and adds, the changed one only touches it (g). */
type OnCount<R> = (op: Op, run: number, reads: Array<number>) => Effect.Effect<void, never, R>;

const plainCount: OnCount<State.State<"count", number> | State.Write> = (op, run, reads) =>
  op.kind === "read"
    ? Effect.map(Count, (value) => {
        reads.push(value);
      })
    : Count.update((value) => value + amount(op, run));

// The changed declaration: its first touch decodes the saved number with a text schema, a defect (g).
const textCount: OnCount<State.State<"count", string>> = (_op, _run, reads) =>
  Effect.map(CountText, (value) => {
    reads.push(value.length);
  });

/** The step's body: it counts its run, then each operation in turn with a turn given to other fibers between them, then its ending. */
const act = <R>(world: World, program: string, message: Move, onCount: OnCount<R>) =>
  Effect.gen(function* () {
    const key = keyOf(program, message.id);
    const run = (world.runs.get(key) ?? 0) + 1;
    const reads: Array<number> = [];

    world.runs.set(key, run);
    world.ran.push({ key, run, reads });

    for (const op of message.ops) {
      yield* Effect.yieldNow;

      if (op.target === "count") {
        yield* onCount(op, run, reads);
      } else if (op.target === "text") {
        if (op.kind === "read") {
          reads.push(yield* Text);
        } else {
          yield* Text.update((value) => value + amount(op, run));
        }
      } else if (op.kind === "read") {
        reads.push((yield* When).getTime());
      } else {
        yield* When.set(shifted(message.at, amount(op, run)));
      }
    }

    yield* end(world, message, run);
  });

/** The program the laws run: its body counts each run, and its outputs show all three states. */
export const counting = (world: World, name = "counting") =>
  Program.make(name).pipe(
    Program.inputs(Move, (message) => act(world, name, message, plainCount)),
    Program.outputs(Totals, function* () {
      return { count: yield* Count, text: yield* Text, when: (yield* When).getTime() };
    }),
  );

/** The counting program with an init, whose body does what the `start` message says and is counted under its id. */
export const starting = (world: World, start: Move, name = "counting") =>
  Program.make(name).pipe(
    Program.init(() => act(world, name, start, plainCount)),
    Program.inputs(Move, (message) => act(world, name, message, plainCount)),
    Program.outputs(Totals, function* () {
      return { count: yield* Count, text: yield* Text, when: (yield* When).getTime() };
    }),
  );

/** What one run of a step's body read as its delivery: which message, which run, and the delivery id and metadata. */
interface Read {
  readonly id: number;
  readonly run: number;
  readonly delivery: Step["Service"];
}

/** The counting program whose body first reads its delivery with `Program.Step` and notes it in `reads`. */
export const delivering = (world: World, reads: Array<Read>, name = "counting") =>
  Program.make(name).pipe(
    Program.inputs(Move, (message) =>
      Effect.gen(function* () {
        const delivery = yield* Step;

        reads.push({
          id: message.id,
          run: (world.runs.get(keyOf(name, message.id)) ?? 0) + 1,
          delivery,
        });
        yield* act(world, name, message, plainCount);
      }),
    ),
    Program.outputs(Totals, function* () {
      return { count: yield* Count, text: yield* Text, when: (yield* When).getTime() };
    }),
  );

/** The same program as a second life may declare it, with the count's name given a text schema; its outputs do not read the count. */
export const changed = (world: World, name = "counting") =>
  Program.make(name).pipe(
    Program.inputs(Move, (message) => act(world, name, message, textCount)),
    Program.outputs(Rest, function* () {
      return { text: yield* Text, when: (yield* When).getTime() };
    }),
  );

// ---- the plain fold: the same steps with no engine and no Effect

export interface Values {
  readonly count: number;
  readonly text: number;
  readonly when: number;
}

export const FIRST: Values = { count: 0, text: 0, when: 0 };

/** What one run of a message's body reads, and the values it leaves when it ends well, from `values`. */
export const fold = (
  values: Values,
  message: Move,
  run: number,
): { readonly reads: ReadonlyArray<number>; readonly after: Values } => {
  const buffer = { ...values };
  const reads: Array<number> = [];

  for (const op of message.ops) {
    if (op.kind === "read") {
      reads.push(buffer[op.target]);
    } else if (op.target === "when") {
      buffer.when = message.at.getTime() + amount(op, run);
    } else {
      buffer[op.target] += amount(op, run);
    }
  }

  return { reads, after: buffer };
};

/** Whether a run of a message's body ends well. */
const endsWell = (ending: Ending, run: number): boolean =>
  ending === "ok" ||
  ending === "hold" ||
  ((ending === "failOnce" || ending === "dieOnce" || ending === "wait") && run > 1);

/** The values after a list of messages, each folded at the run that counts for it (its first, unless `runOf` says), from `from`. */
export const after = (
  messages: ReadonlyArray<Move>,
  from: Values = FIRST,
  runOf: (message: Move) => number = () => 1,
): Values =>
  messages.reduce((values, message) => {
    const run = runOf(message);

    return endsWell(message.ending, run) ? fold(values, message, run).after : values;
  }, from);

/** What the outputs show for a list of messages run in one life from `from`: one per step that ended well, the values after it. */
export const shown = (messages: ReadonlyArray<Move>, from: Values): ReadonlyArray<Values> => {
  const found: Array<Values> = [];
  let values = from;

  for (const message of messages) {
    if (endsWell(message.ending, 1)) {
      values = fold(values, message, 1).after;
      found.push(values);
    }
  }

  return found;
};

/** What the program with the changed count shows for the same values. */
export const rest = (values: Values) => ({ text: values.text, when: values.when });

// ---- the generators

const operation = (targets: ReadonlyArray<Op["target"]>): Arbitrary.Arbitrary<Op> =>
  Arbitrary.all({
    target: pick(targets),
    kind: pick(["read", "add"] as const),
    value: between(-9, 9),
  });

const operations = (targets: ReadonlyArray<Op["target"]>): Arbitrary.Arbitrary<ReadonlyArray<Op>> =>
  Arbitrary.array(operation(targets), { maxLength: 4 });

const ALL = ["count", "text", "when"] as const;

/** One drawn run. */
interface Draw {
  /** The steps before the one the law is about: random operations, each ending well or with a typed error. */
  readonly before: ReadonlyArray<{
    readonly ops: ReadonlyArray<Op>;
    readonly ending: "ok" | "fail";
  }>;
  /** The drawn operations of the step the law is about, beside the ones every law adds. */
  readonly middle: ReadonlyArray<Op>;
  /** The operations of the new steps of the second life, at least one. */
  readonly later: ReadonlyArray<ReadonlyArray<Op>>;
  /** The time of the first message's date. */
  readonly base: number;
  /** A number the added steps write. */
  readonly value: number;
  /** For (d): a defect every time, or only on the body's first run. */
  readonly always: boolean;
  /** For J6: cut inside a step (a), or between steps (b). */
  readonly inside: boolean;
  /** For (h): two processes of one program, or of two programs. */
  readonly same: boolean;
}

export const draws: Arbitrary.Arbitrary<Draw> = Arbitrary.all({
  before: Arbitrary.array(
    Arbitrary.all({ ops: operations(ALL), ending: pick(["ok", "fail"] as const) }),
    {
      maxLength: 4,
    },
  ),
  middle: operations(ALL),
  later: Arbitrary.array(operations(ALL), { minLength: 1, maxLength: 3 }),
  base: between(0, 1_000_000_000),
  value: between(1, 99),
  always: pick([true, false]),
  inside: pick([true, false]),
  same: pick([true, false]),
});

/** A delivery id's alphabet: letters, digits, `_`, `.`, `:` and `-`. */
const ALPHABET = [..."ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_.:-"];

/** How the message a law cuts arrives: handed in with a drawn id and metadata, or plain, with an id made when it arrives; and how its second run ends. */
interface Sending {
  readonly delivered: boolean;
  readonly id: DeliveryId;
  /** Made by `JSON.parse`, as the code that reads an inbox makes it, so `__proto__` is an own key. */
  readonly metadata: Metadata;
  readonly refused: boolean;
}

export const sendings: Arbitrary.Arbitrary<Sending> = Arbitrary.all({
  delivered: pick([true, false]),
  id: Arbitrary.array(pick(ALPHABET), { minLength: 1, maxLength: 40 }),
  drawn: Arbitrary.schema(Schema.Record(Schema.String, Schema.Json)),
  proto: Arbitrary.schema(Schema.Json),
  refused: pick([true, false]),
}).pipe(
  Arbitrary.map(({ delivered, id, drawn, proto, refused }) => {
    const slots: ReadonlyArray<readonly [string, Schema.Json]> = [
      ...Object.entries(drawn),
      ["__proto__", proto],
    ];

    return {
      delivered,
      id: Schema.decodeUnknownSync(DeliveryId)(id.join("")),
      metadata: Schema.decodeUnknownSync(Metadata)(
        JSON.parse(
          `{${slots.map(([key, value]) => `${JSON.stringify(key)}:${JSON.stringify(value)}`).join(",")}}`,
        ),
      ),
      refused,
    };
  }),
);

/** How an init ends in its first life: well, cut off while it runs, with a typed error, or with a defect; well on any later run. */
export const startings: Arbitrary.Arbitrary<"ok" | "wait" | "failOnce" | "dieOnce"> = pick([
  "ok",
  "wait",
  "failOnce",
  "dieOnce",
] as const);

const op = (target: Op["target"], kind: Op["kind"], value = 0): Op => ({ target, kind, value });

/** A message numbered `id`, its date a second per id after the run's base. */
const move = (draw: Draw, id: number, ops: ReadonlyArray<Op>, ending: Ending = "ok"): Move =>
  Move.make({ id, ops, ending, at: new Date(draw.base + id * 1000) });

/** The drawn steps before the one the law is about, numbered from `from`. */
export const before = (draw: Draw, from = 0): ReadonlyArray<Move> =>
  draw.before.map((step, index) => move(draw, from + index, step.ops, step.ending));

/** The step a law is about: it reads the count, moves every state, reads them back, and ends as `ending` says. */
export const subject = (draw: Draw, id: number, ending: Ending): Move =>
  move(
    draw,
    id,
    [
      op("count", "read"),
      op("count", "add", draw.value),
      ...draw.middle,
      op("text", "add", draw.value),
      op("when", "add", draw.value),
      op("count", "read"),
      op("when", "read"),
    ],
    ending,
  );

/** A step that writes every state and ends well, then one that writes two and ends with a typed error (c). */
export const typed = (draw: Draw, id: number): ReadonlyArray<Move> => [
  move(draw, id, [
    op("count", "add", draw.value),
    op("text", "add", draw.value),
    op("when", "add", draw.value),
  ]),
  move(draw, id + 1, [op("count", "add", draw.value), op("text", "add", draw.value)], "fail"),
];

/** The new steps of a second life, numbered from `from`: the first reads every state, then the drawn ones. */
export const later = (draw: Draw, from: number): ReadonlyArray<Move> =>
  [[op("count", "read"), op("text", "read"), op("when", "read")], ...draw.later].map((ops, index) =>
    move(draw, from + index, ops),
  );

/** The new steps of a second life that does not touch the count, numbered from `from`: the first reads the date state (e). */
export const untouched = (draw: Draw, from: number): ReadonlyArray<Move> =>
  [
    [op("when", "read"), op("text", "read")],
    ...draw.later.map((ops) =>
      ops.map((found) =>
        found.target === "count" ? { ...found, target: "text" as const } : found,
      ),
    ),
  ].map((ops, index) => move(draw, from + index, ops));

/** A step that writes the text, then reads the count for the first time in its life (g). */
export const touching = (draw: Draw, id: number): Move =>
  move(draw, id, [op("text", "add", draw.value), op("count", "read")]);

/** What an init does, as a message numbered -1: it reads the count, moves every state, reads them back, and ends as `ending` says. */
export const opening = (draw: Draw, ending: Ending): Move => subject(draw, -1, ending);

/** A step whose write depends on its run, so a body run again writes something else (j). */
export const outside = (draw: Draw, id: number): Move =>
  move(draw, id, [op("count", "addRun"), op("text", "add", draw.value), op("count", "read")]);

// ---- running a life

/** A program's run call, applied: its error is a failed init's. */
type Run<M = Sent> = (input: Stream.Stream<M>) => Stream.Stream<unknown, unknown, Journal>;

/** What a law hands a process: a plain message, or one delivered with its id and metadata. */
type Sent = Move | Delivery<Move>;

/** The journal a second life gets: one whose open hands back the place the first life opened, whatever the name. */
export const on = (opened: Opened): Layer.Layer<Journal> =>
  Layer.succeed(Journal, Journal.of({ open: (_name) => Effect.succeed(opened) }));

/**
 * A place a law opens on a stand-in text journal of its own, the log under `stream`: the open is counted on that log, and each store call runs
 * with no guard around it, so what the stand-in answers reaches the engine as it is.
 */
export const placeIn = (journal: FencedJournal, stream: string): Effect.Effect<Opened> =>
  openOn(journal, stream, stream, (call) => call());

/** Where a law runs a life: a place it opened, or a journal the life opens its own place in, under the program's name. */
type Where = Opened | Layer.Layer<Journal>;

/** Whether a law named a place it opened, and not a journal. */
const isPlace = (where: Where): where is Opened => !Layer.isLayer(where);

/** The journal a life runs on. */
const journalOf = (where: Where): Layer.Layer<Journal> => (isPlace(where) ? on(where) : where);

/** What one life showed, what the reporter heard, and how it ended. */
interface Life {
  readonly outputs: ReadonlyArray<unknown>;
  readonly heard: ReadonlyArray<Cause.Cause<unknown>>;
  readonly exit: Exit.Exit<void, unknown>;
}

/**
 * A span of a run, as the laws read it: `exit` is how it ended, and is undefined while it has not; `links` are the ids of the spans it links
 * to.
 */
interface SpanRecord {
  readonly name: string;
  readonly spanId: string;
  readonly parent: string | undefined;
  readonly attributes: ReadonlyMap<string, unknown>;
  readonly links: ReadonlyArray<string>;
  readonly exit: Exit.Exit<unknown, unknown> | undefined;
}

/** A tracer that keeps every span it makes, in the order made. */
export const tracing = () => {
  const made: Array<Tracer.NativeSpan> = [];

  const tracer = Tracer.make({
    span(options) {
      const span = new Tracer.NativeSpan(options);

      made.push(span);

      return span;
    },
  });

  const spans = (): ReadonlyArray<SpanRecord> =>
    made.map((span) => ({
      name: span.name,
      spanId: span.spanId,
      parent: Option.getOrUndefined(Option.map(span.parent, (found) => found.spanId)),
      attributes: span.attributes,
      links: span.links.map((link) => link.span.spanId),
      exit: Predicate.isTagged(span.status, "Ended") ? span.status.exit : undefined,
    }));

  return { tracer, spans };
};

export type Tracing = ReturnType<typeof tracing>;

/** Runs `effect` under the reporter that keeps each Cause it hears, and under the tracer when one is given. */
const observed = <A, E, R>(
  effect: Effect.Effect<A, E, R>,
  heard: Array<Cause.Cause<unknown>>,
  traced: Tracing | undefined,
) => {
  const reporting = effect.pipe(
    Effect.provide(
      ErrorReporter.layer([
        ErrorReporter.make(({ cause }) => {
          heard.push(cause);
        }),
      ]),
    ),
  );

  return traced === undefined ? reporting : reporting.pipe(Effect.withTracer(traced.tracer));
};

/** One life of a process on a place, or on a journal, to its end: the input ends, or a step ends the process. */
export const live = <M = Sent>(
  run: Run<M>,
  where: Where,
  messages: ReadonlyArray<M>,
  traced?: Tracing,
) =>
  Effect.gen(function* () {
    const outputs: Array<unknown> = [];
    const heard: Array<Cause.Cause<unknown>> = [];

    const exit = yield* observed(
      Stream.fromIterable(messages).pipe(
        run,
        Stream.runForEach((output) =>
          Effect.sync(() => {
            outputs.push(output);
          }),
        ),
        Effect.provide(journalOf(where)),
        Effect.exit,
      ),
      heard,
      traced,
    );

    return { outputs, heard, exit } satisfies Life;
  });

/**
 * One life of a process on a place, or on a journal, cut from outside: the input waits after its last message, and the life's fiber is interrupted as soon as a
 * step waits (a) or the input has given every message (b), whichever comes first, unless the life ended on its own before. `released` runs once
 * the interrupt is sent and before the law waits for the life to end, so a stand-in journal holding a write can let it go.
 */
export const cut = <M = Sent>(
  run: Run<M>,
  world: Pick<World, "entered">,
  where: Where,
  messages: ReadonlyArray<M>,
  traced?: Tracing,
  released: Effect.Effect<void> = Effect.void,
) =>
  Effect.scoped(
    Effect.gen(function* () {
      const outputs: Array<unknown> = [];
      const heard: Array<Cause.Cause<unknown>> = [];
      const drained = yield* Deferred.make<void>();

      const input = Stream.concat(
        Stream.fromIterable(messages),
        Stream.unwrap(Effect.as(Deferred.succeed(drained, undefined), Stream.never)),
      );

      const fiber = yield* observed(
        input.pipe(
          run,
          Stream.runForEach((output) =>
            Effect.sync(() => {
              outputs.push(output);
            }),
          ),
          Effect.provide(journalOf(where)),
        ),
        heard,
        traced,
      ).pipe(Effect.forkScoped);

      // A life that ends on its own first, on a defect, leaves the law to see what it kept, and never hangs it.
      yield* Effect.raceAll([
        Deferred.await(world.entered),
        Deferred.await(drained),
        Effect.asVoid(Fiber.await(fiber)),
      ]);
      fiber.interruptUnsafe();
      yield* released;
      yield* Fiber.await(fiber);

      return { outputs, heard };
    }),
  );

/** The part of a saved Model the laws read: the states, each in its JSON form. */
const Kept = Schema.Struct({ states: Schema.Record(Schema.String, Schema.Json) });

/** The values a place keeps now, each state decoded from its JSON form, a state never written at its first value. */
export const kept = (opened: Opened) =>
  Effect.gen(function* () {
    const raw = yield* Effect.promise(() => storeFor(opened).load());
    // The Model keeps the states under `states`, beside the tool answers.
    const saved: Saved = Option.getOrElse(
      Option.map(Schema.decodeUnknownOption(Kept)(raw), (found) => found.states),
      () => ({}),
    );

    const decode = <A>(name: string, schema: Schema.Codec<A, unknown, never, never>) =>
      name in saved
        ? Effect.asSome(
            Schema.decodeUnknownEffect(Schema.toCodecJson(schema))(saved[name]).pipe(Effect.orDie),
          )
        : Effect.succeed(Option.none<A>());

    const count = yield* decode("count", Count.schema);
    const text = yield* decode("text", Text.schema);
    const when = yield* decode("when", When.schema);

    return {
      count: Option.getOrElse(count, () => FIRST.count),
      text: Option.getOrElse(text, () => FIRST.text),
      when: Option.match(when, { onNone: () => FIRST.when, onSome: (date) => date.getTime() }),
    } satisfies Values;
  });

/** The ids of the steps whose typed errors a reporter heard, in the order it heard them. */
export const refusals = (heard: ReadonlyArray<Cause.Cause<unknown>>): ReadonlyArray<number> =>
  heard
    .map((cause) => Cause.squash(cause))
    .flatMap((error) => (Schema.is(Refused)(error) ? [error.id] : []));

/** The first defect a life ended with, when it ended with one. */
export const defectOf = (exit: Exit.Exit<unknown, unknown>): unknown =>
  Exit.isFailure(exit)
    ? Option.getOrUndefined(Option.fromNullishOr(Cause.squash(exit.cause)))
    : undefined;

/** Whether a life ended with a defect, and no typed error. */
export const diedWith = (exit: Exit.Exit<unknown, unknown>, defect: unknown): boolean =>
  Exit.isFailure(exit) &&
  !Cause.hasFails(exit.cause) &&
  Cause.hasDies(exit.cause) &&
  defectOf(exit) === defect;
