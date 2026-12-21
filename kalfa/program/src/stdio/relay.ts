import {
  Cause,
  Effect,
  Exit,
  Option,
  Redacted,
  Schema,
  Scope,
  Stdio,
  Stream,
  Tracer,
} from "effect";
import { Socket } from "effect/socket";

export class Refused extends Schema.TaggedError<Refused>()("PipeRefused", {}) {}

const Admission = Schema.fromJsonString(
  Schema.TaggedStruct("accepted", {
    link: Schema.Struct({
      traceId: Schema.NonEmptyString,
      spanId: Schema.NonEmptyString,
      sampled: Schema.Boolean,
    }),
  }),
);
const accepted = Schema.decodeUnknownOption(Admission);
export const acknowledgment = (span: Tracer.Span) =>
  Schema.encodeSync(Admission)({
    _tag: "accepted",
    link: { spanId: span.spanId, traceId: span.traceId, sampled: span.sampled },
  }) + "\n";

const closed = (e: Socket.SocketError) =>
  e.reason._tag === "SocketCloseError" && e.reason.code === 1000;
const encoder = new TextEncoder();

/** Take one private line from a single reader. Compare a token in place, retaining none of the peer's attempt. */
export const handshake = Effect.fnUntraced(function* (
  pull: Effect.Success<ReturnType<typeof Socket.readerBytes>>,
  expected?: Redacted.Redacted<string>,
) {
  const frame = expected && encoder.encode(Redacted.value(expected) + "\n");
  const reply: number[] = [];
  let index = 0;
  for (;;) {
    const batch = yield* pull.pipe(Effect.mapError((e) => (closed(e) ? new Refused() : e)));
    for (const [part, chunk] of batch.entries()) {
      for (const [offset, byte] of chunk.entries()) {
        if (frame && frame[index++] !== byte) return yield* new Refused();
        if (byte !== 10) {
          if (!frame) reply.push(byte);
          continue;
        }
        const rest = [chunk.subarray(offset + 1), ...batch.slice(part + 1)].filter(
          (c) => c.length > 0,
        );
        const next = pull.pipe(
          Effect.catch((e): Effect.Effect<never, Cause.Done | Socket.SocketError> =>
            closed(e) ? Cause.done() : Effect.fail(e),
          ),
        );
        const input = Stream.concat(Stream.fromArray(rest), Stream.fromPull(Effect.succeed(next)));
        return { input, line: new TextDecoder().decode(new Uint8Array(reply)) };
      }
    }
  }
});

/** Only the writer ends at stdin EOF. The peer can still finish an outstanding reply. */
export const pipe = Effect.fnUntraced(function* (
  socket: Socket.Socket,
  token: Redacted.Redacted<string>,
) {
  const io = yield* Stdio.Stdio;
  const pull = yield* Socket.readerBytes(socket);
  const scope = yield* Scope.fork(yield* Effect.scope);
  const writer = yield* Scope.provide(socket.writer, scope);
  yield* writer.write(Redacted.value(token) + "\n");
  const { input, line } = yield* handshake(pull);
  const reply = accepted(line);
  if (Option.isNone(reply)) return yield* new Refused();
  const span = Tracer.externalSpan(reply.value.link);
  const send = io.stdin.pipe(
    Stream.runForEach(writer.write),
    Effect.ensuring(Scope.close(scope, Exit.void)),
    Effect.andThen(Effect.never),
  );
  yield* Effect.raceFirst(send, Stream.run(input, io.stdout())).pipe(
    Effect.withSpan("program.mcp.pipe", { links: [{ span, attributes: {} }] }),
  );
});
