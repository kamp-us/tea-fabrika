// The listener: one process per repository, which keeps its watches. A watch request gets one first answer, then only changes.
// Each watch saves its own subject, last answer, last successful check and read in flight; one shared catch-up reads every
// watch and asks the host for its failed deliveries again, and a watch that asks for an earlier check gets its own durable
// deadline. A webhook delivery makes the listener read at once, and names whom to credit if the read shows what it told of;
// the read alone is the answer.
//
// The first half is the watch bookkeeping: what each watch saves, and how one message changes it. `step` does its outside work
// only through the ports it is given, so the shell below hands it the real timers, reads and events, and a law hands it
// recording ones. The pack imports only `@kalfa/program`, so both halves live in this one entry.
import { Process, Program, State, Tool } from "@kalfa/program";

const { DateTime, Duration, Schema } = Program;

/** A repository as the start file names it: `owner/name`. */
const Repository = Schema.NonEmptyString.annotate({ identifier: "repository" });
const Numbered = Schema.Int.check(Schema.isGreaterThan(0));
const Commit = Schema.NonEmptyString.annotate({ identifier: "commit" });

/** What a watch reads, saved as data. The names are codehost's read names; the pack keeps its own plain copy. */
export const Subject = Schema.TaggedUnion({
  changeRequest: { repository: Repository, number: Numbered },
  reviews: { repository: Repository, number: Numbered },
  checks: { repository: Repository, commit: Commit },
});
export type Subject = typeof Subject.Type;

/** A request to watch a subject. */
export const WatchRequest = Schema.Struct({
  subject: Subject,
  /** How old the last successful check may get before this watch is read on its own. */
  every: Schema.optionalKey(Schema.Duration),
});
export type WatchRequest = typeof WatchRequest.Type;

/** A watch is named by its request's own delivery id, so an exact retry is one watch. */
export const WatchId = Program.DeliveryId;
export type WatchId = typeof WatchId.Type;

/** One read of one watch: the step that asked it, and the watch. Only the reply that echoes the saved one counts. */
export const ReadId = Schema.Struct({ step: Program.DeliveryId, watch: WatchId });
export type ReadId = typeof ReadId.Type;

/** Why a read gave no answer. */
export const Reason = Schema.Literals([
  "unavailable",
  "refused",
  "unreadable",
  "tooMany",
  "subject",
]);
export type Reason = typeof Reason.Type;

/** Whom a change is credited to: the host's account, or its stand-in for one it no longer has. The pack's own plain copy of codehost's. */
const Account = Schema.TaggedUnion({
  Account: { account: Schema.Struct({ id: Schema.Int, name: Schema.String }) },
  Ghost: {},
});

/** What a webhook delivery describes: where to look, whom to credit, and what the answer holds once it shows the change. Never an answer. */
export const Delivered = Schema.Struct({
  touches: Schema.TaggedUnion({
    subject: { subject: Subject },
    repository: { repository: Repository },
  }),
  account: Schema.optionalKey(Account),
  /** Fields some object inside the answer holds once it shows the change. */
  shows: Schema.optionalKey(Schema.JsonObject),
});
export type Delivered = typeof Delivered.Type;

/** What the listener tells: a watch's first answer and each change, a refused request, an ended watch. */
const events = {
  answered: Schema.Struct({
    watch: WatchId,
    answer: Schema.Json,
    checked: Schema.DateTimeUtc,
    /** Who made the change, when a delivery told of it and the answer shows it. No key when unknown. */
    account: Schema.optionalKey(Account),
  }),
  refused: Schema.Struct({
    watch: WatchId,
    reason: Schema.Literals(["interval", "repository"]),
    minimum: Schema.Duration,
  }),
  canceled: Schema.Struct({ watch: WatchId }),
};
export const Event = Schema.TaggedUnion({
  answered: events.answered.fields,
  refused: events.refused.fields,
  canceled: events.canceled.fields,
});
export type Event = typeof Event.Type;

/** When an early watch is read on its own: not yet, before its first read ends, or at `due` by its own timer. */
const Deadline = Schema.TaggedUnion({
  unset: {},
  set: { due: Schema.DateTimeUtc, timer: Process.Ref },
});

/** How a watch is read: only by the shared catch-up, or also on its own deadline. */
const Pace = Schema.TaggedUnion({
  shared: {},
  early: { every: Schema.Duration, deadline: Deadline },
});
type Pace = typeof Pace.Type;

/** The answer last given and when it was last confirmed. Both arrive with the first successful read. */
const Seen = Schema.TaggedUnion({
  waiting: {},
  seen: { answer: Schema.Json, checked: Schema.DateTimeUtc },
});

/**
 * The read in flight, if any. `asked` is when it was asked, the time a success renews the watch to. `again` says what follows it, since the read
 * may be older than a change nobody told of: with `true` a delivery came, and one more read of this watch follows; with `"every"` the listener
 * began a new life, and once the last read marked so has ended, every watch is read.
 */
const Reading = Schema.TaggedUnion({
  idle: {},
  reading: {
    step: Program.DeliveryId,
    asked: Schema.DateTimeUtc,
    again: Schema.optionalKey(Schema.Literals([true, "every"])),
  },
});

/** The newest delivery about a watch's own subject, kept until an answer shows its change. */
const Credit = Schema.Struct({
  delivery: Program.DeliveryId,
  account: Account,
  shows: Schema.JsonObject,
});

const Watch = Schema.Struct({
  subject: Subject,
  pace: Pace,
  seen: Seen,
  read: Reading,
  credit: Schema.optionalKey(Credit),
});
type Watch = typeof Watch.Type;

/** The request that opened a watch, from what the watch saved: every read carries it whole, whatever started the read. */
const requested = ({ subject, pace }: Watch): WatchRequest =>
  pace._tag === "early" ? { subject, every: pace.every } : { subject };

/** The shared catch-up timer: none before the listener starts, then exactly one. */
const CatchUp = Schema.TaggedUnion({
  unarmed: {},
  armed: { due: Schema.DateTimeUtc, timer: Process.Ref },
});

export const Listening = Schema.Struct({
  watches: Schema.Record(WatchId, Watch),
  /** Canceled ids. A replayed request, a late deadline or a late reply for one of them does nothing. */
  ended: Schema.Array(WatchId),
  catchUp: CatchUp,
});
export type Listening = typeof Listening.Type;

/** The listener before its start. */
export const empty: Listening = { watches: {}, ended: [], catchUp: { _tag: "unarmed" } };

type Utc = Program.DateTime.Utc;
type Json = typeof Schema.Json.Type;
type Ref = typeof Process.Ref.Type;
type DeliveryId = typeof Program.DeliveryId.Type;

/** One thing that happened to the listener, with the time and the step it happened in where the rule needs them. */
export type Msg =
  | {
      readonly _tag: "Watch";
      readonly id: WatchId;
      readonly request: WatchRequest;
      readonly now: Utc;
    }
  /** With the step it came in, since the read it ends may be the last one a new life waits for. */
  | {
      readonly _tag: "Cancel";
      readonly id: WatchId;
      readonly step?: DeliveryId;
      readonly now?: Utc;
    }
  /** The `catch_up` input: does what the catch-up timer does, and arms nothing. With `again`, a read in flight is too old to count. */
  | {
      readonly _tag: "CatchUp";
      readonly again?: true;
      readonly step: DeliveryId;
      readonly now: Utc;
    }
  /** One of the listener's own timers fired: the catch-up timer, a watch's deadline, or one no longer saved. */
  | { readonly _tag: "Timeout"; readonly ref: Ref; readonly step: DeliveryId; readonly now: Utc }
  | { readonly _tag: "Answered"; readonly read: ReadId; readonly answer: Json }
  | { readonly _tag: "Failed"; readonly read: ReadId; readonly reason: Reason; readonly now: Utc };

/** What the real program tells `step`: a read's end with the step it came in, which one more read may need, and a webhook delivery. */
export type Heard =
  | Exclude<Msg, { _tag: "Answered" | "Failed" }>
  | (Extract<Msg, { _tag: "Answered" }> & { readonly step?: DeliveryId; readonly now?: Utc })
  | (Extract<Msg, { _tag: "Failed" }> & { readonly step?: DeliveryId })
  | {
      readonly _tag: "Delivered";
      readonly id: DeliveryId;
      readonly delivered: Delivered;
      readonly now: Utc;
    };

/** What `step` may do outside: the shell gives the real ones, a law gives recording ones. */
export interface Ports<R> {
  readonly arm: (at: Utc) => Program.Effect<Ref, never, R>;
  readonly disarm: (ref: Ref) => Program.Effect<void, never, R>;
  readonly read: (read: ReadId, request: WatchRequest) => Program.Effect<void, never, R>;
  readonly emit: (event: Event) => Program.Effect<void, never, R>;
  /** Asks the host to send again the deliveries that failed. It does not wait for them. */
  readonly redeliver: Program.Effect<void, never, R>;
}

/** The listener's args: its repository, the shortest interval a watch may ask, and the catch-up's rhythm. */
export interface Limits {
  readonly repo: string;
  readonly minimum: Program.Duration.Duration;
  readonly catchUp: Program.Duration.Duration;
}

const sameAnswer = Schema.toEquivalence(Schema.Json);
const sameSubject = Schema.toEquivalence(Subject);

/** Whether some object inside the answer holds every one of these fields. */
const holds = (answer: Json, shows: typeof Schema.JsonObject.Type): boolean => {
  if (answer === null || typeof answer !== "object") return false;
  const fields = new Map<string, Json>(Object.entries(answer));
  return (
    Object.entries(shows).every(
      ([key, value]) => fields.has(key) && sameAnswer(fields.get(key)!, value),
    ) || [...fields.values()].some((one) => holds(one, shows))
  );
};

const withWatch = (model: Listening, id: WatchId, watch: Watch): Listening => ({
  ...model,
  watches: { ...model.watches, [id]: watch },
});

/** Arms the catch-up timer, at the listener's start: `init` runs once per process. */
export const start = <R>(
  arm: Ports<R>["arm"],
  limits: Limits,
  model: Listening,
  now: Utc,
): Program.Effect<Listening, never, R> =>
  Program.gen(function* () {
    const due = DateTime.addDuration(now, limits.catchUp);
    return { ...model, catchUp: { _tag: "armed", due, timer: yield* arm(due) } };
  });

const watch = <R>(
  ports: Ports<R>,
  limits: Limits,
  model: Listening,
  { id, request, now }: Extract<Msg, { _tag: "Watch" }>,
) =>
  Program.gen(function* () {
    const { subject, every } = request;
    if (Object.hasOwn(model.watches, id) || model.ended.includes(id)) return model;
    const minimum = limits.minimum;
    if (subject.repository !== limits.repo) {
      yield* ports.emit({ _tag: "refused", watch: id, reason: "repository", minimum });
      return model;
    }
    if (every !== undefined && Duration.isLessThan(every, minimum)) {
      yield* ports.emit({ _tag: "refused", watch: id, reason: "interval", minimum });
      return model;
    }
    yield* ports.read({ step: id, watch: id }, request);
    return withWatch(model, id, {
      subject,
      pace:
        every === undefined
          ? { _tag: "shared" }
          : { _tag: "early", every, deadline: { _tag: "unset" } },
      seen: { _tag: "waiting" },
      read: { _tag: "reading", step: id, asked: now },
    });
  });

type Early = Extract<Pace, { _tag: "early" }>;

/** An early watch's next deadline, `wait` after `from`, with its old timer canceled. A shared watch has none. */
const rearm = <R>(ports: Ports<R>, pace: Pace, from: Utc, wait = (early: Early) => early.every) =>
  Program.gen(function* () {
    if (pace._tag === "shared") return pace;
    if (pace.deadline._tag === "set") yield* ports.disarm(pace.deadline.timer);
    const due = DateTime.addDuration(from, wait(pace));
    return { ...pace, deadline: { _tag: "set", due, timer: yield* ports.arm(due) } } as const;
  });

/** The watch a reply is for, when it echoes the read that watch saved. */
const replied = (model: Listening, read: ReadId) => {
  const found = model.watches[read.watch];
  return found?.read._tag === "reading" && found.read.step === read.step
    ? { watch: found, asked: found.read.asked, again: found.read.again }
    : undefined;
};

/** Asks one read for each given watch that has none in flight. */
const readIdle = <R>(
  ports: Ports<R>,
  model: Listening,
  ids: ReadonlyArray<WatchId>,
  step: DeliveryId,
  now: Utc,
) =>
  Program.gen(function* () {
    let next = model;
    for (const id of ids) {
      const found = next.watches[id];
      if (found === undefined || found.read._tag === "reading") continue;
      yield* ports.read({ step, watch: id }, requested(found));
      next = withWatch(next, id, { ...found, read: { _tag: "reading", step, asked: now } });
    }
    return next;
  });

const everyWatch = (model: Listening) => Object.keys(model.watches) as Array<WatchId>;

/** The catch-up, whoever asks for it: a read of every watch with none in flight, and one pass over the host's failed deliveries. */
const catchUp = <R>(
  ports: Ports<R>,
  model: Listening,
  { again, step, now }: Omit<Extract<Msg, { _tag: "CatchUp" }>, "_tag">,
) =>
  Program.gen(function* () {
    const busy = everyWatch(model).filter((id) => model.watches[id]!.read._tag === "reading");
    let next = model;
    if (again && busy.length > 0) {
      // The reads a stopped life left end first, and only then is every watch read.
      for (const id of busy) {
        const found = next.watches[id]!;
        if (found.read._tag === "reading")
          next = withWatch(next, id, { ...found, read: { ...found.read, again: "every" } });
      }
    } else next = yield* readIdle(ports, next, everyWatch(next), step, now);
    yield* ports.redeliver;
    return next;
  });

type Again = Extract<Watch["read"], { _tag: "reading" }>["again"];

/** What a read's own `again` asks for, once that read has ended and its watch is idle or gone. */
const followed = <R>(
  ports: Ports<R>,
  model: Listening,
  id: WatchId,
  again: Again,
  { step, now }: { readonly step?: DeliveryId; readonly now?: Utc },
) =>
  Program.gen(function* () {
    if (again === undefined || step === undefined || now === undefined) return model;
    if (again === true) return yield* readIdle(ports, model, [id], step, now);
    const waits = Object.values(model.watches).some(
      ({ read }) => read._tag === "reading" && read.again === "every",
    );
    return waits ? model : yield* readIdle(ports, model, everyWatch(model), step, now);
  });

const answered = <R>(
  ports: Ports<R>,
  model: Listening,
  { read, answer, step, now }: Extract<Heard, { _tag: "Answered" }>,
) =>
  Program.gen(function* () {
    const found = replied(model, read);
    if (found === undefined) return model;
    const { asked, again } = found;
    const { credit, ...watch } = found.watch;
    const shown = credit !== undefined && holds(answer, credit.shows);
    // (the first answer is the state the watch joined at, not a change anybody made)
    const by = shown && watch.seen._tag === "seen" ? { account: credit.account } : {};
    if (watch.seen._tag === "waiting" || !sameAnswer(watch.seen.answer, answer))
      yield* ports.emit({ _tag: "answered", watch: read.watch, answer, checked: asked, ...by });
    const next = withWatch(model, read.watch, {
      ...watch,
      ...(credit === undefined || shown ? {} : { credit }),
      pace: yield* rearm(ports, watch.pace, asked),
      seen: { _tag: "seen", answer, checked: asked },
      read: { _tag: "idle" },
    });
    return yield* followed(ports, next, read.watch, again, {
      ...(step === undefined ? {} : { step }),
      ...(now === undefined ? {} : { now }),
    });
  });

const SECOND = Duration.seconds(1);

/**
 * The deadline of a watch whose read just failed. One still ahead stays as it is. Past it the next try waits as long as the watch is already late,
 * so the tries thin out by what is saved already: at least the shortest interval and a second, and at most the watch's own. A watch that never had
 * an answer waits its whole interval.
 */
const retried = <R>(ports: Ports<R>, limits: Limits, { pace, seen }: Watch, now: Utc) =>
  Program.gen(function* () {
    if (pace._tag === "early" && seen._tag === "seen" && pace.deadline._tag === "set")
      if (DateTime.isGreaterThan(pace.deadline.due, now)) return pace;
    return yield* rearm(ports, pace, now, ({ every }) => {
      if (seen._tag === "waiting") return every;
      const late = DateTime.distance(DateTime.addDuration(seen.checked, every), now);
      return Duration.min(every, Duration.max(late, Duration.max(limits.minimum, SECOND)));
    });
  });

const failed = <R>(
  ports: Ports<R>,
  limits: Limits,
  model: Listening,
  { read, step, now }: Extract<Heard, { _tag: "Failed" }>,
) =>
  Program.gen(function* () {
    const found = replied(model, read);
    if (found === undefined) return model;
    const next = withWatch(model, read.watch, {
      ...found.watch,
      pace: yield* retried(ports, limits, found.watch, now),
      read: { _tag: "idle" },
    });
    return yield* followed(ports, next, read.watch, found.again, {
      ...(step === undefined ? {} : { step }),
      now,
    });
  });

/**
 * The watch with this delivery about its subject kept as its credit. A delivery the last answer already shows is a repeat or an older one, so
 * the one kept stays; one that names nobody, or does not say what it shows, clears it, since the next change may be its own.
 */
const credited = (watch: Watch, delivery: DeliveryId, { account, shows }: Delivered): Watch => {
  if (shows !== undefined && watch.seen._tag === "seen" && holds(watch.seen.answer, shows))
    return watch;
  const { credit: _replaced, ...rest } = watch;
  return account === undefined || shows === undefined
    ? rest
    : { ...rest, credit: { delivery, account, shows } };
};

/** Reads each watch the delivery touches at once, whatever the minimum, or once more after the read it already has in flight. */
const delivery = <R>(
  ports: Ports<R>,
  limits: Limits,
  model: Listening,
  { id, delivered, now }: Extract<Heard, { _tag: "Delivered" }>,
) =>
  Program.gen(function* () {
    const { touches } = delivered;
    const { repository } = touches._tag === "subject" ? touches.subject : touches;
    if (repository !== limits.repo) return model;
    const touched = everyWatch(model).filter(
      (one) =>
        touches._tag === "repository" || sameSubject(model.watches[one]!.subject, touches.subject),
    );
    let next = model;
    for (const one of touched) {
      const found = next.watches[one]!;
      const watch = touches._tag === "subject" ? credited(found, id, delivered) : found;
      next = withWatch(next, one, {
        ...watch,
        // (a new life's wait stays: its pass reads this watch too)
        read:
          watch.read._tag === "reading"
            ? { ...watch.read, again: watch.read.again ?? true }
            : watch.read,
      });
    }
    return yield* readIdle(ports, next, touched, id, now);
  });

const timeout = <R>(
  ports: Ports<R>,
  limits: Limits,
  model: Listening,
  { ref, step, now }: Extract<Msg, { _tag: "Timeout" }>,
) =>
  Program.gen(function* () {
    if (model.catchUp._tag === "armed" && model.catchUp.timer === ref) {
      const read = yield* catchUp(ports, model, { step, now });
      const due = DateTime.addDuration(now, limits.catchUp);
      return { ...read, catchUp: { _tag: "armed", due, timer: yield* ports.arm(due) } } as const;
    }
    const owner = everyWatch(model).find((id) => {
      const pace = model.watches[id]?.pace;
      return pace?._tag === "early" && pace.deadline._tag === "set" && pace.deadline.timer === ref;
    });
    return owner === undefined ? model : yield* readIdle(ports, model, [owner], step, now);
  });

const cancel = <R>(
  ports: Ports<R>,
  model: Listening,
  { id, ...at }: Extract<Msg, { _tag: "Cancel" }>,
) =>
  Program.gen(function* () {
    const found = model.watches[id];
    if (found === undefined) return model;
    if (found.pace._tag === "early" && found.pace.deadline._tag === "set")
      yield* ports.disarm(found.pace.deadline.timer);
    yield* ports.emit({ _tag: "canceled", watch: id });
    const { [id]: _ended, ...watches } = model.watches;
    const next = { ...model, watches, ended: [...model.ended, id] };
    // (its read has no reply to wait for any more, but others may)
    return found.read._tag === "reading" && found.read.again === "every"
      ? yield* followed(ports, next, id, found.read.again, at)
      : next;
  });

/** One message, applied to the saved listener: the new listener, after the outside work the rules ask. */
export const step = <R>(
  ports: Ports<R>,
  limits: Limits,
  model: Listening,
  msg: Heard,
): Program.Effect<Listening, never, R> => {
  switch (msg._tag) {
    case "Watch":
      return watch(ports, limits, model, msg);
    case "Cancel":
      return cancel(ports, model, msg);
    case "CatchUp":
      return catchUp(ports, model, msg);
    case "Timeout":
      return timeout(ports, limits, model, msg);
    case "Delivered":
      return delivery(ports, limits, model, msg);
    case "Answered":
      return answered(ports, model, msg);
    case "Failed":
      return failed(ports, limits, model, msg);
  }
};

/** Whether dependent work may act: the watch has answered, and its last successful check is no older than `age`. */
export const fresh = (
  model: Listening,
  id: WatchId,
  age: Program.Duration.Duration,
  now: Utc,
): boolean => {
  const seen = model.watches[id]?.seen;
  return (
    seen?._tag === "seen" && !Duration.isGreaterThan(DateTime.distance(seen.checked, now), age)
  );
};

/**
 * What the listener shows of each watch: its last successful check, and, while no read of it is in flight, when it is next read at
 * the latest. A watch being read shows no `due`: its next read waits for this one's reply.
 */
const Shown = Schema.Record(
  WatchId,
  Schema.Struct({
    checked: Schema.optionalKey(Schema.DateTimeUtc),
    due: Schema.optionalKey(Schema.DateTimeUtc),
  }),
);

export const show = (model: Listening): typeof Shown.Type =>
  Object.fromEntries(
    everyWatch(model).map((id) => {
      const { pace, seen, read } = model.watches[id]!;
      const dues =
        read._tag === "reading"
          ? []
          : [
              ...(model.catchUp._tag === "armed" ? [model.catchUp.due] : []),
              ...(pace._tag === "early" && pace.deadline._tag === "set" ? [pace.deadline.due] : []),
            ];
      const due = dues.reduce<Utc | undefined>(
        (earliest, one) => (earliest === undefined ? one : DateTime.min(earliest, one)),
        undefined,
      );
      return [
        id,
        {
          ...(seen._tag === "seen" ? { checked: seen.checked } : {}),
          ...(due === undefined ? {} : { due }),
        },
      ];
    }),
  );

// ---- the shell: the declared program, which runs `step` on its saved state with the real ports

const Asked = Schema.Struct({ read: ReadId, request: WatchRequest });
const Answer = Schema.Struct({ read: ReadId, answer: Schema.Json });
const Unanswered = Schema.Struct({ read: ReadId, reason: Reason });

/** One read of one watch, with the request that opened it, handed to the host; its answer comes back later as `@read`. */
export const reading: Tool.Deferred<
  "listener.read",
  typeof Asked,
  typeof Answer,
  typeof Unanswered,
  Reader
> = Tool.deferred("listener.read", {
  parameters: Asked,
  success: Answer,
  error: Unanswered,
  execute: (input, _key, token) =>
    Program.gen(function* () {
      yield* (yield* Reader).call({ ...input, token });
    }),
});

export const read = {
  role: "codehost",
  path: [],
  operation: "read",
  version: "1",
  input: Schema.Struct({ ...Asked.fields, token: reading.token }),
  answer: Schema.Void,
  events: {},
} as const;

/** Whether the running step's own `delivered` was sent by the project's webhook receiver. The message itself cannot prove it. */
export const origin = {
  role: "codehost",
  path: [],
  operation: "fromReceiver",
  version: "1",
  input: Schema.Struct({}),
  answer: Schema.Boolean,
  events: {},
} as const;

/** Asks the host to go over the deliveries it could not hand over and have each sent again. It answers at once, and the pass runs on its own. */
export const redeliver = {
  role: "codehost",
  path: [],
  operation: "redeliver",
  version: "1",
  input: Schema.Struct({}),
  answer: Schema.Void,
  events: {},
} as const;

export class Reader extends Program.Service<
  Reader,
  Program.Provider<typeof read> & {
    /** A host that takes webhook deliveries gives this. Without it, or with one of another contract, no `delivered` counts. */
    readonly origin?: Program.Provider<typeof origin>;
    /** A host that can have failed deliveries sent again gives this. Without it, or with one of another contract, a catch-up only reads. */
    readonly redeliver?: Program.Provider<typeof redeliver>;
  }
>()("@kalfa/fabrika/listener/Reader") {}

const fromReceiver = Tool.make("listener.fromReceiver", {
  parameters: Schema.Struct({}),
  success: Schema.Boolean,
  execute: (input) =>
    Program.gen(function* () {
      const { origin: given } = yield* Reader;
      return given?.contract === origin && (yield* given.call(input));
    }),
});

const askRedelivery = Tool.make("listener.redeliver", {
  parameters: Schema.Struct({}),
  success: Schema.Void,
  execute: (input) =>
    Program.gen(function* () {
      const { redeliver: given } = yield* Reader;
      if (given?.contract === redeliver) yield* given.call(input);
    }),
});

export const declaration = Program.make("listener", {
  args: {
    repo: Repository,
    "min-watch-interval": Schema.Duration,
    "catch-up-every": Schema.Duration,
  },
  inputs: {
    watch: WatchRequest.annotate({ actions: ["watch"] }),
    cancel: Schema.Struct({ watch: WatchId }).annotate({ actions: ["watch"] }),
    /** Reads every watch now. `again`: the listener may have missed changes, so a read already in flight is not enough. */
    catch_up: Schema.Struct({ again: Schema.optionalKey(Schema.Literal(true)) }).annotate({
      actions: ["catch_up"],
    }),
    delivered: Delivered.annotate({ actions: ["deliver"] }),
    "@read": reading.answer.annotate({ actions: [] }),
  },
  events,
  outputs: { watches: Shown },
  startup: { actions: [] },
  needs: [{ service: Reader, contract: read }],
});

const Saved = State.make("listening", { schema: Listening, defaultValue: () => empty });

type Args = {
  readonly repo: string;
  readonly "min-watch-interval": Program.Duration.Duration;
  readonly "catch-up-every": Program.Duration.Duration;
};

const limitsOf = (args: Args) => ({
  repo: args.repo,
  minimum: args["min-watch-interval"],
  catchUp: args["catch-up-every"],
});

const emit = (event: Event) =>
  Event.match(event, {
    answered: ({ _tag, ...told }) => Program.emit(declaration, "answered", told),
    refused: ({ watch, reason, minimum }) =>
      Program.emit(declaration, "refused", { watch, reason, minimum }),
    canceled: ({ watch }) => Program.emit(declaration, "canceled", { watch }),
  });

/** What the real ports need: a step, the reader, and the program's own timeouts and read answers among its inputs. */
type Needed =
  | Program.Step
  | Reader
  | Program.Listed<typeof Process.Timeout.Type>
  | Program.Listed<typeof reading.answer.Type>;

const arm = (at: Program.DateTime.Utc) => Process.startTimer(at);

const ports: Ports<Needed> = {
  arm,
  disarm: Process.cancelTimer,
  read: (read, request) => reading({ read, request }),
  emit,
  redeliver: askRedelivery({}),
};

const run = (args: Args, msg: Heard) =>
  Program.gen(function* () {
    yield* Saved.set(yield* step(ports, limitsOf(args), yield* Saved, msg));
  });

/** The id of the step running now, and the time. */
const here = Program.gen(function* () {
  return { step: (yield* Program.Step).id, now: yield* DateTime.now };
});

export const implementation = Program.implement(declaration, {
  init: ({ args }) =>
    Program.gen(function* () {
      const now = yield* DateTime.now;
      yield* Saved.set(yield* start(arm, limitsOf(args), yield* Saved, now));
    }),
  inputs: {
    watch: (request, { args }) =>
      Program.gen(function* () {
        const { step: id, now } = yield* here;
        yield* run(args, { _tag: "Watch", id, request, now });
      }),
    cancel: ({ watch }, { args }) =>
      Program.gen(function* () {
        yield* run(args, { _tag: "Cancel", id: watch, ...(yield* here) });
      }),
    catch_up: (asked, { args }) =>
      Program.gen(function* () {
        yield* run(args, { _tag: "CatchUp", ...asked, ...(yield* here) });
      }),
    delivered: (delivered, { args }) =>
      Program.gen(function* () {
        // Any member who may use the room can send this input, so one the receiver did not send does nothing at all.
        if (!(yield* fromReceiver({}))) return;
        const { step: id, now } = yield* here;
        yield* run(args, { _tag: "Delivered", id, delivered, now });
      }),
    "@read": ({ result }, { args }) =>
      Program.gen(function* () {
        const at = yield* here;
        if (result._tag === "success") {
          const { read, answer } = result.value;
          return yield* run(args, { _tag: "Answered", read, answer, ...at });
        }
        const { read, reason } = result.error;
        yield* run(args, { _tag: "Failed", read, reason, ...at });
      }),
  },
  timeout: ({ ref }, { args }) =>
    Program.gen(function* () {
      yield* run(args, { _tag: "Timeout", ref, ...(yield* here) });
    }),
  outputs: () =>
    Program.gen(function* () {
      return { watches: show(yield* Saved) };
    }),
});
