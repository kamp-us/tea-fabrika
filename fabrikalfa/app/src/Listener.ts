/**
 * Answers the Fabrika listener's reads over the project's code host. Each read the listener asks is read once, then its answer is offered
 * until the project host takes it, so no read is left waiting. It also hands the listener the webhook deliveries its receiver checked, and
 * tells it which of its messages those are, and which `cancel` comes from the one who asked for the watch. When a delivery was missed, it asks GitHub to send it again, and it tells each new life of the
 * listener to catch up.
 */
import { CodeHost, type Errors, Subject } from "@kalfa/codehost";
import { describe, redeliverer } from "@kalfa/codehost/github/webhook";
import { Setting, type SettingGroup } from "@kalfa/config";
import * as listener from "@kalfa/fabrika/listener";
import { GitHub } from "@kalfa/github";
import {
  child,
  type Entry,
  EntryId,
  EntryName,
  type Ledger,
  Revision,
  type Transaction,
} from "@kalfa/ledger";
import { answering, Pack, PackRefused, SendDoor, SendFailed } from "@kalfa/os";
import type { ProjectHost, RootedHost, Runner } from "@kalfa/os/node";
import { type Process, Program, Tool } from "@kalfa/program";
import { InboxLedger, ProcessLedger } from "@kalfa/program/ledger";
import {
  Cause,
  Context,
  Effect,
  Equal,
  Exit,
  Fiber,
  Match,
  Option,
  Predicate,
  Result,
  Schedule,
  Schema,
  Semaphore,
  Stream,
} from "effect";
import { Digest } from "effect/crypto";

import type { buildPacks } from "./Packs.ts";
import { type Listener, NotSaved } from "./Webhook.ts";

const strict = { onExcessProperty: "error" } as const;
const encoder = new TextEncoder();
const span = Schema.decodeSync(Schema.DurationFromString);

/** How long one read of the host may take before the listener is told it is unavailable. */
export const readTimeout = Setting.make("listener.read-timeout", Setting.DurationText).pipe(
  Setting.withDefault(Setting.DurationText.make("30 seconds")),
  Setting.withDescription(
    "How long one read of the code host may take before its watch is told the host is unavailable.",
  ),
);

/** How long a joint read waits for the last of its watches: one slow watch holds the others back this long at most. */
export const readWait = Setting.make("listener.read-wait", Setting.DurationText).pipe(
  Setting.withDefault(Setting.DurationText.make("5 seconds")),
  Setting.withDescription(
    "How long the reads of several watches at once wait for the slowest one, before the others are answered and it is read again on its own.",
  ),
);

/** How long the app waits before it offers an answer again. */
export const answerRetry = Setting.make("listener.answer-retry", Setting.DurationText).pipe(
  Setting.withDefault(Setting.DurationText.make("5 seconds")),
  Setting.withDescription(
    "How long to wait before an answer the project host did not take is offered again.",
  ),
);

/**
 * The largest answer a watch gets. An entry of the listener's journal with a checkpoint can hold an answer three times, beside its saved state
 * five times, so the default is also the most a setting may say. With what its message adds around it, under 1,000 bytes, it fits a project's default
 * `project.message-bytes`.
 */
export const answerBytes = Setting.make(
  "listener.answer-bytes",
  Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 198_000 })),
).pipe(
  Setting.withDefault(198_000),
  Setting.withDescription(
    "The largest answer a watch gets, in UTF-8 bytes of its JSON. A larger one is told as tooMany; it is never cut. At most 198000.",
  ),
);

/**
 * The most bytes one joint reply may have, whatever a project's message limit allows. The largest entry of a full listener's journal holds the
 * reply twice and an event for each change in it: 1,615,077 bytes. With one single reply at `listener.answer-bytes` it is 1,619,066. LJ9 allows
 * 1,650,000, so about 34,900 and 30,900 are left. A constant, since a larger one breaks that sum: make room in the sum before raising it.
 */
export const jointBytes = 160_000;

/** How far back the first pass over GitHub's failed deliveries looks, once the app has started. */
export const redeliverWindow = Setting.make("listener.redeliver-window", Setting.DurationText).pipe(
  Setting.withDefault(Setting.DurationText.make("3 days")),
  Setting.withDescription(
    "How far back the first look for failed webhook deliveries goes after the app starts. GitHub sends one again for 3 days.",
  ),
);

/** How far a later pass goes back past the one before it. */
export const redeliverOverlap = Setting.make(
  "listener.redeliver-overlap",
  Setting.DurationText,
).pipe(
  Setting.withDefault(Setting.DurationText.make("1 minute")),
  Setting.withDescription(
    "How far before the last look for failed webhook deliveries the next one starts, for a delivery GitHub listed late.",
  ),
);

/** The least time between two requests to send a delivery again. */
export const redeliverPause = Setting.make("listener.redeliver-pause", Setting.DurationText).pipe(
  Setting.withDefault(Setting.DurationText.make("1 second")),
  Setting.withDescription(
    "How long to wait between two requests to GitHub to send a webhook delivery again. GitHub asks for at least a second.",
  ),
);

/** The listener's settings, for an app to join into its own group. */
export const settings = [
  readTimeout,
  readWait,
  answerRetry,
  answerBytes,
  redeliverWindow,
  redeliverOverlap,
  redeliverPause,
] as const;
export type Values = SettingGroup.Values<typeof settings>;

/** What one read came to: the answer with its hash, or why there is none. */
export type Reply =
  | { readonly _tag: "answer"; readonly answer: Schema.Json; readonly hash: string }
  | { readonly _tag: "none"; readonly reason: listener.Reason };

const isTooLarge = (cause: unknown) => Schema.is(SendFailed)(cause) && cause.reason === "too-large";
const none = (reason: listener.Reason): Reply => ({ _tag: "none", reason });

const reasonOf = Match.typeTags<Errors.ReadError, listener.Reason>()({
  HostUnavailable: () => "unavailable",
  HostRefused: () => "refused",
  HostUnreadable: () => "unreadable",
  TooMany: () => "tooMany",
});

/** The UTF-8 bytes of a value's JSON, as the project host counts a message. */
const bytesOf = (value: Schema.Json) => encoder.encode(JSON.stringify(value)).length;

/** The SHA-256 of a text, in hex. */
const sha256 = (text: string) =>
  Digest.Digest.use((digest) => digest.digestHex(Digest.sha256, encoder.encode(text))).pipe(
    Effect.provide(Digest.layerWebCrypto),
  );

/**
 * An answer's hash, by which the listener knows a large one again: the SHA-256 of its JSON with every object's keys in order, so two answers
 * the listener would call the same have the same hash.
 */
export const hashOf = (answer: Schema.Json) =>
  sha256(
    JSON.stringify(answer, (_key, one: unknown) =>
      Predicate.isObject(one)
        ? Object.fromEntries(Object.entries(one).toSorted(([a], [b]) => (a < b ? -1 : 1)))
        : one,
    ),
  );

/**
 * Reads a watch's subject once. It always succeeds: every way a read can end is a reply. The host read has its own fiber and only the wait
 * for it is timed, so a host that ignores interruption cannot hold the reply, or the scope the reply runs in, open.
 */
export const reply = Effect.fn("fabrikalfa.listener.reply")(function* (
  request: listener.WatchRequest,
  values: Pick<Values, "readTimeout" | "answerBytes">,
) {
  const subject = Schema.decodeUnknownOption(Subject.Subject, strict)(request.subject);
  if (Option.isNone(subject)) return none("subject");
  const reading = yield* Effect.forkDetach(Subject.read(subject.value));
  const ended = yield* Fiber.await(reading).pipe(
    Effect.timeoutOption(span(values.readTimeout)),
    Effect.ensuring(Effect.sync(() => reading.interruptUnsafe())),
  );
  if (Option.isNone(ended)) return none("unavailable");
  const exit = ended.value;
  if (Exit.isSuccess(exit)) {
    const answer = exit.value;
    return bytesOf(answer) > values.answerBytes
      ? none("tooMany")
      : ({ _tag: "answer", answer, hash: yield* hashOf(answer) } satisfies Reply);
  }
  if (Cause.hasDies(exit.cause)) {
    yield* Effect.logWarning("A listener's read died", exit.cause);
    return none("unreadable");
  }
  // (with no error and no defect, the read interrupted itself)
  return none(
    Option.match(Cause.findErrorOption(exit.cause), {
      onNone: () => "unavailable",
      onSome: reasonOf,
    }),
  );
});

const Watching = Schema.toCodecJson(Schema.TaggedStruct("watch", { data: listener.WatchRequest }));
const sameRequest = Schema.toEquivalence(listener.WatchRequest);

/** Whether a saved message is the watch request a read says it is for. */
const isOpening = (message: Schema.Json, request: listener.WatchRequest) =>
  Option.exists(Schema.decodeUnknownOption(Watching)(message), ({ data }) =>
    sameRequest(data, request),
  );
/** Whether a stored inbox entry is that request, sent to this process. */
const opened = (
  entry: { readonly type: string; readonly body: Schema.Json },
  id: typeof Process.Id.Type,
  request: listener.WatchRequest,
) =>
  entry.type === "addressed" &&
  Option.exists(
    Schema.decodeUnknownOption(ProcessLedger.Addressed, strict)(entry.body),
    ({ to, message }) => to.id === id && isOpening(message, request),
  );

/**
 * One answer's id: the read's token, and a hash of the message and the watch whose asker it goes through. So a read answered differently after a
 * restart, or in the same words through somebody else, is a new send, not a conflict.
 */
const keyOf = (token: string, watch: string, message: Schema.Json) =>
  Effect.map(sha256(JSON.stringify([watch, message])), (hash) =>
    child(EntryName.make(token), EntryId.make(hash)),
  );

type Asked = typeof listener.read.input.Type;

/** The message that brings a read's reply to the listener. */
export const messageOf = ({ read, token }: Asked, told: Reply) =>
  Schema.decodeUnknownSync(Schema.Json)({
    _tag: "@read",
    data:
      told._tag === "answer"
        ? Tool.succeed(token, { read, answer: told.answer, hash: told.hash })
        : Tool.fail(token, { read, reason: told.reason }),
  });

type JointAsked = typeof listener.readAll.input.Type;
type One = JointAsked["watches"][number];
/** A watch of a joint read, and what its read came to; nothing when it had not ended in time. */
type Told = One & { readonly told: Reply | undefined };

/**
 * Reads these watches at once and waits at most `listener.read-wait` for the last. A read that has not ended by then is let go: the listener asks
 * it again on its own, with the whole `listener.read-timeout`.
 */
export const jointRead = (
  watches: ReadonlyArray<One>,
  values: Pick<Values, "readTimeout" | "readWait" | "answerBytes">,
) =>
  Effect.forEach(
    watches,
    (one) =>
      reply(one.request, values).pipe(
        Effect.timeoutOption(span(values.readWait)),
        Effect.map((told): Told => ({ ...one, told: Option.getOrUndefined(told) })),
      ),
    { concurrency: "unbounded" },
  );

/**
 * The message that brings a joint read's replies to the listener, at most `limit` bytes with everything around the answers. It takes the changed
 * answers from the smallest up while they fit. A watch it has no reply for, or no room for, is to be read alone. When there is no room for the ids
 * of the watches either, it gives their numbers and says so of them all.
 */
export const jointMessage = (
  { step, watches, token }: JointAsked,
  replies: ReadonlyArray<Told>,
  limit = jointBytes,
): Schema.Json => {
  const same: Array<One["watch"]> = [];
  const changed: Array<listener.Ends["changed"][number]> = [];
  const failed: Array<listener.Ends["failed"][number]> = [];
  for (const { watch, hash, told } of replies) {
    if (told === undefined) continue;
    if (told._tag === "none") failed.push({ watch, reason: told.reason });
    else if (told.hash === hash) same.push(watch);
    else changed.push({ watch, answer: told.answer, hash: told.hash });
  }
  const json = (data: unknown) => Schema.decodeUnknownSync(Schema.Json)({ _tag: "@reads", data });
  const fitting = changed
    .map((one) => ({ one, size: bytesOf(one.answer) }))
    .toSorted((a, b) => a.size - b.size)
    .map(({ one }) => one);
  const messageWith = (count: number) => {
    const inIt = fitting.slice(0, count);
    const ended = new Set([...same, ...[...inIt, ...failed].map(({ watch }) => watch)]);
    const rest = watches.flatMap(({ watch }) => (ended.has(watch) ? [] : [watch]));
    return json(Tool.succeed(token, { step, same, changed: inIt, failed, rest }));
  };
  let message = json(
    Tool.fail(token, { step, watches: watches.map(({ watch }) => listener.numberOf(watch)) }),
  );
  for (let count = 0; count <= fitting.length; count += 1) {
    const larger = messageWith(count);
    if (bytesOf(larger) > limit) break;
    message = larger;
  }
  return message;
};

/** Before GitHub's delivery id in the id every message of the receiver carries, and no other message of the project host. */
const RECEIVED = "github:";

/**
 * Tells the listener whether its step's own message is one the webhook receiver sent. A member may send the same message, even under the same
 * id and by the same senders, but never as the project host itself, and that saved fact is what this reads. A Ledger failure is a defect: a
 * `false` would drop a real delivery for good, and a step that dies has not used its message up.
 */
export const fromReceiver = ({
  root,
  ledger,
}: Pick<RootedHost, "root" | "ledger">): Program.Provider<typeof listener.origin> => ({
  contract: listener.origin,
  call: Effect.fnUntraced(function* () {
    const delivery = yield* ProcessLedger.currentDelivery;
    if (!delivery) return yield* Effect.die(new Error("No step's own delivery to check"));
    // (by the step's own id: a message that took the receiver's id first moved the real one to another)
    const entry = yield* ledger
      .transaction((tx) =>
        Option.getOrThrow(tx.get(InboxLedger.streamOf(delivery.name), EntryId.make(delivery.id))),
      )
      .pipe(Effect.orDie);
    if (entry.type !== "addressed") return false;
    const { send } = Schema.decodeUnknownSync(ProcessLedger.Addressed, strict)(entry.body);
    // (whom it is for needs no look: a process only ever reads the sends addressed to its own id)
    return send.issuer === root && send.local.startsWith(RECEIVED);
  }),
});

/** Who asked: the outermost job, or, when no job sent the message, the person or agent who did. */
export type Asker = { readonly job: string } | { readonly sender: Schema.Json };

const startOf = Schema.decodeUnknownSync(Schema.toCodecJson(ProcessLedger.Starting));

/**
 * Who asked, out of a saved message: a script and all its steps are one job, as for its paid turns, and a job keeps its id over its lives. A
 * room's flow and the root program are no jobs, since they pass on what many say, so then it is the first sender, without the key it came by.
 * None for an entry that is not an addressed message. `streams` are those of every process, and `tx` reads their start rows, so a job or a step
 * that ended is found too.
 */
export const findAsker = (
  tx: Pick<Transaction, "get">,
  streams: ReadonlyArray<string>,
  entry: Pick<Entry, "type" | "body">,
): Asker | undefined => {
  if (entry.type !== "addressed") return;
  const { send, senders } = Schema.decodeUnknownSync(ProcessLedger.Addressed, strict)(entry.body);
  const started = (id: string) => {
    const key = EntryId.make("starting:" + id);
    for (const stream of streams) {
      const row = Option.getOrUndefined(tx.get(stream, key));
      if (row !== undefined) return startOf(row.body);
    }
    return undefined;
  };
  let job: string | undefined;
  // (a prompt's issuer has no start, so the walk ends before it begins)
  for (let at = started(send.issuer); at !== undefined;) {
    if (ProcessLedger.isShared(at.process) || at.process === "root") break;
    job = at.id;
    at = at.parent?.id === undefined ? undefined : started(at.parent.id);
  }
  return job === undefined ? { sender: senders[0] } : { job };
};

/**
 * Tells the listener whether its step's own message is from the one who asked for this watch: the two saved messages have the same asker. So
 * it holds for every watch that was ever saved. A Ledger failure is a defect: a `false` would drop a real `cancel` for good.
 */
export const fromAsker = ({
  ledger,
}: Pick<RootedHost, "ledger">): Program.Provider<typeof listener.fromAsker> => ({
  contract: listener.fromAsker,
  call: Effect.fnUntraced(function* ({ watch }) {
    const delivery = yield* ProcessLedger.currentDelivery;
    if (!delivery) return yield* Effect.die(new Error("No step's own delivery to check"));
    const streams = yield* Stream.runCollect(ledger.streams("processes/")).pipe(Effect.orDie);
    const inbox = InboxLedger.streamOf(delivery.name);
    return yield* ledger
      .transaction((tx) => {
        const mine = findAsker(
          tx,
          streams,
          Option.getOrThrow(tx.get(inbox, EntryId.make(delivery.id))),
        );
        const asked = Option.getOrUndefined(tx.get(inbox, EntryId.make(watch)));
        return mine !== undefined && asked !== undefined
          ? Equal.equals(mine, findAsker(tx, streams, asked))
          : false;
      })
      .pipe(Effect.orDie);
  }),
});

/** The origin of a host that does not say who it sends as: it cannot vouch for a delivery, so none counts, and each one is warned of. */
const noReceiver: Program.Provider<typeof listener.origin> = {
  contract: listener.origin,
  call: () =>
    Effect.logWarning(
      "A webhook delivery was ignored: the listener's host has no root to check it by",
    ).pipe(Effect.as(false)),
};

const deliveredOf = Schema.encodeSync(Schema.toCodecJson(listener.Delivered));

/**
 * The repository's listener, as the webhook receiver knows it, over the process that holds `name` in this project. `hear` succeeds once the
 * delivery is saved in that process's inbox, and a redelivery finds the first save by its id. The log names only why one was not saved.
 */
export const hearing = Effect.fnUntraced(function* (
  runner: Pick<Runner<readonly []>, "send">,
  ledger: Ledger["Service"],
  name: typeof Process.Name.Type,
): Effect.fn.Return<Listener, never, SendDoor> {
  const door = yield* SendDoor;
  const notSaved = (why: string) =>
    Effect.andThen(
      Effect.logWarning("A webhook delivery was not saved", why),
      Effect.fail(new NotSaved()),
    );
  return {
    hear: ({ id, repository, delivery, body }) =>
      Effect.gen(function* () {
        const described = yield* describe(repository, delivery, body);
        if (Option.isNone(described)) return;
        const found = yield* ledger
          .transaction((tx) => ProcessLedger.registration(tx, name))
          .pipe(Effect.catch(({ _tag }) => notSaved(_tag)));
        const holder = Option.getOrUndefined(Result.getSuccess(found))?.holder;
        if (!holder) return yield* notSaved("NoListener");
        yield* runner
          .send({ name, id: holder.id }, id, {
            _tag: "delivered",
            data: deliveredOf(described.value),
          })
          .pipe(Effect.catch(({ reason }) => notSaved(reason)));
      }).pipe(Effect.provideService(SendDoor, door)),
  };
});

/**
 * Tells the process that holds `name` to catch up each time a life of it begins, for as long as the scope is open: after the project host opens,
 * and after its supervisor started it again. A life may have missed deliveries and may have left reads unfinished, which `again` says.
 *
 * It only follows the facts the project host writes, so it starts and wakes nothing: a process that ended has no new life to tell. The message
 * carries the life's own id, so telling a life twice is one message.
 */
export const catchingUp = Effect.fnUntraced(function* (
  runner: Pick<Runner<readonly []>, "send">,
  ledger: Ledger["Service"],
  name: typeof Process.Name.Type,
  values: Pick<Values, "answerRetry">,
) {
  const door = yield* SendDoor;
  const facts = ProcessLedger.streamOf(name);
  const spaced = Schedule.spaced(span(values.answerRetry));
  const started = Schema.decodeUnknownOption(ProcessLedger.Started);
  let after = Revision.make(0);

  const tell = Effect.fnUntraced(function* (body: Schema.Json) {
    const life = Option.getOrUndefined(started(body));
    if (life?.id === undefined) return;
    yield* runner
      .send({ name, id: life.id }, Program.DeliveryId.make("life:" + life.pid), {
        _tag: "catch_up",
        data: { again: true },
      })
      .pipe(
        Effect.provideService(SendDoor, door),
        Effect.tapError(({ reason }) =>
          Effect.logWarning("The listener was not told to catch up", reason),
        ),
        Effect.retry({ while: ({ reason }) => reason === "unavailable", schedule: spaced }),
        // (any other refusal is for good: the process ended, or this sender may not tell it)
        Effect.ignore,
      );
  });

  const follow = Effect.gen(function* () {
    // Of the lives that began before this look, only the newest can still run.
    const missed = yield* Stream.runCollect(ledger.read(facts, after));
    const newest = missed.findLast(({ body }) => Option.isSome(started(body)));
    if (newest !== undefined) yield* tell(newest.body);
    after = missed.at(-1)?.revision ?? after;
    yield* ledger.follow(facts, after).pipe(
      Stream.runForEach(({ body, revision }) =>
        Effect.andThen(
          tell(body),
          Effect.sync(() => {
            after = revision;
          }),
        ),
      ),
    );
  });
  yield* follow.pipe(
    Effect.catchCause((cause) =>
      Effect.logWarning("The listener's lives could not be followed", cause),
    ),
    Effect.repeat(spaced),
    Effect.forkScoped,
  );
});

/**
 * Has the App's failed deliveries sent again, in the background. One pass runs at a time and at most one more waits, since a pass that has not
 * begun covers all that a later request could want. How far the passes got is kept here, so it outlives the listener's own lives.
 */
const redelivering = Effect.fnUntraced(function* (github: GitHub["Service"], values: Values) {
  const scope = yield* Effect.scope;
  const { pass } = yield* redeliverer({
    window: span(values.redeliverWindow),
    overlap: span(values.redeliverOverlap),
    pause: span(values.redeliverPause),
    timeout: span(values.readTimeout),
  }).pipe(Effect.provideService(GitHub, github));
  const turn = Semaphore.makeUnsafe(1);
  let waiting = false;
  const run = Effect.suspend(() => {
    waiting = false;
    return pass;
  }).pipe(
    Effect.catchCause((cause) =>
      Effect.logWarning(
        "The failed webhook deliveries were not all asked for again",
        Option.match(Cause.findErrorOption(cause), {
          onNone: () => "a defect",
          onSome: ({ _tag }) => _tag,
        }),
      ),
    ),
  );
  return {
    contract: listener.redeliver,
    call: () =>
      Effect.suspend(() => {
        if (waiting) return Effect.void;
        waiting = true;
        return turn.withPermits(1)(run).pipe(Effect.forkIn(scope), Effect.asVoid);
      }),
  } satisfies Program.Provider<typeof listener.redeliver>;
});

/**
 * The listener's program for a project host, and what it needs from this one. `github` is the App's own login, or an installation's: with it, a
 * catch-up also has the App's failed webhook deliveries sent again.
 */
export const installListener = Effect.fn("fabrikalfa.listener.install")(function* (
  pack: Effect.Success<ReturnType<typeof buildPacks>>,
  values: Values,
  github?: GitHub["Service"],
) {
  const chosen = yield* pack.inspect("/packs/fabrika", "listener");
  const place = chosen.read;
  const loaded = yield* pack.resolve(chosen);
  if (!Pack.matches(loaded, listener)) return yield* new PackRefused({ reason: "mismatch" });
  const { program, version, name: registration } = loaded;
  const services = Effect.fnUntraced(function* (
    project: ProjectHost & Partial<Pick<RootedHost, "root">>,
  ) {
    const { ledger, bind, root, messageBytes = jointBytes } = project;
    const scope = yield* Effect.scope;
    const host = yield* CodeHost.CodeHost;
    /** The tokens of the reads in work here. The project host sends a waiting read again on each wake. */
    const working = new Set<string>();
    const names = new Map<typeof Process.Id.Type, typeof Process.Name.Type>();
    const askerOf = answering(ledger, { project: place.project, place: place.computer }, loaded);
    const redeliver = github && (yield* redelivering(github, values));

    const nameOf = Effect.fnUntraced(function* (id: typeof Process.Id.Type) {
      const known = names.get(id);
      if (known !== undefined) return known;
      const found = (yield* ProcessLedger.registrationsOn(ledger)).find(
        ({ holder }) => holder?.id === id,
      )?.holder?.process;
      if (found !== undefined) names.set(id, found);
      return found;
    });

    /** Offers an answer once, as the one who asked for the watch: true ends the work, false asks for another try. */
    const offer = Effect.fnUntraced(function* (
      token: string,
      { watch, request }: One,
      message: Schema.Json,
    ) {
      const asker = yield* askerOf(watch);
      // Nobody waits for an answer to a process that ended.
      if (asker._tag === "Gone") return true;
      if (!isOpening(asker.message, request)) {
        yield* Effect.logWarning("A listener's read does not match its watch request");
        return true;
      }
      // One who lost access is refused here, and may have it again at a later try.
      const original = yield* bind(registration, version, watch, asker.message);
      return yield* original.answer(yield* keyOf(token, watch, message), message);
    });

    /** Tries each of these in turn until one is done, and then all of them again: a failed or refused try is said, and the next one follows. */
    const insist = <E>(...ways: ReadonlyArray<Effect.Effect<boolean, E>>) =>
      Effect.gen(function* () {
        for (const way of ways) {
          const done = yield* way.pipe(
            Effect.tap((done) =>
              done ? Effect.void : Effect.logWarning("A listener's answer waits"),
            ),
            Effect.catchCause((cause) =>
              Effect.logWarning("A listener's answer was not taken", cause).pipe(Effect.as(false)),
            ),
          );
          if (done) return true;
        }
        return false;
      }).pipe(
        Effect.repeat({
          until: (done) => done,
          schedule: Schedule.spaced(span(values.answerRetry)),
        }),
      );

    const work = Effect.fnUntraced(function* (asked: Asked) {
      const { read, request, token } = asked;
      const one = { watch: read.watch, request };
      const message = messageOf(asked, yield* reply(request, values));
      yield* insist(
        offer(token.id, one, message).pipe(
          // The project may hold less than `listener.answer-bytes` lets through. Offered again, it would be refused again.
          Effect.catchIf(isTooLarge, () => offer(token.id, one, messageOf(asked, none("tooMany")))),
        ),
      );
    });

    /**
     * The watches of a joint read by who asked for them, each asker's together. A reply goes to the listener under one asker's access, so it holds
     * the answers of that one's watches only. A watch this process holds no request of is in no group, and is not read here.
     */
    const byAsker = Effect.fnUntraced(function* (watches: ReadonlyArray<One>) {
      const id = yield* ProcessLedger.Recipient;
      const name = id && (yield* nameOf(id));
      if (!name) return [];
      const entries = yield* ledger.transaction((tx) =>
        watches.map(({ watch }) =>
          Option.getOrUndefined(tx.get(InboxLedger.streamOf(name), EntryId.make(watch))),
        ),
      );
      const groups: Array<{ readonly identity: unknown; readonly own: Array<One> }> = [];
      for (const [n, one] of watches.entries()) {
        const entry = entries[n];
        if (!entry || !opened(entry, id, one.request)) continue;
        const identity = entry.metadata["identity"];
        const group = groups.find((each) => Equal.equals(each.identity, identity));
        if (group === undefined) groups.push({ identity, own: [one] });
        else group.own.push(one);
      }
      return groups.map(({ own }) => own);
    });

    /**
     * Answers a joint read once, through the first of its askers that the project host takes it from. There is more than one only
     * when two askers' numbers are equal. An offer that fails goes on to the next asker, so one who lost access before a reply was saved holds back
     * no other. After it was saved, one still does (https://github.com/kamp-us/tea-fabrika/issues/4175). The token takes one answer, so an offer that
     * was saved after all does no harm.
     */
    const workJoint = Effect.fnUntraced(function* (asked: JointAsked) {
      let askers: ReadonlyArray<ReadonlyArray<One>> = [];
      yield* insist(
        Effect.map(byAsker(asked.watches), (found) => {
          askers = found;
          return true;
        }),
      );
      if (askers.length === 0)
        return yield* Effect.logWarning("A listener's joint read matches no watch request");
      const limit = Math.min(jointBytes, messageBytes);
      const all = yield* jointRead(askers.flat(), values);
      yield* insist(
        ...askers.map((own) => {
          const names = new Set(own.map(({ watch }) => watch));
          const told = all.filter(({ watch }) => names.has(watch));
          return offer(asked.token.id, own[0]!, jointMessage(asked, told, limit));
        }),
      );
    });

    /** Does the work of a read here, once for each token, and does not wait for it. */
    const once =
      <A extends { readonly token: { readonly id: string } }, R>(
        run: (asked: A) => Effect.Effect<void, never, R | CodeHost.CodeHost>,
      ) =>
      (asked: A) =>
        Effect.suspend(() => {
          const key = asked.token.id;
          if (working.has(key)) return Effect.void;
          working.add(key);
          return run(asked).pipe(
            Effect.provideService(CodeHost.CodeHost, host),
            Effect.ensuring(Effect.sync(() => working.delete(key))),
            Effect.forkIn(scope),
            Effect.asVoid,
          );
        });

    return Context.make(listener.Reader, {
      contract: listener.read,
      call: once(work),
      readAll: { contract: listener.readAll, call: once(workJoint) },
      origin: root === undefined ? noReceiver : fromReceiver({ root, ledger }),
      fromAsker: fromAsker({ ledger }),
      ...(redeliver === undefined ? {} : { redeliver }),
    });
  });
  return { program, version, services };
});
