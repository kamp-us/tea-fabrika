// N1 to N7 (ticket 2069): the client pings at the interval the gateway named, takes each pong out of the stream, and fails as
// `Stalled` when a ping's pong has not come by the next ping. N1 to N6 run on a memory pair whose far end the law scripts (the line
// of `ping.test-support.ts`), and N7 end to end on the stand-in gateway. Every law runs under `it.effect`'s `TestClock`, so no real
// time passes, and each run reaches every class its law names.
import { assert, expect, it } from "@effect/vitest";
import { Cause, Clock, Duration, Effect, Exit, Fiber, Layer, Option, Schema, Stream } from "effect";
import { Socket } from "effect/socket";
import { TestClock } from "effect/testing";

import { serve } from "./cloudflare/index.ts";
import * as MemoryGateway from "./cloudflare/MemoryGateway.ts";
import { Format, Stalled, Transport } from "./index.ts";
import type { Frame } from "./index.ts";
import * as MemorySocket from "./MemorySocket.ts";
import {
  batchesChecked,
  chainOn,
  slowChainOn,
  startsWith,
  closingAfter,
  connectOn,
  countingClock,
  dueTimes,
  ENDINGS,
  failedWith,
  isStalled,
  line,
  missing,
  NEAR_MISSES,
  nearMissFrame,
  PING,
  pingDraw,
  pingTimes,
  PONG,
  PONG_SHAPES,
  ponging,
  reaches,
  TRACES,
  valuesSent,
} from "./ping.test-support.ts";
import {
  Admitted,
  between,
  Challenge,
  challengeFrom,
  externalSpanFor,
  Message,
  Proof,
  SEED,
  signed,
  SignInAnswer,
  StageError,
  textMessage,
  traceSeed,
  validTraces,
} from "./Transport.test-support.ts";

const after = (millis: number) => TestClock.adjust(Duration.millis(millis));

// N1. Plant: send the first ping at once, not after one interval (the times are off by one interval: red); keep the pong in the batch
// (the chain reads a pong: red); drop the rest of a batch after a pong (f2's second value is lost: red); return an empty batch when it held
// only pongs (f4: the reader gives an empty batch, which breaks Effect's promise of one frame or more: red); take the pongs out only as
// the chain asks for its next frame (a stage of 2 or more intervals stalls a healthy socket: red).
it.effect.prop(
  "N1 property: over a far end that answers each ping with the pong, sent each way (f1 to f5), a chain run for k intervals makes the far end read exactly k pings, each the ping text, one at each n × interval; the chain reads every value frame the far end sent, in order, and no pong; nothing fails; and a chain whose stage takes 1 to 3 intervals for each frame never stalls and, given the time, reads every value frame in order",
  { draw: pingDraw, lag: between(1, 3) },
  ({ draw, lag }) =>
    Effect.gen(function* () {
      reaches(PONG_SHAPES, PONG_SHAPES, "N1");

      for (const shape of PONG_SHAPES) {
        // A pong counts when it comes, not when the chain next asks for a frame: a slow stage never stalls a healthy socket. The far end
        // sends values with the first k pongs only, so the frames a slow stage has not read stay within what the read loop holds.
        yield* Effect.scoped(
          Effect.gen(function* () {
            const name = `${shape}, a stage of ${lag} intervals`;
            const { client, seen } = yield* line(
              ponging({
                ping: draw.ping,
                nonce: draw.nonce,
                shape,
                answers: Infinity,
                text: draw.text,
                values: draw.runs,
              }),
            );
            const connected = yield* connectOn(client);
            const from = yield* Clock.currentTimeMillis;
            const chain = yield* slowChainOn(connected.socket, lag * draw.ping);

            yield* after(draw.runs * draw.ping);

            expect(chain.fiber.pollUnsafe(), `${name}: no stall`).toBeUndefined();
            expect(pingTimes(seen, from), `${name}: one ping at each n × interval`).toEqual(
              dueTimes(draw.ping, draw.runs),
            );

            const sent = valuesSent(seen);

            // Time for the stage to read every value sent so far; the far end goes on sending meanwhile.
            yield* after((sent.length + 1) * lag * draw.ping);

            expect(chain.fiber.pollUnsafe(), `${name}: still no stall`).toBeUndefined();
            expect(
              startsWith(chain.read, sent),
              `${name}: every value sent by then is read, in order`,
            ).toBe(true);
            expect(
              startsWith(valuesSent(seen), chain.read),
              `${name}: and nothing else, and no pong`,
            ).toBe(true);
            expect(seen.errors, `${name}: the far end saw no failure`).toEqual([]);
          }),
        );

        yield* Effect.scoped(
          Effect.gen(function* () {
            const { client, seen } = yield* line(
              ponging({
                ping: draw.ping,
                nonce: draw.nonce,
                shape,
                answers: Infinity,
                text: draw.text,
              }),
            );
            const connected = yield* connectOn(client);
            const from = yield* Clock.currentTimeMillis;
            const { socket, empty } = batchesChecked(connected.socket);
            const chain = yield* chainOn(socket);

            yield* after(draw.runs * draw.ping);

            expect(chain.fiber.pollUnsafe(), `${shape}: nothing fails`).toBeUndefined();
            expect(
              pingTimes(seen, from),
              `${shape}: one ping at each n × interval, and no more`,
            ).toEqual(dueTimes(draw.ping, draw.runs));
            expect(
              seen.read.slice(1).map(({ text }) => text),
              `${shape}: every frame after the hello is the ping text`,
            ).toEqual(Array.from({ length: draw.runs }, () => PING));
            expect(chain.read, `${shape}: every value frame, in order, and no pong`).toEqual(
              valuesSent(seen),
            );
            expect(empty.batches, `${shape}: every batch the socket gives holds a frame`).toBe(0);
            expect(seen.errors, `${shape}: the far end saw no failure`).toEqual([]);
          }),
        );
      }
    }).pipe(Effect.provide(Format.layerJsonRpc)),
  { arbitrary: { seed: SEED, runs: 100 } },
);

// N2. Plant: stall after two missed pongs (still running at (j + 2) × interval: red); stall at the unanswered ping itself (fails at
// (j + 1) × interval: red); dial again on a stall (two dials: red); close with 1000 (the close check: red).
it.effect.prop(
  "N2 property: a far end that answers j pings, then none: the chain still runs 1 ms before (j + 2) × interval and fails with Stalled waiting for the pong at (j + 2) × interval; the far end reads the close 4000 with the reason Stalled; the client dialed once",
  { draw: pingDraw },
  ({ draw }) =>
    Effect.gen(function* () {
      const { client, seen, dials } = yield* line(
        ponging({
          ping: draw.ping,
          nonce: draw.nonce,
          shape: "f1: a pong alone in its batch",
          answers: draw.answered,
          text: draw.text,
        }),
      );
      const connected = yield* connectOn(client);
      const chain = yield* chainOn(connected.socket);
      const due = (draw.answered + 2) * draw.ping;

      yield* after(due - 1);
      expect(chain.fiber.pollUnsafe(), "still running 1 ms before the stall").toBeUndefined();

      yield* after(1);
      const error = failedWith(chain.fiber, "N2");

      expect(
        isStalled(error, "pong"),
        `fails with Stalled waiting for the pong: ${String(error)}`,
      ).toBe(true);
      expect(seen.close, "the far end reads the close 4000 Stalled").toEqual(
        Option.some({ code: 4000, reason: "Stalled" }),
      );
      expect(dials(), "one dial: Transport never dials again by itself").toBe(1);
    }).pipe(Effect.scoped, Effect.provide(Format.layerJsonRpc)),
  { arbitrary: { seed: SEED, runs: 100 } },
);

const decoded = (frame: Frame) =>
  Stream.make(frame).pipe(
    Transport.decode(Message),
    Stream.runCollect,
    Effect.exit,
    Effect.provide(Format.layerJsonRpc),
  );

// N3. Plant: count any frame as alive, Effect RPC's rule (s2 never stalls: red); compare the method word, not the text (the traced pong
// clears the mark: red).
it.effect.prop(
  "N3 property: only the exact pong clears a ping: a far end that answers each ping with a value frame, a pong with a traceparent, a pong whose value is 1, the bare text pong or the ping text stalls the chain at 2 × interval; each near miss reaches the chain's stream, and decode refuses each that is no value with a FormatError",
  { draw: pingDraw, trace: traceSeed },
  ({ draw, trace }) =>
    Effect.gen(function* () {
      reaches(NEAR_MISSES, NEAR_MISSES, "N3");

      const [written] = validTraces(trace);
      const traceparent = `00-${written?.traceId ?? ""}-${written?.spanId ?? ""}-01`;

      for (const miss of NEAR_MISSES) {
        const frame = nearMissFrame(miss, traceparent, draw.text);

        yield* Effect.scoped(
          Effect.gen(function* () {
            const { client } = yield* line(missing(draw.ping, draw.nonce, frame));
            const connected = yield* connectOn(client);
            const chain = yield* chainOn(connected.socket);

            yield* after(2 * draw.ping - 1);
            expect(
              chain.fiber.pollUnsafe(),
              `${miss}: still running 1 ms before 2 × interval`,
            ).toBeUndefined();
            expect(chain.read, `${miss}: the near miss reaches the stream`).toEqual([frame]);

            yield* after(1);
            const error = failedWith(chain.fiber, miss);
            expect(
              isStalled(error, "pong"),
              `${miss}: Stalled at 2 × interval: ${String(error)}`,
            ).toBe(true);
          }),
        );

        const exit = yield* decoded(frame);

        if (miss === "s2: a value frame") {
          expect(Exit.isSuccess(exit), `${miss}: a value decodes`).toBe(true);
        } else {
          expect(
            Exit.isFailure(exit)
              ? Option.map(Cause.findErrorOption(exit.cause), (error) => error._tag)
              : Option.none(),
            `${miss}: decode refuses it with a FormatError`,
          ).toEqual(Option.some("FormatError"));
        }
      }
    }).pipe(Effect.provide(Format.layerJsonRpc)),
  { arbitrary: { seed: SEED, runs: 100 } },
);

// N4. Plant: write the current trace into the ping (a ping under a span holds `_meta`: red); write `params: {}` (the literal text: red).
it.effect.prop(
  "N4 property: the ping is the same text under any trace: a chain run under a sampled span, under a span with a tracestate and with tracing off sends only the ping text, byte for byte, with no _meta; and pingFrames writes format: the JSON-RPC ping and pong texts",
  { draw: pingDraw, trace: traceSeed },
  ({ draw, trace }) =>
    Effect.gen(function* () {
      reaches(TRACES, TRACES, "N4");

      const stated = validTraces(trace).find((each) => Option.isSome(each.state));
      const parent = externalSpanFor(stated ?? assert.fail("a valid trace with a tracestate"));

      const runs: ReadonlyArray<
        readonly [string, <A, E>(run: Effect.Effect<A, E>) => Effect.Effect<A, E>]
      > = [
        [TRACES[0], (run) => Effect.withSpan(run, "a sampled span")],
        [TRACES[1], (run) => Effect.withParentSpan(parent)(run)],
        [TRACES[2], (run) => Effect.withTracerEnabled(run, false)],
      ];

      for (const [name, around] of runs) {
        yield* Effect.scoped(
          Effect.gen(function* () {
            const { client, seen } = yield* line(
              ponging({
                ping: draw.ping,
                nonce: draw.nonce,
                shape: "f1: a pong alone in its batch",
                answers: Infinity,
                text: draw.text,
              }),
            );
            const connected = yield* connectOn(client);
            yield* chainOn(connected.socket, Stream.never, around);

            yield* after(draw.runs * draw.ping);

            expect(
              seen.read.slice(1).map(({ text }) => text),
              `${name}: each ping is the ping text, byte for byte`,
            ).toEqual(Array.from({ length: draw.runs }, () => PING));
          }),
        );
      }

      expect(
        yield* Transport.pingFrames,
        "format: the ping and the pong as JSON-RPC writes them",
      ).toEqual({
        ping: '{"jsonrpc":"2.0","method":"ping","params":{"value":null}}',
        pong: '{"jsonrpc":"2.0","method":"pong","params":{"value":null}}',
      });
    }).pipe(Effect.provide(Format.layerJsonRpc)),
  { arbitrary: { seed: SEED, runs: 50 } },
);

// N5. Plant: fork the pinger in the connection's scope from `open`, not the reader's (it runs on after the chain: a sleep still waits,
// red); `forkDaemon` (the same count: red).
it.effect.prop(
  "N5 property: pings stop with the chain: once a chain that finished, failed by a stage or was interrupted has ended, no sleep of it still waits, and 20 more intervals bring the far end no more pings",
  { draw: pingDraw },
  ({ draw }) =>
    Effect.gen(function* () {
      reaches(ENDINGS, ENDINGS, "N5");

      for (const ending of ENDINGS) {
        yield* Effect.scoped(
          Effect.gen(function* () {
            const program =
              ending === "e: finished"
                ? closingAfter(draw.ping, draw.nonce, draw.runs)
                : ponging({
                    ping: draw.ping,
                    nonce: draw.nonce,
                    shape: "f1: a pong alone in its batch",
                    answers: Infinity,
                    text: draw.text,
                  });
            const { client, seen } = yield* line(program);
            const connected = yield* connectOn(client);
            const counting = yield* countingClock;

            // A stage after the socket fails on the value frame that follows the last pong, so the chain fails as that ping is answered.
            let values = 0;
            const stage = (frame: Frame) =>
              frame !== PONG && ++values >= draw.runs && ending === "e: failed by a stage"
                ? Effect.fail(new StageError({ word: draw.text }))
                : Effect.void;

            const chain = yield* Stream.never.pipe(
              Transport.socket,
              Stream.mapEffect(stage),
              Stream.runDrain,
              Effect.provideService(Socket.Socket, connected.socket),
              Effect.provideService(Clock.Clock, counting.clock),
              Effect.forkChild,
            );

            yield* after(draw.runs * draw.ping);

            if (ending === "e: interrupted") {
              yield* Fiber.interrupt(chain);
            }

            expect(chain.pollUnsafe() !== undefined, `${ending}: the chain has ended`).toBe(true);
            expect(counting.waiting(), `${ending}: no sleep of the chain still waits`).toBe(0);

            const pings = pingTimes(seen, 0).length;
            yield* after(20 * draw.ping);

            expect(pingTimes(seen, 0).length, `${ending}: no more pings`).toBe(pings);
            expect(pings, `${ending}: the chain pinged while it ran`).toBe(draw.runs);
          }),
        );
      }
    }).pipe(Effect.provide(Format.layerJsonRpc)),
  { arbitrary: { seed: SEED, runs: 50 } },
);

/** A socket whose own read fails with a `SocketReadError` of another cause: the socket's own failure, not a stall. */
const failingRead = (cause: unknown): Socket.Socket =>
  Socket.make({
    reader: Effect.succeed({
      pull: Effect.fail(new Socket.SocketError({ reason: new Socket.SocketReadError({ cause }) })),
      upgrade: Socket.SocketUpgradeError.unsupported,
    }),
    writer: Effect.succeed({ write: () => Effect.void, writeAll: () => Effect.void }),
  });

/**
 * A socket that reads as `over` does, which keeps Effect's rule that a read fails when its scope closes, and whose own write fails with a
 * `SocketWriteError` of `cause`: a write failure, never a stall.
 */
const failingWrite = (over: Socket.Socket, cause: unknown) => {
  const error = new Socket.SocketError({ reason: new Socket.SocketWriteError({ cause }) });
  const socket = Socket.make({
    reader: over.reader,
    writer: Effect.succeed({ write: () => Effect.fail(error), writeAll: () => Effect.fail(error) }),
  });

  return { socket, error };
};

// N6. Plant: map in `Transport.socket` any `SocketReadError` whose cause is an `Error` (the socket's own read error comes out as its
// cause: red); map after the stage's errors are unwrapped (a stage's own SocketError holding a stall-shaped cause comes out changed: red);
// ping on every socket in `Transport.socket` (the plain pair reads pings: red); map any `SocketError` whose cause is a `Stalled`, read or
// write (a socket whose own write fails with a Stalled cause comes out as the Stalled: red).
it.effect.prop(
  "N6 property: read outside Transport.socket, a stall is a SocketError of a SocketReadError whose cause is Stalled waiting for the pong; through Transport.socket it is the Stalled itself, never a SocketError; a socket's own read error, a socket's own write error even with a Stalled cause, and a stage's own SocketError come out as they are; a socket from MemorySocket.pair never pings",
  { draw: pingDraw },
  ({ draw }) =>
    Effect.gen(function* () {
      // Read outside Transport.socket: the reader of the socket connect gave.
      yield* Effect.scoped(
        Effect.gen(function* () {
          const { client } = yield* line(
            ponging({
              ping: draw.ping,
              nonce: draw.nonce,
              shape: "f1: a pong alone in its batch",
              answers: draw.answered,
              text: draw.text,
            }),
          );
          const connected = yield* connectOn(client);
          const reading = yield* Effect.forkChild(
            Effect.scoped(
              Effect.flatMap(connected.socket.reader, ({ pull }) => Effect.forever(pull)),
            ),
          );

          yield* after((draw.answered + 2) * draw.ping);

          const error = failedWith(reading, "the reader");
          expect(
            Socket.isSocketError(error) &&
              error.reason._tag === "SocketReadError" &&
              isStalled(error.reason.cause, "pong"),
            `a SocketReadError whose cause is Stalled: ${String(error)}`,
          ).toBe(true);
        }),
      );

      // Through Transport.socket: the Stalled itself.
      yield* Effect.scoped(
        Effect.gen(function* () {
          const { client } = yield* line(
            ponging({
              ping: draw.ping,
              nonce: draw.nonce,
              shape: "f1: a pong alone in its batch",
              answers: draw.answered,
              text: draw.text,
            }),
          );
          const connected = yield* connectOn(client);
          const chain = yield* chainOn(connected.socket);

          yield* after((draw.answered + 2) * draw.ping);

          const error = failedWith(chain.fiber, "the chain");
          expect(Socket.isSocketError(error), "never a SocketError").toBe(false);
          expect(isStalled(error, "pong"), `the Stalled itself: ${String(error)}`).toBe(true);
        }),
      );

      // A socket's own read error of another cause, and a stage's own SocketError, holding another cause or a stall-shaped one.
      const own = yield* chainOn(failingRead(new Error(draw.text)));
      yield* Fiber.await(own.fiber);
      expect(
        Socket.isSocketError(failedWith(own.fiber, "the socket's own read error")),
        "the socket's own",
      ).toBe(true);

      // Only a read the keepalive failed is a stall: a write that fails, whatever its cause, is the socket's own failure.
      yield* Effect.scoped(
        Effect.gen(function* () {
          const [left] = yield* MemorySocket.pair;
          const writing = failingWrite(left, new Stalled({ waiting: "pong" }));
          const written = yield* chainOn(writing.socket, Stream.make(PING));

          yield* Fiber.await(written.fiber);
          expect(
            failedWith(written.fiber, "the socket's own write error"),
            "a write error comes out as it is",
          ).toBe(writing.error);
        }),
      );

      for (const cause of [new Error(draw.text), { _tag: "Stalled", waiting: "pong" }]) {
        yield* Effect.scoped(
          Effect.gen(function* () {
            const [left] = yield* MemorySocket.pair;
            const staged = new Socket.SocketError({
              reason: new Socket.SocketReadError({ cause }),
            });
            const chain = yield* chainOn(left, Stream.fail(staged));

            yield* Fiber.await(chain.fiber);
            expect(
              failedWith(chain.fiber, "a stage's own"),
              "a stage's own SocketError comes out as it is",
            ).toBe(staged);
          }),
        );
      }

      // A plain pair never pings.
      yield* Effect.scoped(
        Effect.gen(function* () {
          const [left, right] = yield* MemorySocket.pair;
          const heard: Array<unknown> = [];
          const { pull } = yield* right.reader;

          yield* Effect.forkScoped(
            Effect.forever(
              Effect.flatMap(pull, (chunk) => Effect.sync(() => heard.push(...chunk))),
            ),
          );
          const chain = yield* chainOn(left);

          yield* after(100 * draw.ping);

          expect(heard, "the far end of a plain pair reads nothing").toEqual([]);
          expect(chain.fiber.pollUnsafe(), "and the chain never stalls").toBeUndefined();
        }),
      );
    }).pipe(Effect.provide(Format.layerJsonRpc)),
  { arbitrary: { seed: SEED, runs: 100 } },
);

// ---- N7: end to end on the stand-in gateway

/** What the hello app keeps with a connection: the challenge it sent, and whether it has answered the hello. */
const HelloNote = Schema.Struct({ nonce: Schema.String, answered: Schema.Boolean });

/** The hello app on `serve`: it sends its challenge from `open`, answers the first frame as the hello naming `ping`, and echoes each later frame. */
const echoApp = (ping: number, nonce: string, frames: Array<Frame>) =>
  serve({
    note: HelloNote,
    open: (connection) =>
      Effect.gen(function* () {
        yield* connection.save({ nonce, answered: false });
        yield* connection.send(yield* Transport.challenge(Challenge)(challengeFrom(nonce)));
      }),
    frame: (connection, frame) =>
      Effect.gen(function* () {
        frames.push(frame);
        const note = yield* connection.note;

        if (Option.exists(note, ({ answered }) => answered)) {
          yield* connection.send(frame);

          return;
        }

        const hello = yield* Transport.accept({ versions: [1], hello: Proof })(frame);
        yield* connection.save({ nonce, answered: true });
        yield* connection.send(
          yield* Transport.answer(SignInAnswer)({
            version: hello.version,
            ping: Duration.millis(ping),
            answer: Admitted.make({ name: signed(nonce).key }),
          }),
        );
      }),
  }).pipe(Layer.provide(Format.layerJsonRpc));

/** A socket that counts the ping texts written through it and the pong texts read from it. */
const tapped = (socket: Socket.Socket) => {
  const counts = { pings: 0, pongs: 0 };
  const text = (chunk: string | Uint8Array | Socket.CloseEvent) =>
    typeof chunk === "string" ? chunk : "";

  const counted = Socket.make({
    reader: Effect.map(socket.reader, ({ pull, upgrade }) => ({
      pull: Effect.tap(pull, (chunk) =>
        Effect.sync(() => {
          counts.pongs += chunk.filter((each) => text(each) === PONG).length;
        }),
      ),
      upgrade,
    })),
    writer: Effect.map(socket.writer, (writer) => ({
      write: (chunk: string | Uint8Array | Socket.CloseEvent) =>
        Effect.andThen(
          Effect.sync(() => {
            counts.pings += text(chunk) === PING ? 1 : 0;
          }),
          writer.write(chunk),
        ),
      writeAll: writer.writeAll,
    })),
  });

  return { socket: counted, counts };
};

// N7. Plant: set the auto-response in `upgrade` only, not at each Layer build, together with a stand-in that forgets the pair at `sleep`
// (after the first sleep the ping reaches `frame`: red). Either half alone stays green, which is why G19 pins the stand-in's half.
it.effect.prop(
  "N7 property: end to end on the stand-in: connect to a served gateway that names the drawn interval, then a chain for k intervals, its stage taking 0 to 3 intervals for each value, with the object put to sleep z times between pings: no stall, every ping gets its pong, every echoed value comes back in order, and frame is called for the hello and the values only",
  { draw: pingDraw, sleeps: between(0, 3), lag: between(0, 3) },
  ({ draw, sleeps, lag }) =>
    Effect.gen(function* () {
      const frames: Array<Frame> = [];
      const object = yield* MemoryGateway.make(echoApp(draw.ping, draw.nonce, frames));
      const { socket, counts } = tapped(yield* object.connect());
      const connected = yield* connectOn(socket);

      const values = Array.from({ length: draw.runs }, (_, index) =>
        textMessage(`${draw.text}-${index}`),
      );
      const read: Array<Message> = [];
      // One value each interval, sent as the ping of that interval is.
      const outbox = Stream.fromIterable(values).pipe(
        Stream.mapEffect((value) => Effect.as(Effect.sleep(Duration.millis(draw.ping)), value)),
      );

      const chain = yield* outbox.pipe(
        Transport.encode(Message),
        Transport.socket,
        Transport.decode(Message),
        Stream.mapEffect((value) =>
          Effect.as(Effect.sleep(Duration.millis(lag * draw.ping)), value),
        ),
        Stream.runForEach((value) => Effect.sync(() => void read.push(value))),
        Effect.provideService(Socket.Socket, connected.socket),
        Effect.forkChild,
      );

      for (let step = 0; step < draw.runs; step++) {
        if (step < sleeps) {
          yield* object.sleep;
        }

        yield* after(draw.ping);
      }

      expect(chain.pollUnsafe(), "no stall, and nothing fails").toBeUndefined();
      expect(counts.pings, "a ping each interval").toBe(draw.runs);
      expect(counts.pongs, "and a pong for each").toBe(draw.runs);

      // Time for a slow stage to read every echo; the pings go on meanwhile, each with its pong.
      yield* after((draw.runs + 1) * lag * draw.ping);

      expect(chain.pollUnsafe(), "still no stall").toBeUndefined();
      expect(counts.pongs, "a pong for every ping").toBe(counts.pings);
      expect(read, "every echoed value, in order").toEqual(values);
      expect(
        frames.filter((frame) => frame === PING),
        "frame never sees a ping",
      ).toEqual([]);
      expect(frames.length, "frame is called for the hello and each value only").toBe(
        1 + draw.runs,
      );
    }).pipe(Effect.scoped, Effect.provide(Format.layerJsonRpc)),
  { arbitrary: { seed: SEED, runs: 50 } },
);
