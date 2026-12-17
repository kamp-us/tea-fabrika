// What the laws of the platform's rules share (slice 1 of ticket 2067, laws M1 to M5): the generators, the raw gateway they run
// against, the world they run in, and the suite itself. One suite runs on two worlds, the stand-in (`@kalfa/transport/cloudflare/memory`)
// on every pull request and real workerd (`PlatformLaws.integration.test.ts`) in the proof run, so the stand-in is held to what the
// platform does. Every generator is an Effect Arbitrary, built on `../Transport.test-support.ts`, which this file imports and never
// edits. Each law makes, from each draw, one input for every class it names, so every class is reached in every run.
import { expect } from "@effect/vitest";
import type { Vitest } from "@effect/vitest";
import { Arbitrary, Deferred, Effect, Exit, Predicate, Queue, Schema } from "effect";
import type { Scope, Duration } from "effect";
import type { Socket } from "effect/socket";

import { between, pick, SEED, wellFormedText, word } from "../Transport.test-support.ts";
import * as MemoryGateway from "./MemoryGateway.ts";
import {
  GateCommand,
  GateCommandText,
  GateReport,
  GateReportText,
  RawOptions,
} from "./platform-gate-wire.test-support.ts";
import { rawGateway } from "./platform-gateway.test-support.ts";
import { Attachment } from "./platform-wire.test-support.ts";
import {
  clientOn,
  CLOSE_CLASSES,
  closesFrom,
  platformCloses,
  SERVER_CLOSE_EVENT,
} from "./Platform.test-support.ts";
import type { Client } from "./Platform.test-support.ts";
import { ofBytes } from "./PushLaws.test-support.ts";

/** A JSON value: what an attachment or a body holds in these laws. */
type Json = typeof Schema.Json.Type;

type Report = typeof GateReport.Type;

type Reply = typeof GateReport.cases.Reply.Type;

// ---- a world: where the laws run

/** One client of the raw gateway, and the reports the gateway makes: what the world gives a law to talk to. */
export interface Session {
  readonly client: Client;
  readonly reports: Queue.Queue<Report>;
}

/** Where a suite runs: the stand-in, or real workerd. It says what the world can do, so a law asks no more than it can have. */
export interface World {
  readonly kind: "stand-in" | "workerd";
  /** The most times a law may let the object sleep in one run: a real sleep waits for the platform's idle timer. */
  readonly maxSleeps: number;
  /** How long a law waits for a reply that must come. */
  readonly patience: Duration.Input;
  /** One client connecting, as the app's route would call `gateway.upgrade(options)`; the raw gateway hands `tags` to the platform as they are. */
  readonly open: (options?: {
    readonly traceFrames?: boolean;
    readonly tags?: ReadonlyArray<string>;
  }) => Effect.Effect<Session, never, Scope.Scope>;
  /** A socket accepted outside the gateway, with no attachment of its own. */
  readonly stranger: Effect.Effect<Session, never, Scope.Scope>;
  /** The object sleeps: its memory and Layers are dropped and built again on the next event. */
  readonly sleep: Effect.Effect<void>;
  /** Waits long enough for an event that would come to have come, so that none having come can be told. */
  readonly settle: Effect.Effect<void>;
  /** The platform reports the socket broken (an error event). Only the stand-in can say it. */
  readonly drop?: (session: Session) => Effect.Effect<void>;
}

/** Options as the raw gateway is given them: tags under the gateway's brand, with none of its checks. */
const rawOptions = Schema.decodeUnknownSync(RawOptions);

/** The stand-in as a world: a fresh one for each run, its reports kept in one queue the test reads. */
export const memoryWorld: Effect.Effect<World, never, Scope.Scope> = Effect.gen(function* () {
  const reports = yield* Queue.unbounded<Report>();

  const gateway = yield* MemoryGateway.make(
    rawGateway((made): Effect.Effect<void> => Effect.asVoid(Queue.offer(reports, made))),
  );

  const sockets = new WeakMap<Client, Socket.Socket>();
  let count = 0;

  const session = (socket: Socket.Socket) =>
    Effect.map(Effect.orDie(clientOn(socket, `stand-in socket ${(count += 1)}`)), (client) => {
      sockets.set(client, socket);

      return { client, reports } satisfies Session;
    });

  return {
    kind: "stand-in",
    maxSleeps: 3,
    patience: "2 seconds",
    open: (options) =>
      Effect.flatMap(
        gateway.connect(options === undefined ? undefined : rawOptions(options)),
        session,
      ),
    stranger: Effect.flatMap(gateway.stranger, session),
    sleep: gateway.sleep,
    // The stand-in runs its events as fibers in this process: letting them all run is enough.
    settle: Effect.forEach(Array.from({ length: 20 }), () => Effect.yieldNow, {
      concurrency: 1,
      discard: true,
    }),
    drop: ({ client }) => {
      const socket = sockets.get(client);

      return socket === undefined ? Effect.void : gateway.drop(socket);
    },
  };
});

// ---- what a law says to a session

const encodeCommand = Schema.encodeEffect(GateCommandText);

/** The next frame the server sent, as text; a defect when none comes in time. */
const nextFrame = (world: World, client: Client) =>
  Effect.orDie(Effect.timeout(Queue.take(client.inbox), world.patience));

/** The next report the gateway made; a defect when none comes in time. */
const nextReport = (world: World, session: Session) =>
  Effect.orDie(Effect.timeout(Queue.take(session.reports), world.patience));

/**
 * The two reports a server close makes, in whatever order they came: the gateway's own report of what `send` and the attachment did in the
 * closing call, and the platform's close event. The close event is an event of its own and real workerd may deliver it before or after the
 * closing call's report, so a law reads both and finds each by its tag. A report of any other kind leaves that side `undefined`, and the
 * law's check of it names the tags that came.
 */
const serverCloseReports = (world: World, session: Session) =>
  Effect.gen(function* () {
    const reports = [yield* nextReport(world, session), yield* nextReport(world, session)];
    const closed = reports.find(GateReport.guards.ClosedByServer);
    const event = reports.find(GateReport.guards.CloseEvent);

    return { closed, event, tags: reports.map(({ _tag }) => _tag) };
  });

/** Sends one command and takes the reply to it. */
const ask = (world: World, session: Session, command: typeof GateCommand.Type) =>
  Effect.gen(function* () {
    yield* Effect.orDie(session.client.send(yield* Effect.orDie(encodeCommand(command))));

    return yield* nextReply(world, session.client);
  });

/** The next frame, read as a reply of the gateway. */
const nextReply = (world: World, client: Client) =>
  Effect.flatMap(nextFrame(world, client), (text) =>
    Effect.flatMap(Effect.orDie(Schema.decodeUnknownEffect(GateReportText)(text)), (report) =>
      GateReport.guards.Reply(report)
        ? Effect.succeed(report)
        : Effect.die(new Error(`a reply was expected and ${report._tag} came`)),
    ),
  );

/** Every report waiting now, taken; none waiting is an empty list, not a wait. */
const drained = (session: Session) => Queue.clear(session.reports);

// ---- the generators

/** What one drawn run holds for (q): the made-up parts every class is built from. */
interface AttachmentSeed {
  readonly text: string;
  readonly n: number;
  readonly words: ReadonlyArray<string>;
  readonly big: number;
  readonly sleeps: ReadonlyArray<boolean>;
}

/**
 * The generator `attachments`, class (q): values to store, each under 4 KiB of JSON (text with quotes and letters past ASCII, a number, a
 * list, a nested object), a value over 32 KiB of JSON, a value holding a function, and an object changed after it was written. The flags
 * say after which store the object sleeps.
 */
const attachments: Arbitrary.Arbitrary<AttachmentSeed> = Arbitrary.all({
  text: wellFormedText,
  n: between(-1_000_000, 1_000_000),
  words: Arbitrary.array(word, { maxLength: 20 }),
  big: between(33_000, 40_000),
  sleeps: Arbitrary.array(Arbitrary.schema(Schema.Boolean), { minLength: 4, maxLength: 4 }),
});

/** What one drawn run holds for (j): how many frames, and before which ones the object sleeps. */
interface SleepSeed {
  readonly text: string;
  readonly frames: number;
  readonly sleepsAt: ReadonlyArray<number>;
}

/** The generator `sleeps`, class (j): runs of 2 to 8 frames with a sleep at 0 to 3 drawn places, the first frame's included. */
const sleeps: Arbitrary.Arbitrary<SleepSeed> = Arbitrary.all({
  text: wellFormedText,
  frames: between(2, 8),
  sleepsAt: Arbitrary.array(between(0, 7), { maxLength: 3 }),
});

/** The generator `overlap`, class (n): 2 to 10 frames sent at once while the first is held. */
const overlap: Arbitrary.Arbitrary<{ readonly frames: number }> = Arbitrary.all({
  frames: between(2, 10),
});

/** The options of `upgrade` a typed caller writes, and a drawn number of frames the server sends and of frames a stranger sends. */
interface UpgradeSeed {
  readonly choice: number;
  readonly burst: number;
  readonly stranger: number;
  readonly sleepBetween: boolean;
}

/** The generator for M5: which options `connect` is given, how many frames the server sends, and how many a stranger sends. */
const upgrades: Arbitrary.Arbitrary<UpgradeSeed> = Arbitrary.all({
  choice: between(0, 3),
  burst: between(1, 20),
  stranger: between(1, 5),
  sleepBetween: Arbitrary.schema(Schema.Boolean),
});

/** The options a typed caller may write for `upgrade`, in the order the generator picks them. */
const UPGRADE_OPTIONS: ReadonlyArray<{ readonly traceFrames?: boolean } | undefined> = [
  undefined,
  {},
  { traceFrames: true },
  { traceFrames: false },
];

/** What one draw of (m) holds: 1 to 10 words for distinct raw tags, where the widths of a long tag start, and a word that marks a run. */
interface RawTagSeed {
  readonly words: ReadonlyArray<string>;
  readonly start: number;
  readonly mark: string;
}

/** The generator (m): the parts every raw tag list is built from. */
const rawTags: Arbitrary.Arbitrary<RawTagSeed> = Arbitrary.all({
  words: Arbitrary.array(word, { minLength: 1, maxLength: 10 }),
  start: between(0, 3),
  mark: word,
});

// ---- the suite

/** How a suite runs: how many runs a law gets, how many draws each run holds, and whether the draws run side by side. */
interface SuiteOptions {
  readonly runs: number;
  readonly draws: number;
  readonly concurrency: 1 | "unbounded";
}

/**
 * The laws M1 to M5, registered on `tester`, each run on a world that `make` builds fresh for each draw. The stand-in runs many runs of
 * one draw; real workerd runs one run of several draws side by side, so the idle wait of a sleep is waited once.
 */
export const platformLaws = <R>(
  tester: Vitest.Tester<Scope.Scope | R>,
  make: Effect.Effect<World, never, Scope.Scope | R>,
  options: SuiteOptions,
): void => {
  const check = { arbitrary: { seed: SEED, runs: options.runs } };
  // M5 runs at most 200: its draws are small and 200 reach every class.
  const fewer = { arbitrary: { seed: SEED, runs: Math.min(options.runs, 200) } };

  const draws = <A>(arbitrary: Arbitrary.Arbitrary<A>) =>
    Arbitrary.array(arbitrary, { minLength: options.draws, maxLength: options.draws });

  /** Runs `body` on a world of its own for each draw. */
  const each = <A, R>(
    drawn: ReadonlyArray<A>,
    body: (world: World, seed: A) => Effect.Effect<void, never, R>,
  ) =>
    Effect.forEach(drawn, (seed) => Effect.flatMap(make, (world) => body(world, seed)), {
      concurrency: options.concurrency,
      discard: true,
    });

  // M1. Plant: store the attachment by reference (no `structuredClone`): the change after the write is seen, "mutated" is red; clear
  // the value when a write is refused: the read after the big value finds nothing, "big" is red; give the reader the stored object and
  // not a clone: "changed" is red; read null or undefined as a value: "null" and "undefined" are red; give the encode or the decode
  // failure another reason: "encode" or "decode" is red; read the attachment when the effect is built, not when it runs (the stand-in's own plant): "built before" is red.
  tester.prop(
    "M1 property: an attachment is stored by clone, read back equal after every sleep, and refused above 16384 bytes of JSON or holding a function, with the value before kept",
    { seeds: draws(attachments) },
    ({ seeds }) =>
      each(seeds, (world, seed) =>
        Effect.gen(function* () {
          const session = yield* world.open();
          const nested: Json = { label: seed.text, count: seed.n, items: [...seed.words] };

          const small: ReadonlyArray<readonly [string, Json]> = [
            ["text", seed.text],
            ["number", seed.n],
            ["list", [seed.n, ...seed.words]],
            ["nested", nested],
          ];

          let slept = 0;

          const sleepIf = (flag: boolean | undefined) =>
            flag === true && slept < world.maxSleeps
              ? Effect.andThen(
                  Effect.sync(() => {
                    slept += 1;
                  }),
                  world.sleep,
                )
              : Effect.void;

          for (const [index, [id, value]] of small.entries()) {
            const put = yield* ask(world, session, GateCommand.cases.put.make({ value }));

            expect(put.body, `${id}: the store is accepted`).toEqual({ stored: true });
            yield* sleepIf(seed.sleeps[index]);

            const got = yield* ask(world, session, GateCommand.cases.get.make({}));

            expect(got.body, `${id}: read back equal`).toEqual({ value });
          }

          // An object changed after it was written: the platform stored a clone, so the change is not seen.
          const mutated = yield* ask(
            world,
            session,
            GateCommand.cases.putMutated.make({ value: nested }),
          );

          // What the object holds from now on is `{ value: nested }`: the stored object as written, without the change after it.
          const afterMutated: Json = { value: nested };

          expect(
            mutated.body,
            "mutated: the store is accepted and the change after it is not seen",
          ).toEqual({
            outcome: { stored: true },
            read: { value: afterMutated },
          });

          const big = yield* ask(
            world,
            session,
            GateCommand.cases.put.make({ value: "x".repeat(seed.big) }),
          );

          expect(big.body, "big: a value over 16384 bytes of JSON is refused as a write").toEqual({
            refused: "write",
            kalfa: true,
          });
          expect(
            (yield* ask(world, session, GateCommand.cases.get.make({}))).body,
            "big: and the value before is kept",
          ).toEqual({ value: afterMutated });

          const fn = yield* ask(world, session, GateCommand.cases.putFunction.make({}));

          expect(fn.body, "function: a value holding a function is refused as a write").toEqual({
            refused: "write",
            kalfa: true,
          });
          yield* sleepIf(true);
          expect(
            (yield* ask(world, session, GateCommand.cases.get.make({}))).body,
            "function: and the value before is kept, after a sleep too",
          ).toEqual({ value: afterMutated });

          // A value read is a clone too: what the reader changes is not seen by the next read.
          const changed = yield* ask(world, session, GateCommand.cases.getChanged.make({}));

          expect(
            changed.body,
            "changed: a change after a read is made, and the next read does not see it",
          ).toEqual({
            changed: true,
            again: { value: afterMutated },
          });

          // A schema that refuses what it is given: a failed encode is the wrapper's `encode`, a stored value the read schema refuses is its
          // `decode`, and a refused write keeps the value before.
          const whole = yield* ask(
            world,
            session,
            GateCommand.cases.putWhole.make({ value: seed.n }),
          );

          expect(
            whole.body,
            "whole: a whole number is stored through a whole-number schema",
          ).toEqual({ stored: true });
          expect(
            (yield* ask(world, session, GateCommand.cases.getWhole.make({}))).body,
            "whole: and read back through it",
          ).toEqual({ value: seed.n });

          expect(
            (yield* ask(world, session, GateCommand.cases.putWhole.make({ value: seed.n + 0.5 })))
              .body,
            "encode: a number the schema refuses fails as an encode, kalfa's own error",
          ).toEqual({ refused: "encode", kalfa: true });
          expect(
            (yield* ask(world, session, GateCommand.cases.getWhole.make({}))).body,
            "encode: and the value before is kept",
          ).toEqual({ value: seed.n });

          yield* ask(world, session, GateCommand.cases.put.make({ value: seed.text }));
          expect(
            (yield* ask(world, session, GateCommand.cases.getWhole.make({}))).body,
            "decode: a stored value the read schema refuses fails as a decode, kalfa's own error",
          ).toEqual({ refused: "decode", kalfa: true });

          // A read built before a write and run after it sees the write: the platform reads when the effect runs, not when it is made.
          const early = yield* ask(
            world,
            session,
            GateCommand.cases.getBuiltBeforePut.make({ value: nested }),
          );

          expect(
            early.body,
            "built before: a read built before a write and run after it sees the write",
          ).toEqual({
            seen: nested,
          });

          // An empty attachment is a missing one: the wrapper reads null and undefined as `missing`, and a value written after them is read.
          const empties: ReadonlyArray<readonly [string, typeof GateCommand.Type]> = [
            ["null", GateCommand.cases.put.make({ value: null })],
            ["undefined", GateCommand.cases.putUndefined.make({})],
          ];

          for (const [id, command] of empties) {
            expect(
              (yield* ask(world, session, command)).body,
              `${id}: the store is accepted`,
            ).toEqual({
              stored: true,
            });
            expect(
              (yield* ask(world, session, GateCommand.cases.get.make({}))).body,
              `${id}: reads back as missing`,
            ).toEqual({ refused: "missing", kalfa: true });
            yield* ask(world, session, GateCommand.cases.put.make({ value: nested }));
            expect(
              (yield* ask(world, session, GateCommand.cases.get.make({}))).body,
              `${id}: and a value written after it is read`,
            ).toEqual({ value: nested });
          }
        }),
      ),
    check,
  );

  // M2. Plant: keep the built Layer through `sleep`: the wake token stays after a sleep, the first check is red. It says nothing of a socket's
  // identity: real workerd hands a class the same `ws` object for the events of one wake (seen in ticket 3222), and Alchemy's wrapper was new
  // for each event, so no rule of identity holds of the platform's held socket.
  tester.prop(
    "M2 property: after each sleep memory and Layers are built again, every open socket stays open with its attachment",
    { seeds: draws(sleeps) },
    ({ seeds }) =>
      each(seeds, (world, seed) =>
        Effect.gen(function* () {
          const session = yield* world.open();
          const at = new Set(
            seed.sleepsAt.filter((place) => place < seed.frames).slice(0, world.maxSleeps),
          );
          const replies: Array<Reply> = [];
          const slept: Array<boolean> = [];

          for (let frame = 0; frame < seed.frames; frame++) {
            slept.push(at.has(frame));

            if (at.has(frame)) {
              yield* world.sleep;
            }

            replies.push(
              yield* ask(
                world,
                session,
                frame === 0
                  ? GateCommand.cases.put.make({ value: seed.text })
                  : GateCommand.cases.ping.make({}),
              ),
            );
          }

          for (const [frame, reply] of replies.entries()) {
            const before = replies[frame - 1];

            if (before !== undefined) {
              expect(
                reply.wake !== before.wake,
                `frame ${frame}: the wake token is new exactly when the object slept before it`,
              ).toBe(slept[frame]);
            }
          }

          expect(
            Deferred.isDoneUnsafe(session.client.ended),
            "the socket stays open through every sleep",
          ).toBe(false);
          expect(
            (yield* ask(world, session, GateCommand.cases.get.make({}))).body,
            "and its attachment stays",
          ).toEqual({ value: seed.text });
        }),
      ),
    check,
  );

  // M3. Plant: deliver the messages one slot call at a time (wait for a call to end before the next starts): the pings are not answered
  // while the first is held, and the wait for the first ping reply times out.
  tester.prop(
    "M3 property: a message the client writes is delivered while an earlier slot call still runs, in the order written, one slot call for each message",
    { seeds: draws(overlap) },
    ({ seeds }) =>
      each(seeds, (world, seed) =>
        Effect.gen(function* () {
          const session = yield* world.open();

          const send = (command: typeof GateCommand.Type) =>
            Effect.orDie(
              Effect.flatMap(encodeCommand(command), (text) => session.client.send(text)),
            );

          // All at once: the first is held, and nothing answers it until it is released.
          yield* send(GateCommand.cases.hold.make({}));

          for (let frame = 1; frame < seed.frames; frame++) {
            yield* send(GateCommand.cases.ping.make({}));
          }

          const pings: Array<Reply> = [];

          for (let frame = 1; frame < seed.frames; frame++) {
            pings.push(yield* nextReply(world, session.client));
          }

          expect(
            pings.map(({ seq }) => seq),
            "each message is one slot call, started in the order written, while the first still runs",
          ).toEqual(Array.from({ length: seed.frames - 1 }, (_, index) => index + 2));
          expect(
            Math.max(...pings.map(({ active }) => active)),
            "slot calls overlap",
          ).toBeGreaterThanOrEqual(2);

          yield* send(GateCommand.cases.release.make({}));
          const rest = [
            yield* nextReply(world, session.client),
            yield* nextReply(world, session.client),
          ];

          expect(
            rest.map(({ seq }) => seq).sort((left, right) => left - right),
            "the release and the held call each answer once",
          ).toEqual([1, seed.frames + 1]);
        }),
      ),
    check,
  );

  // M4. Plant: let `send` after a server close succeed: the TypeError check is red; give two close events for one client close: the
  // "exactly one" check is red; give the server close's event the server's reason: the reason check is red; give a close the gateway
  // answers to a client close a second close event: "answered" is red; let a second server close send a second close event: "twice" is
  // red; give the close event a wrong code, or send none: the close event check is red (the event may come before or after the closing
  // call's report, so no order is held); run the close event inside the gateway's own close() call: `closing` is 1, red; read a client
  // close with no reason as no event or a reason other than "": the no-reason check is red; give a dropped connection another code than
  // 1006, or a close event after the error event: the drop checks are red.
  tester.prop(
    "M4 property: send after the server's close throws, the close event after it is as real workerd gave it, a client close gives exactly one event with its code and reason, and an error event gives webSocketError",
    { seeds: draws(platformCloses) },
    ({ seeds }) =>
      each(seeds, (world, seed) =>
        Effect.gen(function* () {
          const closes = closesFrom([seed]);

          expect([...new Set(closes.map(({ id }) => id))], "every class of (r) is reached").toEqual(
            [...CLOSE_CLASSES],
          );

          for (const close of closes) {
            const session = yield* world.open();
            const attached = Attachment.cases.kept.make({ value: close.attached });

            yield* ask(world, session, GateCommand.cases.put.make({ value: close.attached }));
            yield* drained(session);

            if (close.by === "server") {
              yield* Effect.orDie(
                Effect.flatMap(
                  encodeCommand(
                    GateCommand.cases.close.make({ code: close.code, reason: close.reason }),
                  ),
                  (text) => session.client.send(text),
                ),
              );
              const { closed, event, tags } = yield* serverCloseReports(world, session);

              expect(
                closed === undefined ? tags : [closed.sent, closed.attachment],
                `${close.id}: send after the server's close throws a TypeError, and the attachment is still there`,
              ).toEqual(["TypeError", attached]);

              expect(
                event === undefined
                  ? tags
                  : [event.code, event.reason, event.wasClean, event.attachment, event.closing],
                `${close.id}: a close event comes, in an event of its own (no close() of the gateway running), as real workerd gave it (code the client's Close frame carried, no reason, clean, attachment kept)`,
              ).toEqual([
                close.code,
                SERVER_CLOSE_EVENT.reason,
                SERVER_CLOSE_EVENT.wasClean,
                attached,
                0,
              ]);

              const ended = yield* Effect.orDie(
                Effect.timeout(Deferred.await(session.client.ended), world.patience),
              );

              expect(
                Predicate.isTagged(ended.error.reason, "SocketCloseError")
                  ? ended.error.reason.code
                  : undefined,
                `${close.id}: the client saw the server's code`,
              ).toBe(close.code);
            } else {
              yield* Effect.orDie(session.client.close(close.code, close.reason));
              const event = yield* nextReport(world, session);

              expect(
                GateReport.guards.CloseEvent(event)
                  ? [event.code, event.reason, event.wasClean, event.attachment]
                  : [event._tag],
                `${close.id}: the event carries the client's code and reason`,
              ).toEqual([close.code, close.reason, true, attached]);
            }

            yield* world.settle;
            expect(
              (yield* drained(session)).map(({ _tag }) => _tag),
              `${close.id}: exactly one close event comes`,
            ).toEqual([]);
          }

          // A client close with no reason argument, as the core makes its own (`new Socket.CloseEvent(1000)`): the event's reason is empty.
          for (const close of closes.filter(({ by }) => by === "client")) {
            const session = yield* world.open();
            const attached = Attachment.cases.kept.make({ value: close.attached });

            yield* ask(world, session, GateCommand.cases.put.make({ value: close.attached }));
            yield* drained(session);
            yield* Effect.orDie(session.client.close(close.code));
            const event = yield* nextReport(world, session);

            expect(
              GateReport.guards.CloseEvent(event)
                ? [event.code, event.reason, event.wasClean, event.attachment, event.closing]
                : [event._tag],
              `${close.id}, no reason argument: the event carries the client's code and an empty reason`,
            ).toEqual([close.code, "", true, attached, 0]);
            yield* world.settle;
            expect(
              (yield* drained(session)).map(({ _tag }) => _tag),
              `${close.id}, no reason argument: exactly one close event comes`,
            ).toEqual([]);
          }

          // A client close answered with a `close()` of the gateway's own, as the platform's WebSocket page tells a handler to: the platform
          // gives no second close event for it.
          const marker = Attachment.cases.kept.make({ value: { answerClose: true } });

          for (const close of closes.filter(({ by }) => by === "client")) {
            const session = yield* world.open();

            yield* ask(world, session, GateCommand.cases.answerClose.make({}));
            yield* drained(session);
            yield* Effect.orDie(session.client.close(close.code, close.reason));
            const event = yield* nextReport(world, session);

            expect(
              GateReport.guards.CloseEvent(event)
                ? [event.code, event.reason, event.wasClean, event.attachment]
                : [event._tag],
              `${close.id}, answered: the event carries the client's code and reason`,
            ).toEqual([close.code, close.reason, true, marker]);
            yield* world.settle;
            expect(
              (yield* drained(session)).map(({ _tag }) => _tag),
              `${close.id}, answered: the gateway's own close gives no second close event`,
            ).toEqual([]);
          }

          // A server close made twice: the second changes nothing, so one close event comes, with the first close's code.
          const twice = closes.find(({ id }) => id === "server 3000 to 4999");

          if (twice !== undefined) {
            const session = yield* world.open();
            const attached = Attachment.cases.kept.make({ value: twice.attached });

            yield* ask(world, session, GateCommand.cases.put.make({ value: twice.attached }));
            yield* drained(session);
            yield* Effect.orDie(
              Effect.flatMap(
                encodeCommand(
                  GateCommand.cases.closeTwice.make({ code: twice.code, reason: twice.reason }),
                ),
                (text) => session.client.send(text),
              ),
            );
            const { closed, event, tags } = yield* serverCloseReports(world, session);

            expect(
              closed === undefined ? tags : [closed.sent, closed.attachment],
              "twice: send after the closes throws a TypeError, and the attachment is still there",
            ).toEqual(["TypeError", attached]);

            expect(
              event === undefined
                ? tags
                : [event.code, event.reason, event.attachment, event.closing],
              "twice: one close event comes, with the first close's code, in an event of its own",
            ).toEqual([twice.code, SERVER_CLOSE_EVENT.reason, attached, 0]);

            const ended = yield* Effect.orDie(
              Effect.timeout(Deferred.await(session.client.ended), world.patience),
            );

            expect(
              Predicate.isTagged(ended.error.reason, "SocketCloseError")
                ? ended.error.reason.code
                : undefined,
              "twice: the client saw the first close's code",
            ).toBe(twice.code);
            yield* world.settle;
            expect(
              (yield* drained(session)).map(({ _tag }) => _tag),
              "twice: and no second close event comes",
            ).toEqual([]);
          }

          if (world.drop !== undefined) {
            const session = yield* world.open();

            yield* ask(world, session, GateCommand.cases.put.make({ value: "broken" }));
            yield* drained(session);
            yield* world.drop(session);
            const event = yield* nextReport(world, session);

            expect(event._tag, "an error event gives webSocketError, and no close event").toBe(
              "ErrorEvent",
            );

            const ended = yield* Effect.orDie(
              Effect.timeout(Deferred.await(session.client.ended), world.patience),
            );

            expect(
              Predicate.isTagged(ended.error.reason, "SocketCloseError")
                ? ended.error.reason.code
                : undefined,
              "a dropped connection ends the client's socket with 1006",
            ).toBe(1006);
            yield* world.settle;
            expect(
              (yield* drained(session)).map(({ _tag }) => _tag),
              "an error event gives no close event after it",
            ).toEqual([]);
          }
        }),
      ),
    check,
  );

  // M5. Plant: give a stranger an empty object as its attachment: the stranger's `get` finds a value, not `missing`; make `upgrade` drop
  // its options: the options check is red; send the frames in another order: the burst check is red.
  tester.prop(
    "M5 property: a stranger has no attachment and its events reach the slots, and connect reaches upgrade with the options as given and delivers what the server sends in order",
    { seeds: draws(upgrades) },
    ({ seeds }) =>
      each(seeds, (world, seed) =>
        Effect.gen(function* () {
          const given = UPGRADE_OPTIONS[seed.choice % UPGRADE_OPTIONS.length];
          const session = yield* world.open(given);
          const upgraded = yield* nextReport(world, session);

          expect(
            GateReport.guards.Upgraded(upgraded) ? upgraded.options : upgraded._tag,
            "upgrade is called with the options as given",
          ).toEqual(given ?? null);

          yield* Effect.orDie(
            Effect.flatMap(encodeCommand(GateCommand.cases.burst.make({ n: seed.burst })), (text) =>
              session.client.send(text),
            ),
          );
          const frames: Array<string> = [];

          for (let index = 0; index < seed.burst; index++) {
            frames.push(yield* nextFrame(world, session.client));
          }

          expect(frames, "what the server sends arrives in order").toEqual(
            Array.from({ length: seed.burst }, (_, index) => `burst-${index}`),
          );

          // A stranger: a socket accepted outside the gateway.
          const stranger = yield* world.stranger;

          for (let index = 0; index < seed.stranger; index++) {
            if (index === 1 && seed.sleepBetween) {
              yield* world.sleep;
            }

            const reply = yield* ask(world, stranger, GateCommand.cases.get.make({}));

            expect(reply.body, "a stranger has no attachment").toEqual({
              refused: "missing",
              kalfa: true,
            });
          }

          yield* Effect.orDie(stranger.client.close(1000, ""));
          const event = yield* nextReport(world, stranger);

          expect(
            GateReport.guards.CloseEvent(event) ? [event.code, event.attachment] : [event._tag],
            "a stranger's close event reaches the slot, with no attachment",
          ).toEqual([1000, Attachment.cases.gone.make({})]);
          yield* world.settle;
        }),
      ),
    fewer,
  );

  /** Lists the sockets the platform holds with a raw tag, asked on `session`: how many, and what each one's attachment holds. */
  const find = (world: World, session: Session, tag: string) =>
    Effect.map(ask(world, session, GateCommand.cases.find.make({ tag })), ({ body }) => body);

  // M7. Plant, in the stand-in: count raw entries, not distinct ones: the 12 entries with their repeats before the 10th distinct are refused,
  // red on the stand-in (workerd keeps the law honest); count distinct tags only: the repeat after the 10th distinct is taken, red; count
  // characters, not bytes: the 129 characters of two bytes are taken, red; never take a closed socket off the list:
  // it is still listed after its close event, red; keep the list in the wake's memory: after a sleep nothing is listed, red; never take a
  // socket off the list after its error event (the stand-in's `drop`, as G15 uses it): it is still listed, red.
  tester.prop(
    "M7 property: a socket accepted with raw tags is listed by find for each of them, once, on every wake; 10 distinct tags of 256 bytes are taken, and 12 entries whose repeats come before the 10th distinct; an 11th distinct tag, any entry after the 10th distinct (a repeat too), a tag of 257 bytes, or 129 characters of two bytes throws at accept and no socket is accepted; a socket is no longer listed once its close event has run, or, on the stand-in, its error event",
    { seeds: draws(rawTags) },
    ({ seeds }) =>
      each(seeds, (world, seed) =>
        Effect.gen(function* () {
          const probe = yield* world.open();
          const named = [...new Set(seed.words)].map((each, index) => `m${index}:${each}`);
          const long = Array.from(
            { length: 10 },
            (_, index) => `${index}${ofBytes(255, seed.start + index)}`,
          );
          const tenWords = Array.from({ length: 10 }, (_, index) => `r${index}:${seed.mark}`);

          const lists: ReadonlyArray<{
            readonly id: string;
            readonly given: ReadonlyArray<string>;
          }> = [
            { id: `${named.length} distinct words`, given: named },
            { id: "10 distinct tags of 256 bytes", given: long },
            // workerd reads the list in order and refuses any entry once it holds 10 distinct tags, so the repeats come first.
            {
              id: "12 entries with 10 distinct, the repeats before the 10th",
              given: [
                tenWords[0] ?? "",
                ...tenWords.slice(0, 2),
                tenWords[1] ?? "",
                ...tenWords.slice(2),
              ],
            },
          ];

          const held: Array<{
            readonly id: string;
            readonly session: Session;
            readonly tags: ReadonlyArray<string>;
          }> = [];

          for (const [index, { id, given }] of lists.entries()) {
            const session = yield* world.open({ tags: given });

            expect(
              (yield* ask(world, session, GateCommand.cases.put.make({ value: { mark: index } })))
                .body,
              `${id}: taken`,
            ).toEqual({
              stored: true,
            });
            held.push({ id, session, tags: [...new Set(given)] });
          }

          const listedOnce = (when: string) =>
            Effect.forEach(held, ({ id, tags }, index) =>
              Effect.forEach(tags, (tag) =>
                Effect.map(find(world, probe, tag), (body) => {
                  expect(
                    body,
                    `${id}, ${when}: find lists the socket for each of its tags, once`,
                  ).toEqual({
                    found: 1,
                    kept: [{ mark: index }],
                  });
                }),
              ),
            );

          yield* listedOnce("in the wake it was accepted in");

          if (world.maxSleeps > 0) {
            yield* world.sleep;
            yield* listedOnce("after a sleep");
          }

          const refused: ReadonlyArray<{
            readonly id: string;
            readonly given: ReadonlyArray<string>;
          }> = [
            {
              id: "11 distinct tags",
              given: [
                `x0:${seed.mark}`,
                ...Array.from({ length: 10 }, (_, index) => `y${index}:${seed.mark}`),
              ],
            },
            { id: "a tag of 257 bytes", given: [`x1:${seed.mark}`, ofBytes(257, seed.start)] },
            {
              id: "129 characters of two bytes (258 bytes)",
              given: [`x2:${seed.mark}`, "é".repeat(129)],
            },
            {
              id: "a repeat after the 10th distinct tag",
              given: [
                `x3:${seed.mark}`,
                ...Array.from({ length: 9 }, (_, index) => `z${index}:${seed.mark}`),
                `x3:${seed.mark}`,
              ],
            },
          ];

          for (const [index, { id, given }] of refused.entries()) {
            const exit = yield* Effect.exit(world.open({ tags: given }));

            expect(Exit.isFailure(exit), `${id}: the accept throws`).toBe(true);
            expect(
              yield* find(world, probe, `x${index}:${seed.mark}`),
              `${id}: and no socket is accepted`,
            ).toEqual({
              found: 0,
              kept: [],
            });
          }

          const [first] = held;

          if (first !== undefined) {
            yield* Effect.orDie(first.session.client.close(1000, ""));

            let event: Report | undefined;

            while (event === undefined) {
              const report = yield* nextReport(world, first.session);

              event = GateReport.guards.CloseEvent(report) ? report : undefined;
            }

            yield* world.settle;

            for (const tag of first.tags) {
              expect(
                yield* find(world, probe, tag),
                "once its close event has run, the socket is no longer listed",
              ).toEqual({
                found: 0,
                kept: [],
              });
            }
          }

          // An error event: only the stand-in can make one, as with G15.
          if (world.drop !== undefined) {
            const tag = `e:${seed.mark}`;
            const broken = yield* world.open({ tags: [tag] });

            expect(yield* find(world, probe, tag), "a socket about to break is listed").toEqual({
              found: 1,
              kept: [null],
            });

            yield* world.drop(broken);

            let errored: Report | undefined;

            while (errored === undefined) {
              const report = yield* nextReport(world, broken);

              errored = GateReport.guards.ErrorEvent(report) ? report : undefined;
            }

            yield* world.settle;

            expect(
              yield* find(world, probe, tag),
              "once its error event has run, the socket is no longer listed",
            ).toEqual({ found: 0, kept: [] });
          }

          yield* world.settle;
        }),
      ),
    fewer,
  );
};

/**
 * The law M6, on the stand-in alone: the attachment's limit, which the platform counts in bytes of structured clone and the stand-in in bytes
 * of JSON text in UTF-8, so only the stand-in's own edge can be pinned. A text of exactly 16,384 bytes of JSON is kept, and one byte more
 * is refused with the value before kept, whether the bytes are one, two, three or four to a character.
 */
export const limitLaws = <R>(
  tester: Vitest.Tester<Scope.Scope | R>,
  make: Effect.Effect<World, never, Scope.Scope | R>,
  options: Pick<SuiteOptions, "runs">,
): void => {
  /** The characters whose UTF-8 width is 1, 2, 3 and 4 bytes, each a class every run reaches. */
  const WIDTHS = ["x", "é", "€", "😀"] as const;
  const BODY_BYTES = 16_384 - 2;

  // M6. Plant: change the limit's `<=` to `<`: the exact text is refused, red; count characters in place of bytes: the multi-byte texts
  // are kept past the limit, red.
  tester.prop(
    "M6 property: an attachment of exactly 16384 bytes of JSON text in UTF-8 is kept and one byte more is refused, with the value before kept, for characters of one to four bytes",
    { pad: pick(["a", "k", "z", "7"]) },
    ({ pad }) =>
      Effect.gen(function* () {
        const world = yield* make;
        const session = yield* world.open();

        for (const unit of WIDTHS) {
          const width = new TextEncoder().encode(unit).length;
          const count = Math.floor(BODY_BYTES / width);
          const exact = unit.repeat(count) + pad.repeat(BODY_BYTES - count * width);

          expect(
            new TextEncoder().encode(JSON.stringify(exact)).length,
            `${unit}: the text is the limit`,
          ).toBe(16_384);
          expect(
            (yield* ask(world, session, GateCommand.cases.put.make({ value: exact }))).body,
            `${unit}: exactly the limit is kept`,
          ).toEqual({ stored: true });
          expect(
            (yield* ask(world, session, GateCommand.cases.get.make({}))).body,
            `${unit}: and read back`,
          ).toEqual({
            value: exact,
          });
          expect(
            (yield* ask(world, session, GateCommand.cases.put.make({ value: `${exact}${pad}` })))
              .body,
            `${unit}: one byte more is refused`,
          ).toEqual({ refused: "write", kalfa: true });
          expect(
            (yield* ask(world, session, GateCommand.cases.get.make({}))).body,
            `${unit}: and the value before is kept`,
          ).toEqual({ value: exact });
        }
      }),
    { arbitrary: { seed: SEED, runs: Math.min(options.runs, 50) } },
  );
};
