// What the tool laws share: two tools (`Count`, whose success is a number and whose typed error is `Busy`, and `Stamp`, whose success is a date),
// the fake outside service they write to, kept outside every journal with the Ledger's resend rule, the program that uses them, a plain fold of
// what the outside first answered, the generators, and the lives of a drawn run. The package names no app's words, so every tool here is made up.
//
// A drawn run is a list of jobs, each a list of tool uses, plus where the job the law is about is cut: after some answers in the first life
// (t), and after some more in a second (w); its first two uses may run side by side, the second answering first (c); and some uses end with
// `Busy`, which the body catches and goes on (u). A job may end with a typed error after its uses (e), and one use may fail with `Busy` and an
// interrupt on its first run (i), which keeps nothing.
import { Arbitrary, Context, Deferred, Effect, Option, Schema, Stream } from "effect";

import { logOf } from "../internal/journal.ts";
import type { Opened } from "../Journal.ts";
import * as Program from "../Program.ts";
import * as Tool from "../Tool.ts";
import { between, Count, cut, live, pick, type Tracing, When } from "./support.test-support.ts";

/** The date at `time` milliseconds. */
const dateAt = (time: number): Date => new Date(time);

/** The typed error a `Count` use ends with when its message says so, with the outside entry's number, so a use run again tells. */
class Busy extends Schema.TaggedError<Busy, { readonly brand: unique symbol }>()("Busy", {
  at: Schema.Finite,
}) {}

/** The typed error a job's body ends with after its uses, when the job says so (e). */
class Halted extends Schema.TaggedError<Halted, { readonly brand: unique symbol }>()("Halted", {
  job: Schema.Int,
}) {}

/** What one use ended with, as the laws compare it: a success's value in its JSON form, or the typed error. */
type Outcome =
  | { readonly _tag: "ok"; readonly value: unknown }
  | { readonly _tag: "busy"; readonly at: number };

/**
 * The outside world the tools write to, kept outside every journal. Its entries follow the Ledger's rule: the same key with the same body
 * again keeps nothing new and gets the same answer as the first time; the same key with another body is a conflict, counted.
 */
interface Far {
  /** How often each key's `execute` ran. */
  readonly ran: Map<string, number>;
  /** One entry per key: the body it was first sent with, and its number. */
  readonly entries: Map<string, { readonly body: string; readonly at: number }>;
  /** The key each use got, by step and use, as `execute` saw it: `<job>/<index>`. */
  readonly keys: Map<string, string>;
  /** How many sends named a held key with another body. */
  conflicts: number;
  /** The next entry's number. */
  next: number;
  /** Opened once the second of two side-by-side uses has answered (c). */
  readonly gate: Deferred.Deferred<void>;
}

export const makeFar: Effect.Effect<Far> = Effect.map(Deferred.make<void>(), (gate) => ({
  ran: new Map(),
  entries: new Map(),
  keys: new Map(),
  conflicts: 0,
  next: 1,
  gate,
}));

/** The outside service the tools require. A law provides it over its `Far`; nothing else does. */
class Outside extends Context.Service<
  Outside,
  {
    /** Writes `body` under `key`, by the Ledger's rule, and answers the entry's number. */
    readonly send: (key: string, body: unknown) => Effect.Effect<number>;
    /** Notes that `execute` ran for `key`, for the use `<job>/<index>`, and gives how often it ran for that key. */
    readonly ran: (key: string, use: string) => Effect.Effect<number>;
    /** Waits until the gate of (c) is open. */
    readonly held: Effect.Effect<void>;
    /** Opens the gate of (c). */
    readonly open: Effect.Effect<void>;
  }
>()("@kalfa/program/laws/Outside") {}

/** The outside service over a `Far`. */
const outsideOf = (far: Far): Outside["Service"] =>
  Outside.of({
    send: (key, body) =>
      Effect.sync(() => {
        const text = JSON.stringify(body);
        const held = far.entries.get(key);

        if (held !== undefined) {
          if (held.body !== text) {
            far.conflicts += 1;
          }

          return held.at;
        }

        const at = far.next;

        far.next += 1;
        far.entries.set(key, { body: text, at });

        return at;
      }),
    ran: (key, use) =>
      Effect.sync(() => {
        const runs = (far.ran.get(key) ?? 0) + 1;

        far.ran.set(key, runs);
        far.keys.set(use, key);

        return runs;
      }),
    held: Deferred.await(far.gate),
    open: Effect.asVoid(Deferred.succeed(far.gate, undefined)),
  });

/** What a `Count` use is told: which use it is, the number it adds, and how it ends. */
const CountParams = Schema.Struct({
  job: Schema.Int,
  index: Schema.Int,
  value: Schema.Int,
  /** Fail with `Busy` after the write. */
  busy: Schema.Boolean,
  /** Die after the write, on the key's first run only (x). */
  dieOnce: Schema.Boolean,
  /** Fail with `Busy` and an interrupt after the write, on the key's first run only (i). */
  interruptOnce: Schema.Boolean,
  /** Wait for the gate before any outside work, so the use beside it answers first and a cut here leaves nothing half done (c). */
  hold: Schema.Boolean,
});

/** The body of `Count`: it notes its run, writes under the key, then ends as its parameters say, with the entry's number. */
const counted = (params: typeof CountParams.Type, key: string) =>
  Effect.gen(function* () {
    const outside = yield* Outside;

    if (params.hold) {
      yield* outside.held;
    }

    const runs = yield* outside.ran(key, `${params.job}/${params.index}`);
    const at = yield* outside.send(key, params);

    if (params.dieOnce && runs === 1) {
      return yield* Effect.die(`defect after the write of ${key}`);
    }

    if (params.interruptOnce && runs === 1) {
      return yield* Effect.fail(new Busy({ at })).pipe(Effect.ensuring(Effect.interrupt));
    }

    if (params.busy) {
      return yield* new Busy({ at });
    }

    return at;
  });

/** A tool whose success is a plain number and whose typed error is `Busy`. */
const CountTool = Tool.make("Count", {
  parameters: CountParams,
  success: Schema.Finite,
  error: Busy,
  execute: counted,
});

/** What a `Stamp` use is told: which use it is, a time to add to, and whether to wait for the gate first (c). */
const StampParams = Schema.Struct({
  job: Schema.Int,
  index: Schema.Int,
  base: Schema.Int,
  hold: Schema.Boolean,
});

/** A tool whose success is a date: its plain encoded form is a `Date`, which is not JSON. */
const StampTool = Tool.make("Stamp", {
  parameters: StampParams,
  success: Schema.Date,
  execute: (params, key) =>
    Effect.gen(function* () {
      const outside = yield* Outside;

      if (params.hold) {
        yield* outside.held;
      }

      yield* outside.ran(key, `${params.job}/${params.index}`);

      return dateAt(params.base + (yield* outside.send(key, params)));
    }),
});

/** `Count` as a second life may declare it, with a success schema a saved number does not fit (s). */
const CountTextTool = Tool.make("Count", {
  parameters: CountParams,
  success: Schema.String,
  error: Busy,
  execute: (params, key) => Effect.map(counted(params, key), String),
});

/** One tool use a job asks for. */
const Use = Schema.Struct({
  tool: Schema.Literals(["count", "stamp"]),
  value: Schema.Int,
  busy: Schema.Boolean,
  dieOnce: Schema.Boolean,
  interruptOnce: Schema.optionalKey(Schema.Boolean),
});

export type Use = typeof Use.Type;

/** One message of the tool laws: its uses, in order, whether its first two run side by side (c), and whether it ends with `Halted` (e). */
export const Job = Schema.TaggedStruct("job", {
  id: Schema.Int,
  uses: Schema.Array(Use),
  side: Schema.Boolean,
  fails: Schema.optionalKey(Schema.Boolean),
});

export type Job = typeof Job.Type;

/** The delivery id a job is handed in with. */
export const jobId = (id: number): Program.DeliveryId => Program.DeliveryId.make(`job-${id}`);

/** What the bodies of the tool programs did, kept outside every journal. */
interface Desk {
  /** How often each job's body ran. */
  readonly runs: Map<number, number>;
  /** What each run of each job's body got from each use, in use order: `<job>/<run>`. */
  readonly got: Map<string, Array<Outcome>>;
  /** Where a run of a job's body waits for a stop from outside: after this many answers, by `<job>/<run>`. */
  readonly cuts: Map<string, number>;
  /** Told by a waiting body; a law replaces it before each life it cuts. */
  entered: Deferred.Deferred<void>;
  /** The defect of the program a second life declares, by job: which use takes another tool (m) or a changed schema (s). */
  readonly swaps: Map<number, { readonly index: number; readonly to: "stamp" | "text" }>;
}

export const makeDesk: Effect.Effect<Desk> = Effect.map(Deferred.make<void>(), (entered) => ({
  runs: new Map(),
  got: new Map(),
  cuts: new Map(),
  entered,
  swaps: new Map(),
}));

/** A fresh hold for the next life a law cuts. */
const rearm = (desk: Desk) =>
  Effect.map(Deferred.make<void>(), (entered) => {
    desk.entered = entered;

    return desk;
  });

/** The base time `Stamp` adds to. */
const BASE = 1_700_000_000_000;

/** Whether a job's use waits for the gate: the first of a side-by-side pair (c). */
const holds = (job: Job, index: number): boolean => job.side && job.uses.length >= 2 && index === 0;

/** The parameters a job's use is given: `Count`'s, or `Stamp`'s. */
const countGiven = (job: Job, index: number, use: Use): typeof CountParams.Type => ({
  job: job.id,
  index,
  value: use.value,
  busy: use.busy,
  dieOnce: use.dieOnce,
  interruptOnce: use.interruptOnce === true,
  hold: holds(job, index),
});

const stampGiven = (job: Job, index: number): typeof StampParams.Type => ({
  job: job.id,
  index,
  base: BASE,
  hold: holds(job, index),
});

/** What a job's use, as the job names it, is given: its tool's name and its parameters in their JSON form. */
export const givenAt = (
  job: Job,
  index: number,
): { readonly tool: string; readonly params: unknown } | undefined => {
  const use = job.uses[index];

  if (use === undefined) {
    return undefined;
  }

  return use.tool === "stamp"
    ? {
        tool: StampTool.name,
        params: Schema.encodeSync(Schema.toCodecJson(StampParams))(stampGiven(job, index)),
      }
    : {
        tool: CountTool.name,
        params: Schema.encodeSync(Schema.toCodecJson(CountParams))(countGiven(job, index, use)),
      };
};

/** One use, as the body runs it: the tool the job names, or the one the second life swaps in, its outcome caught. */
const oneUse = (desk: Desk, job: Job, index: number): Effect.Effect<Outcome, never, Outside> => {
  const use = job.uses[index];

  if (use === undefined) {
    return Effect.die(new Error(`job ${job.id} has no use ${index}`));
  }

  const swap = desk.swaps.get(job.id);
  const swapped = swap?.index === index ? swap.to : undefined;
  const count = countGiven(job, index, use);

  const made: Effect.Effect<unknown, Busy, Outside> =
    swapped === "stamp" || (swapped === undefined && use.tool === "stamp")
      ? Effect.map(StampTool(stampGiven(job, index)), (date) => date.toISOString())
      : swapped === "text"
        ? CountTextTool(count)
        : CountTool(count);

  return made.pipe(
    Effect.map((value): Outcome => ({ _tag: "ok", value })),
    Effect.catchTag("Busy", (error) => Effect.succeed<Outcome>({ _tag: "busy", at: error.at })),
  );
};

/**
 * The body of a job: it counts its run, runs its uses in order (the first two side by side when `side` says, the first holding until the
 * second answered), waits for a stop once as many answers as its cut names came back, then adds every number `Count` gave to the count and
 * sets the date to the last stamp. A cut after one answer of a side-by-side pair falls after the second use answered and before the first
 * did, so the next run gives the second back and runs the first, which may now answer first (c).
 */
const work = (desk: Desk, job: Job) =>
  Effect.gen(function* () {
    const run = (desk.runs.get(job.id) ?? 0) + 1;
    // What each use gave, at its index, as it answered: a use that did not answer has no entry.
    const got: Array<Outcome> = [];
    const cutAt = desk.cuts.get(`${job.id}/${run}`);
    const far = yield* Outside;
    const wait = Deferred.succeed(desk.entered, undefined).pipe(Effect.andThen(Effect.never));
    const count = () => got.filter((outcome) => outcome !== undefined).length;

    desk.runs.set(job.id, run);
    desk.got.set(`${job.id}/${run}`, got);

    // Once as many answers as the cut names came back, wait for the stop.
    const reached = () => (cutAt !== undefined && count() >= cutAt ? wait : Effect.void);
    const record = (index: number) => (outcome: Outcome) =>
      Effect.suspend(() => {
        got[index] = outcome;

        return reached();
      });

    yield* reached();

    // A later run opens the gate at once, so a use it runs again may answer before a use it gets back (c).
    if (run > 1) {
      yield* far.open;
    }

    let from = 0;

    if (job.side && job.uses.length >= 2) {
      yield* Effect.all(
        [
          oneUse(desk, job, 0).pipe(Effect.flatMap(record(0))),
          // The gate opens after this use's answer, unless the cut came first: then the first use has not answered.
          oneUse(desk, job, 1).pipe(Effect.flatMap(record(1)), Effect.andThen(far.open)),
        ],
        { concurrency: 2 },
      );

      from = 2;
    }

    for (let index = from; index < job.uses.length; index += 1) {
      yield* oneUse(desk, job, index).pipe(Effect.flatMap(record(index)));
    }

    const numbers = job.uses.flatMap((use, index) => {
      const outcome = got[index];

      return use.tool === "count" && outcome?._tag === "ok" && typeof outcome.value === "number"
        ? [outcome.value]
        : [];
    });
    const stamps = got.flatMap((outcome) =>
      outcome !== undefined && outcome._tag === "ok" && typeof outcome.value === "string"
        ? [outcome.value]
        : [],
    );
    const last = stamps.at(-1);

    yield* Count.update((value) => numbers.reduce((sum, number) => sum + number, value));

    if (last !== undefined) {
      yield* When.set(dateAt(Date.parse(last)));
    }

    if (job.fails === true) {
      return yield* new Halted({ job: job.id });
    }
  });

/** The program the tool laws run: each job's body runs its uses. It shows nothing. */
const using = (desk: Desk, name = "using") =>
  Program.make(name).pipe(Program.inputs(Job, (job) => work(desk, job)));

/** The tool program's run call over a `Far`: the outside service is provided, so only the journal is left. */
export const runOf =
  (desk: Desk, far: Far, name = "using") =>
  (input: Stream.Stream<Program.Delivery<Job>>) =>
    using(desk, name)()(input).pipe(Stream.provideService(Outside, outsideOf(far)));

const useOf: Arbitrary.Arbitrary<Use> = Arbitrary.all({
  tool: pick(["count", "count", "stamp"] as const),
  value: between(-9, 9),
  busy: pick([false, false, true]),
}).pipe(
  Arbitrary.map((drawn) => ({
    ...drawn,
    busy: drawn.tool === "count" && drawn.busy,
    dieOnce: false,
  })),
);

/** One drawn run of the tool laws. */
interface ToolDraw {
  /** The jobs before the one the law is about, each with up to three uses. */
  readonly before: ReadonlyArray<ReadonlyArray<Use>>;
  /** The uses of the job the law is about: one to four. */
  readonly uses: ReadonlyArray<Use>;
  /** After how many answers the first life is cut (t), at most the number of uses. */
  readonly cut: number;
  /** How many more answers the second life gets before it is cut too (w); none when 0 or past the last use. */
  readonly again: number;
  /** Whether the first two uses run side by side, the second answering first (c). */
  readonly side: boolean;
  /** The jobs of the last life. */
  readonly later: ReadonlyArray<ReadonlyArray<Use>>;
}

export const toolDraws: Arbitrary.Arbitrary<ToolDraw> = Arbitrary.all({
  before: Arbitrary.array(Arbitrary.array(useOf, { maxLength: 3 }), { maxLength: 3 }),
  uses: Arbitrary.array(useOf, { minLength: 1, maxLength: 4 }),
  cut: between(0, 4),
  again: between(0, 3),
  side: pick([false, true]),
  later: Arbitrary.array(Arbitrary.array(useOf, { maxLength: 3 }), { minLength: 1, maxLength: 2 }),
});

/** The jobs of a drawn run, and where its lives are cut: after `j` answers, then after `j2` when there is a second cut. */
export const jobsOf = (draw: ToolDraw) => {
  const first = draw.before.map((uses, index) => Job.make({ id: index, uses, side: false }));
  const k = Job.make({ id: first.length, uses: draw.uses, side: draw.side });
  const next = draw.later.map((uses, index) =>
    Job.make({ id: k.id + 1 + index, uses, side: false }),
  );
  const j = Math.min(draw.cut, draw.uses.length);
  const j2 = draw.again > 0 && j + draw.again <= draw.uses.length ? j + draw.again : undefined;

  return { first, k, next, j, j2 };
};

/** The key `execute` saw for a use, by job and use index. */
export const keyAt = (far: Far, job: number, index: number): string | undefined =>
  far.keys.get(`${job}/${index}`);

/** What a use's first `execute` answered, from the outside world alone: no engine, no journal. */
const firstOutcome = (far: Far, job: Job, index: number): Outcome | undefined => {
  const use = job.uses[index];
  const key = keyAt(far, job.id, index);
  const entry = key === undefined ? undefined : far.entries.get(key);

  if (use === undefined || entry === undefined) {
    return undefined;
  }

  if (use.tool === "stamp") {
    return { _tag: "ok", value: new Date(BASE + entry.at).toISOString() };
  }

  return use.busy ? { _tag: "busy", at: entry.at } : { _tag: "ok", value: entry.at };
};

/** What every run of a job's body should have got: each use's first answer, in use order. */
export const firstOutcomes = (far: Far, job: Job): ReadonlyArray<Outcome | undefined> =>
  job.uses.map((_use, index) => firstOutcome(far, job, index));

/** What each run of a job's body got, in run order, each at its use's index: `undefined` for a use that did not answer in that run. */
export const gotBy = (desk: Desk, job: number): ReadonlyArray<ReadonlyArray<Outcome | undefined>> =>
  Array.from({ length: desk.runs.get(job) ?? 0 }, (_run, index) =>
    Array.from(desk.got.get(`${job}/${index + 1}`) ?? []),
  );

/** The count a plain fold of the jobs gives: every number a `Count` use's first `execute` answered with a success. */
export const countAfter = (far: Far, jobs: ReadonlyArray<Job>): number =>
  jobs
    .flatMap((job) =>
      firstOutcomes(far, job).map((outcome, index) => [job.uses[index], outcome] as const),
    )
    .reduce(
      (sum, [use, outcome]) =>
        use?.tool === "count" && outcome?._tag === "ok" && typeof outcome.value === "number"
          ? sum + outcome.value
          : sum,
      0,
    );

/** The part of a line of the log `answeredLines` reads: a tool use's answer, with its delivery id, use number, tool and parameters. */
const AnsweredLine = Schema.fromJsonString(
  Schema.Struct({
    record: Schema.Struct({
      _tag: Schema.Literal("message"),
      msg: Schema.Struct({
        _tag: Schema.Literal("answered"),
        id: Schema.String,
        use: Schema.Int,
        tool: Schema.String,
        params: Schema.Unknown,
      }),
    }),
  }),
);

/** One tool answer a place's log holds, as the log wrote it. */
interface AnsweredOnLog {
  readonly id: string;
  readonly use: number;
  readonly tool: string;
  readonly params: unknown;
}

/** Every tool answer a place's log holds, in log order, read from the log itself. */
export const answeredLines = (opened: Opened): Effect.Effect<ReadonlyArray<AnsweredOnLog>> =>
  Effect.promise(async () => {
    const log = logOf(opened);
    const read = await log.journal.read(JSON.stringify([log.key, "log"]), 0);
    const lines = read._tag === "read" ? read.entries : [];

    return lines.flatMap((entry) =>
      Option.match(Schema.decodeUnknownOption(AnsweredLine)(entry.record), {
        onNone: () => [],
        onSome: ({ record }) => [record.msg],
      }),
    );
  });

/** The use numbers whose answers a place's log holds for a delivery: what a step run again on that place gets back, read from the log. */
const answeredOn = (opened: Opened, delivery: string): Effect.Effect<ReadonlySet<number>> =>
  Effect.map(
    answeredLines(opened),
    (lines) => new Set(lines.flatMap((line) => (line.id === delivery ? [line.use] : []))),
  );

/** How a drawn tool run is changed for one law: a busy first use (u), a use that dies on its first run (x), drawn delivery ids (y, z). */
interface ToolOptions {
  readonly busyFirst?: boolean;
  /** The index in job k's uses of a `Count` use that dies after its write, on its first run only. */
  readonly dieAt?: number | undefined;
  /** The index in job k's uses of a `Count` use that fails with `Busy` and an interrupt after its write, on its first run only (i). */
  readonly interruptAt?: number | undefined;
  /** The delivery id each job is handed in with; `job-<id>` when left out. */
  readonly ids?: ((job: Job) => Program.DeliveryId) | undefined;
  /** One tracer per life, in order. */
  readonly traced?: ReadonlyArray<Tracing>;
}

/**
 * The lives of a drawn tool run on a place: the first runs the earlier jobs and job k, and is cut after `j` of job k's answers; a second is cut
 * after `j2` when the draw has a second cut; the last runs the later jobs to their end.
 */
export const toolLives = (opened: Opened, draw: ToolDraw, options: ToolOptions = {}) =>
  Effect.gen(function* () {
    const desk = yield* makeDesk;
    const far = yield* makeFar;
    const run = runOf(desk, far);
    const busy: Use = { tool: "count", value: 1, busy: true, dieOnce: false };
    const uses = options.busyFirst === true ? [busy, ...draw.uses] : draw.uses;
    const dying = uses.map((use, index): Use => {
      if (index === options.dieAt) {
        return { ...use, tool: "count", busy: false, dieOnce: true };
      }

      // Busy on every run, so a run after the first ends as the first would have without the interrupt.
      return index === options.interruptAt
        ? { ...use, tool: "count", busy: true, interruptOnce: true }
        : use;
    });
    // A busy first use must answer before the cut, so it does not run beside another, which a cut after one answer would leave waiting.
    const drawn = jobsOf(
      options.busyFirst === true
        ? { ...draw, uses: dying, cut: Math.max(1, draw.cut), side: false }
        : { ...draw, uses: dying },
    );
    const ids = options.ids ?? ((job: Job) => jobId(job.id));
    const hand = (jobs: ReadonlyArray<Job>) =>
      jobs.map((job) => Program.deliver(job, { id: ids(job) }));
    const traced = options.traced ?? [];

    desk.cuts.set(`${drawn.k.id}/1`, drawn.j);

    if (drawn.j2 !== undefined) {
      desk.cuts.set(`${drawn.k.id}/2`, drawn.j2);
    }

    // The use numbers of job k whose answers the log held after each cut life: what the next run gets back.
    const kept: Array<ReadonlySet<number>> = [];

    yield* cut(run, desk, opened, hand([...drawn.first, drawn.k]), traced[0]);
    kept.push(yield* answeredOn(opened, ids(drawn.k)));

    if (drawn.j2 !== undefined) {
      yield* cut(run, yield* rearm(desk), opened, [], traced[1]);
      kept.push(yield* answeredOn(opened, ids(drawn.k)));
    }

    const last = yield* live(run, opened, hand(drawn.next), traced[drawn.j2 === undefined ? 1 : 2]);

    return { opened, desk, far, drawn, last, kept };
  });
