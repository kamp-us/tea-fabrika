/**
 * The Ledger object's connections: the gateway's three handlers that sign a connection in with the app's sign-in, then answer the remote ledger's wire on it
 * against the object's own Ledger (decision 1878). The object sleeps between frames, so all a connection holds lives in its note: waiting for its hello,
 * signed in, or opened on a log.
 *
 * **Details**
 *
 * A call runs inside its frame's handler, one frame at a time per connection, so the shared step's rules are kept here as Node's `serve` keeps them. Only a
 * wait and a follow do not: a wait that is not ready parks a row for the connection's reader and sends nothing, and a follow saves a row whose entries are
 * pushed after each write, so nothing waits in the object and it can sleep. An `Interrupt` of a follow takes its row out. Closing a connection takes its
 * reader's rows out.
 */
import { Format, type FormatError, Transport } from "@kalfa/transport";
import {
  CloseCode,
  CloseReason,
  type Connection,
  ConnectionId,
  type Gateway,
  type Hibernation,
  type NoteError,
  serve,
  Target,
} from "@kalfa/transport/cloudflare";
import { Effect, Exit, Layer, Option, Result, Schema, Stream } from "effect";

import type { Revision } from "../../Entry.ts";
import { RemoteLedger } from "../../Ledger.ts";
import { answer } from "../../transport/internal/answer.ts";
import { decide, event, type Readers } from "../../transport/internal/step.ts";
import { Answer, type Call, Log, Refd, Sent } from "../../transport/internal/wire.ts";
import { PING, type SignIn, VERSIONS } from "../../transport/SignIn.ts";
import { ParkedWaits } from "../Parked.ts";
import { Follows } from "./following.ts";
import { Leaving } from "./parking.ts";
import { readerOf } from "./readers.ts";

/**
 * Pushes one answer, a `Wake` or a follow's `Line`, to the connection of this id, as a value frame: a connection that is gone gets nothing, and the push still
 * succeeds. It goes by the connection's id, never by a tag: a page follows more streams than the tags a connection may carry.
 */
export const pushAnswer = (
  gateway: Gateway["Service"],
  id: string,
  answer: Answer,
): Effect.Effect<void, FormatError> =>
  gateway.push(Target.cases.connection.make({ id: ConnectionId.make(id) }), Answer, answer);

/** A schema that needs no service to read or write: what the note and the hello's values are. */
export type Plain = Schema.Top & {
  readonly DecodingServices: never;
  readonly EncodingServices: never;
};

/** The logs the class serves: the app's own. The span log has no home on Cloudflare yet, so an `Open` for it ends the connection. */
const SERVED: ReadonlySet<Log> = new Set(["app"]);

/**
 * A connection's note: waiting for its hello, with its challenge as the app's schema writes it to JSON, signed in, or opened on a log. One value, so no state
 * mixes two.
 */
const Note = Schema.Union([
  Schema.TaggedStruct("Challenged", { challenge: Schema.Json }),
  Schema.TaggedStruct("SignedIn", {}),
  Schema.TaggedStruct("Opened", { log: Log }),
]);

type Held = Connection<typeof Note.Type>;

/** Transport's own refusal: a hello that does not fit, or no shared version. */
const REFUSED = CloseCode.make(4000);

/** The app has said its piece: a refused sign-in, or a connection that named no log this object serves. */
const DONE = CloseCode.make(1000);

/**
 * The gateway of the Ledger object's connections, signed in by `signIn`: on `open` a fresh challenge, kept in the note; on the first frame the hello,
 * checked against the object's own Ledger; on every frame after it, the remote ledger's wire, by the shared step. It needs the platform's sockets, the
 * object's Ledger, its parked waits, its follows and how a reader leaves them.
 */
export const gateway = <C extends Plain, P extends Plain, A extends Plain>(
  signIn: SignIn<C, P, A>,
): Layer.Layer<Gateway, never, Hibernation | RemoteLedger | ParkedWaits | Follows | Leaving> =>
  Layer.unwrap(
    Effect.gen(function* () {
      const format = yield* Format;
      const challengeJson = Schema.toCodecJson(signIn.challenge);
      const writeChallenge = Schema.encodeEffect(challengeJson);
      const readChallenge = Schema.decodeUnknownEffect(challengeJson);
      const readJson = Schema.decodeUnknownResult(format.codecFor(Schema.Json));
      const read: Readers = {
        sent: Schema.decodeUnknownResult(format.codecFor(Sent)),
        refd: Schema.decodeUnknownResult(format.codecFor(Refd)),
      };

      /** One answer of the wire, written as a value frame and sent. */
      const reply = (connection: Held) => (value: Answer) =>
        Transport.encode(Answer)(Stream.succeed(value)).pipe(
          Stream.runForEach(connection.send),
          Effect.orDie,
        );

      /** A call against the object's Ledger, its answers sent inside this frame. A wait that is not ready parks the connection's reader and sends nothing. */
      const run = (connection: Held, call: Call) =>
        Effect.gen(function* () {
          // A follow is a saved row: what it is behind on is pushed now and after each write, so nothing waits in the object for it.
          if (call._tag === "Follow") {
            const follows = yield* Follows;
            const followed = yield* Effect.exit(
              // oxlint-disable-next-line fabrika/no-type-assertions -- edge: a wire's number handed on unbranded, for the follow's own check
              follows.follow(
                readerOf(connection.id),
                call.ref,
                call.stream,
                call.after as Revision,
              ),
            );

            if (Exit.isFailure(followed)) {
              return yield* reply(connection)({
                _tag: "Ended",
                ref: call.ref,
                exit: Exit.failCause(followed.cause),
              });
            }

            return;
          }

          if (call._tag !== "Wait") {
            return yield* Stream.runForEach(answer(yield* RemoteLedger, call), reply(connection));
          }

          const parked = yield* ParkedWaits;
          // oxlint-disable-next-line fabrika/no-type-assertions -- edge: a wire's number handed on unbranded, for the parked wait's own check
          const waited = yield* Effect.exit(
            parked.wait(readerOf(connection.id), call.stream, call.after as Revision),
          );

          if (Exit.isFailure(waited)) {
            return yield* reply(connection)({
              _tag: "Waited",
              ref: call.ref,
              exit: Exit.failCause(waited.cause),
            });
          }

          if (waited.value._tag === "Ready") {
            yield* reply(connection)({
              _tag: "Waited",
              ref: call.ref,
              exit: Exit.succeed(waited.value.revision),
            });
          }
        });

      /** The hello: Transport's refusals close with 4000, the app's check answers, and a refused sign-in closes with 1000 once its answer is sent. */
      const hello = (connection: Held, frame: string, saved: Schema.Json) =>
        Effect.gen(function* () {
          // The challenge was written by this schema in `open`: one that does not read back is no note this gateway saved.
          const challenge = yield* Effect.orDie(readChallenge(saved));
          const greeted = yield* Effect.result(
            Transport.accept({ versions: VERSIONS, hello: signIn.proof })(frame),
          );

          if (Result.isFailure(greeted)) {
            const refusal = greeted.failure;

            if (refusal._tag === "NoSharedVersion") {
              yield* connection.send(yield* Transport.answer(signIn.answer)(refusal));
            }

            return yield* connection.close(REFUSED, CloseReason.make(refusal._tag));
          }

          const signed = yield* signIn.check(greeted.success.proof, challenge);
          const written = yield* Transport.answer(signIn.answer)({
            version: greeted.success.version,
            ping: PING,
            answer: signed.answer,
          });

          if (signed._tag === "Refused") {
            yield* connection.send(written);

            return yield* connection.close(DONE);
          }

          yield* connection.save({ _tag: "SignedIn" });
          yield* connection.send(written);
        });

      /** A frame after the sign-in, by the shared step: a frame that is no value of the wire is dropped. */
      const value = (connection: Held, frame: string, opened: Option.Option<Log>) =>
        Effect.gen(function* () {
          const notification = yield* Effect.result(format.read(frame));
          const json =
            Result.isSuccess(notification) && notification.success.method === "value"
              ? readJson(notification.success.value)
              : Result.fail(undefined);

          if (Result.isFailure(json)) {
            return yield* event("ledger.serve.dropped");
          }

          const step = decide(SERVED, opened, json.success, read);

          switch (step._tag) {
            case "Open":
              return yield* connection.save({ _tag: "Opened", log: step.log });
            case "End":
              yield* event("ledger.serve.refused");

              return yield* connection.close(DONE);
            case "Run":
              return yield* run(connection, step.call);
            case "Answer":
              return yield* reply(connection)(step.answer);
            case "Drop":
              return yield* event("ledger.serve.dropped");
            // A read already ended in its own frame, and a parked wait's row is the reader's: a wake for a wait the client let go is the client's to drop. A
            // follow's row is the follow's own, so it is taken out; an Interrupt for no follow takes nothing, and a failure to take one is dropped, as the
            // stopped call has no answer.
            case "Stop":
              return yield* Effect.flatMap(Follows, (follows) =>
                follows.stop(readerOf(connection.id), step.ref),
              ).pipe(Effect.ignore);
            case "Nothing":
              return;
          }
        });

      return serve<
        typeof Note,
        NoteError | FormatError,
        Format | RemoteLedger | ParkedWaits | Follows | Leaving
      >({
        note: Note,
        open: (connection) =>
          Effect.gen(function* () {
            const challenge = yield* signIn.issue;

            yield* connection.save({
              _tag: "Challenged",
              challenge: yield* Effect.orDie(writeChallenge(challenge)),
            });
            yield* connection.send(yield* Transport.challenge(signIn.challenge)(challenge));
          }),
        frame: (connection, frame) =>
          Effect.gen(function* () {
            const note = yield* connection.note;

            if (Option.isNone(note)) {
              // `open` saves the challenge before any frame can come: a connection with no note was never opened here.
              return yield* Effect.die(new Error("a connection with no note"));
            }

            switch (note.value._tag) {
              case "Challenged":
                return yield* hello(connection, frame, note.value.challenge);
              case "SignedIn":
                return yield* value(connection, frame, Option.none());
              case "Opened":
                return yield* value(connection, frame, Option.some(note.value.log));
            }
          }),
        // A failure is dropped. A parked row left behind wakes once, finds no connection, and is gone. A follow row left behind stays, read and pushed to
        // no one after each write to its stream, until https://github.com/kamp-us/tea-fabrika/issues/3354 takes it out.
        closed: (connection) =>
          Effect.flatMap(Leaving, (leaving) => leaving.leave(readerOf(connection.id))).pipe(
            Effect.ignore,
          ),
      });
    }),
  ).pipe(Layer.provide(Format.layerJsonRpc));
