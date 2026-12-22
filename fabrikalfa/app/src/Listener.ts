/**
 * Answers the Fabrika listener's reads over the project's code host. Each read the listener asks is read once, then its answer is offered
 * until the project host takes it, so no read is left waiting. It also hands the listener the webhook deliveries its receiver checked, and
 * tells it which of its messages those are. When a delivery was missed, it asks GitHub to send it again, and it tells each new life of the
 * listener to catch up.
 */
import { CodeHost, type Errors, Subject } from "@kalfa/codehost";
import { describe, redeliverer } from "@kalfa/codehost/github/webhook";
import { Setting, type SettingGroup } from "@kalfa/config";
import * as listener from "@kalfa/fabrika/listener";
import { GitHub } from "@kalfa/github";
import { child, EntryId, EntryName, type Ledger, Revision } from "@kalfa/ledger";
import { Pack, PackRefused, SendDoor, SendFailed } from "@kalfa/os";
import type { ProjectHost, RootedHost, Runner } from "@kalfa/os/node";
import { type Process, Program, Tool } from "@kalfa/program";
import { InboxLedger, ProcessLedger } from "@kalfa/program/ledger";
import {
  Cause,
  Context,
  Effect,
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
    return encoder.encode(JSON.stringify(answer)).length > values.answerBytes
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

/** Whether a stored inbox entry is the watch request a read says it is for, sent to this process. */
const opened = (
  entry: { readonly type: string; readonly body: Schema.Json },
  id: typeof Process.Id.Type,
  request: listener.WatchRequest,
) => {
  if (entry.type !== "addressed") return;
  const mail = Schema.decodeUnknownOption(ProcessLedger.Addressed, strict)(entry.body);
  if (Option.isNone(mail) || mail.value.to.id !== id) return;
  const { message } = mail.value;
  const sent = Schema.decodeUnknownOption(Watching)(message);
  return Option.isSome(sent) && sameRequest(sent.value.data, request) ? message : undefined;
};

/** One answer's id: the read's token and the message's hash, so a read answered differently after a restart is a new send, not a conflict. */
const keyOf = (token: string, message: Schema.Json) =>
  Effect.map(sha256(JSON.stringify(message)), (hash) =>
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
  const loaded = yield* pack.resolve(yield* pack.inspect("/packs/fabrika", "listener"));
  if (!Pack.matches(loaded, listener)) return yield* new PackRefused({ reason: "mismatch" });
  const { program, version, name: registration } = loaded;
  const services = Effect.fnUntraced(function* (
    project: ProjectHost & Partial<Pick<RootedHost, "root">>,
  ) {
    const { ledger, bind, root } = project;
    const scope = yield* Effect.scope;
    const host = yield* CodeHost.CodeHost;
    /** The tokens of the reads in work here. The project host sends a waiting read again on each wake. */
    const working = new Set<string>();
    const names = new Map<typeof Process.Id.Type, typeof Process.Name.Type>();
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

    /** Offers an answer once: true ends the work, false asks for another try. */
    const offer = Effect.fnUntraced(function* (asked: Asked, message: Schema.Json) {
      const { read, request, token } = asked;
      const id = yield* ProcessLedger.Recipient;
      const name = id && (yield* nameOf(id));
      if (!name) return true;
      const entry = yield* ledger.transaction((tx) => {
        const history = Result.getOrThrow(ProcessLedger.registration(tx, name, id));
        const { holder, life } = history;
        const ended =
          holder?.id !== id ||
          holder.program !== registration ||
          holder.version !== version ||
          life.closing ||
          (life.started !== undefined && life.fate._tag === "gone");
        return ended
          ? "ended"
          : Option.getOrUndefined(tx.get(InboxLedger.streamOf(name), EntryId.make(read.watch)));
      });
      // Nobody waits for an answer to a process that ended.
      if (entry === "ended") return true;
      // `bind` compares the whole stored message, which a rebuilt one need not equal: it may hold a key the listener does not know.
      const stored = entry && opened(entry, id, request);
      if (stored === undefined) {
        yield* Effect.logWarning("A listener's read does not match its watch request");
        return true;
      }
      const original = yield* bind(registration, version, read.watch, stored);
      return yield* original.answer(yield* keyOf(token.id, message), message);
    });

    const work = Effect.fnUntraced(function* (asked: Asked) {
      const message = messageOf(asked, yield* reply(asked.request, values));
      yield* offer(asked, message).pipe(
        // The project may hold less than `listener.answer-bytes` lets through. Offered again, it would be refused again.
        Effect.catchIf(isTooLarge, () => offer(asked, messageOf(asked, none("tooMany")))),
        Effect.tap((done) => (done ? Effect.void : Effect.logWarning("A listener's answer waits"))),
        Effect.catchCause((cause) =>
          Effect.logWarning("A listener's answer was not taken", cause).pipe(Effect.as(false)),
        ),
        Effect.repeat({
          until: (done) => done,
          schedule: Schedule.spaced(span(values.answerRetry)),
        }),
      );
    });

    return Context.make(listener.Reader, {
      contract: listener.read,
      call: (asked) =>
        Effect.suspend(() => {
          const key = asked.token.id;
          if (working.has(key)) return Effect.void;
          working.add(key);
          return work(asked).pipe(
            Effect.provideService(CodeHost.CodeHost, host),
            Effect.ensuring(Effect.sync(() => working.delete(key))),
            Effect.forkIn(scope),
            Effect.asVoid,
          );
        }),
      origin: root === undefined ? noReceiver : fromReceiver({ root, ledger }),
      ...(redeliver === undefined ? {} : { redeliver }),
    });
  });
  return { program, version, services };
});
