// What the laws of the CI service share (the `CI.<group>.test.ts` files): a Ledger around the memory ledger that puts trouble in CI's way and logs
// what CI did, what a run of CI saw (its spans and log lines), the plays CI is driven by, a host that says what a law tells it, a reader that follows a
// stream, and the plan's classes (j) to (r), (x) to (z) and (af) to (ak). Every value goes through its
// schema, so a made id, commit or name is a real one. Each law applies, to each value it draws, one made for every class the plan names, so every
// class is reached in every run and no run can pass on less.
import {
  BadRow,
  type Entry,
  type Failure,
  type NewEntry,
  type Refusal as LedgerRefusal,
  RemoteLedger,
  Revision,
  type Settings as LedgerSettings,
  StorageFailed,
  Unreachable,
} from "@kalfa/ledger";
import { LedgerMiddleware } from "@kalfa/ledger";
import * as MemoryLedger from "@kalfa/ledger/memory";
import {
  Arbitrary,
  Array as Arr,
  Cause,
  Context,
  Effect,
  Exit,
  Fiber,
  Inspectable,
  Layer,
  Logger,
  Option,
  Predicate,
  Queue,
  Redacted,
  Ref,
  Result,
  Schema,
  Stream,
  Struct,
  Tracer,
} from "effect";

import { type BuildId, buildFor, BuildRequest, JobName, Repository } from "./Build.ts";
import {
  DIGITS,
  HEX,
  ID_CHARS,
  LOWER,
  between,
  buildText,
  commitsFrom,
  pick,
  text,
  toCommit,
  verdicts,
} from "./BuildHost.test-support.ts";
import { BuildHost, type HostBuild } from "./BuildHost.ts";
import { type Fact, Seated, fromEntry, Requested, toEntry } from "./Fact.ts";
import type { RawJob, RawSettings } from "./Settings.test-support.ts";
import { settingsFrom, settingsTexture } from "./Settings.test-support.ts";
import type * as Settings from "./Settings.ts";
import type { HistoryTexture, Row } from "./Slots.test-support.ts";
import { rankedSettings, requestFact, toClass, toRequest } from "./Slots.test-support.ts";
import { Slots } from "./Slots.ts";

const decodeRepository = Schema.decodeUnknownSync(Repository);

/** The in-memory Ledger a test of CI runs over, for a host's own tests too. */
export const memoryLedger = MemoryLedger.layer;

/** A repository from its text. */
export const toRepository = (text: string): Repository => decodeRepository(text);

/** The Ledger stream CI keeps the facts of a repository on: part of the stored shape, so a law may name it. */
export const streamFor = (repository: string): string => `ci/${repository}`;

// ---- a Ledger around the memory ledger, which lets a law put trouble in CI's way and see what CI wrote: the plan's classes (n) to (q)

/** One call CI made on the Ledger, as the wrapper saw it: a read and the head it gave, an append, its expected revision and how it ended, or a wait and the revision it waits past (as `head`). */
interface Logged {
  readonly kind: "read" | "append" | "wait";
  readonly stream: string;
  readonly head: number;
  readonly id?: string;
  readonly type?: string;
  readonly expected?: number;
  readonly outcome: string;
  /** How many calls the memory host had been asked when the call ended: a law reads the order of an append and a start from it. */
  readonly hostCalls: number;
}

/**
 * What goes wrong from now on: rivals before CI's seats, a failing read, an append of one type that fails or is refused, or a foreign entry written
 * once, right after CI's next kept append of one type, so it is the head CI reads next.
 */
export interface Trouble {
  /** `times` rivals before CI's seats, one before each; with `afterwards`, one seat lands after them and `afterwards` more rivals follow, in a second stretch. */
  readonly rivals?: {
    readonly times: number;
    readonly kind: "request" | "seat";
    readonly afterwards?: number;
  };
  readonly foreign?: { readonly after: string; readonly id: string; readonly entry: NewEntry };
  readonly read?: Failure;
  readonly wait?: Failure;
  readonly append?: { readonly type: string; readonly error: Failure | LedgerRefusal };
}

/** The wrapper's own service: the memory ledger under it, what CI did, and the trouble to put in its way. */
export class Watched extends Context.Service<
  Watched,
  {
    readonly inner: RemoteLedger["Service"];
    readonly log: Effect.Effect<ReadonlyArray<Logged>>;
    readonly trouble: (trouble: Trouble) => Effect.Effect<void>;
    /** How many rivals have been written so far. */
    readonly rivals: Effect.Effect<number>;
  }
>()("@kalfa/ci/test/Watched") {}

/** Every entry a stream holds now, read from a Ledger with no trouble. */
export const entriesIn = (
  ledger: RemoteLedger["Service"],
  stream: string,
): Effect.Effect<ReadonlyArray<Entry>> =>
  ledger.read(stream, Revision.make(0)).pipe(Stream.runCollect, Effect.orDie);

/** The fold of a stream's facts by the law itself, from `Slots.empty`: a broken row is a bug of the law's setup, so it dies. */
export const foldEntries = (entries: ReadonlyArray<Entry>, values: Settings.Values): Slots =>
  entries.reduce((slots, entry) => {
    if (!["Requested", "Seated", "Ended", "Canceled"].includes(entry.type)) {
      return slots;
    }

    const fact = Result.getOrThrow(fromEntry(entry));

    return Result.getOrThrowWith(
      slots.apply(fact),
      (error) => new Error(`the stream holds a fact Slots refuses: ${error._tag}`),
    ).slots;
  }, Slots.empty(values));

/** The build a seat's body names, when it names one. */
const seatedBody = Schema.decodeUnknownOption(Schema.Struct({ build: Schema.String }));

/**
 * A Ledger around a new memory ledger: it passes CI's calls through, logs each, and puts the trouble a law sets in their way. Its rivals write real facts
 * to CI's stream on the memory ledger, as another writer would, before CI's append of a seat: another request, or another waiting build's seat into a
 * free slot.
 */
export const watchedLedger = <R>(
  values: Settings.Values,
  stream: string,
  hostCalls: Effect.Effect<Effect.Effect<number>, never, R>,
  settings?: LedgerSettings,
): Layer.Layer<RemoteLedger | Watched, never, R> =>
  Layer.effectContext(
    Effect.gen(function* () {
      const inner = yield* Effect.provide(
        RemoteLedger.useSync((each) => each),
        MemoryLedger.layer(settings),
      );

      const calls = yield* hostCalls;
      const log = yield* Ref.make<ReadonlyArray<Logged>>([]);
      const trouble = yield* Ref.make<Trouble>({});
      const rivals = yield* Ref.make(0);

      const headIn = (name: string) =>
        Effect.map(entriesIn(inner, name), (entries) => entries.length);

      const note = (logged: Omit<Logged, "hostCalls">) =>
        Effect.flatMap(calls, (count) =>
          Ref.update(log, (all) => [...all, { ...logged, hostCalls: count }]),
        );

      // A rival writes one real fact: another waiting build's seat into a free slot when there is one, and else another request.
      const rival = (target: string, kind: "request" | "seat") =>
        Effect.gen(function* () {
          const made = yield* Ref.getAndUpdate(rivals, (count) => count + 1);
          const entries = yield* entriesIn(inner, stream);
          const slots = foldEntries(entries, values);

          const states = entries.flatMap((entry) => {
            const fact = Result.getOrUndefined(fromEntry(entry));

            return fact !== undefined && Predicate.isTagged(fact, "Requested")
              ? [
                  [
                    buildFor(fact.request),
                    Option.getOrUndefined(slots.build(buildFor(fact.request))),
                  ] as const,
                ]
              : [];
          });

          const running = states.filter(
            ([, now]) => now !== undefined && Predicate.isTagged(now, "Running"),
          ).length;

          const other = states.find(
            ([build, now]) =>
              build !== target && now !== undefined && Predicate.isTagged(now, "Waiting"),
          )?.[0];

          const fact: Fact =
            kind === "seat" && other !== undefined && running < values.slots
              ? Seated.make({ build: other })
              : Requested.make({
                  request: toRequest(`rival.${made}`),
                  commit: toCommit("f".repeat(40)),
                  class: Arr.getUnsafe(values.classes, values.classes.length - 1),
                  jobs: values.jobs,
                });

          const { id, entry } = toEntry(fact);

          yield* Effect.orDie(inner.append(stream, id, entry));
        });

      const ledger = RemoteLedger.of({
        wait: (name, after) =>
          Effect.gen(function* () {
            const now = yield* Ref.get(trouble);

            yield* note({
              kind: "wait",
              stream: name,
              head: after,
              outcome: now.wait === undefined ? "wait" : now.wait._tag,
            });

            return now.wait === undefined
              ? yield* inner.wait(name, after)
              : yield* Effect.fail(now.wait);
          }),
        streams: (prefix) => inner.streams(prefix),
        follow: (name, after) => inner.follow(name, after),
        append: (name, id, entry, options) =>
          Effect.gen(function* () {
            const now = yield* Ref.get(trouble);

            if (entry.type === "Seated" && now.rivals !== undefined && now.rivals.times > 0) {
              const left = now.rivals.times - 1;
              yield* Ref.set(trouble, { ...now, rivals: { ...now.rivals, times: left } });
              yield* rival(
                Option.getOrUndefined(seatedBody(entry.body))?.build ?? "",
                now.rivals.kind,
              );
            } else if (
              entry.type === "Seated" &&
              now.rivals?.afterwards !== undefined &&
              now.rivals.afterwards > 0
            ) {
              // The first stretch is over: this seat lands, and the second stretch starts with the next one.
              yield* Ref.set(trouble, {
                ...now,
                rivals: { kind: now.rivals.kind, times: now.rivals.afterwards },
              });
            }

            const head = yield* headIn(name);
            const failing =
              now.append !== undefined && now.append.type === entry.type
                ? now.append.error
                : undefined;

            const exit = yield* Effect.exit(
              failing === undefined ? inner.append(name, id, entry, options) : Effect.fail(failing),
            );

            yield* note({
              kind: "append",
              stream: name,
              head,
              id,
              type: entry.type,
              ...(options?.expectedRevision === undefined
                ? {}
                : { expected: options.expectedRevision }),
              outcome: Exit.isSuccess(exit)
                ? "kept"
                : Option.match(Exit.findErrorOption(exit), {
                    onNone: () => "died",
                    onSome: (error) => error._tag,
                  }),
            });

            const foreign = (yield* Ref.get(trouble)).foreign;

            if (foreign !== undefined && Exit.isSuccess(exit) && foreign.after === entry.type) {
              yield* Ref.update(trouble, Struct.omit(["foreign"]));
              yield* Effect.orDie(inner.append(name, toRequest(foreign.id), foreign.entry));
            }

            return yield* exit;
          }),
        read: (name, after, options) =>
          Stream.unwrap(
            Effect.gen(function* () {
              const now = yield* Ref.get(trouble);
              const head = yield* headIn(name);

              yield* note({
                kind: "read",
                stream: name,
                head,
                outcome: now.read === undefined ? "read" : now.read._tag,
              });

              return now.read === undefined
                ? inner.read(name, after, options)
                : Stream.fail(now.read);
            }),
          ),
      });

      return Context.make(RemoteLedger, ledger).pipe(
        Context.add(Watched, {
          inner,
          log: Ref.get(log),
          trouble: (next) => Ref.set(trouble, next),
          rivals: Ref.get(rivals),
        }),
      );
    }),
  );

/** One failure of the Ledger's of each class, each with a hidden cause of its own. */
export const failures = (): ReadonlyArray<Failure> => [
  new Unreachable({ cause: Redacted.make(new Error("no route")) }),
  new StorageFailed({ cause: Redacted.make(new Error("disk")) }),
  new BadRow({ cause: Redacted.make(new Error("row")) }),
];

// ---- what a run saw: the spans CI made and the lines it logged (this package's copy of the shape `@kalfa/ledger`'s test support has)

/** Every span a tracer made, under a tracer that delegates to the one the test runs under. */
export const watching = Effect.gen(function* () {
  const delegate = yield* Tracer.Tracer;
  const spans: Array<Tracer.Span> = [];

  const tracer = Tracer.make({
    span(options) {
      const span = delegate.span(options);
      spans.push(span);

      return span;
    },
  });

  return { spans, tracer };
});

/** Every line a logger was handed, with its level. */
export const recording = () => {
  const lines: Array<{ readonly level: string; readonly text: string }> = [];

  const logger = Logger.make((options) => {
    lines.push({
      level: options.logLevel,
      text: [
        ...Arr.ensure(options.message).map((part) => Inspectable.toStringUnknown(part)),
        Inspectable.toStringUnknown(options.cause),
      ].join(" "),
    });
  });

  return { lines, layer: Logger.layer([logger]) };
};

/** The attributes of a span in the names CI's spans own: OpenTelemetry's `cicd.*` and `vcs.*`, `kalfa.ci.*` and `error.type`. */
export const ciAttributes = (span: Tracer.Span): Readonly<Record<string, unknown>> =>
  Object.fromEntries(
    [...span.attributes].filter(
      ([key]) =>
        key.startsWith("cicd.") ||
        key.startsWith("vcs.") ||
        key.startsWith("kalfa.ci.") ||
        key === "error.type",
    ),
  );

/** The tag of the error a span ended with, or none when it succeeded. */
export const failedTag = (span: Tracer.Span): string | undefined =>
  Predicate.isTagged(span.status, "Ended") && Exit.isFailure(span.status.exit)
    ? Option.match(Cause.findErrorOption(span.status.exit.cause), {
        onNone: () => "defect",
        onSome: (error) => (Predicate.hasProperty(error, "_tag") ? String(error._tag) : "unknown"),
      })
    : undefined;

// ---- plays: the plan's classes (c) and (d) as calls on CI, walked against a model that seats as soon as a slot is free

/** One call a law makes on CI or on the host: a request, or the host's end of a running build. */
type Play =
  | {
      readonly kind: "request";
      readonly id: string;
      readonly commit: string;
      readonly class: string;
      readonly named: ReadonlyArray<string> | undefined;
    }
  | {
      readonly kind: "end";
      readonly build: string;
      readonly report: Readonly<Record<string, "passed" | "failed">>;
    }
  | { readonly kind: "cancel"; readonly build: string };

/** A play and its model: the calls, the settings, and after each call the rows the model holds. */
export interface Played {
  readonly name: string;
  readonly raw: RawSettings;
  readonly calls: ReadonlyArray<{ readonly play: Play; readonly after: ReadonlyArray<Row> }>;
}

/** Job names with one that counts among them: the setting's first counting job is added when none of them counts, so a request of them is taken. */
export const withCounting = (
  raw: RawSettings,
  names: ReadonlyArray<string>,
): ReadonlyArray<string> =>
  raw.jobs.some((job) => job.counts && names.includes(job.name))
    ? names
    : [...names, raw.jobs.find((job) => job.counts)?.name ?? Arr.getUnsafe(raw.jobs, 0).name];

/** The jobs a request runs: the setting's when it names none, and else the named ones in the setting's order, each once. */
export const resolved = (
  raw: RawSettings,
  named: ReadonlyArray<string> | undefined,
): ReadonlyArray<RawJob> =>
  named === undefined ? raw.jobs : raw.jobs.filter((job) => named.includes(job.name));

/** Whether a build of these jobs passes with this report: every job that counts passed. */
const passes = (jobs: ReadonlyArray<RawJob>, report: Readonly<Record<string, string>>): boolean =>
  jobs.every(
    (job) => !job.counts || (Object.hasOwn(report, job.name) && report[job.name] === "passed"),
  );

const player = (
  raw: RawSettings,
  rolls: ReadonlyArray<number>,
  pool: string,
  start: number,
  name: string,
) => {
  let cursor = start;
  let rows: ReadonlyArray<Row> = [];
  const calls: Array<{ readonly play: Play; readonly after: ReadonlyArray<Row> }> = [];
  const roll = (): number => rolls[cursor++ % rolls.length] ?? 0;

  // The model's rule: seat while a slot is free, the highest class first and the oldest within it.
  const settle = (): void => {
    for (;;) {
      const running = rows.filter((row) => row.state === "running").length;

      const next = rows
        .filter((row) => row.state === "waiting")
        .toSorted((a, b) => a.rank - b.rank || a.age - b.age)[0];

      if (running >= raw.slots || next === undefined) {
        return;
      }

      rows = rows.map((row) => (row === next ? { ...row, state: "running" } : row));
    }
  };

  return {
    rows: () => rows,
    roll,
    request: (classIndex: number, jobs: "drawn" | "none named" | "named" = "drawn"): void => {
      const id = `${pool.slice(roll() % 60, (roll() % 60) + 12 + (roll() % 40))}.${name.length}.${calls.length}`;

      const commit = [roll(), roll(), roll(), roll(), roll()]
        .map((part) => part.toString(16).padStart(8, "0"))
        .join("");

      const rank = classIndex % raw.classes.length;
      const word = roll() % 3;
      const mask = roll();
      const subset = raw.jobs
        .filter((_, index) => ((mask >> index) & 1) === 1)
        .map((job) => job.name);

      // Named jobs: none named, the setting's in another order with a repeat, or a drawn few; never an empty list, and one that counts among them.
      // A named ask with no drawn job counting names the setting's first counting job too.
      const few = withCounting(raw, subset);
      const named =
        jobs === "none named" || (jobs === "drawn" && (word === 0 || subset.length === 0))
          ? undefined
          : word === 1
            ? [...few.toReversed(), Arr.getUnsafe(few, 0)]
            : few;

      const klass = Arr.getUnsafe(raw.classes, rank);
      const play: Play = { kind: "request", id, commit, class: klass, named };

      rows = [
        ...rows,
        {
          build: buildText(id),
          request: id,
          commit,
          class: klass,
          rank,
          age: rows.length,
          jobs: resolved(raw, named),
          state: "waiting",
          report: {},
        },
      ];
      settle();
      calls.push({ play, after: rows });
    },
    end: (index: number): boolean => {
      const live = rows.filter((row) => row.state === "running");
      const row = live[index % Math.max(1, live.length)];

      if (row === undefined) {
        return false;
      }

      const report = Object.fromEntries(
        row.jobs.flatMap((job) => {
          const word = roll();

          return word % 7 === 0 ? [] : [[job.name, Arr.getUnsafe(verdicts, word % 2)] as const];
        }),
      );

      rows = rows.map((each) => (each === row ? { ...each, state: "ended", report } : each));
      settle();
      calls.push({ play: { kind: "end", build: row.build, report }, after: rows });

      return true;
    },
    cancel: (index: number): boolean => {
      const live = rows.filter((row) => row.state === "running");
      const row = live[index % Math.max(1, live.length)];

      if (row === undefined) {
        return false;
      }

      rows = rows.map((each) => (each === row ? { ...each, state: "canceled" } : each));
      settle();
      calls.push({ play: { kind: "cancel", build: row.build }, after: rows });

      return true;
    },
    played: (): Played => ({ name, raw, calls }),
  };
};

/** The plays of one run: a drawn walk of requests and endings, with fewer, as many and more waiting than slots, and (d), an ending that frees the last slot while a higher and a lower class wait, the lower asked first. */
export const plays = (texture: HistoryTexture): ReadonlyArray<Played> => {
  const raw = settingsFrom(texture.settings);
  const ranked = rankedSettings(texture);
  const drawn = player(raw, texture.rolls, texture.pool, 3, "drawn");
  // A request that names no jobs and one that names some, in every drawn play.
  drawn.request(drawn.roll(), "none named");
  drawn.request(drawn.roll(), "named");

  for (let index = 0; index < 6 + texture.count; index += 1) {
    if (drawn.roll() % 3 !== 0 || !drawn.end(drawn.roll())) {
      drawn.request(drawn.roll());
    }
  }

  // A person cancels a running build: one in every drawn play, and one more now and then. With nothing running, one more request runs at once.
  if (!drawn.cancel(drawn.roll())) {
    drawn.request(drawn.roll());
    drawn.cancel(drawn.roll());
  }

  while (drawn.roll() % 5 === 0 ? drawn.cancel(drawn.roll()) : drawn.end(drawn.roll())) {
    // Every build that runs ends or is canceled, so the walk also ends with builds seated after an ending.
  }

  const freed = player(ranked, texture.rolls, texture.pool, 50, "freed");
  const high = freed.roll() % (ranked.classes.length - 1);
  const low = high + 1 + (freed.roll() % (ranked.classes.length - 1 - high));

  for (let index = 0; index < ranked.slots; index += 1) {
    freed.request(low);
  }

  freed.request(low);
  freed.request(high);
  freed.end(freed.roll());

  return [drawn.played(), freed.played()];
};

/** Why a play is not of the class its name says, or none. */
export const playMissed = (played: Played): string | undefined => {
  if (played.name === "drawn") {
    const ends = played.calls.filter((call) => call.play.kind === "end").length;
    const waited = played.calls.some((call) => call.after.some((row) => row.state === "waiting"));
    const unnamed = played.calls.some(
      (call) => call.play.kind === "request" && call.play.named === undefined,
    );
    const named = played.calls.some(
      (call) => call.play.kind === "request" && call.play.named !== undefined,
    );
    const cancels = played.calls.filter((call) => call.play.kind === "cancel").length;

    return ends > 0 && cancels > 0 && unnamed && named
      ? undefined
      : `a drawn play with ${ends} endings, ${cancels} cancels, ${waited ? "" : "no "}wait, ${unnamed ? "" : "no "}request that names no jobs, ${named ? "" : "no "}request that names some`;
  }

  const last = played.calls.at(-1);
  const before = played.calls.at(-2);

  if (last === undefined || before === undefined || last.play.kind === "request") {
    return "no ending last";
  }

  const seated = last.after.find(
    (row) =>
      row.state === "running" &&
      before.after.some((each) => each.build === row.build && each.state === "waiting"),
  );

  const behind = last.after.find((row) => row.state === "waiting");

  return seated !== undefined &&
    behind !== undefined &&
    seated.rank < behind.rank &&
    seated.age > behind.age
    ? undefined
    : "the ending did not seat a higher class asked after a lower one";
};

/** What a model row must answer as. */
export const expectedTag = (row: Row): string => {
  switch (row.state) {
    case "waiting":
      return "Waiting";
    case "running":
      return "Running";
    case "ended":
      return passes(row.jobs, row.report) ? "Passed" : "Failed";
    case "canceled":
      return "Canceled";
  }
};

/** The ask of a request play. */
export const toAsk = (play: Extract<Play, { kind: "request" }>): BuildRequest =>
  new BuildRequest({
    commit: toCommit(play.commit),
    class: toClass(play.class),
    ...(play.named === undefined
      ? {}
      : { jobs: Schema.decodeUnknownSync(Schema.NonEmptyArray(JobName))(play.named) }),
  });

// ---- asks: the plan's classes (j) to (m), repeats and refused asks

/** What a law of repeats or refusals draws once. */
export const repeatTexture = Arbitrary.all({
  settings: settingsTexture,
  pool: text(ID_CHARS, 120, 120),
  commits: text(HEX, 80, 80),
  rolls: Arbitrary.array(between(0, 1_000_000), { minLength: 8, maxLength: 8 }),
});

type RepeatTexture = typeof repeatTexture extends Arbitrary.Arbitrary<infer A> ? A : never;

/** Settings for repeats and refusals: two classes at least and two jobs at least, so a repeat can change only the class or only the jobs. */
export const repeatSettings = (texture: RepeatTexture): RawSettings => {
  const base = settingsFrom({
    ...texture.settings,
    classCount: Math.max(2, texture.settings.classCount),
    jobCount: Math.max(2, texture.settings.jobCount),
  });

  return { ...base, slots: Math.max(2, base.slots) };
};

/** A job name and a class the settings do not list, each valid by its own pattern. */
export const unlisted = (
  raw: RawSettings,
  texture: RepeatTexture,
): { readonly job: string; readonly class: string } => {
  let job = `Zq${texture.pool.replaceAll(/[^A-Za-z0-9]/gu, "").slice(0, 8)}`;

  let klass = `zq${texture.pool
    .toLowerCase()
    .replaceAll(/[^a-z0-9]/gu, "")
    .slice(0, 8)}`;

  while (raw.jobs.some((each) => each.name === job)) {
    job = `${job}0`;
  }

  while (raw.classes.includes(klass)) {
    klass = `${klass}0`;
  }

  return { job, class: klass };
};

// ---- places: the plan's class (x)

/** What a law of two repositories draws: their names, and the request ids. */
export const placeTexture = Arbitrary.all({
  settings: settingsTexture,
  owner: text([...LOWER, ...DIGITS, "-"], 1, 20),
  names: Arbitrary.array(text([...LOWER, ...DIGITS, "-", "_", "."], 1, 30), {
    minLength: 2,
    maxLength: 2,
  }),
  ids: text(ID_CHARS, 60, 60),
  commits: text(HEX, 80, 80),
});

// ---- ledgers: the plan's classes (n) to (r), the trouble a Ledger puts in CI's way

/** What a law of the Ledger around CI draws once: settings, a conflict bound from 2, the builds already waiting, and the rivals. */
export const ledgerTexture = Arbitrary.all({
  settings: settingsTexture,
  conflicts: between(2, 6),
  waiting: between(1, 3),
  rivals: between(0, 1_000),
  kind: pick(["request", "seat"] as const),
  pool: text(ID_CHARS, 120, 120),
  commits: text(HEX, 80, 80),
});

type LedgerTexture = typeof ledgerTexture extends Arbitrary.Arbitrary<infer A> ? A : never;

/** The settings of a Ledger law: 1 to 3 slots, and the drawn conflict bound. */
export const ledgerSettings = (texture: LedgerTexture): RawSettings => {
  const base = settingsFrom(texture.settings);

  return { ...base, slots: Math.min(3, base.slots), conflicts: texture.conflicts };
};

/** A request fact of a build already waiting on CI's stream before CI's call: written by another writer, of the settings' lowest class. */
export const waitingFact = (raw: RawSettings, texture: LedgerTexture, index: number): Fact =>
  requestFact(
    `${texture.pool.slice(index * 10, index * 10 + 20)}.waiting.${index}`,
    Arr.getUnsafe(commitsFrom(texture.commits, 4), 3),
    Arr.getUnsafe(raw.classes, raw.classes.length - 1),
    raw.jobs,
  );

// ---- stamps: the plan's class (aa), a stamp that fills its slot with a value that differs on each call

/** The stamp of class (aa): its slot is `nonce`, as an app's own stamp such as the asker fills a slot of its own. */
export class Nonce extends LedgerMiddleware.Service<Nonce>()("@kalfa/ci/test/Nonce", {
  slot: "nonce",
}) {}

/** The stamp's layer: each append call reads the next count, so no two calls stamp the same value. */
export const nonceLayer: Layer.Layer<Nonce> = Layer.unwrap(
  Effect.map(Ref.make(0), (count) =>
    LedgerMiddleware.layer(
      Nonce,
      Effect.map(
        Ref.getAndUpdate(count, (now) => now + 1),
        (now) => () => Option.some(now),
      ),
    ),
  ),
);

// ---- a host that says what a law tells it: the plan's class (ak), a cancel and an end of one build in either order, and a cancel twice

/** The controls of the host wrapper: say one change on the host's `changes`, as the host would. */
export class Say extends Context.Service<
  Say,
  { readonly say: (change: HostBuild) => Effect.Effect<void> }
>()("@kalfa/ci/test/Say") {}

/** A `BuildHost` around the one it is given, whose `changes` also give each change a law says, in the order said. */
export const sayingHost: Layer.Layer<BuildHost | Say, never, BuildHost> = Layer.effectContext(
  Effect.gen(function* () {
    const inner = yield* BuildHost;
    const said = yield* Queue.unbounded<HostBuild>();

    return Context.make(
      BuildHost,
      BuildHost.of({ ...inner, changes: Stream.merge(inner.changes, Stream.fromQueue(said)) }),
    ).pipe(Context.add(Say, { say: (change) => Effect.asVoid(Queue.offer(said, change)) }));
  }),
);

// ---- a reader that follows a stream: what it gave so far, and how it ended

/** A stream read on its own fiber: each item it gave so far, and its exit once it ended. */
export interface Followed<A, E> {
  readonly items: ReadonlyArray<A>;
  readonly ended: Effect.Effect<Option.Option<Exit.Exit<void, E>>>;
  readonly stop: Effect.Effect<void>;
}

/** Starts reading a stream on a fiber of its own, in the law's scope. */
export const follow = <A, E, R>(stream: Stream.Stream<A, E, R>) =>
  Effect.gen(function* () {
    const items: Array<A> = [];
    const fiber = yield* Effect.forkScoped(
      Stream.runForEach(stream, (item) => Effect.sync(() => items.push(item))),
    );

    yield* Effect.yieldNow;

    const followed: Followed<A, E> = {
      items,
      ended: Effect.sync(() => Option.fromUndefinedOr(fiber.pollUnsafe())),
      stop: Fiber.interrupt(fiber),
    };

    return followed;
  });

/** Yields until a check holds, at most `tries` times; answers whether it held. No real time passes. */
export const settled = (check: () => boolean, tries = 100): Effect.Effect<boolean> =>
  Effect.gen(function* () {
    for (let each = 0; each < tries && !check(); each += 1) {
      yield* Effect.yieldNow;
    }

    return check();
  });

/** The build ids a played history asked for, in order. */
export const askedBuilds = (played: Played): ReadonlyArray<BuildId> =>
  played.calls.flatMap((call) =>
    call.play.kind === "request" ? [buildFor(toRequest(call.play.id))] : [],
  );

// ---- asks that name only jobs that do not count: the plan's class (af)

/** Settings with one job that counts and two or more that do not, and the asks of (af): one and several uncounted jobs, and one with a counting job among them. */
export const uncountedAsks = (texture: RepeatTexture) => {
  const base = repeatSettings(texture);
  const names = Arr.makeBy(
    Math.max(3, base.jobs.length),
    (index) => `j${index}${texture.pool.replaceAll(/[^A-Za-z0-9]/gu, "").slice(0, 4)}`,
  );
  const raw: RawSettings = {
    ...base,
    jobs: names.map((name, index) => ({ name, counts: index === 0 })),
  };
  const rest = names.slice(1);

  return {
    raw,
    refused: [
      { label: "one job that does not count", jobs: rest.slice(0, 1) },
      { label: "several jobs, none that counts", jobs: rest },
      {
        label: "several jobs, none that counts, one named twice",
        jobs: [...rest, ...rest.slice(0, 1)],
      },
    ],
    taken: {
      label: "the uncounted jobs and one that counts",
      jobs: [...rest, Arr.getUnsafe(names, 0)],
    },
  };
};
