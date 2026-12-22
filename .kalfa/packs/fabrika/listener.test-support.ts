// What the listener's laws share: the generators the plan names ((s) subjects, (i) intervals, (a) answers), times as `Utc`, recording
// ports, which note every timer, read and event `step` asks for and hand out refs of their own, and the real program on one memory journal.
import { createHash } from "node:crypto";

import { Journal, Process, Program, Tool } from "@kalfa/program";
import { Arbitrary, DateTime, Duration, Effect, Layer, Result, Schema, Stream } from "effect";

import * as listener from "./listener.fab.ts";
import type {
  Delivered,
  Ends,
  Event,
  Heard,
  Limits,
  Listening,
  Msg,
  Ports,
  ReadId,
  Reason,
  Subject,
  WatchId,
  WatchRequest,
} from "./listener.fab.ts";

/** The shared seed: a fixed seed makes a red run repeat. */
export const SEED = 3827;

/** A whole number from `minimum` to `maximum`. */
export const between = (minimum: number, maximum: number): Arbitrary.Arbitrary<number> =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum })));

/** One of the choices. */
export const pick = <const A>(choices: ReadonlyArray<A>): Arbitrary.Arbitrary<A> =>
  between(0, choices.length - 1).pipe(Arbitrary.map((index) => choices[index]!));

/** The point `millis` after the epoch. */
export const at = (millis: number): DateTime.Utc => DateTime.makeUnsafe(millis);

export const SECOND = 1000;
export const MINUTE = 60 * SECOND;

// ---- (s) subjects

/** The listener's own repository, and one it does not watch: both pass the schema. */
export const REPO = "kamp-us/tea-fabrika";
export const OTHER = "kamp-us/elsewhere";

/** A subject of each of the three kinds, in the given repository. */
export const subjectIn = (repository: string): Arbitrary.Arbitrary<Subject> =>
  Arbitrary.all({
    kind: pick(["changeRequest", "reviews", "checks"] as const),
    number: between(1, 9),
    commit: pick(["a1", "b2", "c3"]),
  }).pipe(
    Arbitrary.map(({ kind, number, commit }): Subject =>
      kind === "checks" ? { _tag: kind, repository, commit } : { _tag: kind, repository, number },
    ),
  );

// ---- (i) intervals

/** The listener's limits: the minimum and the catch-up rhythm in whole seconds, the minimum at most the catch-up. */
export const limits: Arbitrary.Arbitrary<Limits> = Arbitrary.all({
  minimum: between(1, 120),
  more: between(0, 600),
}).pipe(
  Arbitrary.map(({ minimum, more }) => ({
    repo: REPO,
    minimum: Duration.seconds(minimum),
    catchUp: Duration.seconds(minimum + more),
  })),
);

/** An interval class a watch may ask, against the listener's limits. */
export const Interval = ["absent", "below", "equal", "above", "beyondCatchUp"] as const;
export type Interval = (typeof Interval)[number];

/** The interval of a class: one millisecond below the minimum is the closest a refusal gets to the line. */
export const everyOf = (interval: Interval, { minimum, catchUp }: Limits, extra: number) => {
  const least = Duration.toMillis(minimum);
  switch (interval) {
    case "absent":
      return undefined;
    case "below":
      return Duration.millis(Math.max(0, least - 1 - (extra % least)));
    case "equal":
      return minimum;
    case "above":
      return Duration.millis(least + 1 + extra);
    case "beyondCatchUp":
      return Duration.millis(Duration.toMillis(catchUp) + 1 + extra);
  }
};

/** An interval a watch may ask: none, whole milliseconds, or a fraction of a millisecond, which is saved as nanoseconds. */
export const everies: Arbitrary.Arbitrary<Duration.Duration | undefined> = Arbitrary.all({
  kind: pick(["absent", "millis", "nanos"] as const),
  millis: between(120_000, 600_000),
  part: between(1, 999_999),
}).pipe(
  Arbitrary.map(({ kind, millis, part }) =>
    kind === "absent"
      ? undefined
      : kind === "millis"
        ? Duration.millis(millis)
        : Duration.nanos(BigInt(millis) * 1_000_000n + BigInt(part)),
  ),
);

/** A watch request, with `every` only when one is asked. */
export const requestOf = (subject: Subject, every?: Duration.Duration): WatchRequest =>
  every === undefined ? { subject } : { subject, every };

// ---- (a) answers

/** The same JSON value with every object's keys in reverse order: a fresh equal value whose text differs. */
export const reordered = (value: Schema.Json): Schema.Json => {
  if (Array.isArray(value)) return value.map(reordered);
  if (value !== null && typeof value === "object")
    return Object.fromEntries(
      Object.entries(value)
        .toReversed()
        .map(([key, one]) => [key, reordered(one)]),
    );
  return value;
};

/** A JSON value with keys in a fixed order, so two equal values print alike. */
export const canonical = (value: Schema.Json): string =>
  JSON.stringify(value, (_key, one: unknown) =>
    one !== null && typeof one === "object" && !Array.isArray(one)
      ? Object.fromEntries(Object.entries(one).toSorted(([a], [b]) => (a < b ? -1 : 1)))
      : one,
  );

/** The hash a host sends beside an answer: the same for equal answers, whatever their key order. The laws' own, not the app's. */
export const hashOf = (value: Schema.Json): string =>
  createHash("sha256").update(canonical(value)).digest("hex");

/** How many UTF-8 bytes a value's JSON is. */
export const bytesOf = (value: unknown): number => Buffer.byteLength(JSON.stringify(value));

/** A drawn answer: any JSON, or an object of a few keys, so reordering it changes its text. */
export const answers: Arbitrary.Arbitrary<Schema.Json> = Arbitrary.all({
  any: Arbitrary.schema(Schema.Json),
  a: between(0, 3),
  b: Arbitrary.schema(Schema.String),
  object: Arbitrary.schema(Schema.Boolean),
}).pipe(Arbitrary.map(({ any, a, b, object }) => (object ? { a, b, list: [a, { b, a }] } : any)));

// ---- recording ports

type Ref = typeof Process.Ref.Type;

/** What the ports were asked, in order. */
export type Call =
  | { readonly _tag: "arm"; readonly at: number; readonly ref: Ref }
  | { readonly _tag: "disarm"; readonly ref: Ref }
  | { readonly _tag: "read"; readonly read: ReadId; readonly request: WatchRequest }
  | { readonly _tag: "emit"; readonly event: Event }
  /** One ask to have the host send its failed deliveries again. */
  | { readonly _tag: "redeliver" };

/** One request to the host, as it was asked: the step and the watches in it, one or several. */
export interface Request {
  readonly step: DeliveryId;
  readonly joint: boolean;
  readonly asker?: number;
  readonly watches: ReadonlyArray<{ readonly watch: WatchId; readonly hash?: string }>;
}
type DeliveryId = typeof Program.DeliveryId.Type;

/**
 * Ports that note each call and hand out refs `r1`, `r2`, ..., or the ones `refOf` names. A joint read is noted as one read for each of its
 * watches, and `requests` says which reads were asked together.
 */
export const recording = (refOf = (n: number) => `r${n}`) => {
  const calls: Array<Call> = [];
  const requests: Array<Request> = [];
  let next = 0;
  const ports: Ports<never> = {
    arm: (due) =>
      Effect.sync(() => {
        next += 1;
        const ref = Process.Ref.make(refOf(next));
        calls.push({ _tag: "arm", at: DateTime.toEpochMillis(due), ref });
        return ref;
      }),
    disarm: (ref) =>
      Effect.sync(() => {
        calls.push({ _tag: "disarm", ref });
      }),
    read: (read, request) =>
      Effect.sync(() => {
        calls.push({ _tag: "read", read, request });
        requests.push({ step: read.step, joint: false, watches: [{ watch: read.watch }] });
      }),
    readAll: ({ step, asker, watches }) =>
      Effect.sync(() => {
        for (const { watch, request } of watches)
          calls.push({ _tag: "read", read: { step, watch }, request });
        requests.push({
          step,
          joint: true,
          ...(asker === undefined ? {} : { asker }),
          watches: watches.map(({ watch, hash }) => ({
            watch,
            ...(hash === undefined ? {} : { hash }),
          })),
        });
      }),
    emit: (event) =>
      Effect.sync(() => {
        calls.push({ _tag: "emit", event });
      }),
    redeliver: Effect.sync(() => {
      calls.push({ _tag: "redeliver" });
    }),
  };
  /** The calls since the last `take`, and forgets them. */
  const take = () => calls.splice(0);
  /** The requests since the last `asked`, and forgets them. */
  const asked = () => requests.splice(0);
  return { ports, calls, take, asked };
};

/** The calls of one kind. */
export const only = <T extends Call["_tag"]>(calls: ReadonlyArray<Call>, tag: T) =>
  calls.filter((call): call is Extract<Call, { _tag: T }> => call._tag === tag);

// ---- the domain: `step` on recording ports

/** A watch id. */
export const id = (text: string): WatchId => Program.DeliveryId.make(text);

/** A listener started at the epoch on recording ports, and a way to feed it messages. */
export const started = (bounds: Limits, refOf?: (n: number) => string) =>
  Effect.gen(function* () {
    const recorder = recording(refOf);
    let model: Listening = yield* listener.start(recorder.ports.arm, bounds, listener.empty, at(0));
    const send = (...msgs: ReadonlyArray<Heard>) =>
      Effect.gen(function* () {
        for (const msg of msgs) model = yield* listener.step(recorder.ports, bounds, model, msg);
        return model;
      });
    /** Goes on from another copy of the listener, as a process does from what it saved. */
    const reopen = (copy: Listening) => {
      model = copy;
    };
    return { ...recorder, send, model: () => model, reopen };
  });

/** A watch request, asked at `now`, by the asker this number stands for when a law tells askers apart. */
export const watchMsg = (
  watch: WatchId,
  subject: Subject,
  now: number,
  every?: Duration.Duration,
  asker?: number,
): Msg => ({
  _tag: "Watch",
  id: watch,
  request: requestOf(subject, every),
  now: at(now),
  ...(asker === undefined ? {} : { asker }),
});

/** The step a reply to this read arrives in, when a law names none. */
const replyStep = (read: ReadId) => Program.DeliveryId.make(`reply-${read.step}-${read.watch}`);

/** A read's answer, which arrives at `now` in the step `step`. */
export const answer = (
  read: ReadId,
  value: Schema.Json,
  now = 0,
  step = replyStep(read),
): Extract<Heard, { _tag: "Answered" }> => ({
  _tag: "Answered",
  read,
  answer: value,
  hash: hashOf(value),
  step,
  now: at(now),
});

/** A read's failure, which arrives at `now` in the step `step`. */
export const failure = (
  read: ReadId,
  now: number,
  reason: Reason = "unavailable",
  step = replyStep(read),
): Extract<Heard, { _tag: "Failed" }> => ({ _tag: "Failed", read, reason, step, now: at(now) });

/** The reply to a joint read asked in the step `asked`: how each watch's read ended. It arrives at `now` in the step `step`. */
export const ended = (
  asked: string,
  ends: Partial<Omit<Ends, "step">>,
  now: number,
  step: string,
): Heard => ({
  _tag: "Ended",
  ends: {
    step: Program.DeliveryId.make(asked),
    same: [],
    changed: [],
    failed: [],
    rest: [],
    ...ends,
  },
  step: Program.DeliveryId.make(step),
  now: at(now),
});

/**
 * The short reply to a joint read of these watches asked in the step `asked`, for a project that takes no longer one: each of them is to be read
 * alone. It has a number for each watch in place of its id, since the same step may have asked other reads.
 */
export const alone = (
  asked: string,
  watches: ReadonlyArray<WatchId>,
  now: number,
  step: string,
): Heard => ({
  _tag: "Alone",
  reads: {
    step: Program.DeliveryId.make(asked),
    watches: watches.map(listener.numberOf),
  },
  step: Program.DeliveryId.make(step),
  now: at(now),
});

/** A webhook delivery, which arrives at `now`. */
export const deliver = (delivery: string, delivered: Delivered, now = 0): Heard => ({
  _tag: "Delivered",
  id: Program.DeliveryId.make(delivery),
  delivered,
  now: at(now),
});

/** The `catch_up` input, asked at `now` in the step `step`. */
export const catchUp = (step: string, now: number): Msg => ({
  _tag: "CatchUp",
  step: Program.DeliveryId.make(step),
  now: at(now),
});

/** The `catch_up` a new life is sent: the reads in flight may be too old, so every watch is read after them. */
export const newLife = (step: string, now: number): Msg => ({
  _tag: "CatchUp",
  again: true,
  step: Program.DeliveryId.make(step),
  now: at(now),
});

/** A cancel, which arrives at `now` in the step `step`. */
export const cancel = (watch: WatchId, step: string, now: number): Heard => ({
  _tag: "Cancel",
  id: watch,
  step: Program.DeliveryId.make(step),
  now: at(now),
});

/** The read a step asked of a watch. */
export const readOf = (stepId: string, watch: WatchId): ReadId => ({
  step: Program.DeliveryId.make(stepId),
  watch,
});

/** The ids of the live watches. */
export const everyWatchOf = (model: Listening) => Object.keys(model.watches).map(id);

/** What a refused request is told: the reason, the shortest interval and the most watches as values, and the reason in words with its limit. */
export const refusal = (
  watch: WatchId,
  reason: "interval" | "repository" | "full",
  minimum: Duration.Duration,
): Event => {
  const seconds = Duration.toSeconds(minimum);
  const shortest = [
    ...(seconds >= 60 ? [`${Math.floor(seconds / 60)}m`] : []),
    ...(seconds % 60 > 0 ? [`${seconds % 60}s`] : []),
  ].join(" ");
  return {
    _tag: "refused",
    watch,
    reason,
    minimum,
    most: 30,
    why: {
      interval: `The shortest interval this listener allows is ${shortest}.`,
      repository: `This listener watches ${REPO} only.`,
      full: "This repository's listener already has 30 watches, the most it keeps. Cancel one you no longer need, and ask again once its last read has ended.",
    }[reason],
  };
};

/** The events among the calls, in order. */
export const emitted = (calls: ReadonlyArray<Call>) =>
  only(calls, "emit").map((call) => call.event);

// ---- (h) and (j): what a delivery touches, whom it names and what it shows

export type Account = NonNullable<Delivered["account"]>;

/** Whom a delivery names: one of two accounts, or the host's stand-in for one it no longer has. */
export const accounts: Arbitrary.Arbitrary<Account> = pick<Account>([
  { _tag: "Account", account: { id: 7, name: "ada" } },
  { _tag: "Account", account: { id: 8, name: "noor" } },
  { _tag: "Ghost" },
]);

/** A delivery about one subject. */
export const about = (
  subject: Subject,
  shows?: Schema.JsonObject,
  account?: Account,
): Delivered => ({
  touches: { _tag: "subject", subject },
  ...(account === undefined ? {} : { account }),
  ...(shows === undefined ? {} : { shows }),
});

/** A delivery about a whole repository. */
export const wide = (repository: string, account?: Account): Delivered => ({
  touches: { _tag: "repository", repository },
  ...(account === undefined ? {} : { account }),
});

// ---- (m) today's saved states

/** The listener's saved shape before a delivery could wake it, kept as it was: nothing here reads the product's own schema. */
export const Before = (() => {
  const repository = Schema.NonEmptyString;
  const number = Schema.Int.check(Schema.isGreaterThan(0));
  const subject = Schema.TaggedUnion({
    changeRequest: { repository, number },
    reviews: { repository, number },
    checks: { repository, commit: Schema.NonEmptyString },
  });
  const armed = { due: Schema.DateTimeUtc, timer: Process.Ref };
  const watch = Schema.Struct({
    subject,
    pace: Schema.TaggedUnion({
      shared: {},
      early: {
        every: Schema.Duration,
        deadline: Schema.TaggedUnion({ unset: {}, set: armed }),
      },
    }),
    seen: Schema.TaggedUnion({
      waiting: {},
      seen: { answer: Schema.Json, checked: Schema.DateTimeUtc },
    }),
    read: Schema.TaggedUnion({
      idle: {},
      reading: { step: Program.DeliveryId, asked: Schema.DateTimeUtc },
    }),
  });
  return Schema.Struct({
    watches: Schema.Record(Program.DeliveryId, watch),
    ended: Schema.Array(Program.DeliveryId),
    catchUp: Schema.TaggedUnion({ unarmed: {}, armed }),
  });
})();
export type Before = typeof Before.Type;

/** Any state it could save: not started, or started with watches waiting, idle, reading, shared, early with and without a deadline, and
 * canceled ids. */
export const befores: Arbitrary.Arbitrary<Before> = Arbitrary.all({
  started: pick([true, true, true, false]),
  watches: Arbitrary.array(
    Arbitrary.all({
      subject: subjectIn(REPO),
      every: everies,
      seen: pick([true, false]),
      reading: pick([true, false]),
      answer: answers,
      checked: between(0, MINUTE),
      asked: between(MINUTE, 2 * MINUTE),
    }),
    { minLength: 0, maxLength: 4 },
  ),
  ended: between(0, 2),
}).pipe(
  Arbitrary.map(({ started, watches, ended }): Before => {
    if (!started) return { watches: {}, ended: [], catchUp: { _tag: "unarmed" } };
    return {
      watches: Object.fromEntries(
        watches.map(({ subject, every, seen, reading, answer, checked, asked }, n) => [
          `w${n}`,
          {
            subject,
            pace:
              every === undefined
                ? { _tag: "shared" }
                : {
                    _tag: "early",
                    every,
                    deadline: seen
                      ? {
                          _tag: "set",
                          due: DateTime.addDuration(at(checked), every),
                          timer: Process.Ref.make(`t${n}`),
                        }
                      : { _tag: "unset" },
                  },
            seen: seen ? { _tag: "seen", answer, checked: at(checked) } : { _tag: "waiting" },
            read: reading
              ? { _tag: "reading", step: Program.DeliveryId.make(`s${n}`), asked: at(asked) }
              : { _tag: "idle" },
          },
        ]),
      ),
      ended: Array.from({ length: ended }, (_, n) => Program.DeliveryId.make(`gone${n}`)),
      catchUp: { _tag: "armed", due: at(5 * MINUTE), timer: Process.Ref.make("catch-up") },
    };
  }),
);

// ---- the shell: the declared program on a memory journal, which keeps what a step saved and emitted out of a law's sight

/** The real listener, bound as the start file summons it. */
export const program = Result.getOrThrow(
  Program.bind(
    { declaration: listener.declaration, implementation: listener.implementation },
    { name: "/packs/fabrika/listener" },
  ),
);

/** One read the shell asked of the Reader. */
export type Asked = typeof listener.read.input.Type;
/** One message the shell takes. */
export type Input = Stream.Success<Parameters<ReturnType<typeof program>>[0]>;
export type Shown = {
  readonly watches: Record<string, { readonly checked?: unknown; readonly due?: unknown }>;
};

/** The listener's args, for this repository. */
export const argsOf = (minimum: Duration.Duration, catchUp: Duration.Duration) => ({
  repo: REPO,
  "min-watch-interval": minimum,
  "catch-up-every": catchUp,
});

/** What a host may give of where a delivery came from. */
export type Origin = NonNullable<listener.Reader["Service"]["origin"]>;

/** What a host may give to have its failed deliveries sent again. */
export type Redeliver = NonNullable<listener.Reader["Service"]["redeliver"]>;

/** What a host may give to answer a joint read. */
export type ReadAll = NonNullable<listener.Reader["Service"]["readAll"]>;

/** Says yes to every delivery: the laws about whom a delivery comes from give their own. */
export const trusting: Origin = {
  contract: listener.origin,
  call: () => Effect.succeed(true),
};

/**
 * One opened memory journal, a recording Reader, and lives of the program run on both: the next life is the restart. Each life's Reader has
 * the origin `originOf` gives then, or none, and `redeliver` and `readAll` when there is one.
 */
export const lab = (
  args: ReturnType<typeof argsOf>,
  originOf: () => Origin | undefined = () => trusting,
  redeliver?: Redeliver,
  readAll?: ReadAll,
) =>
  Effect.gen(function* () {
    const opened = yield* Journal.use((journal) => journal.open("listener")).pipe(
      Effect.provide(Journal.layerMemory),
    );
    const journal = Layer.succeed(Journal, Journal.of({ open: () => Effect.succeed(opened) }));
    const calls: Array<Asked> = [];
    const readerOf = (origin: Origin | undefined) =>
      listener.Reader.of({
        contract: listener.read,
        call: (input) =>
          Effect.sync(() => {
            calls.push(input);
          }),
        ...(origin === undefined ? {} : { origin }),
        ...(redeliver === undefined ? {} : { redeliver }),
        ...(readAll === undefined ? {} : { readAll }),
      });
    /** One life: its outputs, after its late timers and its messages. */
    const life = (messages: ReadonlyArray<Input>) =>
      Stream.fromIterable(messages).pipe(
        program(args),
        Stream.runCollect,
        Effect.provide(journal),
        Effect.provideService(listener.Reader, readerOf(originOf())),
        Effect.map((outputs): Shown | undefined => outputs.at(-1)),
      );
    return { calls, life };
  });

/** A watch request, delivered under its own id, with who sent it when a law says so. */
export const watchOf = (id: string, data: WatchRequest, identity?: Schema.Json) =>
  Program.deliver({ _tag: "watch", data } as const, {
    id: Program.DeliveryId.make(id),
    ...(identity === undefined ? {} : { metadata: { identity } }),
  });

/** The `catch_up` input, delivered under its own id. */
export const catchUpOf = (id: string, data: { readonly again?: true } = {}) =>
  Program.deliver({ _tag: "catch_up", data } as const, { id: Program.DeliveryId.make(id) });

/** What the receiver sends the listener, delivered under its own id. */
export const deliveredOf = (id: string, data: Delivered) =>
  Program.deliver({ _tag: "delivered", data } as const, { id: Program.DeliveryId.make(id) });

/** The host's answer to one read. */
export const replyOf = (call: Asked, value: Schema.Json) => ({
  _tag: "@read" as const,
  data: Tool.succeed(call.token, { read: call.read, answer: value, hash: hashOf(value) }),
});

/** The distinct reads asked, by token: a read sent again after a restart keeps its token. */
export const tokens = (calls: ReadonlyArray<Asked>) => [
  ...new Set(calls.map((call) => call.token.id)),
];
