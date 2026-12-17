// The worlds the laws of `serve` (G1 to G16, ticket 2067) and of its push (U1 to U8, ticket 3223) run in: what a world gives a law, and the
// stand-in's world, which every pull request runs. Real workerd's world is in `GatewayLaws.integration.test.ts`. The fixture app the stand-in
// holds is `gateway-fixture.test-support.ts`; the suites are `GatewayLaws.test-support.ts` and `PushLaws.test-support.ts`.
import { Effect, Latch, Layer, Predicate, Queue, References, Schema, Tracer } from "effect";
import type { Duration, Exit, Scope } from "effect";
import type { Socket } from "effect/socket";

import { Format } from "../index.ts";
import type { FormatError } from "../index.ts";
import { recording } from "../Transport.test-support.ts";
import { fixtureGateway } from "./gateway-fixture.test-support.ts";
import type { NoteTap } from "./gateway-fixture.test-support.ts";
import type { Report, Script } from "./gateway-wire.test-support.ts";
import { Gateway, Hibernation } from "./index.ts";
import type { HeldSocket, NoteError, Target } from "./index.ts";
import { attach } from "./internal/attachment.ts";
import * as MemoryGateway from "./MemoryGateway.ts";
import { clientOn } from "./Platform.test-support.ts";
import type { Client } from "./Platform.test-support.ts";
import { Pushed } from "./push-wire.test-support.ts";
import type { PushOutcome } from "./push-wire.test-support.ts";

/** A JSON value: what an attachment or a command holds in these laws. */
type Json = typeof Schema.Json.Type;

/** The options `upgrade` takes, as the gateway types them. */
type UpgradeOptions = Parameters<Gateway["Service"]["upgrade"]>[0];

// ---- a world: where the laws run

/** One client of the fixture, and the reports the fixture makes: what the world gives a law to talk to. */
export interface Session {
  readonly client: Client;
  readonly reports: Queue.Queue<typeof Report.Type>;
  /** Writes one frame as bytes. */
  readonly bytes: (data: Uint8Array) => Effect.Effect<void>;
}

/** What only the stand-in can do, and see: the platform's own rules are not ours to bend on real workerd. */
interface StandIn {
  /** The platform reports the socket broken (an error event). */
  readonly drop: (session: Session) => Effect.Effect<void>;
  /** Sets the attachment of the socket behind `session`, as another part of the class would. */
  readonly tamper: (session: Session, attachment: Json) => Effect.Effect<void>;
  /** Reads the attachment of the socket behind `session` as it is stored. */
  readonly peek: (session: Session) => Effect.Effect<Json | undefined>;
  /** One client connecting with options as a cast lets them through, which `upgrade` must refuse. */
  readonly openUnchecked: (options: Json) => Effect.Effect<Session, never, Scope.Scope>;
  /** A push to a target as a cast lets it through, which `push` must refuse; how it ended. */
  readonly pushUnchecked: (
    to: Json,
    value: typeof Pushed.Type,
  ) => Effect.Effect<Exit.Exit<void, FormatError>>;
  /** What the fixture reports, for a law that has no session to read it from. */
  readonly reports: Queue.Queue<typeof Report.Type>;
  /** How many sockets `upgrade` has accepted. */
  readonly accepted: Effect.Effect<number>;
  /** Every span the gateway made, and every line it logged at any level. */
  readonly spans: ReadonlyArray<Tracer.Span>;
  readonly lines: ReadonlyArray<string>;
  /** Every `NoteError` a handler of the fixture was given. */
  readonly noteErrors: ReadonlyArray<NoteError>;
  /** How many times the gateway called `close` on a socket it holds. */
  readonly closeCalls: Effect.Effect<number>;
  /** How many times the gateway called the platform's accept, whether the platform took the socket or threw. */
  readonly upgradeCalls: Effect.Effect<number>;
  /** Makes the next `send` on the socket of connection `id` throw, once, as a platform socket that broke under the call would. */
  readonly failSend: (id: string) => Effect.Effect<void>;
  /**
   * Holds every close event of the platform at its start while `held` is true, as a busy object would: a socket the server closed stays
   * listed by `find` until its close event has run.
   */
  readonly holdCloseEvents: (held: boolean) => Effect.Effect<void>;
  /**
   * Breaks the platform's attachment for what follows, as a platform that fails would: `closing mark` makes a write of `closing: true` fail;
   * `after the next frame call` makes every read fail once the next call of `frame` has begun; `none` mends it.
   */
  readonly fault: (kind: Fault) => Effect.Effect<void>;
}

/** The ways the stand-in's platform can be made to fail. */
type Fault = "none" | "closing mark" | "after the next frame call";

/** Where a suite runs: the stand-in, or real workerd. It says what the world can do, so a law asks no more than it can have. */
export interface World {
  readonly kind: "stand-in" | "workerd";
  /** The most times a law may let the object sleep in one run: a real sleep waits for the platform's idle timer. */
  readonly maxSleeps: number;
  /** How long a law waits for a reply that must come. */
  readonly patience: Duration.Input;
  /** What the fixture's `open` and `closed` do in this world. */
  readonly script: typeof Script.Type;
  /** One client connecting, as the app's route would call `gateway.upgrade(options)`. */
  readonly open: (options?: UpgradeOptions) => Effect.Effect<Session, never, Scope.Scope>;
  /** A socket accepted outside the gateway, with no attachment of its own. */
  readonly stranger: Effect.Effect<Session, never, Scope.Scope>;
  /** A socket the class accepts itself with these raw platform tags, and no attachment of its own. */
  readonly accept: (tags: ReadonlyArray<string>) => Effect.Effect<Session, never, Scope.Scope>;
  /** A push of `value` (the `Pushed` schema) the class makes from outside any socket event, and how it ended. */
  readonly push: (to: Target, value: typeof Pushed.Type) => Effect.Effect<typeof PushOutcome.Type>;
  /** The object sleeps: its memory and Layers are dropped and built again on the next event. */
  readonly sleep: Effect.Effect<void>;
  /** Waits long enough for an event that would come to have come, so that none having come can be told. */
  readonly settle: Effect.Effect<void>;
  /** Runs a law's body with this world's tracer and logger in place. */
  readonly watch: <A, E, R>(effect: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>;
  readonly standIn?: StandIn;
}

/** An attachment value with `undefined` left out: what a stand-in reads as there being none. */
const NO_ATTACHMENT = "no attachment";

/** A value of no type: what a caller who is not typed gives `upgrade`. */
const loose = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Any));

const peekMarker = "\u0000peek";

const tamperMarker = "\u0000tamper ";

/**
 * Lets a law of the stand-in set and read a socket's attachment as another part of the class would: a message that starts with a marker no frame of
 * a law starts with is taken here and goes no further. It is the only place a law touches a socket the gateway holds.
 */
const tampered = (
  peeked: Queue.Queue<Json | typeof NO_ATTACHMENT>,
  faulty: (socket: HeldSocket) => HeldSocket,
  closeGate: Latch.Latch,
): Layer.Layer<Gateway, never, Gateway> =>
  Layer.effect(
    Gateway,
    Effect.map(Gateway, (gateway) =>
      Gateway.of({
        ...gateway,
        webSocketMessage: (socket, message) => {
          if (Predicate.isString(message) && message.startsWith(peekMarker)) {
            return Effect.flatMap(
              Effect.match(attach(socket).getAttachment(Schema.Json), {
                onSuccess: (kept): Json | typeof NO_ATTACHMENT => kept,
                onFailure: () => NO_ATTACHMENT,
              }),
              (kept) => Queue.offer(peeked, kept),
            ).pipe(Effect.asVoid);
          }

          if (Predicate.isString(message) && message.startsWith(tamperMarker)) {
            return Effect.orDie(
              Effect.flatMap(
                Schema.decodeUnknownEffect(Schema.fromJsonString(Schema.Json))(
                  message.slice(tamperMarker.length),
                ),
                (value) => attach(socket).setAttachment(Schema.Json, value),
              ),
            );
          }

          return gateway.webSocketMessage(faulty(socket), message);
        },
        // A close or an error event of the platform is handled in a span of the test's own, so a law sees an event the gateway leaves there.
        webSocketClose: Effect.fn("test.slot")(function* (socket, code, reason, wasClean) {
          yield* closeGate.await;

          return yield* gateway.webSocketClose(faulty(socket), code, reason, wasClean);
        }),
        webSocketError: Effect.fn("test.slot")(function* (socket, cause) {
          return yield* gateway.webSocketError(faulty(socket), cause);
        }),
      }),
    ),
  );

/** The stand-in as a world, for a fixture that does what `script` says: a fresh one for each run, its reports kept in one queue the test reads. */
export const memoryWorld = (script: typeof Script.Type): Effect.Effect<World, never, Scope.Scope> =>
  Effect.gen(function* () {
    const reports = yield* Queue.unbounded<typeof Report.Type>();
    const peeked = yield* Queue.unbounded<Json | typeof NO_ATTACHMENT>();
    const noteErrors: Array<NoteError> = [];
    const spans: Array<Tracer.Span> = [];
    let accepted = 0;
    let upgradeCalls = 0;
    let closeCalls = 0;
    const faults = { closingMark: false, armed: false, unreadable: false };
    // The connection whose next `send` throws, once.
    let failingSend: string | undefined;
    // Open, close events run; closed, each waits at its start.
    const closeGate = yield* Latch.make(true);

    const delegate = yield* Tracer.Tracer;

    const tracer = Tracer.make({
      span(options) {
        const span = delegate.span(options);
        spans.push(span);

        return span;
      },
    });

    const logs = recording();

    const tap: NoteTap = {
      noted: (error) => {
        noteErrors.push(error);
      },
    };

    // Every socket the gateway holds goes through here: its `close` calls are counted, and a fault of the test makes its attachment fail.
    const thrown = (what: string): never => {
      throw new Error(`a fault of the test: ${what}`);
    };

    const faulty = (socket: HeldSocket): HeldSocket => ({
      send: (data) => {
        const held: unknown = socket.deserializeAttachment();

        if (
          failingSend !== undefined &&
          Predicate.hasProperty(held, "id") &&
          held.id === failingSend
        ) {
          failingSend = undefined;
          thrown("send");
        }

        socket.send(data);
      },
      close: (code, reason) => {
        closeCalls += 1;
        socket.close(code, reason);
      },
      deserializeAttachment: (): unknown =>
        faults.unreadable ? thrown("unreadable") : socket.deserializeAttachment(),
      serializeAttachment: (value: unknown) =>
        faults.closingMark && Predicate.hasProperty(value, "closing") && value.closing === true
          ? thrown("unwritable")
          : socket.serializeAttachment(value),
    });

    // The Hibernation the object is given is counted: a refused upgrade accepts no socket. Every socket it gives goes through `faulty`.
    const counting = Layer.effect(
      Hibernation,
      Effect.map(Hibernation, (hibernation) =>
        Hibernation.of({
          upgrade: (tags) =>
            Effect.suspend(() => {
              upgradeCalls += 1;

              return Effect.map(
                Effect.tap(hibernation.upgrade(tags), () =>
                  Effect.sync(() => {
                    accepted += 1;
                  }),
                ),
                ([response, socket]) => [response, faulty(socket)] as const,
              );
            }),
          find: (tag) => Effect.map(hibernation.find(tag), (sockets) => sockets.map(faulty)),
          autoRespond: hibernation.autoRespond,
        }),
      ),
    );

    const gateway = yield* MemoryGateway.make(
      tampered(peeked, faulty, closeGate).pipe(
        Layer.provide(
          fixtureGateway(
            (made): Effect.Effect<void> =>
              Effect.andThen(
                Effect.sync(() => {
                  // "after the next frame call": the call has begun, so what follows it cannot read the attachment.
                  if (
                    faults.armed &&
                    Predicate.isTagged(made, "Called") &&
                    made.event === "frame"
                  ) {
                    faults.armed = false;
                    faults.unreadable = true;
                  }
                }),
                Queue.offer(reports, made),
              ).pipe(Effect.asVoid),
            script,
            tap,
          ),
        ),
        Layer.provide(Format.layerJsonRpc),
        Layer.provide(counting),
      ),
    );

    const sockets = new WeakMap<Client, Socket.Socket>();
    let count = 0;

    const session = (socket: Socket.Socket) =>
      Effect.gen(function* () {
        const client = yield* Effect.orDie(clientOn(socket, `stand-in socket ${(count += 1)}`));
        const writer = yield* socket.writer;

        sockets.set(client, socket);

        return {
          client,
          reports,
          bytes: (data) => Effect.orDie(writer.write(data)),
        } satisfies Session;
      });

    const through = (session: Session, text: string) => Effect.orDie(session.client.send(text));

    return {
      kind: "stand-in",
      maxSleeps: 3,
      patience: "2 seconds",
      script,
      open: (options) => Effect.flatMap(gateway.connect(options), session),
      stranger: Effect.flatMap(gateway.stranger, session),
      accept: (tags) => Effect.flatMap(gateway.accept(tags), session),
      push: (to, value) =>
        gateway
          .call((held) => held.push(to, Pushed, value))
          .pipe(
            Effect.match({
              onSuccess: (): typeof PushOutcome.Type => "ok",
              onFailure: (error: FormatError) => error.reason,
            }),
          ),
      sleep: gateway.sleep,
      // The stand-in runs its events as fibers in this process: letting them all run is enough.
      settle: Effect.forEach(Array.from({ length: 200 }), () => Effect.yieldNow, {
        concurrency: 1,
        discard: true,
      }),
      watch: (effect) =>
        effect.pipe(
          Effect.withTracer(tracer),
          Effect.provide(logs.layer),
          Effect.provideService(References.MinimumLogLevel, "All"),
        ),
      standIn: {
        drop: ({ client }) => {
          const socket = sockets.get(client);

          return socket === undefined ? Effect.void : gateway.drop(socket);
        },
        tamper: (target, attachment) =>
          through(target, `${tamperMarker}${JSON.stringify(attachment)}`),
        peek: (target) =>
          Effect.andThen(through(target, peekMarker), Queue.take(peeked)).pipe(
            Effect.map((kept) => (kept === NO_ATTACHMENT ? undefined : kept)),
          ),
        openUnchecked: (options) =>
          // A caller who is not typed: the options go through JSON, which gives back a value of no type.
          Effect.flatMap(gateway.connect(loose(JSON.stringify(options))), session),
        pushUnchecked: (to, value) =>
          // A caller who is not typed: the target goes through JSON, which gives back a value of no type.
          Effect.exit(gateway.call((held) => held.push(loose(JSON.stringify(to)), Pushed, value))),
        reports,
        accepted: Effect.sync(() => accepted),
        spans,
        lines: logs.lines,
        noteErrors,
        closeCalls: Effect.sync(() => closeCalls),
        upgradeCalls: Effect.sync(() => upgradeCalls),
        failSend: (id) =>
          Effect.sync(() => {
            failingSend = id;
          }),
        holdCloseEvents: (held) => Effect.asVoid(held ? closeGate.close : closeGate.open),
        fault: (kind) =>
          Effect.sync(() => {
            faults.closingMark = kind === "closing mark";
            faults.armed = kind === "after the next frame call";
            faults.unreadable = false;
          }),
      },
    };
  });
