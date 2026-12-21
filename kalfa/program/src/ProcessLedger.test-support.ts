// What the laws of processes and records on the ledger share: a process layer of one place over a `RemoteLedger` service, the drawn call runs
// over two places (c) with a plain model of both tables and the facts streams, the name pools (n), the foreign entries (s), and a program whose
// messages die a drawn number of times, with the records a policy keeps for it. Every helper runs on the memory ledger, through the stand-in of
// `JournalLedger.test-support.ts` when a law makes trouble.
import { EntryId, RemoteLedger, Revision } from "@kalfa/ledger";
import { Arbitrary, Context, Effect, Layer, Option, Schema, Stream } from "effect";

import { Journal, Process, Program, Supervisor } from "./index.ts";
import { ProcessLedger } from "./ledger.ts";
import {
  between,
  goodNames,
  Lab,
  nameOf,
  Poke,
  pick,
  TICKET_NAMES,
} from "./Process.test-support.ts";

type Name = typeof Process.Name.Type;

type Pid = typeof Process.Pid.Type;

type Place = typeof Process.Place.Type;

type Where = typeof Process.Where.Type;

type StartAnswer = typeof Process.StartAnswer.Type;

type Service = RemoteLedger["Service"];

/** The process service of one place over `ledger`. */
export const placeOn = (ledger: Service, place: string): Layer.Layer<Process> =>
  ProcessLedger.layer({ place: Process.Place.make(place) }).pipe(
    Layer.provide(Layer.succeed(RemoteLedger, ledger)),
  );

/** The process service a layer gives, built in the caller's scope, so its children live as long as that scope. */
export const serviceOf = (layer: Layer.Layer<Process>) =>
  Effect.map(Layer.build(layer), (built) => Context.get(built, Process));

/** Every entry of a stream, oldest first. */
export const entriesOf = (ledger: Service, stream: string) =>
  Stream.runCollect(ledger.read(stream, Revision.make(0))).pipe(Effect.orDie);

/** Every stream under a prefix, sorted. */
export const streamsOf = (ledger: Service, prefix: string) =>
  Effect.map(Stream.runCollect(ledger.streams(prefix)).pipe(Effect.orDie), (names) =>
    names.toSorted(),
  );

// ---- (n): name pools

/**
 * (n) Three names a run uses: a drawn good name, a name that is a path inside it, and one of the ticket's names, so the listing's prefix strip
 * meets nested names. A drawn name that is a ticket name gives a pool of two.
 */
export const pools: Arbitrary.Arbitrary<ReadonlyArray<string>> = Arbitrary.all({
  good: goodNames,
  ticket: pick(TICKET_NAMES),
}).pipe(Arbitrary.map(({ good, ticket }) => [...new Set([good, `${good}/scout`, ticket])]));

// ---- (c): call runs over two places

const PLACES = ["a", "b"] as const;

type PlaceName = (typeof PLACES)[number];

const CALLERS = ["app", "p:1", "p:2"] as const;

const IDS = ["id-0", "id-1", "id-2", "id-3"] as const;

/** One drawn call: its kind, the index of its name in the pool, its caller, its id, its program and the place it runs in. */
interface Call {
  readonly kind: "start" | "terminate" | "whereis";
  readonly name: number;
  readonly caller: (typeof CALLERS)[number];
  readonly id: (typeof IDS)[number];
  readonly program: "alpha" | "beta";
  readonly place: PlaceName;
}

const call: Arbitrary.Arbitrary<Call> = Arbitrary.all({
  kind: pick(["start", "start", "terminate", "whereis"] as const),
  name: between(0, 2),
  caller: pick(CALLERS),
  id: pick(IDS),
  program: pick(["alpha", "beta"] as const),
  place: pick(PLACES),
});

/** (c) 1 to 20 calls, each in place `a` or `b`. */
export const callRuns = Arbitrary.array(call, { minLength: 1, maxLength: 20 });

/** A program with no init, of a drawn name: what a call run starts. */
const plainOf = <const N extends string>(name: N) =>
  Program.make(name).pipe(Program.inputs(Poke, () => Effect.void));

const PROGRAMS = { alpha: plainOf("alpha"), beta: plainOf("beta") };

const callerOf = (name: (typeof CALLERS)[number]) =>
  name === "app"
    ? {}
    : { caller: { name, pid: Process.Pid.make(`pid-of-${name.replace(":", "-")}`) } };

/** What a call answered. */
type Seen =
  | { readonly kind: "start"; readonly answer: StartAnswer }
  | { readonly kind: "terminate"; readonly ok: boolean }
  | { readonly kind: "whereis"; readonly where: Option.Option<Where> };

/** One line of a name's facts stream, as the model keeps it. */
type Line =
  | {
      readonly _tag: "started";
      readonly id: typeof Process.Id.Type;
      readonly pid: Pid;
      readonly place: Place;
      readonly program: string;
    }
  | { readonly _tag: "exited"; readonly pid: Pid };

/**
 * The plain model of two places on one ledger: each place's own table and kept answers, as 2136's model has one, and one facts stream per name,
 * which both places read.
 */
class Model {
  readonly tables = new Map<
    string,
    Map<string, { program: string; parent: string; pid: Pid | undefined }>
  >();
  readonly answers = new Map<string, Seen>();
  readonly streams = new Map<string, Array<Line>>();
  readonly history = new Map<string, Seen>();

  private table(place: PlaceName) {
    const found = this.tables.get(place) ?? new Map();

    this.tables.set(place, found);

    return found;
  }

  private write(name: string, line: Line) {
    this.streams.set(name, [...(this.streams.get(name) ?? []), line]);
  }

  /** The fold of a name's stream: the newest `started`, unless its pid exited. */
  whereis(name: string): Option.Option<Where> {
    const lines = this.streams.get(name) ?? [];
    const newest = lines.findLast((line) => line._tag === "started");

    return newest === undefined ||
      newest._tag !== "started" ||
      lines.some((line) => line._tag === "exited" && line.pid === newest.pid)
      ? Option.none()
      : Option.some({
          id: newest.id,
          pid: newest.pid,
          place: newest.place,
          program: newest.program,
        });
  }

  /** What the model says a call answers, with the real run's pid for a start it launches. */
  expect(call: Call, name: string, real: Seen): Seen {
    if (call.kind === "whereis") {
      return { kind: "whereis", where: this.whereis(name) };
    }

    const key = JSON.stringify([call.place, call.kind, call.caller, call.id]);
    const first = this.answers.get(key);

    if (first !== undefined) {
      return first;
    }

    const table = this.table(call.place);
    const held = table.get(name);
    let said: Seen;

    if (call.kind === "start") {
      const operation = JSON.stringify([name, call.caller, call.id]);
      const previous = this.history.get(operation);
      const live = Option.getOrUndefined(this.whereis(name));
      if (previous !== undefined) {
        said = previous;
      } else if (live !== undefined) {
        said = { kind: "start", answer: { _tag: "already_started", pid: live.pid, id: live.id! } };
      } else {
        if (real.kind !== "start" || real.answer._tag !== "started" || real.answer.id === undefined)
          throw new Error("expected a new process");
        const { pid, id } = real.answer;
        table.set(name, { program: call.program, parent: call.caller, pid });
        this.write(name, {
          _tag: "started",
          id,
          pid,
          place: Process.Place.make(call.place),
          program: call.program,
        });
        said = { kind: "start", answer: { _tag: "started", id, pid } };
      }
      this.history.set(operation, said);
    } else if (held === undefined || held.parent !== call.caller) {
      said = { kind: "terminate", ok: false };
    } else {
      if (held.pid !== undefined) {
        this.write(name, { _tag: "exited", pid: held.pid });
      }

      table.set(name, { ...held, pid: undefined });
      said = { kind: "terminate", ok: true };
    }

    this.answers.set(key, said);

    return said;
  }

  /** The live processes, as `readRegistry` lists them. */
  registry(): ReadonlyArray<ProcessLedger.Registered> {
    return [...this.streams.keys()]
      .toSorted()
      .flatMap((name) =>
        Option.toArray(this.whereis(name)).map((where) => ({ process: nameOf(name), ...where })),
      );
  }
}

/** Runs one call in its place's service. */
const runCall = (process: Process["Service"], call: Call, name: Name) => {
  const options = { id: call.id, ...callerOf(call.caller) };

  switch (call.kind) {
    case "start":
      return Effect.map(
        process.startChild({ name, program: PROGRAMS[call.program] }, options),
        (answer): Seen => ({
          kind: "start",
          answer,
        }),
      );
    case "terminate":
      return process.terminateChild(name, options).pipe(
        Effect.as(true),
        Effect.catchTag("NotChild", () => Effect.succeed(false)),
        Effect.map((ok): Seen => ({ kind: "terminate", ok })),
      );
    case "whereis":
      return Effect.map(process.whereis(name), (where): Seen => ({ kind: "whereis", where }));
  }
};

/** One call of a run: the call, what it answered, what the model says, and each place's `whereis` of each name after it, with the model's. */
interface Step {
  readonly call: Call;
  readonly real: Seen;
  readonly want: Seen;
  readonly after: ReadonlyArray<{
    readonly name: string;
    readonly a: Option.Option<Where>;
    readonly b: Option.Option<Where>;
    readonly model: Option.Option<Where>;
  }>;
}

/** Runs the drawn calls over two places on `ledger`, each against the model; then reads the registry through `b`. */
export const twoPlaces = (
  ledger: Service,
  calls: ReadonlyArray<Call>,
  pool: ReadonlyArray<string>,
) =>
  Effect.gen(function* () {
    const a = yield* serviceOf(placeOn(ledger, "a"));
    const b = yield* serviceOf(placeOn(ledger, "b"));
    const model = new Model();
    const steps: Array<Step> = [];

    for (const call of calls) {
      const name = pool[call.name % pool.length] ?? "n";
      const real = yield* runCall(call.place === "a" ? a : b, call, nameOf(name));
      const want = model.expect(call, name, real);
      const after = [];

      for (const each of pool) {
        after.push({
          name: each,
          a: yield* a.whereis(nameOf(each)),
          b: yield* b.whereis(nameOf(each)),
          model: model.whereis(each),
        });
      }

      steps.push({ call, real, want, after });
    }

    const registry = yield* ProcessLedger.readRegistry.pipe(
      Effect.provideService(RemoteLedger, ledger),
    );

    return { steps, model, registry };
  }).pipe(Effect.provide(Journal.layerMemory), Effect.scoped);

// ---- (s): foreign entries

export const FOREIGN = [
  "badSuffix",
  "emptySuffix",
  "missingJournal",
  "otherProcess",
  "takenOver",
  "noproc",
] as const;

type Foreign = (typeof FOREIGN)[number];

/** The started body every foreign entry builds on, for the process `name`. */
const startedBody = (name: string) => ({
  _tag: "started",
  pid: "p-1",
  process: name,
  program: "alpha",
  place: "a",
});

/** Where each foreign entry goes, its type and its body. */
const foreignOf = (kind: Foreign, name: string) => {
  switch (kind) {
    case "badSuffix":
      // A body that decodes, so only the stream's name can fail it.
      return {
        stream: "processes/A",
        type: "exited",
        body: { _tag: "exited", pid: "p-1", reason: { _tag: "normal" } },
      };
    case "emptySuffix":
      return { stream: "processes/", type: "started", body: { ...startedBody(""), journal: "#k" } };
    case "missingJournal":
      return { stream: `processes/${name}`, type: "started", body: startedBody(name) };
    case "otherProcess":
      return {
        stream: `processes/${name}`,
        type: "started",
        body: { ...startedBody(`${name}/other`), journal: "k" },
      };
    case "takenOver":
    case "noproc":
      return {
        stream: `processes/${name}`,
        type: "exited",
        body: {
          _tag: "exited",
          pid: "p-1",
          reason: { _tag: kind === "takenOver" ? "taken_over" : "noproc" },
        },
      };
  }
};

/** Writes one foreign entry straight to the ledger, and gives the stream it is on. */
export const writeForeign = (ledger: Service, kind: Foreign, name: string) => {
  const { stream, type, body } = foreignOf(kind, name);

  return ledger
    .append(stream, EntryId.make(`${type}:p-1`), { type, body })
    .pipe(Effect.orDie, Effect.as(stream));
};

// ---- the Supervisor's records: a program whose messages die a drawn number of times

/** One message: its label, and how many of its first runs die. */
export const Bump = Schema.TaggedStruct("bump", { label: Schema.String, deaths: Schema.Int });

/** A program with no init: a message dies on its first `deaths` runs, then notes its label. */
export const bumpy = Program.make("bumpy").pipe(
  Program.inputs(Bump, function* (message) {
    const lab = yield* Lab;
    const runs = yield* lab.tick(message.label);

    if (runs <= message.deaths) {
      return yield* Effect.die(new Bumped());
    }

    yield* lab.note("done", message.label);
  }),
);

class Bumped extends Error {
  override readonly name = "Bumped";
}

/** (x) for the records: 1 to 4 messages, each dying 0 to 3 times, and a policy of 0 to 2 restarts. */
export const bumps = Arbitrary.all({
  deaths: Arbitrary.array(between(0, 3), { minLength: 1, maxLength: 4 }),
  restarts: between(0, 2),
});

/**
 * The records a run keeps, by tag and count: each message's first death comes after a body the life confirmed, so the count starts again from
 * zero; a death within the policy is a restart, and the one past it is a stop, after which nothing runs.
 */
export const recordsFor = (deaths: ReadonlyArray<number>, restarts: number) => {
  const records: Array<{ readonly _tag: "restart" | "stop"; readonly restarts: number }> = [];

  for (const times of deaths) {
    for (let death = 1; death <= times; death += 1) {
      if (death > restarts) {
        records.push({ _tag: "stop", restarts });

        return { records, done: records.length };
      }

      records.push({ _tag: "restart", restarts: death });
    }
  }

  return { records, done: records.length };
};

/** A Supervisor that hands each record to both `first` and `second`, in that order. */
export const tee = (
  first: Supervisor["Service"],
  second: Supervisor["Service"],
): Supervisor["Service"] =>
  Supervisor.of({ record: (entry) => Effect.andThen(first.record(entry), second.record(entry)) });
