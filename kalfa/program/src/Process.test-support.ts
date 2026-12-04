// What the process laws share: made-up programs whose init and steps end where their args say, a lab outside every journal that counts each run
// and holds each gate, the generators of the plan, a plain model of the registry with no Effect in it, and the small tools a law runs children
// with. The package names no app's words, so every program here is made up.
import { Arbitrary, Context, Deferred, type Duration, Effect, Layer, Option, Schedule, Schema } from "effect";
import { Journal, Process, Program, State } from "./index.ts";
import { logOf } from "./internal/journal.ts";
import { registries, remember } from "./internal/registry.ts";
import { between, pick } from "./laws/support.test-support.ts";
import { SupervisorMemory } from "./SupervisorMemory.ts";

/** The registry under a `Process` service made by `Process.layerMemory`, or none for any other. */
export const registryOf = (service: object) => registries.get(service);

/** The shared seed: a fixed seed makes a red run repeat. */
export const SEED = 213601;

export { between, pick };

type Name = typeof Process.Name.Type;

type Pid = typeof Process.Pid.Type;

type StartAnswer = typeof Process.StartAnswer.Type;

type Where = typeof Process.Where.Type;

/** A process name, checked by the schema, for the laws' own fixed names. */
export const nameOf = (text: string): Name => Process.Name.make(text);

// ---- the lab: what the programs did, kept outside every journal

/** The lab: how often each counted thing ran, what each step saw, and the gates a step waits at. */
export class Lab extends Context.Service<
  Lab,
  {
    /** Counts one more run of `key`, and gives the count. */
    readonly tick: (key: string) => Effect.Effect<number>;
    /** Notes a value under `key`, after those noted before. */
    readonly note: (key: string, value: unknown) => Effect.Effect<void>;
    /** Waits until the gate of `key` is opened. */
    readonly gate: (key: string) => Effect.Effect<void>;
  }
>()("@kalfa/program/laws/Lab") {}

/** What a lab holds, read by the law directly. */
export interface Bench {
  readonly runs: Map<string, number>;
  readonly notes: Map<string, Array<unknown>>;
  readonly gates: Map<string, Deferred.Deferred<void>>;
}

const gateOf = (bench: Bench, key: string): Deferred.Deferred<void> => {
  const found = bench.gates.get(key);

  if (found !== undefined) {
    return found;
  }

  const made = Deferred.makeUnsafe<void>();

  bench.gates.set(key, made);

  return made;
};

/** A new bench, and the lab over it. */
export const makeLab = () => {
  const bench: Bench = { runs: new Map(), notes: new Map(), gates: new Map() };
  const layer = Layer.succeed(
    Lab,
    Lab.of({
      tick: (key) =>
        Effect.sync(() => {
          const runs = (bench.runs.get(key) ?? 0) + 1;

          bench.runs.set(key, runs);

          return runs;
        }),
      note: (key, value) =>
        Effect.sync(() => {
          bench.notes.set(key, [...(bench.notes.get(key) ?? []), value]);
        }),
      gate: (key) => Deferred.await(gateOf(bench, key)),
    }),
  );

  return { bench, layer };
};

/** How often `key` ran. */
export const runsOf = (bench: Bench, key: string): number => bench.runs.get(key) ?? 0;

/** What was noted under `key`, in order. */
export const notesOf = (bench: Bench, key: string): ReadonlyArray<unknown> => bench.notes.get(key) ?? [];

/** Opens the gate of `key`. */
export const open = (bench: Bench, key: string) => Deferred.succeed(gateOf(bench, key), undefined);

// ---- the errors a program ends with

/** The typed error an init fails with. Its message is text no answer may hold. */
class Boom extends Schema.TaggedError<Boom, { readonly brand: unique symbol }>()("Boom", {
  message: Schema.String,
}) {}

/** The defect an init or a step dies with. Its message is text no answer may hold. */
class Crash extends Error {
  override readonly name = "Crash";
}

/** Text an answer must never hold: the message of every error here. */
export const SECRET = "secret text of the error";

// ---- the programs

/** The count every program keeps: its JSON form is itself. */
const Count = State.make("count", { schema: Schema.Finite, defaultValue: () => 0 });

/** A message to a child: a step that counts, and notes what it counted under `label`. */
export const Poke = Schema.TaggedStruct("poke", { label: Schema.String });

/** How a kid starts and steps: its label in the lab, how its init ends, how often its step dies, and whether its step waits at a gate. */
const KidArgs = Schema.Struct({
  label: Schema.String,
  /** The init dies on its first runs, this many. */
  initDies: Schema.Int,
  /** The init fails with `Boom`, every run. */
  initTyped: Schema.Boolean,
  /** The step dies on its first runs, this many, counted across messages. */
  stepDies: Schema.Int,
  /** The step waits at its gate: `open` lets it finish; `never` holds it for good. */
  hold: Schema.Literals(["none", "open", "never"]),
  /** The init waits at the gate `<label>/init` before it ends, when set. */
  initHold: Schema.Boolean,
});

type KidArgs = typeof KidArgs.Type;

/** A kid's args: no fault, no hold, under `label`. */
export const calm = (label: string, over: Partial<KidArgs> = {}): KidArgs => ({
  label,
  initDies: 0,
  initTyped: false,
  stepDies: 0,
  hold: "none",
  initHold: false,
  ...over,
});

/** The child the laws start: its init and its step end as its args say, and each run of either is counted in the lab under its label. */
export const kid = Program.make("kid", { args: KidArgs }).pipe(
  Program.init(function* ({ args }) {
    const lab = yield* Lab;
    const runs = yield* lab.tick(`${args.label}/init`);

    if (args.initHold) {
      yield* lab.gate(`${args.label}/init`);
    }

    if (args.initTyped) {
      return yield* new Boom({ message: SECRET });
    }

    if (runs <= args.initDies) {
      return yield* Effect.die(new Crash(SECRET));
    }
  }),
  Program.inputs(Poke, function* (message, { args }) {
    const lab = yield* Lab;
    const runs = yield* lab.tick(`${args.label}/step`);

    if (runs <= args.stepDies) {
      return yield* Effect.die(new Crash(SECRET));
    }

    yield* Count.update((count) => count + 1);

    if (args.hold !== "none") {
      yield* lab.note(`${args.label}/entered`, runs);
      yield* lab.gate(args.hold === "open" ? args.label : `${args.label}/never`);
    }

    yield* lab.note(message.label, yield* Count);
  }),
);

/** A program with no args, no init and a step that counts: two processes of it each keep their own count. */
export const tracker = Program.make("tracker").pipe(
  Program.inputs(Poke, function* (message) {
    yield* Count.update((count) => count + 1);
    yield* Effect.flatMap(Lab, (lab) => Effect.flatMap(Count, (count) => lab.note(message.label, count)));
  }),
);

/** Two plain programs, whose init counts its run under the program's name: what a law starts when it only reads the table. */
const plainOf = <const N extends string>(name: N) =>
  Program.make(name).pipe(
    Program.init(() => Effect.asVoid(Effect.flatMap(Lab, (lab) => lab.tick(`${name}/init`)))),
    Program.inputs(Poke, () => Effect.void),
  );

const alpha = plainOf("alpha");

const beta = plainOf("beta");

/** A restart policy of `restarts` restarts, each after `wait`. */
export const policyOf = (restarts: number, wait: Duration.Input = "0 millis") =>
  Schedule.recurs(restarts).pipe(Schedule.addDelay(() => Effect.succeed(wait)));

// ---- the services a law runs on

/** A journal that keeps one place per name, as a journal kept past the app's life does: a second open of a name finds the first's place. */
export const keyedJournal: Layer.Layer<Journal> = Layer.effect(
  Journal,
  Effect.gen(function* () {
    const memory = yield* Journal;
    const places = new Map<string, ReturnType<typeof logOf>>();

    return Journal.of({
      open: (name) =>
        Effect.gen(function* () {
          const found = places.get(name);

          if (found !== undefined) {
            return found;
          }

          const opened = logOf(yield* memory.open(name));

          places.set(name, opened);

          return opened;
        }),
    });
  }),
).pipe(Layer.provide(Journal.layerMemory));

/**
 * What every process law runs on: the memory journal, the memory records, one place, and the lab. A law may swap the journal and wrap the
 * process service.
 */
export const servicesOf = (
  lab: ReturnType<typeof makeLab>,
  options: {
    readonly journal?: Layer.Layer<Journal>;
    readonly process?: Layer.Layer<Process, never, Process>;
  } = {},
) =>
  Layer.mergeAll(
    options.journal ?? Journal.layerMemory,
    SupervisorMemory.layer,
    lab.layer,
    options.process === undefined ? Process.layerMemory() : options.process.pipe(Layer.provide(Process.layerMemory())),
  );

// ---- the calls a law makes

/** The app, which names no caller, or a made-up parent process with a fixed pid. */
const callerOf = (name: (typeof CALLERS)[number]) =>
  name === "app" ? {} : { caller: { name, pid: Process.Pid.make(`pid-of-${name.replace(":", "-")}`) } };

/** How many sends the laws made: each takes a new id, so none is a repeat. */
let sent = 0;

/** Sends a message to a name as the app, on the plain service, with a new id: what a law that only feeds a child calls. */
export const send = (name: Name, message: unknown) =>
  Effect.flatMap(Process, (process) =>
    Effect.suspend(() => {
      sent += 1;

      return process.send(name, message, { id: `law-send-${sent}` });
    }),
  ).pipe(Effect.orDie);

/** The live pid under a name, or none. */
export const pidOf = (name: Name) =>
  Effect.flatMap(Process, (process) => process.whereis(name)).pipe(Effect.map(Option.map((where) => where.pid)));

/** The live pid under a name, read from the table with no call and no span: what a law peeks at around the calls it counts. */
const peekPid = (name: Name) =>
  Effect.flatMap(Process, (process) => {
    const registry = registryOf(process);

    return registry === undefined
      ? Effect.die(new Error("the service has no registry"))
      : Effect.map(
          registry.whereis(name),
          Option.map((where) => where.pid),
        );
  });

/** Yields until `check` holds, up to `limit` times, then dies: a child runs on its own fiber, so a law waits for what it did. */
export const until = (check: () => boolean, what: string, limit = 2_000) =>
  Effect.gen(function* () {
    for (let tick = 0; tick < limit; tick += 1) {
      if (check()) {
        return;
      }

      yield* Effect.yieldNow;
    }

    return yield* Effect.die(new Error(`never happened: ${what}`));
  });

/** Yields until the effect's answer holds, as `until`. */
export const untilEffect = <A, E, R>(
  effect: Effect.Effect<A, E, R>,
  check: (a: A) => boolean,
  what: string,
  limit = 2_000,
) =>
  Effect.gen(function* () {
    for (let tick = 0; tick < limit; tick += 1) {
      if (check(yield* effect)) {
        return;
      }

      yield* Effect.yieldNow;
    }

    return yield* Effect.die(new Error(`never happened: ${what}`));
  });

/**
 * Starts a `tracker` under `drawn` on `journal`, pokes it `pokes` times, ends it, starts it again under the same name and pokes it once: what
 * each process counted, and whether the second got a new pid. R16 runs it on each journal that keeps one place per key.
 */
export const reuseName = (journal: Layer.Layer<Journal>, drawn: string, pokes: number) => {
  const lab = makeLab();

  return Effect.gen(function* () {
    const process = yield* Process;
    const name = nameOf(drawn);
    const first = yield* process.startChild({ name, program: tracker }, { id: "a" });

    for (let poke = 0; poke < pokes; poke += 1) {
      yield* send(name, Poke.make({ label: "first" }));
    }

    yield* until(() => notesOf(lab.bench, "first").length === pokes, "the first process counted");
    yield* process.terminateChild(name, { id: "t" });

    const second = yield* process.startChild({ name, program: tracker }, { id: "b" });

    yield* send(name, Poke.make({ label: "again" }));
    yield* until(() => notesOf(lab.bench, "again").length === 1, "the second process counted");

    return {
      first: notesOf(lab.bench, "first"),
      again: notesOf(lab.bench, "again"),
      newPid: first._tag === "started" && second._tag === "started" && first.pid !== second.pid,
    };
  }).pipe(Effect.provide(servicesOf(lab, { journal })));
};

/** Yields `times` times, so every child fiber that can run, runs. */
export const settle = (times = 200) => Effect.repeat(Effect.yieldNow, { times });

// ---- (a) and (b): process names

const FIRST = [..."abcdefghijklmnopqrstuvwxyz0123456789"];

const REST = [...FIRST, ".", "_", ":", "-"];

/** One part of a good name: a first letter or digit, then up to 12 of the rest. */
const part = Arbitrary.all({ first: pick(FIRST), rest: Arbitrary.array(pick(REST), { maxLength: 12 }) }).pipe(
  Arbitrary.map(({ first, rest }) => `${first}${rest.join("")}`),
);

/** (a) A good name: 1 to 4 parts joined by `/`. */
export const goodNames = Arbitrary.array(part, { minLength: 1, maxLength: 4 }).pipe(
  Arbitrary.map((parts) => parts.join("/")),
);

/** The three names the ticket names. */
export const TICKET_NAMES = ["tracker:1", "ada/scout", "ada/scout/helper"] as const;

/** (b) A bad name, one per kind, built around a drawn good name so each kind meets many neighbors. */
export const badNames = Arbitrary.all({
  good: goodNames,
  kind: pick([
    "empty",
    "emptyPart",
    "leadingSlash",
    "trailingSlash",
    "dot",
    "dash",
    "colon",
    "underscore",
    "capital",
    "space",
    "nonAscii",
    "slashAlone",
  ] as const),
}).pipe(
  Arbitrary.map(({ good, kind }) => {
    switch (kind) {
      case "empty":
        return "";
      case "emptyPart":
        return `${good}//${good}`;
      case "leadingSlash":
        return `/${good}`;
      case "trailingSlash":
        return `${good}/`;
      case "dot":
        return `.${good}`;
      case "dash":
        return `${good}/-${good}`;
      case "colon":
        return `:${good}`;
      case "underscore":
        return `${good}/_x`;
      case "capital":
        return `${good}A`;
      case "space":
        return `${good} x`;
      case "nonAscii":
        return `${good}é`;
      case "slashAlone":
        return "/";
    }
  }),
);

// ---- (c): call runs, and the plain model of the table

/** The names, callers and ids a call run draws from: few, so repeats and clashes happen. */
const NAMES = ["n:0", "n:1", "n:2"] as const;

const CALLERS = ["app", "p:1", "p:2"] as const;

const IDS = ["id-0", "id-1", "id-2", "id-3"] as const;

/** One drawn call. */
interface Call {
  readonly kind: "start" | "terminate" | "whereis";
  readonly name: (typeof NAMES)[number];
  readonly caller: (typeof CALLERS)[number];
  readonly id: (typeof IDS)[number];
  readonly program: "alpha" | "beta";
}

const call: Arbitrary.Arbitrary<Call> = Arbitrary.all({
  kind: pick(["start", "start", "terminate", "whereis"] as const),
  name: pick(NAMES),
  caller: pick(CALLERS),
  id: pick(IDS),
  program: pick(["alpha", "beta"] as const),
});

/** (c) 1 to 30 calls. */
export const callRuns = Arbitrary.array(call, { minLength: 1, maxLength: 30 });

/** What a call answered, as the law compares it with the model: a start's tag, a terminate's end, a whereis's program and life. */
export type Seen =
  | { readonly kind: "start"; readonly answer: StartAnswer }
  | { readonly kind: "terminate"; readonly ok: boolean }
  | { readonly kind: "whereis"; readonly where: Option.Option<Where> };

/** One name in the model: its program, its parent's name or `app`, and its live pid, or none once ended. */
interface Held {
  readonly program: string;
  readonly parent: (typeof CALLERS)[number];
  readonly pid: Pid | undefined;
}

/**
 * The plain model of the table: a name with a live pid, or an ended one, with its parent; and the first answer per call kind, caller and id.
 * A start's pid is the real one, read from the run, since the model cannot make it.
 */
class Model {
  readonly table = new Map<string, Held>();
  readonly answers = new Map<string, Seen>();
  /** How many starts launched a child. */
  launched = 0;

  private key(call: Call): string {
    return JSON.stringify([call.kind, call.caller, call.id]);
  }

  /** What the model says a call answers, with the real run's answer for the pid a start mints. */
  expect(call: Call, real: Seen): Seen {
    if (call.kind === "whereis") {
      const held = this.table.get(call.name);

      return {
        kind: "whereis",
        where:
          held?.pid === undefined
            ? Option.none()
            : Option.some({ pid: held.pid, place: Process.Place.make("memory"), program: held.program }),
      };
    }

    const key = this.key(call);
    const first = this.answers.get(key);

    if (first !== undefined) {
      return first;
    }

    const held = this.table.get(call.name);
    const said = call.kind === "start" ? this.start(call, held, real) : this.terminate(call, held);

    this.answers.set(key, said);

    return said;
  }

  private start(call: Call, held: Held | undefined, real: Seen): Seen {
    if (held?.pid !== undefined) {
      return { kind: "start", answer: { _tag: "already_started", pid: held.pid } };
    }

    // The pid is the run's own, when it started one; when it did not, the model still says a start, and the law sees the two differ.
    const pid =
      real.kind === "start" && real.answer._tag === "started" ? real.answer.pid : Process.Pid.make("a-start-was-due");

    this.launched += 1;
    this.table.set(call.name, { program: call.program, parent: call.caller, pid });

    return { kind: "start", answer: { _tag: "started", pid } };
  }

  private terminate(call: Call, held: Held | undefined): Seen {
    if (held === undefined || held.parent !== call.caller) {
      return { kind: "terminate", ok: false };
    }

    this.table.set(call.name, { ...held, pid: undefined });

    return { kind: "terminate", ok: true };
  }
}

/** The program a call starts. */
const programOf = (call: Call) => (call.program === "alpha" ? alpha : beta);

/** Runs one call on the plain service, and says what it answered. */
const runCall = (call: Call) =>
  Effect.gen(function* () {
    const process = yield* Process;
    const name = nameOf(call.name);
    const options = { id: call.id, ...callerOf(call.caller) };

    switch (call.kind) {
      case "start":
        return {
          kind: "start",
          answer: yield* process.startChild({ name, program: programOf(call) }, options),
        } satisfies Seen;
      case "terminate":
        return {
          kind: "terminate",
          ok: yield* process.terminateChild(name, options).pipe(
            Effect.as(true),
            Effect.catchTag("NotChild", () => Effect.succeed(false)),
          ),
        } satisfies Seen;
      case "whereis":
        return { kind: "whereis", where: yield* process.whereis(name) } satisfies Seen;
    }
  });

/** One call of a run: what it answered, what the model says, whether its key was used before, and the name's live pid around it. */
interface Pair {
  readonly call: Call;
  readonly real: Seen;
  readonly want: Seen;
  readonly repeat: boolean;
  readonly parentBefore: string | undefined;
  readonly pidBefore: Option.Option<Pid>;
  readonly pidAfter: Option.Option<Pid>;
}

/** Runs the drawn calls in order on a fresh place, each against the model. */
export const callRun = (calls: ReadonlyArray<Call>) => {
  const lab = makeLab();

  return Effect.gen(function* () {
    const model = new Model();
    const keys = new Set<string>();
    const pairs: Array<Pair> = [];

    for (const call of calls) {
      const name = nameOf(call.name);
      const key = JSON.stringify([call.kind, call.caller, call.id]);
      const parentBefore = model.table.get(call.name)?.parent;
      const pidBefore = yield* peekPid(name);
      const real = yield* runCall(call);
      const pidAfter = yield* peekPid(name);
      const want = model.expect(call, real);

      pairs.push({ call, real, want, repeat: keys.has(key), parentBefore, pidBefore, pidAfter });
      keys.add(key);
    }

    return { pairs, model, bench: lab.bench };
  }).pipe(Effect.provide(servicesOf(lab)));
};

// ---- (d): where a parent's step dies around its start

export const CUTS = ["before", "afterExecute", "afterKept"] as const;

export type Cut = (typeof CUTS)[number];

/** What the parent is told: where its first run is cut, and the child it starts. */
export const Spawn = Schema.TaggedStruct("spawn", { cut: Schema.Literals([...CUTS, "none"]), child: Schema.String });

/** What the parent is told next: end the child. */
export const End = Schema.TaggedStruct("end", { child: Schema.String });

/** What the parent may be told: look the child up. */
export const Look = Schema.TaggedStruct("look", { child: Schema.String });

/** The parent: its step starts or ends a kid, and on its first run dies where the message says. Each answer it read is noted. */
export const boss = Program.make("boss").pipe(
  Program.inputs(Schema.Union([Spawn, End, Look]), function* (message) {
    const lab = yield* Lab;

    if (message._tag === "look") {
      return yield* lab.note("boss/look", yield* Process.whereis(nameOf(message.child)));
    }

    if (message._tag === "end") {
      const ended = yield* Process.terminateChild(nameOf(message.child)).pipe(
        Effect.as("ended"),
        Effect.catchTag("NotChild", () => Effect.succeed("NotChild")),
      );

      return yield* lab.note("boss/end", ended);
    }

    const runs = yield* lab.tick("boss/spawn");

    if (message.cut === "before" && runs === 1) {
      return yield* Effect.die(new Crash(SECRET));
    }

    const answer = yield* Process.startChild({
      name: nameOf(message.child),
      program: kid,
      args: calm(message.child),
    });

    yield* lab.note("boss/answers", answer);

    if (message.cut === "afterKept" && runs === 1) {
      return yield* Effect.die(new Crash(SECRET));
    }
  }),
);

/** The process call an init makes: each is a tool, and a tool used outside a step dies. */
export const INIT_CALLS = ["start", "terminate", "whereis"] as const;

/** A child whose init makes the process call its args name: it never starts, since an init is not a step. */
const eager = Program.make("eager", { args: Schema.Struct({ call: Schema.Literals(INIT_CALLS) }) }).pipe(
  Program.init(function* ({ args }) {
    const target = nameOf("eager/target");

    switch (args.call) {
      case "start":
        return yield* Effect.asVoid(Process.startChild({ name: target, program: tracker }));
      case "terminate":
        return yield* Effect.ignore(Process.terminateChild(target));
      case "whereis":
        return yield* Effect.asVoid(Process.whereis(target));
    }
  }),
  Program.inputs(Poke, () => Effect.void),
);

/** What the nester is told: start an eager child that makes this call in its init. */
export const Nest = Schema.TaggedStruct("nest", { call: Schema.Literals(INIT_CALLS) });

/** A parent whose step starts an eager child, and notes the answer. */
export const nester = Program.make("nester").pipe(
  Program.inputs(Nest, function* (message) {
    const answer = yield* Process.startChild({
      name: nameOf(`eager/${message.call}`),
      program: eager,
      args: { call: message.call },
    });

    yield* Effect.flatMap(Lab, (lab) => lab.note("nester/answers", answer));
  }),
);

/** The parent, supervised, so a step that dies runs again in a new life. */
export const bossSupervised = Program.supervise(boss, { restart: policyOf(3) });

/**
 * The process service over the real one, with a count of each start the service ran, by name, and, for the cut after `execute`, a defect once
 * the real start of `dieAfter` has answered, the first time only: the tool keeps no answer, so the step runs again with the same key.
 */
export const counting = (dieAfter: string | undefined) => {
  const starts = new Map<string, number>();

  const layer = Layer.effect(
    Process,
    Effect.gen(function* () {
      const real = yield* Process;
      const registry = registryOf(real);

      if (registry === undefined) {
        return yield* Effect.die(new Error("the real service has no registry"));
      }

      return remember(
        Process.of({
          ...real,
          startChild: (child, options) =>
            real.startChild(child, options).pipe(
              Effect.flatMap((answer) => {
                const count = (starts.get(child.name) ?? 0) + 1;

                starts.set(child.name, count);

                return child.name === dieAfter && count === 1 ? Effect.die(new Crash(SECRET)) : Effect.succeed(answer);
              }),
            ),
        }),
        registry,
      );
    }),
  );

  return { layer, starts };
};
