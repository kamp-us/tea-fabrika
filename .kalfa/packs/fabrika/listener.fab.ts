// The listener: one process per repository, which keeps its watches. A watch request gets one first answer, then only changes.
// Each watch saves its own subject, last answer, last successful check and read in flight; one shared catch-up reads every
// watch and asks the host for its failed deliveries again, and a watch that asks for an earlier check gets its own durable
// deadline. Watches of one asker that are read in the same step are read by one joint read, which has one reply. A webhook delivery makes the listener read at once, and names whom to credit if the read shows what it told of;
// the read alone is the answer.
//
// The first half is the watch bookkeeping: what each watch saves, and how one message changes it. `step` does its outside work
// only through the ports it is given, so the shell below hands it the real timers, reads and events, and a law hands it
// recording ones. The pack imports only `@kalfa/program`, so both halves live in this one entry.
import { Process, Program, State, Tool } from "@kalfa/program";

const { DateTime, Duration, Schema } = Program;

/**
 * What keeps a full listener's checkpoint within the Ledger's limit for one entry: an entry with a checkpoint holds the whole saved state up to
 * five times. The journal skips a checkpoint that does not fit, and a restart then reads from further back. They are constants, since no setting
 * raises the Ledger's limit.
 *
 * A full listener with every field at its longest takes 146,890 bytes, and LW21 allows 147,000: 110 bytes are left, under 4 for each watch.
 * So a new field on a watch needs room made first, by making something here smaller. Never raise that bound alone: LJ9, in `fabrikalfa/app`,
 * counts it five times in the largest entry.
 */
export const most = {
  /** Watches at once, with the canceled ones whose last read has not ended. */
  watches: 30,
  /** Bytes saved of one watch's last answer: the answer, or its outline. */
  answer: 2_500,
  /** Bytes of a text an outline keeps. */
  text: 1_100,
  /** Bytes of one watch's credit. */
  credit: 1_000,
  /** Canceled ids, the newest. */
  ended: 20,
} as const;

const encoder = new TextEncoder();
const textBytes = (text: string) => encoder.encode(text).length;
/** The UTF-8 bytes of a value's JSON, which is how the Ledger counts it. */
const jsonBytes = (value: Json) => textBytes(JSON.stringify(value));

/** A text whose JSON, without its quotes, is at most this many bytes. */
const short = (bytes: number) =>
  Schema.NonEmptyString.check(
    Schema.makeFilter((text) => jsonBytes(text) - 2 <= bytes || `at most ${bytes} bytes of JSON`),
  );

/** A repository as the start file names it: `owner/name`. */
const Repository = short(140).annotate({ identifier: "repository" });
const Numbered = Schema.Int.check(Schema.isGreaterThan(0));
const Commit = short(64).annotate({ identifier: "commit" });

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
  every: Schema.optionalKey(
    Schema.Duration.check(
      Schema.makeFilter(
        // (so that its saved form has an upper size)
        (every) => Duration.isLessThanOrEqualTo(every, Duration.days(30)) || "at most 30 days",
      ),
    ),
  ),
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

const failed = (reason: string) =>
  ({ _tag: "step", result: "failed", text: "failed to watch: " + reason }) as const;

/** What the listener tells: a watch's first answer and each change, a refused request, an ended watch, an answer too large to give. */
const events = {
  // Quiet: with many watches, every catch-up would fill the room with rows.
  answered: Program.say(
    Schema.Struct({
      watch: WatchId,
      answer: Schema.Json,
      checked: Schema.DateTimeUtc,
      /** Who made the change, when a delivery told of it and the answer shows it. No key when unknown. */
      account: Schema.optionalKey(Account),
    }),
    () => "quiet",
  ),
  refused: Program.say(
    Schema.Struct({
      watch: WatchId,
      reason: Schema.Literals(["interval", "repository", "full"]),
      minimum: Schema.Duration,
      /** The most watches the listener keeps. */
      most: Schema.Int,
      /** The reason in words, with the limit that was met, for the caller. It names the repository, so a room gets other words. */
      why: Schema.NonEmptyString,
    }),
    ({ reason, most }) =>
      failed(
        {
          interval: "it asks more often than this listener allows",
          repository: "this listener watches another repository",
          full: "this listener already has " + most + " watches, the most it keeps",
        }[reason],
      ),
  ),
  canceled: Program.say(Schema.Struct({ watch: WatchId }), () => "quiet"),
  /** The watch's answer is too large to give. It is told once, and the next answer that fits is told whatever the last one was. */
  tooMany: Program.say(Schema.Struct({ watch: WatchId, checked: Schema.DateTimeUtc }), () =>
    failed("the answer is too large to read"),
  ),
};
export const Event = Schema.TaggedUnion({
  answered: events.answered.fields,
  refused: events.refused.fields,
  canceled: events.canceled.fields,
  tooMany: events.tooMany.fields,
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

/** An answer's SHA-256 as the host sends it: the same for equal answers, whatever the order of their keys. */
const Hash = Schema.String.check(Schema.isPattern(/^[0-9a-f]{64}$/u));

/**
 * The answer last given and when it was last confirmed. Both arrive with the first successful read. An answer too large to save whole is known
 * by its hash, which says whether the next one differs, and by its outline, the same answer with each long text taken out, which says what it
 * already showed. An outline that is itself too large is left out. `told` is there once the watch was told that its answer is too large to give.
 */
const Seen = Schema.TaggedUnion({
  waiting: { told: Schema.optionalKey(Schema.Literal("tooMany")) },
  seen: { answer: Schema.Json, checked: Schema.DateTimeUtc, hash: Schema.optionalKey(Hash) },
  known: {
    hash: Hash,
    outline: Schema.optionalKey(Schema.Json),
    checked: Schema.DateTimeUtc,
  },
});
type Seen = typeof Seen.Type;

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
  /**
   * A number for who asked, so that one joint read holds the watches of one asker only. A watch saved before there was one has none, and is
   * read alone. It never decides who may cancel.
   */
  asker: Schema.optionalKey(Schema.Int),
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
  /** The newest canceled ids. A replayed request, a late deadline or a late reply for one of them does nothing. */
  ended: Schema.Array(WatchId),
  /**
   * The canceled watches whose last read has not ended, each with the step that asked it. Each keeps its place until then, since the host still
   * owes the reply. No key when there is none.
   */
  closing: Schema.optionalKey(Schema.Record(WatchId, Program.DeliveryId)),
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
      readonly asker?: number;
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
  | {
      readonly _tag: "Answered";
      readonly read: ReadId;
      readonly answer: Json;
      readonly hash: string;
    }
  | { readonly _tag: "Failed"; readonly read: ReadId; readonly reason: Reason; readonly now: Utc };

/** One watch of a joint read, with the hash of the last answer the listener told of it. */
const One = Schema.Struct({
  watch: WatchId,
  request: WatchRequest,
  hash: Schema.optionalKey(Hash),
});
/** A joint read: one request for the reads of several watches of one asker. */
const Joint = Schema.Struct({
  step: Program.DeliveryId,
  asker: Schema.optionalKey(Schema.Int),
  watches: Schema.Array(One),
});
/** How each read of a joint one ended. Each of its watches is in one list. */
const Ended = Schema.Struct({
  step: Program.DeliveryId,
  /** The answer has the hash the watch was asked with. */
  same: Schema.Array(WatchId),
  changed: Schema.Array(Schema.Struct({ watch: WatchId, answer: Schema.Json, hash: Hash })),
  failed: Schema.Array(Schema.Struct({ watch: WatchId, reason: Reason })),
  /** To be read alone: the answer did not fit in the reply, or did not come in time. */
  rest: Schema.Array(WatchId),
});
export type Ends = typeof Ended.Type;
/**
 * A 32-bit number for a text, far shorter than an id. Two texts may have the same one, so it may only say what costs a read, never whose an answer
 * is.
 */
export const numberOf = (text: string): number =>
  [...text].reduce((hash, letter) => (Math.imul(hash, 31) + letter.codePointAt(0)!) | 0, 0);

/**
 * The short reply, when even the ids are too long for one message: each watch of the joint read is to be read alone. It has the number of each
 * watch's id, since its step may have asked other reads, and those go on. Were two ids of one step to have the same number, a reply for one would
 * end both reads: one read more, or a canceled watch's place given back before its read ends.
 */
const Alone = Schema.Struct({ step: Program.DeliveryId, watches: Schema.Array(Schema.Int) });

/** How the last read of one watch ended. */
type End =
  | { readonly _tag: "same" | "rest"; readonly watch: WatchId }
  | {
      readonly _tag: "changed";
      readonly watch: WatchId;
      readonly answer: Json;
      readonly hash: string;
    }
  | {
      readonly _tag: "failed";
      readonly watch: WatchId;
      readonly reason: Reason;
      /** When the listener heard of it: the next try counts from there. */
      readonly heard: Utc;
    };

/** What the real program tells `step`: a read's end with the step it came in, which one more read may need, a joint reply, and a webhook delivery. */
export type Heard =
  | Exclude<Msg, { _tag: "Answered" | "Failed" }>
  | (Extract<Msg, { _tag: "Answered" }> & { readonly step?: DeliveryId; readonly now?: Utc })
  | (Extract<Msg, { _tag: "Failed" }> & { readonly step?: DeliveryId })
  | {
      readonly _tag: "Alone";
      readonly reads: typeof Alone.Type;
      readonly step: DeliveryId;
      readonly now: Utc;
    }
  | {
      readonly _tag: "Ended";
      readonly ends: Ends;
      readonly step: DeliveryId;
      readonly now: Utc;
    }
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
  /** Asks one read of several watches of one asker, for one reply. */
  readonly readAll: (asked: typeof Joint.Type) => Program.Effect<void, never, R>;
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

/** The same value with each long text in it replaced by its size. */
const outlined = (value: Json): Json => {
  if (typeof value === "string") {
    const long = textBytes(value);
    return long > most.text ? { long } : value;
  }
  if (Array.isArray(value)) return value.map(outlined);
  return value === null || typeof value !== "object"
    ? value
    : Object.fromEntries(Object.entries(value).map(([key, one]) => [key, outlined(one)]));
};

/** What is saved of an answer: all of it when it is small, else its hash and, when that is small, its outline. */
const kept = (answer: Json, hash: string, checked: Utc): Seen => {
  if (jsonBytes(answer) <= most.answer) return { _tag: "seen", answer, checked, hash };
  const outline = outlined(answer);
  return {
    _tag: "known",
    hash,
    ...(jsonBytes(outline) <= most.answer ? { outline } : {}),
    checked,
  };
};

/** Whether an answer is the one last given. */
const unchanged = (seen: Seen, answer: Json, hash: string): boolean =>
  Seen.match(seen, {
    waiting: () => false,
    seen: (last) => sameAnswer(last.answer, answer),
    known: (last) => last.hash === hash,
  });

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

/** The places taken: the live watches, and the canceled ones whose last read has not ended. */
const places = ({ watches, closing = {} }: Listening) =>
  Object.keys(watches).length + Object.keys(closing).length;

const isClosing = ({ closing }: Listening, id: WatchId) =>
  closing !== undefined && Object.hasOwn(closing, id);

/** Why a request is refused, in words, with the limit it met; none when it is accepted. */
const refusal = (limits: Limits, model: Listening, { subject, every }: WatchRequest) => {
  if (subject.repository !== limits.repo)
    return { reason: "repository", why: `This listener watches ${limits.repo} only.` } as const;
  if (every !== undefined && Duration.isLessThan(every, limits.minimum))
    return {
      reason: "interval",
      why: `The shortest interval this listener allows is ${Duration.format(limits.minimum)}.`,
    } as const;
  return places(model) < most.watches
    ? undefined
    : ({
        reason: "full",
        why: `This repository's listener already has ${most.watches} watches, the most it keeps. Cancel one you no longer need, and ask again once its last read has ended.`,
      } as const);
};

const openWatch = <R>(
  ports: Ports<R>,
  limits: Limits,
  model: Listening,
  { id, request, now, asker }: Extract<Msg, { _tag: "Watch" }>,
) =>
  Program.gen(function* () {
    const { subject, every } = request;
    if (Object.hasOwn(model.watches, id) || model.ended.includes(id) || isClosing(model, id))
      return model;
    const refused = refusal(limits, model, request);
    if (refused !== undefined) {
      yield* ports.emit({
        _tag: "refused",
        watch: id,
        ...refused,
        minimum: limits.minimum,
        most: most.watches,
      });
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
      ...(asker === undefined ? {} : { asker }),
    });
  });

type Early = Extract<Pace, { _tag: "early" }>;

/** The timer an early watch waits on, or nothing for a shared one. */
const timerOf = ({ pace }: Watch) =>
  pace._tag === "early" && pace.deadline._tag === "set" ? pace.deadline.timer : undefined;

/** Cancels the timers of these watches that no other watch waits on. */
const disarm = <R>(ports: Ports<R>, model: Listening, ids: ReadonlyArray<WatchId>) =>
  Program.gen(function* () {
    const kept = new Set(
      everyWatch(model)
        .filter((id) => !ids.includes(id))
        .map((id) => timerOf(model.watches[id]!)),
    );
    for (const timer of new Set(ids.map((id) => timerOf(model.watches[id]!))))
      if (timer !== undefined && !kept.has(timer)) yield* ports.disarm(timer);
  });

/** Gives each of these early watches its next deadline, all on one timer, set for the first of them. */
const rearm = <R>(ports: Ports<R>, model: Listening, dues: ReadonlyMap<WatchId, Utc>) =>
  Program.gen(function* () {
    if (dues.size === 0) return model;
    yield* disarm(ports, model, [...dues.keys()]);
    const timer = yield* ports.arm([...dues.values()].reduce((a, b) => DateTime.min(a, b)));
    let next = model;
    for (const [id, due] of dues) {
      const found = next.watches[id]!;
      if (found.pace._tag === "early")
        next = withWatch(next, id, {
          ...found,
          pace: { ...found.pace, deadline: { _tag: "set", due, timer } },
        });
    }
    return next;
  });

const everyWatch = (model: Listening) => Object.keys(model.watches) as Array<WatchId>;

/** The watch a reply is for, when it echoes the read that watch saved. */
const replied = (model: Listening, read: ReadId) => {
  const found = model.watches[read.watch];
  return found?.read._tag === "reading" && found.read.step === read.step
    ? { watch: found, asked: found.read.asked, again: found.read.again }
    : undefined;
};

/** The listener without the closing watch this reply ends the last read of, or none when it is no such reply. */
const closed = (model: Listening, { step, watch: id }: ReadId): Listening | undefined => {
  const { closing, ...rest } = model;
  if (closing === undefined || !isClosing(model, id) || closing[id] !== step) return undefined;
  const { [id]: _closed, ...left } = closing;
  return Object.keys(left).length === 0 ? rest : { ...rest, closing: left };
};

/**
 * Asks a read of each given watch that has none in flight: one request for the watches of one asker, joint when there are several. A watch that
 * does not say who asked is asked alone: a joint read of two people's watches can fail them both.
 */
const readIdle = <R>(
  ports: Ports<R>,
  model: Listening,
  ids: ReadonlyArray<WatchId>,
  step: DeliveryId,
  now: Utc,
) =>
  Program.gen(function* () {
    let next = model;
    const groups = new Map<number | WatchId, Array<typeof One.Type>>();
    for (const id of ids) {
      const found = next.watches[id];
      if (found === undefined || found.read._tag === "reading") continue;
      const hash = found.seen._tag === "waiting" ? undefined : found.seen.hash;
      const one = {
        watch: id,
        request: requested(found),
        ...(hash === undefined ? {} : { hash }),
      };
      const group = found.asker ?? id;
      groups.set(group, [...(groups.get(group) ?? []), one]);
      next = withWatch(next, id, { ...found, read: { _tag: "reading", step, asked: now } });
    }
    for (const [asker, watches] of groups) {
      if (typeof asker === "number" && watches.length > 1)
        yield* ports.readAll({ step, asker, watches });
      else for (const { watch, request } of watches) yield* ports.read({ step, watch }, request);
    }
    return next;
  });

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

const SECOND = Duration.seconds(1);

/**
 * The deadline of a watch whose read just failed. One still ahead stays as it is. Past it the next try waits as long as the watch is already late,
 * so the tries thin out by what is saved already: at least the shortest interval and a second, and at most the watch's own. A watch that never had
 * an answer waits its whole interval.
 */
const retried = (limits: Limits, pace: Early, seen: Seen, now: Utc) => {
  if (seen._tag === "waiting") return DateTime.addDuration(now, pace.every);
  if (pace.deadline._tag === "set" && DateTime.isGreaterThan(pace.deadline.due, now))
    return undefined;
  const late = DateTime.distance(DateTime.addDuration(seen.checked, pace.every), now);
  const wait = Duration.max(late, Duration.max(limits.minimum, SECOND));
  return DateTime.addDuration(now, Duration.min(pace.every, wait));
};

interface Settled {
  readonly watch: Watch;
  /** What to tell, if anything. */
  readonly event?: Event;
  /** When an early watch is next due, if that changes. */
  readonly due?: Utc | undefined;
}

/** What the end of a read asked at `asked` makes of its watch. */
const settled = (limits: Limits, watch: Watch, end: End, asked: Utc): Settled => {
  const { credit, ...rest } = watch;
  const { seen, pace } = watch;
  const due = pace._tag === "early" ? DateTime.addDuration(asked, pace.every) : undefined;
  switch (end._tag) {
    case "rest":
      return { watch };
    case "same":
      return seen._tag === "waiting"
        ? { watch }
        : { watch: { ...watch, seen: { ...seen, checked: asked } }, due };
    case "changed": {
      const { answer, hash } = end;
      const shown = credit !== undefined && holds(answer, credit.shows);
      // (the first answer is the state the watch joined at, not a change anybody made)
      const by = shown && seen._tag !== "waiting" ? { account: credit.account } : {};
      return {
        watch: {
          ...rest,
          ...(credit === undefined || shown ? {} : { credit }),
          seen: kept(answer, hash, asked),
        },
        due,
        ...(unchanged(seen, answer, hash)
          ? {}
          : {
              event: { _tag: "answered", watch: end.watch, answer, checked: asked, ...by } as const,
            }),
      };
    }
    case "failed": {
      const { reason, heard } = end;
      const large = reason === "tooMany";
      const told = seen._tag === "waiting" && seen.told === reason;
      // (the last answer no longer stands, so the watch waits for one that fits, as it did for its first)
      const left: Seen = large ? { _tag: "waiting", told: reason } : seen;
      return {
        watch: { ...watch, seen: left },
        due: pace._tag === "early" ? retried(limits, pace, left, heard) : undefined,
        ...(large && !told
          ? { event: { _tag: "tooMany", watch: end.watch, checked: asked } as const }
          : {}),
      };
    }
  }
};

/**
 * What the reads asked in one step, `asked`, came to. Each watch counts by itself, and one whose saved read has another step is left as it is. The
 * deadlines are set together, on one timer. Then the reads that follow are asked: a watch to be read alone, one that a delivery touched meanwhile,
 * and all of them once the last read that a new life waits for has ended.
 */
const ended = <R>(
  ports: Ports<R>,
  limits: Limits,
  model: Listening,
  asked: DeliveryId,
  ends: ReadonlyArray<End>,
  { step, now }: { readonly step?: DeliveryId; readonly now?: Utc },
) =>
  Program.gen(function* () {
    let next = model;
    let waited = false;
    const dues = new Map<WatchId, Utc>();
    const again: Array<WatchId> = [];
    const alone: Array<WatchId> = [];
    for (const end of ends) {
      const read = { step: asked, watch: end.watch };
      const freed = closed(next, read);
      if (freed !== undefined) next = freed;
      const found = freed === undefined ? replied(next, read) : undefined;
      if (found === undefined) continue;
      const { watch, due, event } = settled(limits, found.watch, end, found.asked);
      if (event !== undefined) yield* ports.emit(event);
      next = withWatch(next, end.watch, { ...watch, read: { _tag: "idle" } });
      if (due !== undefined) dues.set(end.watch, due);
      if (found.again === "every") waited = true;
      // (a `same` for a watch with no answer saved says nothing to tell, so it is read alone too)
      if (end._tag === "rest" || (end._tag === "same" && watch.seen._tag === "waiting"))
        alone.push(end.watch);
      else if (found.again === true) again.push(end.watch);
    }
    next = yield* rearm(ports, next, dues);
    if (step === undefined || now === undefined) return next;
    for (const id of alone) next = yield* readIdle(ports, next, [id], step, now);
    const all = waited && !waits(next);
    return yield* readIdle(ports, next, all ? everyWatch(next) : again, step, now);
  });

/** Whether a read a stopped life left has not ended. */
const waits = (model: Listening) =>
  Object.values(model.watches).some(
    ({ read }) => read._tag === "reading" && read.again === "every",
  );

/** Whether a delivery says something an outline cannot be compared with: a text it would have taken out. */
const holdsLong = (value: Json): boolean =>
  typeof value === "string"
    ? textBytes(value) > most.text
    : value !== null && typeof value === "object" && Object.values(value).some(holdsLong);

/** Whether what is saved of the last answer shows this, or nothing when what is saved cannot say. */
const showed = (seen: Seen, shows: typeof Schema.JsonObject.Type): boolean | undefined =>
  Seen.match(seen, {
    waiting: () => false,
    seen: ({ answer }) => holds(answer, shows),
    known: ({ outline }) =>
      outline === undefined || holdsLong(shows) ? undefined : holds(outline, shows),
  });

/**
 * The watch with this delivery about its subject kept as its credit. A delivery the last answer already shows is a repeat or an older one, so
 * the one kept stays. One that names nobody, does not say what it shows, cannot be compared with what is saved, or is too large to keep clears
 * it, since the next change may be its own: a change told with no name is better than one told with a wrong name.
 */
const credited = (watch: Watch, delivery: DeliveryId, { account, shows }: Delivered): Watch => {
  const repeat = shows === undefined ? undefined : showed(watch.seen, shows);
  if (repeat === true) return watch;
  const { credit: _replaced, ...rest } = watch;
  if (account === undefined || shows === undefined || repeat === undefined) return rest;
  const credit = { delivery, account, shows };
  return jsonBytes(credit) > most.credit ? rest : { ...rest, credit };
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
    const own = new Map<WatchId, Utc>();
    for (const id of everyWatch(model)) {
      const { pace } = model.watches[id]!;
      if (pace._tag === "early" && pace.deadline._tag === "set" && pace.deadline.timer === ref)
        own.set(id, pace.deadline.due);
    }
    if (own.size === 0) return model;
    // It was set for the first of them, so that one is due, even when it fires by an early clock.
    const until = [...own.values()].reduce((a, b) => DateTime.min(a, b));
    const isLater = (due: Utc) =>
      DateTime.isGreaterThan(due, until) && DateTime.isGreaterThan(due, now);
    const later = new Map([...own].filter(([, due]) => isLater(due)));
    let ready = yield* rearm(ports, model, later);
    const due = [...own.keys()].filter((id) => !later.has(id));
    for (const id of due) {
      const found = ready.watches[id]!;
      // (its timer is spent, so its deadline is now: one still ahead would keep a failed read from setting the next)
      if (found.pace._tag === "early")
        ready = withWatch(ready, id, {
          ...found,
          pace: {
            ...found.pace,
            deadline: { _tag: "set", due: DateTime.min(own.get(id)!, now), timer: ref },
          },
        });
    }
    return yield* readIdle(ports, ready, due, step, now);
  });

const cancel = <R>(
  ports: Ports<R>,
  model: Listening,
  { id, step, now }: Extract<Msg, { _tag: "Cancel" }>,
) =>
  Program.gen(function* () {
    const found = model.watches[id];
    if (found === undefined) return model;
    yield* disarm(ports, model, [id]);
    yield* ports.emit({ _tag: "canceled", watch: id });
    const { [id]: _ended, ...watches } = model.watches;
    const next = {
      ...model,
      watches,
      ended: [...model.ended, id].slice(-most.ended),
      ...(found.read._tag === "reading"
        ? { closing: { ...model.closing, [id]: found.read.step } }
        : {}),
    };
    // (its read has no reply to wait for any more, but others may)
    const last = found.read._tag === "reading" && found.read.again === "every" && !waits(next);
    return last && step !== undefined && now !== undefined
      ? yield* readIdle(ports, next, everyWatch(next), step, now)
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
      return openWatch(ports, limits, model, msg);
    case "Cancel":
      return cancel(ports, model, msg);
    case "CatchUp":
      return catchUp(ports, model, msg);
    case "Timeout":
      return timeout(ports, limits, model, msg);
    case "Delivered":
      return delivery(ports, limits, model, msg);
    case "Answered": {
      const { answer, hash, read } = msg;
      const end = { _tag: "changed", watch: read.watch, answer, hash } as const;
      return ended(ports, limits, model, read.step, [end], msg);
    }
    case "Failed": {
      const { read, reason, now } = msg;
      const end = { _tag: "failed", watch: read.watch, reason, heard: now } as const;
      return ended(ports, limits, model, read.step, [end], msg);
    }
    case "Ended": {
      const { ends, now } = msg;
      const all: ReadonlyArray<End> = [
        ...ends.same.map((watch) => ({ _tag: "same", watch }) as const),
        ...ends.changed.map((one) => ({ _tag: "changed", ...one }) as const),
        ...ends.failed.map((one) => ({ _tag: "failed", ...one, heard: now }) as const),
        ...ends.rest.map((watch) => ({ _tag: "rest", watch }) as const),
      ];
      return ended(ports, limits, model, ends.step, all, msg);
    }
    case "Alone": {
      const { reads } = msg;
      const numbers = new Set(reads.watches);
      const canceled = Object.keys(model.closing ?? {}) as Array<WatchId>;
      const all = [...everyWatch(model), ...canceled].flatMap((watch) =>
        numbers.has(numberOf(watch)) ? [{ _tag: "rest", watch } as const] : [],
      );
      return ended(ports, limits, model, reads.step, all, msg);
    }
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
    seen !== undefined &&
    seen._tag !== "waiting" &&
    !Duration.isGreaterThan(DateTime.distance(seen.checked, now), age)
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
          ...(seen._tag !== "waiting" ? { checked: seen.checked } : {}),
          ...(due === undefined ? {} : { due }),
        },
      ];
    }),
  );

// ---- the shell: the declared program, which runs `step` on its saved state with the real ports

const Asked = Schema.Struct({ read: ReadId, request: WatchRequest });
const Answer = Schema.Struct({ read: ReadId, answer: Schema.Json, hash: Hash });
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

/** Asks a joint read. Its reply is told as `@reads`: how each read ended, or, as its error, that each watch is to be read alone. */
const readingAll: Tool.Deferred<
  "listener.readAll",
  typeof Joint,
  typeof Ended,
  typeof Alone,
  Reader
> = Tool.deferred("listener.readAll", {
  parameters: Joint,
  success: Ended,
  error: Alone,
  execute: (input, _key, token) =>
    Program.gen(function* () {
      const { readAll: given } = yield* Reader;
      if (given?.contract === readAll) yield* given.call({ ...input, token });
    }),
});

/** Reads several watches of one asker and answers all of them in one message. */
export const readAll = {
  role: "codehost",
  path: [],
  operation: "readAll",
  version: "1",
  input: Schema.Struct({ ...Joint.fields, token: readingAll.token }),
  answer: Schema.Void,
  events: {},
} as const;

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

/** Whether the running step's own message is from the one who asked for this watch. The message itself cannot prove it. */
export const fromAsker = {
  role: "codehost",
  path: [],
  operation: "fromAsker",
  version: "1",
  input: Schema.Struct({ watch: WatchId }),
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
    /** A host that can tell who asked for a watch gives this. Without it, or with one of another contract, no `cancel` counts. */
    readonly fromAsker?: Program.Provider<typeof fromAsker>;
    /** A host that can have failed deliveries sent again gives this. Without it, or with one of another contract, a catch-up only reads. */
    readonly redeliver?: Program.Provider<typeof redeliver>;
    /** A host that can answer several watches at once gives this. Without it, or with one of another contract, each watch is read alone. */
    readonly readAll?: Program.Provider<typeof readAll>;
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

const isFromAsker = Tool.make("listener.fromAsker", {
  parameters: fromAsker.input,
  success: Schema.Boolean,
  execute: (input) =>
    Program.gen(function* () {
      const { fromAsker: given } = yield* Reader;
      return given?.contract === fromAsker && (yield* given.call(input));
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

/**
 * What the listener serves: one watch, whose id is the answer. A program that needs a watch declares this same contract. A step's age passes
 * only if it is as long as the interval this listener was started with, or longer.
 */
export const watch = {
  operation: "watch",
  version: "1",
  input: WatchRequest,
  answer: WatchId,
  events,
  minimum: { argument: "min-watch-interval" },
} as const;

export const declaration = Program.make("listener", {
  args: {
    repo: Repository,
    "min-watch-interval": Schema.Duration,
    "catch-up-every": Schema.Duration,
  },
  inputs: {
    watch: WatchRequest.annotate({ actions: ["watch"], description: "Start a watch." }),
    cancel: Schema.Struct({ watch: WatchId }).annotate({
      actions: ["watch"],
      description: "Cancel a watch.",
    }),
    /** Reads every watch now. `again`: the listener may have missed changes, so a read already in flight is not enough. */
    catch_up: Schema.Struct({ again: Schema.optionalKey(Schema.Literal(true)) }).annotate({
      actions: ["catch_up"],
      description: "Read every watch now.",
    }),
    delivered: Delivered.annotate({ actions: ["deliver"], description: "Take one delivery." }),
    "@read": reading.answer.annotate({ actions: [] }),
    "@reads": readingAll.answer.annotate({ actions: [] }),
  },
  events,
  outputs: { watches: Shown },
  startup: { actions: [] },
  provides: [watch],
  needs: [{ service: Reader, contract: read, optional: { origin, fromAsker, redeliver, readAll } }],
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
    refused: ({ _tag, ...told }) => Program.emit(declaration, "refused", told),
    canceled: ({ watch }) => Program.emit(declaration, "canceled", { watch }),
    tooMany: ({ _tag, ...told }) => Program.emit(declaration, "tooMany", told),
  });

/** What the real ports need: a step, the reader, and the program's own timeouts and read answers among its inputs. */
type Needed =
  | Program.Step
  | Reader
  | Program.Listed<typeof Process.Timeout.Type>
  | Program.Listed<typeof reading.answer.Type>
  | Program.Listed<typeof readingAll.answer.Type>;

const arm = (at: Program.DateTime.Utc) => Process.startTimer(at);

const ports: Ports<Needed> = {
  arm,
  disarm: Process.cancelTimer,
  read: (read, request) => reading({ read, request }),
  readAll: (asked) =>
    Program.gen(function* () {
      const { readAll: given } = yield* Reader;
      if (given?.contract === readAll) return yield* readingAll(asked);
      for (const { watch, request } of asked.watches)
        yield* reading({ read: { step: asked.step, watch }, request });
    }),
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

/**
 * Who asked, as a number, from the identity the host stamped on the message, and nothing without one. Two askers with the same number share a joint
 * read: the host answers it for one of them, and the other's watches are read alone. If that one loses access after the reply was saved, neither's
 * watches go on (https://github.com/kamp-us/tea-fabrika/issues/4175).
 */
const askerOf = ({ identity }: typeof Schema.JsonObject.Type): { readonly asker?: number } =>
  identity === undefined ? {} : { asker: numberOf(JSON.stringify(identity)) };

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
        yield* run(args, {
          _tag: "Watch",
          id,
          request,
          now,
          ...askerOf((yield* Program.Step).metadata),
        });
      }),
    cancel: ({ watch }, { args }) =>
      Program.gen(function* () {
        // Anybody who may use the room can send this input, so one from another asker does nothing at all.
        const { watches } = yield* Saved;
        if (!Object.hasOwn(watches, watch) || !(yield* isFromAsker({ watch }))) return;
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
          return yield* run(args, { _tag: "Answered", ...result.value, ...at });
        }
        const { read, reason } = result.error;
        yield* run(args, { _tag: "Failed", read, reason, ...at });
      }),
    "@reads": ({ result }, { args }) =>
      Program.gen(function* () {
        const at = yield* here;
        yield* run(
          args,
          result._tag === "success"
            ? { _tag: "Ended", ends: result.value, ...at }
            : { _tag: "Alone", reads: result.error, ...at },
        );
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
