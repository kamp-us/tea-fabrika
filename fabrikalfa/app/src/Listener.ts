/**
 * Answers the Fabrika listener's reads over the project's code host. Each read the listener asks is read once, then its answer is offered
 * until the project host takes it, so no read is left waiting.
 */
import { CodeHost, type Errors, Subject } from "@kalfa/codehost";
import { Setting, type SettingGroup } from "@kalfa/config";
import * as listener from "@kalfa/fabrika/listener";
import { child, EntryId, EntryName } from "@kalfa/ledger";
import { Pack, PackRefused } from "@kalfa/os";
import type { ProjectHost } from "@kalfa/os/node";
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
  Result,
  Schedule,
  Schema,
} from "effect";
import { Digest } from "effect/crypto";

import type { buildPacks } from "./Packs.ts";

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
 * The largest answer a watch gets. The listener saves every answer and one of its steps writes it three times, so the default is a tenth
 * of the Ledger's limit for one entry.
 */
export const answerBytes = Setting.make(
  "listener.answer-bytes",
  Schema.Int.check(Schema.isGreaterThan(0)),
).pipe(
  Setting.withDefault(200_000),
  Setting.withDescription(
    "The largest answer a watch gets, in UTF-8 bytes of its JSON. A larger one is told as tooMany; it is never cut.",
  ),
);

/** The listener's settings, for an app to join into its own group. */
export const settings = [readTimeout, answerRetry, answerBytes] as const;
export type Values = SettingGroup.Values<typeof settings>;

/** What one read came to: the answer, or why there is none. */
export type Reply =
  | { readonly _tag: "answer"; readonly answer: Schema.Json }
  | { readonly _tag: "none"; readonly reason: listener.Reason };

const none = (reason: listener.Reason): Reply => ({ _tag: "none", reason });

const reasonOf = Match.typeTags<Errors.ReadError, listener.Reason>()({
  HostUnavailable: () => "unavailable",
  HostRefused: () => "refused",
  HostUnreadable: () => "unreadable",
  TooMany: () => "tooMany",
});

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
      : ({ _tag: "answer", answer } satisfies Reply);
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
  Digest.Digest.use((digest) =>
    digest.digestHex(Digest.sha256, encoder.encode(JSON.stringify(message))),
  ).pipe(
    Effect.provide(Digest.layerWebCrypto),
    Effect.map((hash) => child(EntryName.make(token), EntryId.make(hash))),
  );

type Asked = typeof listener.read.input.Type;

const messageOf = ({ read, token }: Asked, told: Reply) =>
  Schema.decodeUnknownSync(Schema.Json)({
    _tag: "@read",
    data:
      told._tag === "answer"
        ? Tool.succeed(token, { read, answer: told.answer })
        : Tool.fail(token, { read, reason: told.reason }),
  });

export const installListener = Effect.fn("fabrikalfa.listener.install")(function* (
  pack: Effect.Success<ReturnType<typeof buildPacks>>,
  values: Values,
) {
  const loaded = yield* pack.resolve(yield* pack.inspect("/packs/fabrika", "listener"));
  if (!Pack.matches(loaded, listener)) return yield* new PackRefused({ reason: "mismatch" });
  const { program, version, name: registration } = loaded;
  const services = Effect.fnUntraced(function* ({ ledger, bind }: ProjectHost) {
    const scope = yield* Effect.scope;
    const host = yield* CodeHost.CodeHost;
    /** The tokens of the reads in work here. The project host sends a waiting read again on each wake. */
    const working = new Set<string>();
    const names = new Map<typeof Process.Id.Type, typeof Process.Name.Type>();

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
    });
  });
  return { program, version, services };
});
