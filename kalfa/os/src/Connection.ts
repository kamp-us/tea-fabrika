import { ProjectId, Sender, SignIn, type Signer } from "@kalfa/identity";
import * as Identity from "@kalfa/identity/ledger";
import { Format, Transport } from "@kalfa/transport";
import { type Duration, Effect, Equal, Fiber, Predicate, Queue, Schema, Semaphore } from "effect";
import { Socket } from "effect/socket";

import { Binding, type ProjectHost, Reply, Submission } from "./Gateway.ts";
import type { Prepared } from "./Preparation.ts";
import { access, ConnectionFailed, failed, strict, trust } from "./ProjectFile.ts";

const Challenge = Schema.Struct({ project: ProjectId, challenge: SignIn.Challenge });
const Answer = Schema.TaggedUnion({ SignedIn: { binding: Binding }, Refused: {} });
const versions = [1];
const text = (frame: string | Uint8Array) =>
  typeof frame === "string" ? frame : new TextDecoder().decode(frame);
const request = Schema.fromJsonString(Submission);
const response = Schema.fromJsonString(Reply);
const temporary = failed("temporary");
const transient = new Set([
  "ECONNREFUSED",
  "EHOSTUNREACH",
  "ENETUNREACH",
  "ETIMEDOUT",
  "ECONNRESET",
  "EAI_AGAIN",
  "ENOTFOUND",
  "EPIPE",
]);
function classify(error: unknown): ConnectionFailed {
  if (Schema.is(ConnectionFailed)(error)) return error;
  if (Predicate.isTagged(error, "Stalled")) return temporary(error);
  if (!Socket.isSocketError(error)) return failed("unknown")(error);
  const reason = error.reason;
  if (reason._tag === "SocketCloseError")
    return [1000, 1001, 1006, 1012, 1013].includes(reason.code) ? temporary(error) : trust(error);
  if (reason._tag === "SocketOpenError" && reason.kind === "Timeout") return temporary(error);
  if (reason._tag === "SocketReadError" && Predicate.isTagged(reason.cause, "Stalled"))
    return temporary(error);
  const event = reason.cause;
  const source = Predicate.hasProperty(event, "error") ? event.error : event;
  if (Predicate.hasProperty(source, "code") && typeof source.code === "string") {
    if (transient.has(source.code)) return temporary(error);
    if (/CERT|TLS|ISSUER|SELF_SIGNED|SIGNATURE|X509/u.test(source.code)) return trust(error);
  }
  return failed("unknown")(error);
}

// Read a single hello before entering the submission loop. Even frames in
// the same pull are never passed back to accept.
export const gateway = Effect.fnUntraced(
  function* (host: ProjectHost, socket: Socket.Socket, ping: Duration.Duration) {
    const reader = yield* socket.reader;
    const writer = yield* socket.writer;
    const issue = yield* Identity.signIn.issue;
    yield* writer.write(
      yield* Transport.challenge(Challenge)({ project: host.project, challenge: issue }),
    );
    const [first, ...rest] = yield* reader.pull;
    const hello = yield* Transport.accept({ versions, hello: SignIn.Proof })(text(first));
    const answer = yield* host.authenticate(hello.proof, issue).pipe(
      Effect.map((binding) => Answer.cases.SignedIn.make({ binding })),
      Effect.catchTag("ConnectionFailed", (error) =>
        error.reason === "access"
          ? Effect.succeed(Answer.cases.Refused.make({}))
          : Effect.fail(error),
      ),
    );
    yield* writer.write(yield* Transport.answer(Answer)({ version: hello.version, ping, answer }));
    if (answer._tag === "Refused") return yield* access();
    const frames = yield* Transport.pingFrames;
    // One reader can answer pings while one worker waits for a target. The
    // client waits for each reply, so a full queue means an invalid pipeline.
    const requests = yield* Queue.dropping<Submission>(1);
    const receive = Effect.fnUntraced(function* (value: string | Uint8Array) {
      const frame = text(value);
      if (frame === frames.ping) return yield* writer.write(frames.pong);
      const submit = yield* Schema.decodeUnknownEffect(
        request,
        strict,
      )(frame).pipe(Effect.mapError(access));
      if (!(yield* Queue.offer(requests, submit))) return yield* access();
    });
    const read = Effect.gen(function* () {
      for (const frame of rest) yield* receive(frame);
      for (;;) for (const frame of yield* reader.pull) yield* receive(frame);
    });
    const respond = Effect.gen(function* () {
      for (;;) {
        const outcome = yield* host.submit(answer.binding, yield* Queue.take(requests));
        yield* writer.write(Schema.encodeSync(response)(outcome));
      }
    });
    return yield* Effect.raceFirst(read, respond);
  },
  Effect.mapError(classify),
  Effect.provide(Format.layerJsonRpc),
);

export const connect = Effect.fnUntraced(
  function* (socket: Socket.Socket, p: Prepared, signer: Signer<ConnectionFailed, never>) {
    if (signer.key !== p.key) return yield* access();
    const link = yield* Transport.connect({
      versions,
      features: [],
      challenge: Challenge,
      answer: Answer,
      hello: {
        schema: SignIn.Proof,
        make: ({ project, challenge }) =>
          project === p.project ? SignIn.prove(project, challenge, signer) : Effect.fail(trust()),
      },
    }).pipe(Effect.provideService(Socket.Socket, socket));
    if (link.answer._tag === "Refused") return yield* access();
    const { binding } = link.answer;
    const expected = Sender.cases.computer.make({ key: p.key, actsFor: p.human });
    if (
      binding.project !== p.project ||
      binding.issuer !== p.issuer ||
      binding.grant !== p.grant ||
      !Equal.equals(binding.sender, expected)
    )
      return yield* trust();
    const replies = yield* Queue.bounded<typeof Reply.Type, ConnectionFailed>(1);
    const reader = yield* link.socket.reader;
    const writer = yield* link.socket.writer;
    const pump = Effect.gen(function* () {
      for (;;)
        for (const frame of yield* reader.pull) {
          const reply = yield* Schema.decodeUnknownEffect(
            response,
            strict,
          )(text(frame)).pipe(Effect.mapError(trust));
          yield* Queue.offer(replies, reply);
        }
    }).pipe(
      Effect.mapError(classify),
      Effect.tapError((error) => Queue.fail(replies, error)),
    );
    const running = yield* Effect.forkScoped(pump);
    const permit = yield* Semaphore.make(1);
    const submit = Effect.fnUntraced(
      function* (value: Submission) {
        const frame = yield* Schema.encodeEffect(
          request,
          strict,
        )(value).pipe(Effect.mapError(access));
        yield* writer.write(frame).pipe(Effect.mapError(classify));
        return yield* Queue.take(replies);
      },
      Effect.onInterrupt(() => writer.write(new Socket.CloseEvent(1000)).pipe(Effect.ignore)),
      permit.withPermit,
    );
    return { binding, submit, serve: Fiber.join(running) };
  },
  Effect.mapError(classify),
  Effect.provide(Format.layerJsonRpc),
);
export type Link = Effect.Success<ReturnType<typeof connect>>;
