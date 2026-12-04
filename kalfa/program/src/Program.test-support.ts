// What the laws of `@kalfa/program` share: the three declared states, the programs built on them, a plain model that folds the same steps with no
// tea and no Effect, the generators that draw a run, a recording journal, and an in-memory tracer. The package names no app's words, so every state
// here is made up.
//
// A drawn run is a list of messages, and each message is a list of operations (read, set, update) and how its step ends. Every run applies every
// class the plan names (a step that writes then reads, writes twice, sets then updates, writes nothing, reads what no step wrote, an encoded form
// that differs from the value), so no run can pass on less. The plain model `expected` folds the same messages, and each law compares the real run
// to it. A step that fails typed drops its writes and the model goes on, as the process does; a defect, a step that interrupts itself among them,
// ends the fold.
import { isDeepStrictEqual } from "node:util";
import type { Journal as TextJournal } from "@demlik/tea/persistence";
import type { Duration } from "effect";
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
  Result,
  Schema,
  Stream,
  Tracer,
} from "effect";
import { Journal, Program, State } from "./index.ts";
import { fromJournal, logOf, type Saved } from "./internal/journal.ts";

/** The shared seed: a fixed seed makes a red run repeat. */
export const SEED = 212601;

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

/** A word: a lowercase letter, then up to six letters and digits. */
export const word: Arbitrary.Arbitrary<string> = Arbitrary.all({
  head: pick([..."abcdefghijklmnopqrstuvwxyz"]),
  rest: Arbitrary.array(pick([..."abcdefghijklmnopqrstuvwxyz0123456789"]), { maxLength: 6 }),
}).pipe(Arbitrary.map(({ head, rest }) => `${head}${rest.join("")}`));

// ---- the declarations: a plain number, a number kept as text, an integer, and a second declaration that shares the plain one's name and type

/** A plain number: its saved form is itself. */
export const Plain = State.make("plain", { schema: Schema.Finite, defaultValue: () => 0 });

/** A number kept as text: its saved form differs from its value. */
const Text = State.make("text", { schema: Schema.FiniteFromString, defaultValue: () => 0 });

/** An integer: a half cannot be encoded. */
const Whole = State.make("whole", { schema: Schema.Int, defaultValue: () => 0 });

/** A second declaration with the first one's name and type. The types cannot tell them apart, so touching both in one process is a defect. */
const Twin = State.make("plain", { schema: Schema.Finite, defaultValue: () => 0 });

const states = { plain: Plain, text: Text, whole: Whole, twin: Twin } as const;

type Target = keyof typeof states;

// ---- the messages: what a step does, and how it ends

const Operation = Schema.Struct({
  target: Schema.Literals(["plain", "text", "whole", "twin"]),
  kind: Schema.Literals(["read", "set", "update"]),
  value: Schema.Finite,
});

type Operation = typeof Operation.Type;

/**
 * How a step ends: well; with a typed error alone (`fail`), beside an interrupt in one Cause (`failAndInterrupt`), beside a defect in one Cause
 * (`failAndDie`), beside an interrupt and a defect in one Cause (`failInterruptAndDie`), or as two different typed errors beside a defect in one
 * Cause (`failFailAndDie`); with a defect (`die`), or a throw before its Effect (`throw`); by interrupting itself (`interrupt`), or by joining a
 * child fiber that interrupted itself (`childInterrupted`); or by waiting, after its writes, for a stop that comes from outside (`wait`).
 */
const Ending = Schema.Literals([
  "ok",
  "fail",
  "failAndInterrupt",
  "failAndDie",
  "failInterruptAndDie",
  "failFailAndDie",
  "die",
  "throw",
  "interrupt",
  "childInterrupted",
  "wait",
]);

type Ending = typeof Ending.Type;

/** One message: its operations, and how its step ends. */
export const Go = Schema.TaggedStruct("go", {
  id: Schema.Int,
  ops: Schema.Array(Operation),
  ending: Ending,
});

export type Go = typeof Go.Type;

/** What the outputs show: the three states a step may write. */
const Totals = Schema.Struct({ plain: Schema.Finite, text: Schema.Finite, whole: Schema.Finite });

type Totals = typeof Totals.Type;

/** The typed failure a step ends with. */
class Refused extends Schema.TaggedError<Refused, { readonly brand: unique symbol }>()("Refused", {
  id: Schema.Int,
}) {}

/** The id of the second typed error of a `failFailAndDie` step, so it differs from the first and `Cause.combine` keeps both. */
const secondFor = (id: number): number => id + 1000;

/** The defect a step dies with, as text, so a law compares it by value. */
const defectFor = (id: number): string => `defect ${id}`;

/** What a step does first when its message ends with `throw`: it throws, before it gives any Effect, so nothing of the step has run. */
const throwBefore = (message: Go): void => {
  if (message.ending === "throw") {
    throw new Error(defectFor(message.id));
  }
};

// ---- the programs

/** What a waiting step tells its law: that it has written and waits, and the id of each waiting step whose own `Effect.onInterrupt` ran. */
interface Hold {
  readonly entered: Deferred.Deferred<void>;
  readonly cut: Array<number>;
}

/** A new hold, nothing entered and nothing cut. */
export const holding: Effect.Effect<Hold> = Effect.map(Deferred.make<void>(), (entered) => ({ entered, cut: [] }));

/** How a step ends once its operations are done, as its message's `ending` says. */
const end = (message: Go, hold: Hold | undefined): Effect.Effect<void, Refused> => {
  const refused = new Refused({ id: message.id });

  switch (message.ending) {
    case "ok":
    case "throw":
      return Effect.void;
    case "fail":
      return Effect.fail(refused);
    case "failAndInterrupt":
      return Effect.failCause(Cause.combine(Cause.fail(refused), Cause.interrupt()));
    case "failAndDie":
      return Effect.failCause(Cause.combine(Cause.fail(refused), Cause.die(defectFor(message.id))));
    case "failFailAndDie":
      return Effect.failCause(
        Cause.combine(
          Cause.combine(Cause.fail(refused), Cause.fail(new Refused({ id: secondFor(message.id) }))),
          Cause.die(defectFor(message.id)),
        ),
      );
    case "failInterruptAndDie":
      return Effect.failCause(
        Cause.combine(Cause.combine(Cause.fail(refused), Cause.interrupt()), Cause.die(defectFor(message.id))),
      );
    case "die":
      return Effect.die(defectFor(message.id));
    case "interrupt":
      return Effect.interrupt;
    case "childInterrupted":
      return Effect.forkChild(Effect.interrupt).pipe(Effect.flatMap(Fiber.join));
    case "wait":
      if (hold === undefined) {
        return Effect.die(new Error("a waiting step needs a hold"));
      }

      return Deferred.succeed(hold.entered, undefined).pipe(
        Effect.andThen(Effect.never),
        Effect.onInterrupt(() =>
          Effect.sync(() => {
            hold.cut.push(message.id);
          }),
        ),
      );
  }
};

/** The step: each operation in turn, with a turn given to the other processes between them, then its ending. The reads it made are kept in `reads`. */
const operate = (message: Go, reads: Array<Array<number>>, hold?: Hold) =>
  Effect.gen(function* () {
    const mine: Array<number> = [];

    reads.push(mine);

    for (const op of message.ops) {
      yield* Effect.yieldNow;

      const state = states[op.target];

      if (op.kind === "read") {
        mine.push(yield* state);
      } else if (op.kind === "set") {
        yield* state.set(op.value);
      } else {
        yield* state.update((value) => value + op.value);
      }
    }

    yield* end(message, hold);
  });

/** What the outputs read: all three states. */
const totals = function* () {
  const plain = yield* Plain;
  const text = yield* Text;
  const whole = yield* Whole;

  return { plain, text, whole };
};

/** A program whose step is a generator, as the ruling's first form. */
export const stepsProgram = (reads: Array<Array<number>>, name = "steps") =>
  Program.make(name).pipe(
    Program.inputs(Go, function* (message) {
      throwBefore(message);

      yield* operate(message, reads);
    }),
    Program.outputs(Totals, totals),
  );

/** The same program with a step that is a function giving an Effect, as the ruling's second form. */
export const effectProgram = (reads: Array<Array<number>>, name = "steps") =>
  Program.make(name).pipe(
    Program.inputs(Go, (message) => {
      throwBefore(message);

      return operate(message, reads);
    }),
    Program.outputs(Totals, totals),
  );

/** The steps program whose `wait` steps write, tell `hold` they wait, and wait for a stop from outside. */
const waitingProgram = (reads: Array<Array<number>>, hold: Hold) =>
  Program.make("waits").pipe(
    Program.inputs(Go, function* (message) {
      yield* operate(message, reads, hold);
    }),
    Program.outputs(Totals, totals),
  );

/** A program with no outputs: its steps run and save, and it shows nothing. */
export const quietProgram = (reads: Array<Array<number>>) =>
  Program.make("quiet").pipe(
    Program.inputs(Go, function* (message) {
      yield* operate(message, reads);
    }),
  );

/**
 * A program whose outputs write a state with `kind`, which the types refuse. The declaration is made through `Reflect.apply`, which takes any
 * function and any arguments, so the value reaches the run-time check with no cast.
 */
export const writingOutputs = (
  name: string,
  target: Target,
  kind: Exclude<Operation["kind"], "read">,
  value: number,
): Run => {
  const writes = function* () {
    if (kind === "set") {
      yield* states[target].set(value);
    } else {
      yield* states[target].update(() => value);
    }

    return { plain: 0, text: 0, whole: 0 };
  };

  const declare = Reflect.apply(Program.outputs, undefined, [Totals, writes]);

  return declare(Program.make(name))();
};

/** What a combinator does when it is handed something that is no program: it throws, and this is its message. */
export const handedAnything = (combinator: "inputs" | "outputs", something: object): object => {
  const step = function* () {
    yield* Plain;

    return { plain: 0, text: 0, whole: 0 };
  };

  const declare: (program: object) => object =
    combinator === "inputs"
      ? Reflect.apply(Program.inputs, undefined, [Go, step])
      : Reflect.apply(Program.outputs, undefined, [Totals, step]);

  return declare(something);
};

/** What a state does outside any step or outputs run: its Effect is run with nothing around it, past the types. */
export const usedAlone = (target: Target, kind: Operation["kind"]): Effect.Effect<Exit.Exit<unknown, unknown>> => {
  const state = states[target];
  const effects = { read: state, set: state.set(1), update: state.update((value) => value) };

  return Reflect.apply(Effect.exit, undefined, [effects[kind]]);
};

/** The args a program may be started with. */
const Args = Schema.Struct({ label: Schema.String, size: Schema.Finite });

/** Everything a step and an outputs run were given beside their message, in the order they were called. */
interface Given {
  readonly steps: Array<object>;
  readonly outputs: Array<object>;
}

/** A program with args, whose step and outputs keep what they were given. */
export const argsProgram = (given: Given) =>
  Program.make("with-args", { args: Args }).pipe(
    Program.inputs(Go, function* (_message, handed) {
      given.steps.push(handed);
      yield* Plain.update((value) => value + 1);
    }),
    Program.outputs(Args, function* (handed) {
      given.outputs.push(handed);
      yield* Plain;

      return handed.args;
    }),
  );

/** A program with no args, whose step and outputs keep what they were given. */
export const bareProgram = (given: Given) =>
  Program.make("no-args").pipe(
    Program.inputs(Go, function* (_message, handed) {
      given.steps.push(handed);
      yield* Plain.update((value) => value + 1);
    }),
    Program.outputs(Totals, function* (handed) {
      given.outputs.push(handed);

      return yield* totals();
    }),
  );

// ---- the plain model: the same steps folded with no tea and no Effect

type Encoded = Readonly<Record<string, unknown>>;

/** How a run ends. A typed error is no end: the process goes on. */
type End =
  | { readonly kind: "done" }
  | { readonly kind: "die"; readonly defect: string }
  | {
      readonly kind: "failAndDie" | "failInterruptAndDie" | "failFailAndDie";
      /** The ids of the step's typed errors, in order, each now a defect. */
      readonly refused: ReadonlyArray<number>;
      readonly defect: string;
    }
  | { readonly kind: "interrupted"; readonly message: string }
  | { readonly kind: "cut" }
  | { readonly kind: "unencodable" }
  | { readonly kind: "clash"; readonly message: string }
  | { readonly kind: "thrown"; readonly message: string };

interface Expected {
  /** What the outputs showed, one per step that ended well. */
  readonly outputs: ReadonlyArray<Totals>;
  /** The values each step that began read, in order. */
  readonly reads: ReadonlyArray<ReadonlyArray<number>>;
  /** The saved Model after each step that ended well: one key per state written so far, each in its encoded form. */
  readonly models: ReadonlyArray<Encoded>;
  /** What the reporters hear, one entry per step that failed typed, in order: the reasons of its Cause, as `reasons` writes them. */
  readonly reported: ReadonlyArray<ReadonlyArray<string>>;
  readonly end: End;
}

const NAMES = { plain: "plain", twin: "plain", text: "text", whole: "whole" } as const;

type Written = { plain?: number; text?: number; whole?: number };

const encode = (written: Written): Encoded =>
  Object.fromEntries(
    Object.entries(written).map(([name, value]) => [name, name === "text" ? String(value) : value] as const),
  );

/** What the program `program` does with `messages`, folded by plain code. */
export const expected = (program: string, messages: ReadonlyArray<Go>): Expected => {
  const claimed = new Map<string, Target>();
  const outputs: Array<Totals> = [];
  const reads: Array<Array<number>> = [];
  const models: Array<Encoded> = [];
  const reported: Array<ReadonlyArray<string>> = [];
  const held: Written = {};

  const finish = (end: End): Expected => ({ outputs, reads, models, reported, end });

  /** Whoever touches a declaration first, a step or the outputs, owns its name; a different declaration of that name is a clash at its first touch. */
  const claim = (target: Target): End | undefined => {
    const name = NAMES[target];
    const owner = claimed.get(name);

    if (owner === undefined) {
      claimed.set(name, target);

      return undefined;
    }

    return owner === target
      ? undefined
      : { kind: "clash", message: `program ${program}: two states are named ${name}` };
  };

  for (const message of messages) {
    if (message.ending === "throw") {
      return finish({ kind: "thrown", message: defectFor(message.id) });
    }

    const buffer: Written = {};
    const mine: Array<number> = [];

    reads.push(mine);

    const now = (name: "plain" | "text" | "whole") => buffer[name] ?? held[name] ?? 0;

    for (const op of message.ops) {
      const name = NAMES[op.target];
      const clash = claim(op.target);

      if (clash !== undefined) {
        return finish(clash);
      }

      if (op.kind === "read") {
        mine.push(now(name));
      } else {
        buffer[name] = op.kind === "set" ? op.value : now(name) + op.value;
      }
    }

    // A typed error: the step's writes are dropped, its error is reported, and the next message starts from the values before it.
    if (message.ending === "fail") {
      reported.push([refusal(message.id)]);
      continue;
    }

    if (message.ending === "failAndInterrupt") {
      reported.push([refusal(message.id), "interrupt"]);
      continue;
    }

    if (message.ending === "failAndDie" || message.ending === "failInterruptAndDie") {
      return finish({ kind: message.ending, refused: [message.id], defect: defectFor(message.id) });
    }

    if (message.ending === "failFailAndDie") {
      return finish({
        kind: message.ending,
        refused: [message.id, secondFor(message.id)],
        defect: defectFor(message.id),
      });
    }

    if (message.ending === "die") {
      return finish({ kind: "die", defect: defectFor(message.id) });
    }

    if (message.ending === "interrupt" || message.ending === "childInterrupted") {
      return finish({ kind: "interrupted", message: `program ${program}: a step interrupted itself` });
    }

    if (message.ending === "wait") {
      return finish({ kind: "cut" });
    }

    if (!Number.isInteger(buffer.whole ?? 0)) {
      return finish({ kind: "unencodable" });
    }

    Object.assign(held, buffer);
    models.push(encode(held));

    // The outputs run on the saved Model and read the three states in turn, so they touch each declaration too.
    for (const target of ["plain", "text", "whole"] as const) {
      const clash = claim(target);

      if (clash !== undefined) {
        return finish(clash);
      }
    }

    outputs.push({ plain: held.plain ?? 0, text: held.text ?? 0, whole: held.whole ?? 0 });
  }

  return finish({ kind: "done" });
};

/** The distinct Models in a list of saves, in order, from the empty Model a process starts with. */
export const changes = (saves: ReadonlyArray<Encoded>): ReadonlyArray<Encoded> => {
  const found: Array<Encoded> = [];
  let last: Encoded = {};

  for (const save of saves) {
    if (!isDeepStrictEqual(save, last)) {
      found.push(save);
    }

    last = save;
  }

  return found;
};

// ---- the recording journal: the memory journal, with a note of every Model the log of every process it opened commits

/** The record a line of the log holds, read only as far as a Model it commits. */
const Line = Schema.Struct({
  record: Schema.Struct({
    _tag: Schema.String,
    state: Schema.optionalKey(Schema.Record(Schema.String, Schema.Unknown)),
  }),
});

/** The Model a line commits: the first one, at the birth of the log, and one for each message the log folded. */
const committed = (text: string): ReadonlyArray<Saved> => {
  const line = Schema.decodeUnknownOption(Schema.fromJsonString(Line))(text);

  return Option.match(line, {
    onNone: () => [],
    onSome: ({ record }) =>
      (record._tag === "birth" || record._tag === "applied") && record.state !== undefined ? [record.state] : [],
  });
};

/** A text journal that notes each Model its log commits, in order, before it keeps the line. */
const noting = (journal: TextJournal, saves: Array<Saved>): TextJournal => ({
  read: (stream, after) => journal.read(stream, after),
  append: (stream, records) => {
    for (const text of records) {
      saves.push(...committed(text));
    }

    return journal.append(stream, records);
  },
  close: () => journal.close(),
});

/** The memory journal, and a list per opened process of every Model its log committed, in order. */
export const recording = () => {
  const places: Array<Array<Saved>> = [];

  const layer = Layer.effect(
    Journal,
    Effect.gen(function* () {
      const memory = yield* Journal;

      return Journal.of({
        open: memory.open.pipe(
          Effect.map((opened) => {
            const saves: Array<Saved> = [];
            const log = logOf(opened);

            places.push(saves);

            return fromJournal(noting(log.journal, saves), log.key);
          }),
        ),
      });
    }),
  ).pipe(Layer.provide(Journal.layerMemory));

  return { layer, places };
};

// ---- the recording reporter: Effect's own `ErrorReporter.make`, noting each Cause it hears

/** How `reasons` writes a typed error of a step. */
const refusal = (id: number): string => `fail refused ${id}`;

/**
 * A Cause's reasons, in order, as plain words a law compares: `fail refused <id>`, `die refused <id>`, `die <defect>`, `die Error: <message>` or
 * `interrupt`.
 */
export const reasons = (cause: Cause.Cause<unknown>): ReadonlyArray<string> =>
  cause.reasons.map((reason) => {
    if (Cause.isInterruptReason(reason)) {
      return "interrupt";
    }

    if (Cause.isFailReason(reason)) {
      return Schema.is(Refused)(reason.error) ? refusal(reason.error.id) : `fail ${String(reason.error)}`;
    }

    return Schema.is(Refused)(reason.defect) ? `die refused ${reason.defect.id}` : `die ${String(reason.defect)}`;
  });

/** A reporter in `ErrorReporter.layer`, and every Cause it heard, one entry per report call, in order. */
export const hearing = () => {
  const heard: Array<Cause.Cause<unknown>> = [];

  const layer = ErrorReporter.layer([
    ErrorReporter.make(({ cause }) => {
      heard.push(cause);
    }),
  ]);

  return { layer, heard };
};

// ---- running one program on a list of messages

export interface Observed {
  readonly outputs: ReadonlyArray<Totals>;
  /** How many saves the process had made when each output was emitted. */
  readonly savedAt: ReadonlyArray<number>;
  readonly saves: ReadonlyArray<Encoded>;
  readonly reads: ReadonlyArray<ReadonlyArray<number>>;
  /** What the reporters heard: the reasons of each Cause, as `reasons` writes them. */
  readonly heard: ReadonlyArray<ReadonlyArray<string>>;
  readonly exit: Exit.Exit<void, Refused>;
}

/** A program's run call, applied: the input stream in, the outputs out. */
type Run = (input: Stream.Stream<Go>) => Stream.Stream<Totals, Refused, Journal>;

/** Runs one process on `messages`, a turn given to the other processes after each one, and collects its outputs. */
export const collect = (run: Run, messages: ReadonlyArray<Go>) =>
  Stream.fromIterable(messages).pipe(
    Stream.tap(() => Effect.yieldNow),
    run,
    Stream.runCollect,
  );

/**
 * Runs one process on `messages` under the recording journal and the recording reporter, and notes every output, every save, every read and every
 * report, whatever the process ends with.
 */
export const execute = (make: (reads: Array<Array<number>>) => Run, messages: ReadonlyArray<Go>) =>
  Effect.gen(function* () {
    const world = recording();
    const ear = hearing();
    const reads: Array<Array<number>> = [];
    const outputs: Array<Totals> = [];
    const savedAt: Array<number> = [];

    const exit = yield* make(reads)(Stream.fromIterable(messages)).pipe(
      Stream.tap((output) =>
        Effect.sync(() => {
          outputs.push(output);
          savedAt.push(world.places[0]?.length ?? 0);
        }),
      ),
      Stream.runDrain,
      Effect.provide(world.layer),
      Effect.provide(ear.layer),
      Effect.exit,
    );

    return {
      outputs,
      savedAt,
      saves: world.places[0] ?? [],
      reads,
      heard: ear.heard.map(reasons),
      exit,
    } satisfies Observed;
  });

/** A process of the waiting program, forked in the caller's scope, and what it showed, saved, read and reported so far. */
interface Launched {
  readonly fiber: Fiber.Fiber<void, unknown>;
  readonly outputs: ReadonlyArray<Totals>;
  readonly saves: () => ReadonlyArray<Encoded>;
  readonly reads: ReadonlyArray<ReadonlyArray<number>>;
  readonly heard: () => ReadonlyArray<ReadonlyArray<string>>;
}

/** Forks one process of the waiting program on `messages` in the caller's scope, under `Effect.timeout(limit)` when a limit is given. */
export const launch = (hold: Hold, messages: ReadonlyArray<Go>, limit?: Duration.Duration) =>
  Effect.gen(function* () {
    const world = recording();
    const ear = hearing();
    const reads: Array<Array<number>> = [];
    const outputs: Array<Totals> = [];

    const drained = waitingProgram(reads, hold)()(Stream.fromIterable(messages)).pipe(
      Stream.tap((output) =>
        Effect.sync(() => {
          outputs.push(output);
        }),
      ),
      Stream.runDrain,
    );

    const fiber = yield* (limit === undefined ? drained : drained.pipe(Effect.timeout(limit))).pipe(
      Effect.provide(world.layer),
      Effect.provide(ear.layer),
      Effect.forkScoped,
    );

    return {
      fiber,
      outputs,
      saves: () => world.places[0] ?? [],
      reads,
      heard: () => ear.heard.map(reasons),
    } satisfies Launched;
  });

/** The error a failed run ended with, its first defect and all its defects in order, whichever it holds. */
const outcome = (exit: Exit.Exit<unknown, unknown>) => {
  if (Exit.isSuccess(exit)) {
    return {
      error: Option.none<unknown>(),
      defect: Option.none<unknown>(),
      defects: [],
      fails: false,
      dies: false,
    };
  }

  const defect = Cause.findDefect(exit.cause);

  return {
    error: Cause.findErrorOption(exit.cause),
    defect: Result.isSuccess(defect) ? Option.some(defect.success) : Option.none<unknown>(),
    defects: exit.cause.reasons.filter(Cause.isDieReason).map((reason) => reason.defect),
    fails: Cause.hasFails(exit.cause),
    dies: Cause.hasDies(exit.cause),
  };
};

/** The message of the defect a run ended with, when it ended with one that has a message. */
export const defectMessage = (exit: Exit.Exit<unknown, unknown>): string | undefined =>
  Option.getOrUndefined(
    Option.flatMap(outcome(exit).defect, (defect) =>
      Predicate.hasProperty(defect, "message") && Predicate.isString(defect.message)
        ? Option.some(defect.message)
        : Option.none(),
    ),
  );

/** Whether the run ended as the plain model says: with the same error, the same defect, or not at all. */
export const endedAs = (exit: Exit.Exit<unknown, unknown>, end: End): boolean => {
  const found = outcome(exit);

  switch (end.kind) {
    case "done":
      return Exit.isSuccess(exit);
    case "die":
      return !found.fails && Option.exists(found.defect, (defect) => defect === end.defect);
    case "failAndDie":
    case "failInterruptAndDie":
    case "failFailAndDie": {
      const refused = found.defects.slice(0, -1);

      return (
        !found.fails &&
        refused.length === end.refused.length &&
        refused.every((defect, at) => Schema.is(Refused)(defect) && defect.id === end.refused[at]) &&
        found.defects.at(-1) === end.defect
      );
    }
    case "interrupted":
      return (
        !found.fails &&
        Option.exists(
          found.defect,
          (defect) =>
            Predicate.hasProperty(defect, "message") &&
            defect.message === end.message &&
            Predicate.hasProperty(defect, "cause") &&
            Cause.isCause(defect.cause) &&
            Cause.hasInterruptsOnly(defect.cause),
        )
      );
    case "cut":
      return Exit.isFailure(exit) && Cause.hasInterruptsOnly(exit.cause);
    case "unencodable":
      return !found.fails && found.dies;
    case "clash":
    case "thrown":
      return (
        !found.fails &&
        Option.exists(
          found.defect,
          (defect) => Predicate.hasProperty(defect, "message") && defect.message === end.message,
        )
      );
  }
};

// ---- the generators

/** The operations one step may draw on `targets`. */
const operations = (targets: ReadonlyArray<Target>): Arbitrary.Arbitrary<ReadonlyArray<Operation>> =>
  Arbitrary.array(
    Arbitrary.all({ target: pick(targets), kind: pick(["read", "set", "update"] as const), value: between(-9, 9) }),
    { maxLength: 4 },
  );

/** The operations of up to three steps on `targets`. */
const noise = (targets: ReadonlyArray<Target>): Arbitrary.Arbitrary<ReadonlyArray<ReadonlyArray<Operation>>> =>
  Arbitrary.array(operations(targets), { maxLength: 3 });

/** A random step on all three states that ends well or with a typed error, alone or beside an interrupt. */
interface Mixed {
  readonly ops: ReadonlyArray<Operation>;
  readonly ending: "ok" | "fail" | "failAndInterrupt";
}

/**
 * One drawn run: random steps on the first two states before and between the plan's own, random steps on all three after, random steps that end
 * well or fail typed, and the numbers the plan's own steps use.
 */
interface Draw {
  readonly early: ReadonlyArray<ReadonlyArray<Operation>>;
  readonly middle: ReadonlyArray<ReadonlyArray<Operation>>;
  readonly late: ReadonlyArray<ReadonlyArray<Operation>>;
  readonly mixed: ReadonlyArray<Mixed>;
  readonly spread: ReadonlyArray<number>;
  readonly quiet: boolean;
}

export const draws: Arbitrary.Arbitrary<Draw> = Arbitrary.all({
  early: noise(["plain", "text"]),
  middle: noise(["plain", "text"]),
  late: noise(["plain", "text", "whole"]),
  mixed: Arbitrary.array(
    Arbitrary.all({
      ops: operations(["plain", "text", "whole"]),
      ending: pick(["ok", "fail", "failAndInterrupt"] as const),
    }),
    { maxLength: 4 },
  ),
  spread: Arbitrary.array(between(0, 99), { minLength: 12, maxLength: 12 }),
  quiet: pick([true, false]),
});

const op = (target: Target, kind: Operation["kind"], value = 0): Operation => ({ target, kind, value });

/** The number a plan's own step uses: a thousand apart, so none meets what the random steps hold. */
const number = (draw: Draw, index: number): number => 1000 * (index + 1) + (draw.spread[index] ?? 0);

/** A message, with the id its place in the list gives it. */
const messageAt = (ops: ReadonlyArray<Operation>, id: number, ending: Ending = "ok") => Go.make({ id, ops, ending });

/**
 * The operations of a run whose steps all end well: random steps, then one that reads a state no step wrote (g), one that writes then reads (b),
 * one that writes a state twice (c), one that sets a state kept as text then updates it (d, h), one that reads it back later (h), one that writes
 * nothing (l), and random steps on every state.
 */
const okOps = (draw: Draw): ReadonlyArray<ReadonlyArray<Operation>> => [
  ...draw.early,
  [op("whole", "read")],
  ...draw.middle,
  [op("plain", "set", number(draw, 0)), op("plain", "read"), op("text", "read")],
  [op("whole", "set", number(draw, 1)), op("whole", "set", number(draw, 2))],
  [op("text", "set", number(draw, 3)), op("text", "update", number(draw, 4)), op("text", "read")],
  [op("text", "read"), op("whole", "read")],
  draw.quiet ? [] : [op("plain", "read"), op("whole", "read")],
  ...draw.late,
];

/** A list of operations as messages, numbered from `from`. */
const messagesFrom = (lists: ReadonlyArray<ReadonlyArray<Operation>>, from = 0): ReadonlyArray<Go> =>
  lists.map((ops, index) => messageAt(ops, from + index));

/** The steps of a run that all end well. */
export const okSteps = (draw: Draw): ReadonlyArray<Go> => messagesFrom(okOps(draw));

/**
 * The steps of a run whose steps end well or fail typed, and that reaches every class the plan names: the steps of `okSteps`, then a typed error
 * alone that wrote two states (t, w), a step that reads them back (w), a typed error beside an interrupt (i) and a typed error alone in a row (r),
 * a step that ends well after the two and reads what they wrote (r), the drawn steps that end well or fail typed, and last a typed error the input
 * ends right after (g).
 */
export const typedSteps = (draw: Draw): ReadonlyArray<Go> => {
  const ok = okOps(draw).map((ops) => ({ ops, ending: "ok" as const }));

  const shaped: ReadonlyArray<Mixed> = [
    ...ok,
    { ops: [op("plain", "set", number(draw, 7)), op("text", "update", number(draw, 8))], ending: "fail" },
    { ops: [op("plain", "read"), op("text", "read")], ending: "ok" },
    { ops: [op("plain", "set", number(draw, 9)), op("plain", "read")], ending: "failAndInterrupt" },
    { ops: [op("whole", "set", number(draw, 10)), op("whole", "read")], ending: "fail" },
    { ops: [op("plain", "read"), op("whole", "read")], ending: "ok" },
    ...draw.mixed,
    { ops: [op("plain", "update", number(draw, 11))], ending: "fail" },
  ];

  return shaped.map(({ ops, ending }, id) => messageAt(ops, id, ending));
};

/** A step that ends well, numbered `id`, which moves one state, so its output differs from the one before it, and reads every state. */
export const lastStep = (id: number): Go =>
  messageAt([op("whole", "update", 1), op("plain", "read"), op("text", "read"), op("whole", "read")], id);

/** A step that writes two states, then waits for a stop from outside. */
export const waitingStep = (draw: Draw, id: number): Go =>
  messageAt([op("plain", "set", number(draw, 7)), op("text", "update", number(draw, 8))], id, "wait");

/** The steps of one of several processes that run side by side: a first write nobody else makes, then a run whose steps all end well. */
export const processSteps = (draw: Draw, process: number): ReadonlyArray<Go> => [
  messageAt([op("plain", "set", 100_000 * (process + 1))], 0),
  ...messagesFrom(okOps(draw), 1),
];

/** A step that writes then ends as `ending` says, and a step after it that must never run. */
export const endingWith = (
  draw: Draw,
  ops: ReadonlyArray<Operation>,
  ending: Ending,
  from: number,
): ReadonlyArray<Go> => [messageAt(ops, from, ending), messageAt([op("plain", "set", number(draw, 11))], from + 1)];

/** The steps a run starts with before its last one: some random steps and one that writes. */
export const beforeEnd = (draw: Draw): ReadonlyArray<Go> =>
  messagesFrom([...draw.early, [op("plain", "set", number(draw, 5)), op("text", "set", number(draw, 6))]]);

/** The writes of a step that fails typed, dies, throws before its Effect, or cannot be encoded. */
export const endings = (draw: Draw) => ({
  fail: [op("plain", "set", number(draw, 7)), op("text", "update", number(draw, 8))],
  die: [op("plain", "set", number(draw, 7)), op("text", "update", number(draw, 8))],
  unencodable: [op("text", "set", number(draw, 8)), op("whole", "set", number(draw, 9) + 0.5)],
});

/**
 * How a run meets two declarations of one name. Who touches the first of them is drawn: a step through `Plain`, a step through `Twin` (so the
 * outputs meet the clash on `Plain` after it), or the outputs, which read `Plain` after the first step that ended well. Then a second touch of
 * the other declaration comes in the same step as the first or in a later one, each touch a read, a set or an update.
 */
interface Twinning {
  readonly first: "plain" | "twin" | "outputs";
  readonly together: boolean;
  readonly early: Operation["kind"];
  readonly late: Operation["kind"];
  readonly gap: ReadonlyArray<ReadonlyArray<Operation>>;
  readonly value: number;
}

export const twinnings: Arbitrary.Arbitrary<Twinning> = Arbitrary.all({
  first: pick(["plain", "twin", "outputs"] as const),
  together: pick([true, false]),
  early: pick(["read", "set", "update"] as const),
  late: pick(["read", "set", "update"] as const),
  gap: noise(["text", "whole"]),
  value: between(1, 99),
});

/** The operations of the steps before the one that must never run: nothing before the first touch of either declaration touches one. */
const twinLists = (draw: Twinning): ReadonlyArray<ReadonlyArray<Operation>> => {
  const plain = (kind: Operation["kind"]) => op("plain", kind, draw.value);
  const twin = (kind: Operation["kind"]) => op("twin", kind, draw.value);

  switch (draw.first) {
    case "outputs":
      return [[op("whole", "read")], ...draw.gap, [twin(draw.late)]];
    case "plain":
      return draw.together
        ? [[plain(draw.early), twin(draw.late)]]
        : [[plain(draw.early)], ...draw.gap, [twin(draw.late)]];
    case "twin":
      return draw.together ? [[twin(draw.early), plain(draw.late)]] : [[twin(draw.early)]];
  }
};

/** The steps of a run that meets a clash, then one more step that must never run. */
export const twinSteps = (draw: Twinning): ReadonlyArray<Go> =>
  messagesFrom([...twinLists(draw), [op("plain", "set", draw.value + 1000)]]);

// ---- an in-memory tracer

/** A span of a run, as the laws read it: `exit` is how it ended, and is undefined while it has not. */
interface SpanRecord {
  readonly name: string;
  readonly spanId: string;
  readonly parent: string | undefined;
  readonly attributes: ReadonlyMap<string, unknown>;
  readonly exit: Exit.Exit<unknown, unknown> | undefined;
}

/** A tracer that keeps every span it makes. */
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
      exit: Predicate.isTagged(span.status, "Ended") ? span.status.exit : undefined,
    }));

  return { tracer, spans };
};
