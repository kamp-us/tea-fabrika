// What the laws of `Program.init` share: an init drawn as one more `Go` (its operations and its ending, run by the steps' own `operate`), the programs
// that carry one, the messages that come after it, and a tracer that keeps the order spans start and end in. The plain model is the steps' own
// `expected`: an init that ends well is folded as the first message, and its output dropped, since no output follows an init.
import { Arbitrary, Effect, Exit, Option, Predicate, Schema, Stream, Tracer } from "effect";

import { Process, Program } from "./index.ts";
import { nameOf, send } from "./Process.test-support.ts";
import {
  effectProgram,
  Go,
  type holding,
  okSteps,
  operate,
  stepsProgram,
  throwBefore,
  Totals,
  totals,
  word,
} from "./Program.test-support.ts";

/** One drawn run of the steps' laws. */
type Draw = Parameters<typeof okSteps>[0];

type Operation = Go["ops"][number];

type Ending = Go["ending"];

/** What a waiting init tells its law. */
type Hold = Effect.Success<typeof holding>;

const op = (target: Operation["target"], kind: Operation["kind"], value = 0): Operation => ({
  target,
  kind,
  value,
});

/** A number an init uses: far from what the steps' own numbers hold, so a value init wrote is never one a step wrote. */
const seeded = (draw: Draw, index: number): number =>
  50_000 + 1000 * index + (draw.spread[index] ?? 0);

// ---- the inits

/**
 * An init that writes and reads: random operations on the first two states, then one that sets a state and reads it back (b), one that sets a
 * state kept as text and updates it, then reads it (c), and a read of a state nobody wrote.
 */
export const busyInit = (draw: Draw, ending: Ending = "ok"): Go =>
  Go.make({
    id: 0,
    ops: [
      ...(draw.early[0] ?? []),
      op("plain", "set", seeded(draw, 0)),
      op("plain", "read"),
      op("text", "set", seeded(draw, 1)),
      op("text", "update", seeded(draw, 2)),
      op("text", "read"),
      op("whole", "read"),
    ],
    ending,
  });

/** An init that writes nothing (a): it only reads. */
export const quietInit = (): Go =>
  Go.make({
    id: 0,
    ops: [op("whole", "read"), op("plain", "read"), op("text", "read")],
    ending: "ok",
  });

/** An init that writes two states and then ends as `ending` says. */
export const failingInit = (draw: Draw, ending: Ending): Go =>
  Go.make({
    id: 0,
    ops: [op("plain", "set", seeded(draw, 3)), op("text", "update", seeded(draw, 4))],
    ending,
  });

/** An init that writes a half to the integer state, which its schema cannot encode (g). */
export const unencodableInit = (draw: Draw): Go =>
  Go.make({
    id: 0,
    ops: [op("text", "set", seeded(draw, 3)), op("whole", "set", seeded(draw, 4) + 0.5)],
    ending: "ok",
  });

/**
 * The messages after an init: a first one that reads a state init wrote and one it never wrote (d), then a run whose steps all end well. They are
 * numbered from 1, since the init is 0.
 */
export const afterInit = (draw: Draw): ReadonlyArray<Go> =>
  [
    Go.make({
      id: 0,
      ops: [op("plain", "read"), op("text", "read"), op("whole", "read")],
      ending: "ok",
    }),
    ...okSteps(draw),
  ].map((message, index) => Go.make({ ...message, id: index + 1 }));

/** How a run meets the second declaration of a used name: inside init, or in init and then in the first step. */
interface InitTwin {
  readonly first: "plain" | "twin";
  readonly inInit: boolean;
  readonly early: Operation["kind"];
  readonly late: Operation["kind"];
  readonly value: number;
}

export const initTwins: Arbitrary.Arbitrary<InitTwin> = Arbitrary.all({
  first: Arbitrary.schema(Schema.Literals(["plain", "twin"])),
  inInit: Arbitrary.schema(Schema.Boolean),
  early: Arbitrary.schema(Schema.Literals(["read", "set", "update"])),
  late: Arbitrary.schema(Schema.Literals(["read", "set", "update"])),
  value: Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 99 }))),
});

/** The init and the messages of a run that meets two declarations of one name, and the Model init saved before the clash, when it saved one. */
export const twinRun = (twin: InitTwin) => {
  const other = twin.first === "plain" ? "twin" : "plain";
  const first = op(twin.first, twin.early, twin.value);
  const second = op(other, twin.late, twin.value);
  const init = Go.make({ id: 0, ops: twin.inInit ? [first, second] : [first], ending: "ok" });

  const messages = [
    Go.make({
      id: 1,
      ops: twin.inInit ? [op("plain", "set", twin.value + 1000)] : [second],
      ending: "ok",
    }),
    Go.make({ id: 2, ops: [op("plain", "set", twin.value + 2000)], ending: "ok" }),
  ];

  return {
    init,
    messages,
    saved: !twin.inInit && twin.early !== "read" ? [{ plain: twin.value }] : [],
  };
};

// ---- the programs

/** What the init of one process did: how many steps had begun each time its body ran, what it read, and what it was handed. */
interface InitRecord {
  readonly began: Array<number>;
  readonly reads: Array<Array<number>>;
  readonly given: Array<object>;
}

export const initRecord = (): InitRecord => ({ began: [], reads: [], given: [] });

/** What an init does first, in either form: it notes how many steps had begun and what it was handed, then throws when its ending says so. */
const enter = (
  init: Go,
  record: InitRecord,
  steps: ReadonlyArray<unknown>,
  given: object,
): void => {
  record.began.push(steps.length);
  record.given.push(given);
  throwBefore(init);
};

/**
 * The steps' own program with `init` added, both written in `form` (a generator, as the ruling's first form, or a function that gives an Effect,
 * as its second): its run call, for `execute`. A waiting init tells `hold` it waits.
 */
export const withInit =
  (init: Go, record: InitRecord, form: "generator" | "effect" = "generator", hold?: Hold) =>
  (reads: Array<Array<number>>) =>
    form === "generator"
      ? stepsProgram(reads).pipe(
          Program.init(function* (given) {
            enter(init, record, reads, given);

            yield* operate(init, record.reads, hold);
          }),
        )()
      : effectProgram(reads).pipe(
          Program.init((given) => {
            enter(init, record, reads, given);

            return operate(init, record.reads, hold);
          }),
        )();

/** What a program with args is started with: a label, a size, and the init it runs. */
const Seed = Schema.Struct({ label: Schema.String, size: Schema.Finite, init: Go });

type Seed = typeof Seed.Type;

/** The drawn part of a program's args: a label and a size. */
export const tags = Arbitrary.all({
  label: word,
  size: Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum: -99, maximum: 99 }))),
});

/** The args of a process whose init is `busyInit` over `draw`. */
export const seedFor = (
  draw: Draw,
  tag: { readonly label: string; readonly size: number },
): Seed => ({
  ...tag,
  init: busyInit(draw),
});

/** A program with args, whose init runs the init its args hold, and keeps what it was handed. */
const seededProgram = (record: InitRecord, reads: Array<Array<number>>) =>
  Program.make("seeded", { args: Seed }).pipe(
    Program.init(function* (given) {
      record.began.push(reads.length);
      record.given.push(given);

      yield* operate(given.args.init, record.reads);
    }),
    Program.inputs(Go, function* (message) {
      yield* operate(message, reads);
    }),
    Program.outputs(Totals, totals),
  );

/**
 * Starts one process of the seeded program as a child under `name`, puts `messages` in its mailbox, and ends it gently, which waits until it
 * ran every one.
 */
export const childSeeded = (
  name: string,
  record: InitRecord,
  reads: Array<Array<number>>,
  args: Seed,
  messages: ReadonlyArray<Go>,
) =>
  Effect.gen(function* () {
    const process = yield* Process;
    const answer = yield* process.startChild(
      { name: nameOf(name), program: seededProgram(record, reads), args },
      { id: `start:${name}` },
    );

    if (answer._tag !== "started") {
      return yield* Effect.die(new Error(`${name} did not start: ${answer._tag}`));
    }

    for (const message of messages) {
      yield* send(nameOf(name), message);
    }

    yield* process.terminateChild(nameOf(name), { id: `end:${name}` }).pipe(Effect.orDie);
  });

/** Runs one process of the seeded program on `messages`, and collects its outputs. */
export const collectSeeded = (
  record: InitRecord,
  reads: Array<Array<number>>,
  args: Seed,
  messages: ReadonlyArray<Go>,
) =>
  Stream.fromIterable(messages).pipe(
    Stream.tap(() => Effect.yieldNow),
    seededProgram(record, reads)(args),
    Stream.runCollect,
  );

// ---- a tracer that keeps the order spans start and end in

/** A span, as the laws read it. */
interface Traced {
  readonly name: string;
  readonly spanId: string;
  readonly parent: string | undefined;
  readonly attributes: ReadonlyMap<string, unknown>;
  readonly exit: Exit.Exit<unknown, unknown> | undefined;
}

/** A span that notes in `events` when it starts and when it ends. */
class Noted extends Tracer.NativeSpan {
  readonly log: Array<string>;

  constructor(options: ConstructorParameters<typeof Tracer.NativeSpan>[0], events: Array<string>) {
    super(options);
    this.log = events;
    events.push(`start ${this.spanId}`);
  }

  override end(endTime: bigint, exit: Exit.Exit<unknown, unknown>): void {
    super.end(endTime, exit);
    this.log.push(`end ${this.spanId}`);
  }
}

/** A tracer that keeps every span it makes, and the order they started and ended in. */
export const timeline = () => {
  const made: Array<Noted> = [];
  const events: Array<string> = [];

  const tracer = Tracer.make({
    span(options) {
      const span = new Noted(options, events);

      made.push(span);

      return span;
    },
  });

  const spans = (): ReadonlyArray<Traced> =>
    made.map((span) => ({
      name: span.name,
      spanId: span.spanId,
      parent: Option.getOrUndefined(Option.map(span.parent, (found) => found.spanId)),
      attributes: span.attributes,
      exit: Predicate.isTagged(span.status, "Ended") ? span.status.exit : undefined,
    }));

  /** Where in the order the span started or ended; -1 when it has not. */
  const at = (what: "start" | "end", spanId: string): number => events.indexOf(`${what} ${spanId}`);

  return { tracer, spans, at };
};
