// The listener: one process per repository, which keeps its watches. A watch request gets one first answer, then only changes.
// Each watch saves its own subject, last answer, last successful check and read in flight; one shared catch-up reads every watch,
// and a watch that asks for an earlier check gets its own durable deadline.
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

/** What the listener tells: a watch's first answer and each change, a refused request, an ended watch. */
const events = {
  answered: Schema.Struct({ watch: WatchId, answer: Schema.Json, checked: Schema.DateTimeUtc }),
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

/** The read in flight, if any. `asked` is when it was asked, the time a success renews the watch to. */
const Reading = Schema.TaggedUnion({
  idle: {},
  reading: { step: Program.DeliveryId, asked: Schema.DateTimeUtc },
});

const Watch = Schema.Struct({ subject: Subject, pace: Pace, seen: Seen, read: Reading });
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
  | { readonly _tag: "Cancel"; readonly id: WatchId }
  /** The `catch_up` input: reads like the catch-up timer, and arms nothing. */
  | { readonly _tag: "CatchUp"; readonly step: DeliveryId; readonly now: Utc }
  /** One of the listener's own timers fired: the catch-up timer, a watch's deadline, or one no longer saved. */
  | { readonly _tag: "Timeout"; readonly ref: Ref; readonly step: DeliveryId; readonly now: Utc }
  | { readonly _tag: "Answered"; readonly read: ReadId; readonly answer: Json }
  | { readonly _tag: "Failed"; readonly read: ReadId; readonly reason: Reason; readonly now: Utc };

/** What `step` may do outside: the shell gives the real ones, a law gives recording ones. */
export interface Ports<R> {
  readonly arm: (at: Utc) => Program.Effect<Ref, never, R>;
  readonly disarm: (ref: Ref) => Program.Effect<void, never, R>;
  readonly read: (read: ReadId, request: WatchRequest) => Program.Effect<void, never, R>;
  readonly emit: (event: Event) => Program.Effect<void, never, R>;
}

/** The listener's args: its repository, the shortest interval a watch may ask, and the catch-up's rhythm. */
export interface Limits {
  readonly repo: string;
  readonly minimum: Program.Duration.Duration;
  readonly catchUp: Program.Duration.Duration;
}

const sameAnswer = Schema.toEquivalence(Schema.Json);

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

/** An early watch's next deadline, `every` after `from`, with its old timer canceled. A shared watch has none. */
const rearm = <R>(ports: Ports<R>, pace: Pace, from: Utc) =>
  Program.gen(function* () {
    if (pace._tag === "shared") return pace;
    if (pace.deadline._tag === "set") yield* ports.disarm(pace.deadline.timer);
    const due = DateTime.addDuration(from, pace.every);
    return { ...pace, deadline: { _tag: "set", due, timer: yield* ports.arm(due) } } as const;
  });

/** The watch a reply is for, when it echoes the read that watch saved. */
const replied = (model: Listening, read: ReadId) => {
  const found = model.watches[read.watch];
  return found?.read._tag === "reading" && found.read.step === read.step
    ? { watch: found, asked: found.read.asked }
    : undefined;
};

const answered = <R>(
  ports: Ports<R>,
  model: Listening,
  { read, answer }: Extract<Msg, { _tag: "Answered" }>,
) =>
  Program.gen(function* () {
    const found = replied(model, read);
    if (found === undefined) return model;
    const { watch, asked } = found;
    if (watch.seen._tag === "waiting" || !sameAnswer(watch.seen.answer, answer))
      yield* ports.emit({ _tag: "answered", watch: read.watch, answer, checked: asked });
    return withWatch(model, read.watch, {
      ...watch,
      pace: yield* rearm(ports, watch.pace, asked),
      seen: { _tag: "seen", answer, checked: asked },
      read: { _tag: "idle" },
    });
  });

const failed = <R>(
  ports: Ports<R>,
  model: Listening,
  { read, now }: Extract<Msg, { _tag: "Failed" }>,
) =>
  Program.gen(function* () {
    const found = replied(model, read);
    if (found === undefined) return model;
    return withWatch(model, read.watch, {
      ...found.watch,
      pace: yield* rearm(ports, found.watch.pace, now),
      read: { _tag: "idle" },
    });
  });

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

const timeout = <R>(
  ports: Ports<R>,
  limits: Limits,
  model: Listening,
  { ref, step, now }: Extract<Msg, { _tag: "Timeout" }>,
) =>
  Program.gen(function* () {
    if (model.catchUp._tag === "armed" && model.catchUp.timer === ref) {
      const read = yield* readIdle(ports, model, everyWatch(model), step, now);
      const due = DateTime.addDuration(now, limits.catchUp);
      return { ...read, catchUp: { _tag: "armed", due, timer: yield* ports.arm(due) } } as const;
    }
    const owner = everyWatch(model).find((id) => {
      const pace = model.watches[id]?.pace;
      return pace?._tag === "early" && pace.deadline._tag === "set" && pace.deadline.timer === ref;
    });
    return owner === undefined ? model : yield* readIdle(ports, model, [owner], step, now);
  });

const cancel = <R>(ports: Ports<R>, model: Listening, { id }: Extract<Msg, { _tag: "Cancel" }>) =>
  Program.gen(function* () {
    const found = model.watches[id];
    if (found === undefined) return model;
    if (found.pace._tag === "early" && found.pace.deadline._tag === "set")
      yield* ports.disarm(found.pace.deadline.timer);
    yield* ports.emit({ _tag: "canceled", watch: id });
    const { [id]: _ended, ...watches } = model.watches;
    return { ...model, watches, ended: [...model.ended, id] };
  });

/** One message, applied to the saved listener: the new listener, after the outside work the rules ask. */
export const step = <R>(
  ports: Ports<R>,
  limits: Limits,
  model: Listening,
  msg: Msg,
): Program.Effect<Listening, never, R> => {
  switch (msg._tag) {
    case "Watch":
      return watch(ports, limits, model, msg);
    case "Cancel":
      return cancel(ports, model, msg);
    case "CatchUp":
      return readIdle(ports, model, everyWatch(model), msg.step, msg.now);
    case "Timeout":
      return timeout(ports, limits, model, msg);
    case "Answered":
      return answered(ports, model, msg);
    case "Failed":
      return failed(ports, model, msg);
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
export class Reader extends Program.Service<Reader, Program.Provider<typeof read>>()(
  "@kalfa/fabrika/listener/Reader",
) {}

export const declaration = Program.make("listener", {
  args: {
    repo: Repository,
    "min-watch-interval": Schema.Duration,
    "catch-up-every": Schema.Duration,
  },
  inputs: {
    watch: WatchRequest.annotate({ actions: ["watch"] }),
    cancel: Schema.Struct({ watch: WatchId }).annotate({ actions: ["watch"] }),
    catch_up: Schema.Struct({}).annotate({ actions: ["catch_up"] }),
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
    answered: ({ watch, answer, checked }) =>
      Program.emit(declaration, "answered", { watch, answer, checked }),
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
};

const run = (args: Args, msg: Msg) =>
  Program.gen(function* () {
    yield* Saved.set(yield* step(ports, limitsOf(args), yield* Saved, msg));
  });

/** The id of the step running now, and the time. */
const here = Program.gen(function* () {
  return { step: (yield* Program.Step).id, now: yield* DateTime.now };
});

export const implementation = Program.implement(declaration, {
  states: [Saved],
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
    cancel: ({ watch }, { args }) => run(args, { _tag: "Cancel", id: watch }),
    catch_up: (_, { args }) =>
      Program.gen(function* () {
        yield* run(args, { _tag: "CatchUp", ...(yield* here) });
      }),
    "@read": ({ result }, { args }) =>
      Program.gen(function* () {
        if (result._tag === "success") {
          const { read, answer } = result.value;
          return yield* run(args, { _tag: "Answered", read, answer });
        }
        const { read, reason } = result.error;
        yield* run(args, { _tag: "Failed", read, reason, now: yield* DateTime.now });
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
