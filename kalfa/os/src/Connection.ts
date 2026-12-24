import { ProjectId, Sender, SignIn, type Signer } from "@kalfa/identity";
import * as Identity from "@kalfa/identity/ledger";
import { RoomId } from "@kalfa/kernel";
import { ConnectWait, Format, Transport } from "@kalfa/transport";
import {
  Context,
  Deferred,
  type Duration,
  Effect,
  Equal,
  Fiber,
  Option,
  Predicate,
  Queue,
  Schema,
  Semaphore,
  Stream,
} from "effect";
import { Socket } from "effect/socket";

import { Binding, type ProjectHost, type Submission } from "./Gateway.ts";
import { ReadsSignedOut } from "./MentionTurns.ts";
import type { Prepared } from "./Preparation.ts";
import { access, ConnectionFailed, failed, strict, trust } from "./ProjectFile.ts";
import { fingerprint, Operation, Outcome, Reply } from "./RoutingLedger.ts";
import { Operation as Share } from "./Share.ts";

/** Told of each room a wake names. A laptop with nobody to tell leaves this out, and asks for no wakes. */
export const Woken = Context.Reference<((room: string) => void) | undefined>("@kalfa/os/Woken", {
  defaultValue: () => undefined,
});
const Challenge = Schema.Struct({ project: ProjectId, challenge: SignIn.Challenge });
const Answer = Schema.TaggedUnion({ SignedIn: { binding: Binding }, Refused: {} });
const versions = [1];
/** The one frame the project sends unasked. It says a room has a new post, and nothing about the post. */
const wakes = { feature: "wakes", method: "wake", schema: Schema.Struct({ room: RoomId }) };
/** What a prompt says when it reads this word under a post. A project that does not know it pays it no heed. */
const signedOut = "signedOut";
const text = (frame: string | Uint8Array) =>
  typeof frame === "string" ? frame : new TextDecoder().decode(frame);
const Exchange = Schema.Struct({ ref: Schema.NonEmptyString, op: Operation });
const Response = Schema.Struct({
  ref: Exchange.fields.ref,
  op: Schema.Union([Operation, Schema.String]),
  outcome: Outcome,
});
const evidence = (op: Operation) =>
  op._tag === "post" || Schema.is(Share)(op) ? fingerprint(op) : op;
const encode = (format: Format["Service"], method: string, value: Schema.Json) =>
  format.write({ method, value, trace: Option.none() });
type Raw = Effect.Success<ReturnType<Format["Service"]["read"]>>;
const valued = Effect.fnUntraced(function* <A>(
  raw: Raw,
  method: string,
  schema: Schema.Codec<A, unknown>,
) {
  if (raw.method !== method) return yield* trust();
  return yield* Schema.decodeUnknownEffect(schema, strict)(raw.value).pipe(Effect.mapError(trust));
});
const decode = <A>(
  format: Format["Service"],
  method: string,
  schema: Schema.Codec<A, unknown>,
  frame: string,
) =>
  format.read(frame).pipe(
    Effect.mapError(trust),
    Effect.flatMap((raw) => valued(raw, method, schema)),
  );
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
  "EHOSTDOWN",
  "ENETDOWN",
  "EADDRNOTAVAIL",
  "ECONNABORTED",
]);
// Close codes that say nothing against the project: a normal close, going away,
// no code given, no close frame, restarting, try later. A project before 1001
// gave no code for a stop. Dialing again repeats every check. Any other code
// ends the connection as trust, so add one here only on purpose.
const away = new Set([1000, 1001, 1005, 1006, 1012, 1013]);
function classify(error: unknown): ConnectionFailed {
  if (Schema.is(ConnectionFailed)(error)) return error;
  if (Predicate.isTagged(error, "Stalled")) return temporary(error);
  if (!Socket.isSocketError(error)) return failed("unknown")(error);
  const reason = error.reason;
  if (reason._tag === "SocketCloseError")
    return away.has(reason.code) ? temporary(error) : trust(error);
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
    if (answer._tag === "SignedIn") yield* host.attend(answer.binding);
    yield* writer.write(yield* Transport.answer(Answer)({ version: hello.version, ping, answer }));
    if (answer._tag === "Refused") return yield* access();
    const frames = yield* Transport.pingFrames;
    // One reader can answer pings while one worker waits for a target. The
    // client waits for each reply, so a full queue means an invalid pipeline.
    const format = yield* Format;
    const requests = yield* Queue.dropping<typeof Exchange.Type>(1);
    const receive = Effect.fnUntraced(function* (value: string | Uint8Array) {
      const frame = text(value);
      if (frame === frames.ping) return yield* writer.write(frames.pong);
      const submit = yield* decode(format, "call", Exchange, frame);
      if (!(yield* Queue.offer(requests, submit))) return yield* access();
    });
    const read = Effect.gen(function* () {
      for (const frame of rest) yield* receive(frame);
      for (;;) for (const frame of yield* reader.pull) yield* receive(frame);
    });
    const respond = Effect.gen(function* () {
      for (;;) {
        const request = yield* Queue.take(requests);
        const outcome = yield* host
          .exchange(answer.binding, request.op)
          .pipe(Effect.provideService(ReadsSignedOut, hello.features.includes(signedOut)));
        yield* writer.write(
          yield* encode(format, "answerCall", {
            ref: request.ref,
            op: evidence(request.op),
            outcome,
          }),
        );
      }
    });
    const wake = hello.features.includes(wakes.feature)
      ? Stream.runForEach(host.wakes(answer.binding), (room) =>
          Effect.flatMap(encode(format, wakes.method, { room }), (frame) => writer.write(frame)),
        )
      : Effect.never;
    return yield* Effect.raceAllFirst([read, respond, wake]);
  },
  Effect.mapError(classify),
  Effect.provide(Format.layerJsonRpc),
);

export const connect = Effect.fnUntraced(
  function* (socket: Socket.Socket, p: Prepared, signer: Signer<ConnectionFailed, never>) {
    if (signer.key !== p.key) return yield* access();
    const woken = yield* Woken;
    const link = yield* Transport.connect({
      versions,
      features: woken ? [wakes.feature, signedOut] : [signedOut],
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
    const format = yield* Format;
    const timeout = yield* ConnectWait;
    const replies = yield* Queue.bounded<typeof Response.Type, ConnectionFailed>(1);
    const reader = yield* link.socket.reader;
    const writer = yield* link.socket.writer;
    // Set when a write was stopped halfway. Nobody knows if a reply will come.
    const cut = yield* Deferred.make<never, ConnectionFailed>();
    const pump = Effect.gen(function* () {
      for (;;)
        for (const frame of yield* reader.pull) {
          const raw = yield* format.read(text(frame)).pipe(Effect.mapError(trust));
          if (woken && raw.method === wakes.method) {
            woken((yield* valued(raw, wakes.method, wakes.schema)).room);
            continue;
          }
          const reply = yield* valued(raw, "answerCall", Response);
          yield* Queue.offer(replies, reply);
        }
    }).pipe(
      Effect.mapError(classify),
      Effect.raceFirst(Deferred.await(cut)),
      Effect.tapError((error) => Queue.fail(replies, error)),
      // The receiver closed it. Whoever waits for a reply hears that now, not at their own limit.
      Effect.onInterrupt(() => Queue.fail(replies, temporary())),
    );
    const running = yield* Effect.forkScoped(pump);
    const permit = yield* Semaphore.make(1);
    const scope = yield* Effect.scope;
    // The project still owes the reply to a request that ran out of time.
    // Drop that exact reply before the next request goes out.
    let owed: typeof Exchange.Type | undefined;
    const receive = Effect.fnUntraced(function* ({ ref, op }: typeof Exchange.Type) {
      yield* Queue.peek(replies);
      // Take the reply and clear the debt in one step, so no interrupt lands between.
      const reply = yield* Effect.suspend(() => {
        owed = undefined;
        return Queue.takeUnsafe(replies)!;
      });
      if (reply.ref !== ref || !Equal.equals(reply.op, evidence(op))) return yield* trust();
      return reply.outcome;
    });
    const request = Effect.fnUntraced(
      function* (value: Operation, canceled?: Deferred.Deferred<void>) {
        const op = yield* Schema.decodeUnknownEffect(
          Operation,
          strict,
        )(value).pipe(Effect.mapError(access));
        const ref = crypto.randomUUID();
        const frame = yield* encode(format, "call", { ref, op }).pipe(Effect.mapError(access));
        const attempt = Effect.gen(function* () {
          if (owed) {
            const settled = Effect.asVoid(receive(owed));
            yield* canceled ? Effect.raceFirst(settled, Deferred.await(canceled)) : settled;
          }
          if (yield* Deferred.isDone(cut)) return yield* temporary();
          if (canceled && (yield* Deferred.isDone(canceled))) return yield* temporary();
          yield* writer.write(frame).pipe(
            Effect.mapError(classify),
            Effect.onInterrupt(() => Deferred.fail(cut, temporary())),
          );
          owed = { ref, op };
          return yield* receive(owed);
        });
        return yield* op._tag === "submit"
          ? attempt
          : attempt.pipe(
              Effect.timeoutOrElse({
                duration: timeout,
                orElse: () => Effect.fail(temporary()),
              }),
            );
      },
      Effect.onInterrupt(() => writer.write(new Socket.CloseEvent(1000)).pipe(Effect.ignore)),
    );
    const exchange = Effect.fnUntraced(function* (value: Operation) {
      if (value._tag !== "exportRoom") return yield* permit.withPermit(request(value));
      // A canceled export can leave the prompt open. Skip it if not yet sent.
      // Once sent, drain its matching reply under the connection's permit.
      const canceled = yield* Deferred.make<void>();
      return yield* request(value, canceled).pipe(
        permit.withPermit,
        Effect.forkIn(scope),
        Effect.flatMap(Fiber.join),
        Effect.onInterrupt(() => Deferred.succeed(canceled, undefined)),
      );
    });
    const submit = Effect.fnUntraced(function* (request: Submission) {
      const outcome = yield* exchange({ _tag: "submit", request });
      return yield* Schema.decodeUnknownEffect(Reply, strict)(outcome).pipe(Effect.mapError(trust));
    });
    return { binding, submit, exchange, serve: Fiber.join(running) };
  },
  Effect.mapError(classify),
  Effect.provide(Format.layerJsonRpc),
);
export type Link = Effect.Success<ReturnType<typeof connect>>;
