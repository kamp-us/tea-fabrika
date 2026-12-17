// What the laws of the ping share (ticket 2069, N1 to N7, Q1 to Q3, S7): a line to a far end the law scripts, with a client
// socket that counts its dials; the far ends that answer pings, go silent or send near misses; a chain run on the socket
// `connect` gave; and a clock that counts the sleeps still waiting. It is a file of its own because `Transport.test-support.ts`
// is at its line cap: it imports that file's exports and never edits it. Every law runs under `it.effect`'s `TestClock`, so a
// ping interval of ten minutes costs no real time.
import { assert, expect } from "@effect/vitest";
import {
  Arbitrary,
  Array as Arr,
  Cause,
  Clock,
  Duration,
  Effect,
  Exit,
  Option,
  Predicate,
  Stream,
} from "effect";
import type { Fiber, Scope } from "effect";
import { Socket } from "effect/socket";

import { Transport } from "./index.ts";
import type { Format, Frame } from "./index.ts";
import * as MemorySocket from "./MemorySocket.ts";
import {
  Admitted,
  between,
  Challenge,
  challengeFrom,
  closeFrom,
  notification,
  Proof,
  signed,
  SignInAnswer,
  word,
} from "./Transport.test-support.ts";

// ---- the two fixed texts

/** format: the ping, as JSON-RPC writes it with no trace: method `ping`, value `null`. */
export const PING = '{"jsonrpc":"2.0","method":"ping","params":{"value":null}}';

/** format: the pong, the same with method `pong`. */
export const PONG = '{"jsonrpc":"2.0","method":"pong","params":{"value":null}}';

// ---- the generators

/** (i) a ping interval in whole milliseconds, as the gateway names it in its answer. */
const interval = between(1, 600_000);

/** (k) how many intervals a chain runs. */
const intervals = between(1, 20);

/** (w) a connect wait in whole milliseconds. */
export const connectWait = between(1, 60_000);

/** What one drawn run of a ping law holds. */
export const pingDraw = Arbitrary.all({
  ping: interval,
  runs: intervals,
  nonce: word,
  /** (s1) how many pings the far end answers before it goes silent. */
  answered: between(0, 10),
  /** A value's text: a made-up word, so a value is told from another by its content. */
  text: word,
});

// ---- a line to a far end

/** What the far end saw: every frame it read with the time it read it, every frame it sent, and the close it read. */
interface FarSeen {
  readonly read: Array<{ readonly at: number; readonly text: Frame }>;
  readonly sent: Array<Frame>;
  close: Option.Option<{ readonly code: number; readonly reason: string | undefined }>;
  /** What a far end failed with that was no socket's close: a law reads this empty. */
  readonly errors: Array<unknown>;
}

/** The far end's tools: read one frame, send a batch of text or bytes, close. */
interface FarTools {
  readonly read: Effect.Effect<Frame, Socket.SocketError>;
  readonly send: (chunks: ReadonlyArray<string | Uint8Array>) => Effect.Effect<void>;
  readonly close: (code: number) => Effect.Effect<void>;
}

/** What a far end does on its line. */
export type FarProgram = (far: FarTools, seen: FarSeen) => Effect.Effect<void, unknown, Format>;

/** A client socket on a memory pair, and its far end. */
interface Line {
  readonly client: Socket.Socket;
  readonly seen: FarSeen;
  /** How many times the client's reader was acquired: each is a dial. */
  readonly dials: () => number;
}

const decoder = () => new TextDecoder();

/**
 * A line: one memory pair, the far end running `program` and then reading to the end, both until the scope ends. The client's socket
 * counts each acquisition of its reader as a dial, as a real socket dials for each.
 */
export const line = (program: FarProgram): Effect.Effect<Line, never, Format | Scope.Scope> =>
  Effect.gen(function* () {
    const [near, far] = yield* MemorySocket.pair;
    const seen: FarSeen = { read: [], sent: [], close: Option.none(), errors: [] };
    let dials = 0;

    const client = Socket.make({
      reader: Effect.suspend(() => {
        dials += 1;

        return near.reader;
      }),
      writer: near.writer,
    });

    const reader = yield* Effect.orDie(far.reader);
    const writer = yield* far.writer;
    const kept: Array<Frame> = [];

    const read = Effect.suspend(() => {
      const first = kept.shift();

      return first === undefined
        ? Effect.map(reader.pull, (chunk) => {
            const [head, ...rest] = Arr.map(chunk, (each) =>
              Predicate.isString(each) ? each : decoder().decode(each),
            );
            kept.push(...rest);

            return head;
          })
        : Effect.succeed(first);
    }).pipe(
      Effect.tap((text) =>
        Effect.flatMap(Clock.currentTimeMillis, (at) =>
          Effect.sync(() => void seen.read.push({ at, text })),
        ),
      ),
    );

    const send = (chunks: ReadonlyArray<string | Uint8Array>) =>
      Effect.andThen(
        Effect.sync(() => {
          seen.sent.push(
            ...chunks.map((each) => (Predicate.isString(each) ? each : decoder().decode(each))),
          );
        }),
        Arr.isReadonlyArrayNonEmpty(chunks) ? Effect.ignore(writer.writeAll(chunks)) : Effect.void,
      );

    const noted = (cause: Cause.Cause<unknown>) =>
      Effect.sync(() => {
        const error = Cause.findErrorOption(cause);
        const closed = Option.flatMap(error, (each) =>
          Socket.isSocketError(each) ? closeFrom(each) : Option.none(),
        );

        if (Option.isSome(closed)) {
          seen.close = Option.orElse(seen.close, () => closed);
        } else if (!Cause.hasInterruptsOnly(cause)) {
          seen.errors.push(Option.isSome(error) ? error.value : Cause.pretty(cause));
        }
      });

    yield* Effect.forkScoped(
      program(
        { read, send, close: (code) => Effect.ignore(writer.write(new Socket.CloseEvent(code))) },
        seen,
      ).pipe(
        Effect.catchCause(noted),
        Effect.andThen(Effect.forever(read).pipe(Effect.catchCause(noted))),
      ),
    );

    return { client, seen, dials: () => dials };
  });

// ---- the far ends

/** The hello on the far end: the challenge, the hello read, and an answer that names `ping` milliseconds; each sent `delay` ms late. */
export const helloFar = (ping: number, nonce: string, far: FarTools, delay = 0) =>
  Effect.gen(function* () {
    yield* Effect.sleep(Duration.millis(delay));
    yield* far.send([yield* Transport.challenge(Challenge)(challengeFrom(nonce))]);

    const hello = yield* Transport.accept({ versions: [1], hello: Proof })(yield* far.read);

    yield* Effect.sleep(Duration.millis(delay));
    yield* far.send([
      yield* Transport.answer(SignInAnswer)({
        version: hello.version,
        ping: Duration.millis(ping),
        answer: Admitted.make({ name: nonce }),
      }),
    ]);
  });

/** A value frame of the test app: a text message, written by hand. */
const valueFrame = (text: string): Frame => notification("value", { _tag: "Text", text });

/** The names of the classes (f1) to (f5): how a far end sends each pong. */
export const PONG_SHAPES = [
  "f1: a pong alone in its batch",
  "f2: a pong batched between value frames",
  "f3: a pong as bytes",
  "f4: a batch of two pongs and nothing else",
  "f5: a pong late in the interval",
] as const;

type PongShape = (typeof PONG_SHAPES)[number];

/** A far end that runs the hello, then answers the first `answers` pings with a pong sent as `shape`, and is silent after. */
export const ponging =
  (options: {
    readonly ping: number;
    readonly nonce: string;
    readonly shape: PongShape;
    readonly answers: number;
    readonly text: string;
    /** How many of the answers carry value frames; the rest are the pong alone. All of them when left out. */
    readonly values?: number;
  }): FarProgram =>
  (far) =>
    Effect.gen(function* () {
      yield* helloFar(options.ping, options.nonce, far);

      let answered = 0;

      for (;;) {
        const frame = yield* far.read;

        if (frame !== PING || answered >= options.answers) {
          continue;
        }

        answered += 1;
        const value = (n: number) => valueFrame(`${options.text}-${answered}-${n}`);

        if (answered > (options.values ?? Infinity)) {
          yield* far.send([PONG]);
          continue;
        }

        switch (options.shape) {
          case "f1: a pong alone in its batch":
            yield* far.send([PONG]);
            yield* far.send([value(0)]);
            break;
          case "f2: a pong batched between value frames":
            yield* far.send([value(0), PONG, value(1)]);
            break;
          case "f3: a pong as bytes":
            yield* far.send([new TextEncoder().encode(PONG)]);
            yield* far.send([value(0)]);
            break;
          case "f4: a batch of two pongs and nothing else":
            yield* far.send([PONG, PONG]);
            break;
          case "f5: a pong late in the interval":
            yield* Effect.sleep(Duration.millis(options.ping - 1));
            yield* far.send([PONG]);
            break;
        }
      }
    });

/** The names of the classes (s2) and (f6): a far end that answers each ping with something that is no pong. */
export const NEAR_MISSES = [
  "s2: a value frame",
  "f6: a pong with a traceparent",
  "f6: a pong whose value is 1",
  "f6: the bare text pong",
  "f6: the ping text",
] as const;

type NearMiss = (typeof NEAR_MISSES)[number];

/** The frame a near miss sends: a pong with a trace is the pong's text with a W3C `traceparent` under `_meta`. */
export const nearMissFrame = (miss: NearMiss, traceparent: string, text: string): Frame => {
  switch (miss) {
    case "s2: a value frame":
      return valueFrame(text);
    case "f6: a pong with a traceparent":
      return notification("pong", null, {}, { traceparent });
    case "f6: a pong whose value is 1":
      return notification("pong", 1);
    case "f6: the bare text pong":
      return "pong";
    case "f6: the ping text":
      return PING;
  }
};

/** A far end that runs the hello and answers each ping with `frame`, never with the pong. */
export const missing =
  (ping: number, nonce: string, frame: Frame): FarProgram =>
  (far) =>
    Effect.gen(function* () {
      yield* helloFar(ping, nonce, far);

      for (;;) {
        if ((yield* far.read) === PING) {
          yield* far.send([frame]);
        }
      }
    });

/** A far end that runs the hello, answers `pongs` pings with the pong, and then closes with 1000: the chain finishes. */
export const closingAfter =
  (ping: number, nonce: string, pongs: number): FarProgram =>
  (far) =>
    Effect.gen(function* () {
      yield* helloFar(ping, nonce, far);

      for (let answered = 0; answered < pongs;) {
        if ((yield* far.read) === PING) {
          answered += 1;
          yield* far.send([PONG]);
        }
      }

      yield* far.close(1000);
    });

// ---- the client

/** The client's `connect` on a line, for the test app: `make` signs the challenge, after `slow` when it is given. */
export const connectOn = (client: Socket.Socket, slow?: Duration.Duration) =>
  Transport.connect({
    versions: [1],
    features: [],
    challenge: Challenge,
    hello: {
      schema: Proof,
      make: ({ nonce }: typeof Challenge.Type) =>
        Effect.as(slow === undefined ? Effect.void : Effect.sleep(slow), signed(nonce)),
    },
    answer: SignInAnswer,
  }).pipe(Effect.provideService(Socket.Socket, client));

/**
 * A chain on a socket, forked: it sends `out`, keeps each frame it reads, and runs until it ends or is interrupted. `around` wraps the
 * chain's run, so a law can run it under a span, with tracing off, or on another clock.
 */
export const chainOn = <E>(
  socket: Socket.Socket,
  out: Stream.Stream<Frame, E> = Stream.never,
  around: <A, F>(run: Effect.Effect<A, F>) => Effect.Effect<A, F> = (run) => run,
) =>
  Effect.gen(function* () {
    const read: Array<Frame> = [];

    const fiber = yield* out.pipe(
      Transport.socket,
      Stream.runForEach((frame) => Effect.sync(() => void read.push(frame))),
      Effect.provideService(Socket.Socket, socket),
      around,
      Effect.forkChild,
    );

    return { read, fiber };
  });

/**
 * A chain on a socket whose stage takes `lag` ms for each frame, as a stage that writes to a slow store or waits for a person: it asks
 * for its next frame only when the last is done.
 */
export const slowChainOn = (socket: Socket.Socket, lag: number) =>
  Effect.gen(function* () {
    const read: Array<Frame> = [];

    const fiber = yield* Stream.never.pipe(
      Transport.socket,
      Stream.mapEffect((frame) => Effect.as(Effect.sleep(Duration.millis(lag)), frame)),
      Stream.runForEach((frame) => Effect.sync(() => void read.push(frame))),
      Effect.provideService(Socket.Socket, socket),
      Effect.forkChild,
    );

    return { read, fiber };
  });

/** Whether `prefix` is where `whole` starts: nothing lost, nothing out of order, and maybe more to come. */
export const startsWith = <A>(whole: ReadonlyArray<A>, prefix: ReadonlyArray<A>): boolean =>
  prefix.length <= whole.length && prefix.every((each, index) => each === whole[index]);

/**
 * A socket over another that counts each batch its reader gives that is empty: Effect's reader promises a batch of one frame or more, which
 * a reader that took every pong out of a batch of pongs alone would break.
 */
export const batchesChecked = (socket: Socket.Socket) => {
  const empty = { batches: 0 };

  const checked = Socket.make({
    reader: Effect.map(socket.reader, ({ pull, upgrade }) => ({
      pull: Effect.tap(pull, (chunk) =>
        Effect.sync(() => {
          empty.batches += chunk.length === 0 ? 1 : 0;
        }),
      ),
      upgrade,
    })),
    writer: socket.writer,
  });

  return { socket: checked, empty };
};

/** How a fiber has ended, when it has: `undefined` while it still runs. */
const ended = <A, E>(fiber: Fiber.Fiber<A, E>): Exit.Exit<A, E> | undefined => fiber.pollUnsafe();

/** The typed failure of a fiber that has ended; the law fails when it still runs or ended another way. */
export const failedWith = <A, E>(fiber: Fiber.Fiber<A, E>, name: string): E => {
  const exit = ended(fiber);

  if (exit === undefined) {
    return assert.fail(`${name}: still running`);
  }

  const error = Exit.isFailure(exit) ? Cause.findErrorOption(exit.cause) : Option.none();

  return Option.getOrElse(error, () =>
    assert.fail(`${name}: ended with no typed failure: ${String(exit)}`),
  );
};

/** Whether a value is the `Stalled` of Transport waiting for `waiting`, read by its tag and field: no class of the package is named. */
export const isStalled = (error: unknown, waiting: "challenge" | "answer" | "pong"): boolean =>
  Predicate.isTagged(error, "Stalled") &&
  Predicate.hasProperty(error, "waiting") &&
  error.waiting === waiting;

/** The pings a far end read, as the times it read them, counted from `from`. */
export const pingTimes = (seen: FarSeen, from: number): ReadonlyArray<number> =>
  seen.read.filter(({ text }) => text === PING).map(({ at }) => at - from);

/** The times `count` pings are due, one each `ping` milliseconds. */
export const dueTimes = (ping: number, count: number): ReadonlyArray<number> =>
  Array.from({ length: count }, (_, index) => (index + 1) * ping);

/** The frames a far end sent after the hello that a chain must read: every one but the pongs. */
export const valuesSent = (seen: FarSeen): ReadonlyArray<Frame> =>
  seen.sent.slice(2).filter((text) => text !== PONG);

// ---- a clock that counts the sleeps still waiting

/**
 * The current clock, with a count of the sleeps that have begun and not ended: a fiber left behind by a chain that ended shows as a
 * sleep that still waits. It runs over the `TestClock` it is given, so `TestClock.adjust` still moves it.
 */
export const countingClock = Effect.gen(function* () {
  const clock = yield* Clock.Clock;
  let waiting = 0;

  const counted: Clock.Clock = {
    ...clock,
    sleep: (duration) =>
      Effect.suspend(() => {
        waiting += 1;

        return clock.sleep(duration).pipe(
          Effect.ensuring(
            Effect.sync(() => {
              waiting -= 1;
            }),
          ),
        );
      }),
  };

  return { clock: counted, waiting: () => waiting };
});

/** The classes (e): how a chain ends. */
export const ENDINGS = ["e: finished", "e: failed by a stage", "e: interrupted"] as const;

/** The classes (t): the trace a chain runs under. */
export const TRACES = [
  "t: a sampled span",
  "t: a span with a tracestate",
  "t: tracing off",
] as const;

/** Fails the law when a class the plan names is not among the classes a run made. */
export const reaches = (made: ReadonlyArray<string>, wanted: ReadonlyArray<string>, law: string) =>
  expect(
    wanted.filter((name) => !made.includes(name)),
    `${law}: every class is reached`,
  ).toEqual([]);
