// What the laws of `@kalfa/ledger/transport` share (ticket 2090): both halves over a memory pair, a stand-in app end that answers by hand, a hand-written
// client end, and the generators the plan names (a) to (h). Each law applies, to each drawn value, one value made for every class, so every class is reached
// in every run.
import { Format, Transport } from "@kalfa/transport";
import * as MemorySocket from "@kalfa/transport/memory";
import {
  Arbitrary,
  Context,
  Effect,
  Exit,
  Layer,
  Option,
  Queue,
  Redacted,
  Schema,
  type Scope,
  Stream,
} from "effect";
import { Socket } from "effect/socket";

import { type Entry, Placed, Position, Revision } from "../Entry.ts";
import { EntryId } from "../EntryId.ts";
import * as Errors from "../Errors.ts";
import { upTo } from "../laws/common.test-support.ts";
import { between, NAME_CHARS, textBetween } from "../Ledger.test-support.ts";
import { RemoteLedger } from "../Ledger.ts";
import { Answer, type Log, Sent } from "./internal/wire.ts";
import { layer } from "./Remote.ts";
import { Logs, serve } from "./Serve.ts";

/** A socket and the format, as either half needs them. */
export const wired = (socket: Socket.Socket) =>
  Layer.merge(Layer.succeed(Socket.Socket, socket), Format.layerJsonRpc);

/** The command's half over `socket`, built in the scope. */
export const commandOver = (socket: Socket.Socket, log: Log) =>
  Effect.map(Layer.build(layer(log).pipe(Layer.provide(wired(socket)))), (built) =>
    Context.get(built, RemoteLedger),
  );

/** The app's half on `socket`, from `logs`, forked in the scope: its fiber, which ends when the connection does. */
export const servedOn = (socket: Socket.Socket, logs: Logs["Service"]) =>
  Effect.forkScoped(serve.pipe(Effect.provide(wired(socket)), Effect.provideService(Logs, logs)));

/** The `Logs` of two layers, built in the scope. */
export const logsOf = <E1, E2>(
  app: Layer.Layer<RemoteLedger, E1>,
  spans: Layer.Layer<RemoteLedger, E2>,
) => Effect.map(Layer.build(Logs.layer({ app, spans })), (built) => Context.get(built, Logs));

/** Both halves over one new memory pair, for the scope: the app's half serving `logs`, and the command's half on `log`. */
export const halves = (logs: Logs["Service"], log: Log = "app") =>
  Effect.gen(function* () {
    const [client, gateway] = yield* MemorySocket.pair;
    const served = yield* servedOn(gateway, logs);
    const ledger = yield* commandOver(client, log);

    return { ledger, served, client, gateway };
  });

// ---- a raw end: values and frames sent and read by hand, over one end of a pair

/** A frame of any JSON value, as Transport writes it, with no trace. */
export const frameOf = (value: Schema.Json): Effect.Effect<string> =>
  Transport.encode(Schema.Json)(Stream.succeed(value)).pipe(
    Stream.runHead,
    Effect.map(Option.getOrThrow),
    Effect.provide(Format.layerJsonRpc),
    Effect.orDie,
  );

/** What a raw end read: each value with the `traceparent` its frame carried, or the reason a frame was no value. */
interface Received {
  readonly value: Schema.Json;
  readonly traceparent: string | undefined;
}

/** One end of a pair run by hand: it sends frames it is given and keeps every value it reads, until the connection ends. */
export interface RawEnd {
  /** Every value read so far, in order. */
  readonly received: Array<Received>;
  /** The next value read, waiting for it. */
  readonly next: Effect.Effect<Received, Errors.Unreachable>;
  /** Sends one value as a frame. */
  readonly send: (value: Schema.Json) => Effect.Effect<void>;
  /** Sends text as it is, as one frame. */
  readonly sendText: (frame: string) => Effect.Effect<void>;
  /** Closes the connection with this code. */
  readonly close: (code: number) => Effect.Effect<void>;
  /** Whether the connection has ended, as this end reads it. */
  readonly ended: () => boolean;
}

const readTraceparent = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({
      params: Schema.Struct({
        _meta: Schema.optionalKey(Schema.Struct({ traceparent: Schema.String })),
      }),
    }),
  ),
);

/** One end of a pair run by hand, for the scope. */
export const rawEnd = (socket: Socket.Socket): Effect.Effect<RawEnd, never, Scope.Scope> =>
  Effect.gen(function* () {
    const incoming = yield* Queue.unbounded<Received, Errors.Unreachable>();
    const received: Array<Received> = [];
    let ended = false;

    // Nothing goes out through the chain: every frame and the close are written straight to the socket, in the order the law makes them.
    yield* Stream.never.pipe(
      Transport.socket,
      Stream.mapEffect((frame) =>
        Transport.decode(Schema.Json)(Stream.succeed(frame)).pipe(
          Stream.runHead,
          Effect.map(Option.getOrThrow),
          Effect.map((value): Received => ({
            value,
            traceparent: Option.getOrUndefined(
              Option.flatMap(readTraceparent(frame), (read) =>
                Option.fromNullishOr(read.params._meta?.traceparent),
              ),
            ),
          })),
        ),
      ),
      Stream.runForEach((each) =>
        Effect.sync(() => {
          received.push(each);
        }).pipe(Effect.andThen(Queue.offer(incoming, each))),
      ),
      Effect.exit,
      Effect.andThen(
        Effect.suspend(() => {
          ended = true;

          return Queue.fail(incoming, new Errors.Unreachable({ cause: Redacted.make("ended") }));
        }),
      ),
      Effect.provide(Layer.merge(Layer.succeed(Socket.Socket, socket), Format.layerJsonRpc)),
      Effect.forkScoped,
    );

    const writer = yield* socket.writer;

    return {
      received,
      next: Queue.take(incoming),
      send: (value) =>
        Effect.flatMap(frameOf(value), (frame) => Effect.ignore(writer.write(frame))),
      sendText: (frame) => Effect.ignore(writer.write(frame)),
      close: (code) => Effect.ignore(writer.write(new Socket.CloseEvent(code))),
      ended: () => ended,
    };
  });

const encodeAnswer = Schema.encodeSync(Schema.toCodecJson(Answer));

const encodeSent = Schema.encodeSync(Schema.toCodecJson(Sent));

const asJson = Schema.decodeUnknownSync(Schema.Json);

/** An answer as the wire writes it. */
export const answerValue = (answer: Answer): Schema.Json => asJson(encodeAnswer(answer));

/** A sent value as the wire writes it. */
export const sentValue = (sent: Sent): Schema.Json => asJson(encodeSent(sent));

const decodeSent = Schema.decodeUnknownOption(Schema.toCodecJson(Sent));

/** A value read as what the command's half sends, or none. */
export const asSent = (value: Schema.Json): Option.Option<Sent> => decodeSent(value);

/** The next call a stand-in app end reads: the next value that is a call, with its `ref`. */
export const nextCall = (end: RawEnd) =>
  Effect.gen(function* () {
    for (;;) {
      const read = yield* end.next;
      const sent = asSent(read.value);

      if (Option.isSome(sent) && sent.value._tag !== "Open" && sent.value._tag !== "Interrupt") {
        return { call: sent.value, traceparent: read.traceparent };
      }
    }
  });

// ---- a recorder of running calls

/** A RemoteLedger that counts its running waits and reads, and whose reads give the stream and then never end, so only an interrupt stops one. */
export const counting = (inner: RemoteLedger["Service"]) => {
  let running = 0;
  const up = Effect.sync(() => (running += 1));
  const down = Effect.sync(() => (running -= 1));

  const ledger = RemoteLedger.of({
    ...inner,
    wait: (stream, after) =>
      Effect.acquireUseRelease(
        up,
        () => inner.wait(stream, after),
        () => down,
      ),
    read: (stream, after, options) =>
      Stream.unwrap(
        Effect.acquireRelease(up, () => down).pipe(
          Effect.as(Stream.concat(inner.read(stream, after, options), Stream.never)),
        ),
      ),
  });

  return { ledger, running: () => running };
};

/** Waits until `running` is `count`, up to 2 seconds, on the live clock: what it is then. A busy machine is slow, never wrong. */
export const reaches = (running: () => number, count: number) =>
  Effect.gen(function* () {
    for (const _ of upTo(200)) {
      if (running() === count) {
        return count;
      }

      yield* Effect.sleep("10 millis");
    }

    return running();
  });

/** Waits until `running` is 0, up to 2 seconds: what it is then. */
export const settles = (running: () => number) => reaches(running, 0);

// ---- (a) every answer a call can get

/** What (a) draws once. */
export const answerTexture = Arbitrary.all({
  revision: between(1, 1_000_000),
  position: between(1, 1_000_000),
  bytes: between(2, 4_000_000),
  limit: between(1, 2_000_000),
  word: textBetween(NAME_CHARS, 1, 12),
  lines: between(0, 3),
});

type AnswerTexture = typeof answerTexture extends Arbitrary.Arbitrary<infer A> ? A : never;

/** The parts a `BadEntry` names. */
const PARTS = ["stream", "id", "entry", "type", "body", "metadata", "expectedRevision"] as const;

/** One answer of a class, by its name. */
interface Drawn<A> {
  readonly id: string;
  readonly value: A;
}

/** Each failure, with a secret as its hidden cause, which must never cross. */
const failures = (texture: AnswerTexture): ReadonlyArray<Errors.Failure> => {
  const cause = Redacted.make(new Error(`storage said ${texture.word}-secret`));

  return [
    new Errors.Unreachable({ cause }),
    new Errors.BadRow({ cause }),
    new Errors.StorageFailed({ cause }),
  ];
};

/** (a) for an append: a `Placed`, each refusal (a `BadEntry` for each part), each failure, and a defect. */
export const appendExits = (
  texture: AnswerTexture,
): ReadonlyArray<Drawn<Exit.Exit<Placed, Errors.Refusal | Errors.Failure>>> => [
  {
    id: "a Placed",
    value: Exit.succeed(
      Placed.make({
        revision: Revision.make(texture.revision),
        position: Position.make(texture.position),
      }),
    ),
  },
  ...PARTS.map((part) => ({
    id: `BadEntry ${part}`,
    value: Exit.fail(new Errors.BadEntry({ part })),
  })),
  { id: "IdReused", value: Exit.fail(new Errors.IdReused({})) },
  {
    id: "TooBig",
    value: Exit.fail(new Errors.TooBig({ bytes: texture.bytes, limit: texture.limit })),
  },
  {
    id: "AdmissionRefused",
    value: Exit.fail(
      new Errors.AdmissionRefused({
        admission: `@app/${texture.word}`,
        reason: `no ${texture.word}`,
      }),
    ),
  },
  {
    id: "RevisionConflict",
    value: Exit.fail(
      new Errors.RevisionConflict({
        expected: Revision.make(texture.revision - 1),
        actual: Revision.make(texture.revision),
      }),
    ),
  },
  ...failures(texture).map((failure) => ({ id: failure._tag, value: Exit.fail(failure) })),
  { id: "a defect", value: Exit.die(new Error(`the ledger died: ${texture.word}`)) },
];

/** (a) for a wait: a revision, each failure, and a defect. */
export const waitExits = (
  texture: AnswerTexture,
): ReadonlyArray<Drawn<Exit.Exit<Revision, Errors.Failure>>> => [
  { id: "a revision", value: Exit.succeed(Revision.make(texture.revision)) },
  ...failures(texture).map((failure) => ({ id: failure._tag, value: Exit.fail(failure) })),
  { id: "a defect", value: Exit.die(new Error(`the wait died: ${texture.word}`)) },
];

/** The line counts (a) reads and lists with: 0, 1, the drawn count, and 300, more than one page at the default limit. */
export const lineCounts = (texture: AnswerTexture): ReadonlyArray<number> => [
  ...new Set([0, 1, texture.lines, 300]),
];

/** `count` entries on one stream, as the wire carries them. */
export const entriesOf = (texture: AnswerTexture, count: number): ReadonlyArray<Entry> =>
  Array.from({ length: count }, (_, index) => index + 1).map((at) => ({
    id: EntryId.make(`e-${at}-${texture.word}`),
    stream: "ci/requests",
    revision: Revision.make(at),
    position: Position.make(at * 2),
    arrivedAt: 1_000 + at,
    type: at % 2 === 0 ? "Requested" : texture.word,
    body: { at, word: texture.word, list: [at, null, true] },
    metadata: at % 3 === 0 ? {} : { slot: texture.word },
  }));

/** How a read or a list of (a) ends: nothing more, `EmptyTypes` (a read's own), each failure, or a defect. */
export const readEnds = (
  texture: AnswerTexture,
): ReadonlyArray<Drawn<Exit.Exit<void, Errors.EmptyTypes | Errors.Failure>>> => [
  { id: "nothing", value: Exit.void },
  { id: "EmptyTypes", value: Exit.fail(new Errors.EmptyTypes({})) },
  ...failures(texture).map((failure) => ({ id: failure._tag, value: Exit.fail(failure) })),
  { id: "a defect", value: Exit.die(new Error(`the read died: ${texture.word}`)) },
];

// ---- (c) where the connection drops

/** The close codes (c) drops with: a clean close, an app's own code, and an error. */
export const CLOSE_CODES = [1000, 4000, 1011] as const;

/** (c) the points a call may be at when the connection drops. */
export const DROP_POINTS = [
  "before the call is written",
  "after the call, before any answer",
  "after some lines",
  "during a wait",
] as const;

// ---- (h) calls at once

/** What (h) draws: how many appends, reads and lists run beside the wait, and the order the stand-in answers in. */
export const atOnceTexture = Arbitrary.all({
  appends: between(1, 4),
  reads: between(0, 3),
  lists: between(0, 3),
  word: textBetween(NAME_CHARS, 1, 10),
  order: Arbitrary.array(between(0, 1_000), { minLength: 12, maxLength: 12 }),
});
