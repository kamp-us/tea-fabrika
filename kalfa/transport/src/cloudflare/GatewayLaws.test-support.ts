// What the laws of `serve` share (slice 2 of ticket 2067, laws G1 to G12): the generators, the world they run in, and the suite itself. One
// suite runs on two worlds, the stand-in (`@kalfa/transport/cloudflare/memory`) on every pull request and real workerd
// (`GatewayLaws.integration.test.ts`) in the proof run, so the stand-in is held to what the platform does. Every generator is an Effect
// Arbitrary, built on `../Transport.test-support.ts`, which this file imports and never edits. Each law makes, from each draw, one input
// for every class it names, so every class is reached in every run. The fixture app on `serve` is `gateway-fixture.test-support.ts`,
// and the words a client and the fixture say to each other are `gateway-wire.test-support.ts`.
import { expect } from "@effect/vitest";
import type { Vitest } from "@effect/vitest";
import {
  Arbitrary,
  Cause,
  Deferred,
  Effect,
  Exit,
  Latch,
  Layer,
  Option,
  Predicate,
  Queue,
  References,
  Schema,
  Tracer,
} from "effect";
import type { Duration, Scope } from "effect";
import type { Socket } from "effect/socket";
import { Format } from "../index.ts";
import type { FormatError } from "../index.ts";
import {
  between,
  brokenMetas,
  notification,
  Progress,
  recording,
  refusedFrames,
  SEED,
  spanText,
  traceSeed,
  validTraces,
  wellFormedText,
  word,
} from "../Transport.test-support.ts";
import { fixtureGateway, REAL_SCRIPT } from "./gateway-fixture.test-support.ts";
import type { NoteTap } from "./gateway-fixture.test-support.ts";
import { Command, CommandText, Note, NoteJson, NoteSeen, ReportText } from "./gateway-wire.test-support.ts";
import type { Report, Returned, Script, Called, SlotFailed } from "./gateway-wire.test-support.ts";
import { ConnectionId, Gateway, Hibernation } from "./index.ts";
import type { HeldSocket, NoteError, Target } from "./index.ts";
import { attach } from "./internal/attachment.ts";
import * as MemoryGateway from "./MemoryGateway.ts";
import { clientOn } from "./Platform.test-support.ts";
import type { Client } from "./Platform.test-support.ts";
import { Pushed } from "./push-wire.test-support.ts";
import type { PushOutcome } from "./push-wire.test-support.ts";

/** A JSON value: what an attachment or a command holds in these laws. */
type Json = typeof Schema.Json.Type;

type Held = typeof Note.Type;

type Seen = typeof Called.Type;

/** The options `upgrade` takes, as the gateway types them. */
export type UpgradeOptions = Parameters<Gateway["Service"]["upgrade"]>[0];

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
  readonly pushUnchecked: (to: Json, value: typeof Pushed.Type) => Effect.Effect<Exit.Exit<void, FormatError>>;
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
                Schema.decodeUnknownEffect(Schema.fromJsonString(Schema.Json))(message.slice(tamperMarker.length)),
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

        if (failingSend !== undefined && Predicate.hasProperty(held, "id") && held.id === failingSend) {
          failingSend = undefined;
          thrown("send");
        }

        socket.send(data);
      },
      close: (code, reason) => {
        closeCalls += 1;
        socket.close(code, reason);
      },
      deserializeAttachment: (): unknown => (faults.unreadable ? thrown("unreadable") : socket.deserializeAttachment()),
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
                  if (faults.armed && Predicate.isTagged(made, "Called") && made.event === "frame") {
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
      settle: Effect.forEach(Array.from({ length: 200 }), () => Effect.yieldNow, { concurrency: 1, discard: true }),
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
        tamper: (target, attachment) => through(target, `${tamperMarker}${JSON.stringify(attachment)}`),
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

// ---- what a law says to a session

const encodeCommand = Schema.encodeEffect(CommandText);

const decodeReport = Schema.decodeUnknownEffect(ReportText);

export const encodeNote = Schema.encodeSync(NoteJson);

const decodeNote = Schema.decodeUnknownSync(NoteJson);

/** An attachment, read as the record of JSON it is. */
const asRecord = Schema.decodeUnknownSync(Schema.Record(Schema.String, Schema.Json));

/** Two notes are the same when the note schema's own equivalence says so. */
const sameNote = Schema.toEquivalence(Note);

/** The next frame the server sent, as text; a defect when none comes in time. */
export const nextFrame = (world: World, client: Client) =>
  Effect.orDie(Effect.timeout(Queue.take(client.inbox), world.patience));

/** The next report the fixture made; a defect when none comes in time. */
const nextReport = (world: World, session: Session) =>
  Effect.orDie(Effect.timeout(Queue.take(session.reports), world.patience));

/** Every report waiting now, taken; none waiting is an empty list, not a wait. */
export const drained = (session: Session) => Queue.clear(session.reports);

/** Every frame waiting now, taken. */
export const inboxed = (session: Session) => Queue.clear(session.client.inbox);

export const send = (session: Session, text: string) => Effect.orDie(session.client.send(text));

export const tell = (session: Session, command: typeof Command.Type) =>
  Effect.flatMap(Effect.orDie(encodeCommand(command)), (text) => send(session, text));

/** Whether a report is a call of a handler, and not a slot that failed. */
const isCalled = Predicate.isTagged("Called");

/** Whether a report says a handler returned. */
const isReturned = (report: typeof Report.Type): report is typeof Returned.Type =>
  Predicate.isTagged(report, "Returned");

/** The next frame, read as the reply of a call of the fixture. */
export const reply = (world: World, session: Session): Effect.Effect<Seen> =>
  Effect.flatMap(nextFrame(world, session.client), (text) =>
    Effect.flatMap(Effect.orDie(decodeReport(text)), (report) =>
      isCalled(report) ? Effect.succeed(report) : Effect.die(new Error("a reply was expected and a slot failure came")),
    ),
  );

/** Sends one command and takes the reply to it. */
export const ask = (world: World, session: Session, command: typeof Command.Type) =>
  Effect.andThen(tell(session, command), reply(world, session));

/** Sends one frame of text and takes the reply to it. */
export const echo = (world: World, session: Session, text: string) =>
  Effect.andThen(send(session, text), reply(world, session));

/** Reads the frames `open` sends, which are the client's first frames: they are `open-0`, `open-1` and so on, in order. */
const opened = (world: World, session: Session) =>
  Effect.gen(function* () {
    const frames = world.script.open?.frames ?? 0;
    const got: Array<string> = [];

    for (let index = 0; index < frames; index++) {
      got.push(yield* nextFrame(world, session.client));
    }

    expect(
      got,
      "the frames open sends are the client's first frames, in the order sent, before any frame a frame call sends",
    ).toEqual(Array.from({ length: frames }, (_, index) => `open-${index}`));
  });

/**
 * Whether a `closed` call ran inside the platform's close or error event. The stand-in's world handles each of those in a span of its own, `test.slot`,
 * so a `closed` that ran in one has it for a parent; real workerd's events are not ours to wrap, so this is false there.
 */
const ranInCloseEvent = (world: World, closed: Seen | undefined): boolean =>
  world.standIn?.spans.some((span) => span.name === "test.slot" && span.spanId === closed?.span?.parentId) ?? false;

/** Waits until the call that a command began has begun, which its report says, and gives that report. */
export const begun = (world: World, session: Session, marker: string) =>
  Effect.gen(function* () {
    let found: Seen | undefined;

    while (found === undefined) {
      const report = yield* nextReport(world, session);

      found = isCalled(report) && report.event === "frame" && report.text.includes(marker) ? report : undefined;
    }

    return found;
  });

/** How a socket ended for the client: the code and reason of the close it saw. */
export const endedWith = (world: World, session: Session) =>
  Effect.map(Effect.orDie(Effect.timeout(Deferred.await(session.client.ended), world.patience)), ({ error }) =>
    Predicate.isTagged(error.reason, "SocketCloseError")
      ? { code: error.reason.code, reason: error.reason.closeReason ?? "" }
      : undefined,
  );

/**
 * The reply to a frame, or the end of the connection if that comes first: a handler that dies ends the connection, and a check that names the
 * end fails at once, where a wait for the reply would only run out.
 */
const replyOrEnd = (world: World, session: Session) =>
  Effect.raceFirst(
    Effect.map(reply(world, session), (answer) => ({ answer })),
    Effect.map(endedWith(world, session), (ended) => ({ ended })),
  );

/** The end of the connection, or a frame if that comes first: a handler that runs when none should gives a frame, and a check that names it fails at once. */
const endsOrAnswers = (world: World, session: Session) =>
  Effect.raceFirst(
    Effect.map(endedWith(world, session), (ended) => ({ ended })),
    Effect.map(nextFrame(world, session.client), (answer) => ({ answer })),
  );

/** The calls of one connection that a list of reports holds, of one event. */
export const calls = (reports: ReadonlyArray<typeof Report.Type>, event: Seen["event"], id?: string) =>
  reports.filter(
    (report): report is Seen => isCalled(report) && report.event === event && (id === undefined || report.id === id),
  );

export const slotFailures = (reports: ReadonlyArray<typeof Report.Type>) =>
  reports.filter((report): report is typeof SlotFailed.Type => Predicate.isTagged(report, "SlotFailed"));

/** The note a reply says the connection held, in its JSON form read back: none, the note, or a failure's reason. */
const heldNote = (seen: Seen): Held | undefined | string =>
  NoteSeen.match(seen.note, {
    none: () => undefined,
    some: ({ note }) => decodeNote(note),
    failed: ({ reason, hidden }) => `${reason}${hidden ? " hidden" : ""}`,
  });

const expectNote = (seen: Seen, expected: Held | undefined, label: string) => {
  const found = heldNote(seen);

  expect(
    found === undefined || expected === undefined
      ? found === expected
      : Predicate.isString(found)
        ? false
        : sameNote(found, expected),
    `${label}: the note is ${expected === undefined ? "none" : "the one saved"}, and was ${JSON.stringify(seen.note, (_key, value) => (Predicate.isBigInt(value) ? String(value) : value))}`,
  ).toBe(true);
};

// ---- the generators

/**
 * A close reason of 0 to 123 bytes of UTF-8, whatever its length in bytes: a unit of 1, 2 or 3 bytes, repeated as often as it fits, and an `a` for each
 * byte left over. Every length reaches 123 for every unit, so the longest reason the platform takes is drawn as ASCII, as two-byte letters and as
 * three-byte characters alike.
 */
const reasons: Arbitrary.Arbitrary<string> = Arbitrary.all({ kind: between(0, 2), bytes: between(0, 123) }).pipe(
  Arbitrary.map(({ kind, bytes }) => {
    const size = kind + 1;
    const whole = Math.floor(bytes / size);

    return `${["a", "é", "设"][kind]?.repeat(whole) ?? ""}${"a".repeat(bytes - whole * size)}`;
  }),
);

/** What one drawn run holds for a note: the made-up parts every class is built from. */
interface NoteSeed {
  readonly text: string;
  readonly n: number;
  readonly big: number;
  readonly items: ReadonlyArray<string>;
  readonly size: number;
  readonly stale: number;
  readonly word: string;
}

/**
 * The generator `notes`, classes (a), (b) and (m): notes under the fixture's schema, each under 4 KiB of JSON (text with quotes, CR and LF,
 * letters past ASCII and an emoji, a whole number, a `BigInt` and a list); a size over 32 KiB of JSON; and a number where a saved note should be.
 */
const notes: Arbitrary.Arbitrary<NoteSeed> = Arbitrary.all({
  text: wellFormedText,
  n: between(-1_000_000, 1_000_000),
  big: between(-1_000_000_000, 1_000_000_000),
  items: Arbitrary.array(word, { maxLength: 10 }),
  size: between(33_000, 40_000),
  stale: between(-1_000, 1_000),
  word,
});

/** Three notes of class (a) from one draw: a full one, an empty one, and one of quotes and letters past ASCII. */
const noteVariants = (seed: NoteSeed): ReadonlyArray<Held> => [
  { text: seed.text, n: seed.n, big: BigInt(seed.big) * 1_000_000_007n, items: [...seed.items] },
  { text: "", n: 0, big: 0n, items: [] },
  { text: `"${seed.items.join(" ")}" é设😀\r\n`, n: -seed.n, big: BigInt(seed.big), items: [seed.text] },
];

/** A frame a law sends, and the text the fixture must say it received. */
interface Outgoing {
  readonly id: string;
  readonly send: string | Uint8Array;
  readonly expected: string;
}

/** What one drawn run holds for a frame. */
interface FrameSeed {
  readonly text: string;
  readonly other: string;
  readonly n: number;
  readonly big: number;
}

/**
 * The generator `frames`, classes (c) and (d): text frames (JSON-RPC notifications of the methods `value` and `hello`, text that is no JSON,
 * empty text, a text of 64 KiB and more, and an awkward text with no lone surrogate), and the same sent as UTF-8 bytes, a character cut at
 * the end of one frame included.
 */
const frames: Arbitrary.Arbitrary<FrameSeed> = Arbitrary.all({
  text: wellFormedText,
  other: word,
  n: between(-1_000_000, 1_000_000),
  big: between(65_536, 70_000),
});

const utf8 = new TextEncoder();

/** The reading of bytes as text, a decoder for each frame. */
const readBytes = (bytes: Uint8Array): string => new TextDecoder().decode(bytes);

/** Every frame of classes (c) and (d) one draw makes. */
const outgoing = (seed: FrameSeed): ReadonlyArray<Outgoing> => {
  const text = (id: string, frame: string): Outgoing => ({ id: `c: ${id}`, send: frame, expected: frame });

  const bytes = (id: string, data: Uint8Array): Outgoing => ({ id: `d: ${id}`, send: data, expected: readBytes(data) });

  const value = notification("value", seed.n);
  const hello = notification("hello", { value: seed.n });
  const noJson = `~${seed.other}`;
  const empty = "";
  const long = "ü".repeat(seed.big);
  // A character of three bytes, cut after its second byte: it reads as U+FFFD, and the next frame's first bytes are no part of it.
  const cut = utf8.encode(`${seed.other}设`).slice(0, -1);

  return [
    text("a value notification", value),
    text("a hello notification", hello),
    text("text that is no JSON", noJson),
    text("empty text", empty),
    text("a text of 64 KiB and more", long),
    text("an awkward text", seed.text),
    // Every text of (c) again as bytes: the same frames, read as text with a decoder of their own.
    bytes("a value notification as bytes", utf8.encode(value)),
    bytes("a hello notification as bytes", utf8.encode(hello)),
    bytes("text that is no JSON as bytes", utf8.encode(noJson)),
    bytes("empty text as bytes", utf8.encode(empty)),
    bytes("a text of 64 KiB and more as bytes", utf8.encode(long)),
    bytes("an awkward text as bytes", utf8.encode(seed.text)),
    bytes("a character cut at the end", cut),
    bytes("the rest of the cut character's neighbor", utf8.encode(`${seed.other}€`)),
  ];
};

/** A frame and what the law expects of the span its handler runs in. */
interface Traced {
  readonly id: string;
  readonly frame: string;
  /** The ids a valid trace carries; none for a frame whose trace is no trace. */
  readonly parent?: { readonly traceId: string; readonly spanId: string };
  /** A trace id the frame's text holds that the handler's span must not have, for a broken trace. */
  readonly foreign?: string;
}

/** The meta a valid trace is written as, as `traceparent` and `tracestate`. */
const metaFor = (trace: ReturnType<typeof validTraces>[number]) => ({
  traceparent: `00-${trace.traceId}-${trace.spanId}-${trace.sampled ? "01" : "00"}`,
  ...Option.match(trace.state, { onNone: () => ({}), onSome: (tracestate) => ({ tracestate }) }),
});

/**
 * The generator `traces`, class (e): frames with each valid trace of `validTraces` (sampled and not, with and without a tracestate), with each
 * broken `_meta` of `brokenMetas`, with no `_meta`, and frames the format refuses.
 */
const traces = Arbitrary.all({
  trace: traceSeed,
  other: word,
  n: between(-1_000_000, 1_000_000),
  cut: between(0, 10_000),
  body: Arbitrary.schema(Schema.Struct({ done: Schema.Int, total: Schema.Int })),
});

/** The two methods a frame of the hello's chain may carry. */
const METHODS = ["value", "hello"] as const;

const tracedFrames = (draw: {
  readonly trace: Parameters<typeof validTraces>[0];
  readonly other: string;
  readonly n: number;
  readonly cut: number;
  readonly body: { readonly done: number; readonly total: number };
}): ReadonlyArray<Traced> => {
  // Both methods carry a trace: a gateway reads the trace of a frame whatever its method, so each valid trace is sent in a `value` and in a `hello`.
  const valid = validTraces(draw.trace).flatMap((trace) =>
    METHODS.map((method): Traced => ({
      id: `${trace.name}, as a ${method}`,
      frame: notification(method, draw.n, {}, metaFor(trace)),
      parent: { traceId: trace.traceId, spanId: trace.spanId },
    })),
  );

  const broken = brokenMetas(draw.trace).map(({ name, meta }): Traced => ({
    id: name,
    frame: notification("value", draw.n, {}, meta),
    foreign: draw.trace.trace,
  }));

  return [
    ...valid,
    ...broken,
    { id: "no _meta", frame: notification("value", draw.n) },
    ...refusedFrames({ other: draw.other, n: draw.n, cut: draw.cut, body: Progress.make(draw.body) }).map(
      ({ name, frame }): Traced => ({ id: name, frame }),
    ),
  ];
};

/** What a close is: the code the app or the client gives (none for the app's `close()`), and the reason. */
interface Ending {
  readonly id: string;
  readonly code: number | undefined;
  readonly reason: string | undefined;
}

/** What one drawn run holds for an ending. */
interface EndingSeed {
  readonly high: number;
  readonly reason: string;
  readonly at: number;
  readonly frames: number;
}

/** The generator `appCloses`, class (h): the app's `connection.close` with no arguments, with 1000, and with 3000 to 4999 and a reason of 0 to 123 bytes. */
const appCloses: Arbitrary.Arbitrary<EndingSeed> = Arbitrary.all({
  high: between(3000, 4999),
  reason: reasons,
  at: between(1, 5),
  frames: between(0, 3),
});

const appEndings = (seed: EndingSeed): ReadonlyArray<Ending> => [
  { id: "close()", code: undefined, reason: undefined },
  { id: "close(1000)", code: 1000, reason: undefined },
  { id: "close(1000, reason)", code: 1000, reason: seed.reason },
  { id: "close(3000 to 4999, reason)", code: seed.high, reason: seed.reason },
  { id: "close(3000 to 4999)", code: seed.high, reason: undefined },
];

/** The generator `clientCloses`, class (g): the client closing with 1000 and with 3000 to 4999, with and without a reason of up to 123 bytes, and 4000 with each word `connect` sends. */
const clientCloses: Arbitrary.Arbitrary<EndingSeed> = appCloses;

const clientEndings = (seed: EndingSeed): ReadonlyArray<Ending> => [
  { id: "client 1000, no reason", code: 1000, reason: undefined },
  { id: "client 1000, a reason", code: 1000, reason: seed.reason },
  { id: "client 3000 to 4999, no reason", code: seed.high, reason: undefined },
  { id: "client 3000 to 4999, a reason", code: seed.high, reason: seed.reason },
  { id: "client 4000, FormatError", code: 4000, reason: "FormatError" },
  { id: "client 4000, NoSharedVersion", code: 4000, reason: "NoSharedVersion" },
];

/** The ways a client ends a connection that real workerd can make: 1000, one code of 3000 to 4999, and 4000 `NoSharedVersion`. */
const REAL_CLIENT_ENDINGS: ReadonlyArray<string> = [
  "client 1000, no reason",
  "client 3000 to 4999, a reason",
  "client 4000, NoSharedVersion",
];

/**
 * The generator `lateEnds`, class (aa): a connection that ends in a second way after, or while, it ends the first: `close` called twice, `close`
 * called from `closed`, a handler that fails or dies right after `close`, and a client close or an error event that comes while a frame call runs.
 */
const lateEnds = Arbitrary.all({ at: between(0, 3), code: between(3000, 4999), secret: word });

/**
 * The generator `fullNotes`, class (ab): a note that fills the attachment as the frame count gains a digit, 9 to 10 and 99 to 100, and the text of the
 * frame whose count does not fit. The note is the largest one the attachment takes at the count it has, found by the fixture itself, so the next count
 * does not fit. Both digits are made in every run.
 */
const fullNotes = Arbitrary.all({ text: wellFormedText });

/** The counts that gain a digit: 9 to 10 and 99 to 100. */
const DIGIT_GAINS: ReadonlyArray<number> = [9, 99];

/** What one drawn run holds for a failure: where in the frames it happens. */
interface FailureSeed {
  readonly at: number;
  readonly secret: string;
}

/** The generator `failures`, class (f): a handler that fails with its own error, and one that dies, in `open`, in `frame` at frame 0 to 5, and in `closed`. */
const failures: Arbitrary.Arbitrary<FailureSeed> = Arbitrary.all({ at: between(0, 5), secret: word });

/** What one drawn run holds for a sleep: how many frames, before which ones the object sleeps, and how many connections. */
interface SleepSeed {
  readonly notes: NoteSeed;
  readonly frames: number;
  readonly sleepsAt: ReadonlyArray<number>;
  readonly connections: number;
}

/**
 * The generator `sleeps`, class (j): runs of 1 to 12 frames with a sleep at 0 to 3 drawn places (before the first frame, between frames, and
 * between a write and the next read), and 2 to 5 connections, one after another and at once.
 */
export const sleeps: Arbitrary.Arbitrary<SleepSeed> = Arbitrary.all({
  notes,
  frames: between(1, 12),
  sleepsAt: Arbitrary.array(between(0, 11), { maxLength: 3 }),
  connections: between(2, 5),
});

/** The generator `overlap`, class (n): 2 to 10 frames sent at once while the first is held. */
const overlap: Arbitrary.Arbitrary<{ readonly frames: number; readonly text: string }> = Arbitrary.all({
  frames: between(2, 10),
  text: wellFormedText,
});

/** The generator `strangers`, class (i): which attachment a socket accepted outside `serve` holds, and the made-up word in it. */
const strangers: Arbitrary.Arbitrary<{ readonly word: string; readonly n: number }> = Arbitrary.all({
  word,
  n: between(0, 1_000),
});

/** What a stranger's attachment may be: none, another shape (an Alchemy RPC socket's), and `{ id }` alone. */
const strangerAttachments = (seed: {
  readonly word: string;
}): ReadonlyArray<{
  readonly id: string;
  readonly attachment: Json | undefined;
}> => [
  { id: "no attachment", attachment: undefined },
  { id: "another shape", attachment: { __alchemyRpcWebSocket: seed.word } },
  { id: "an id alone", attachment: { id: seed.word } },
];

/** The options of `upgrade`: as a typed caller writes them, and as a cast lets them through. */
const TYPED_OPTIONS: ReadonlyArray<{
  readonly id: string;
  readonly options?: { readonly traceFrames?: boolean };
}> = [
  { id: "none" },
  { id: "{}", options: {} },
  { id: "{ traceFrames: true }", options: { traceFrames: true } },
  { id: "{ traceFrames: false }", options: { traceFrames: false } },
];

const CAST_OPTIONS: ReadonlyArray<{ readonly id: string; readonly options: Json }> = [
  { id: '{ traceFrames: "no" }', options: { traceFrames: "no" } },
  { id: "{ traceFrames: 0 }", options: { traceFrames: 0 } },
  { id: "{ traceFrames: null }", options: { traceFrames: null } },
  { id: "{ other: 1 }", options: { other: 1 } },
];

/** The generator `untraced`, class (k): connections upgraded with `traceFrames: false`, the frames of (e) sent, and each way of closing. */
const untraced = Arbitrary.all({
  trace: traceSeed,
  other: word,
  n: between(-1_000_000, 1_000_000),
  endings: appCloses,
  sleepsAt: Arbitrary.array(between(0, 3), { maxLength: 2 }),
});

// ---- the suite

/** The frame calls and the failures a world's reports hold after every event has come. */
export const afterwards = (world: World, session: Session) => Effect.andThen(world.settle, drained(session));

/** A fresh connection, its `open` frames read. */
export const connected = (world: World, given?: UpgradeOptions) =>
  Effect.gen(function* () {
    const session = yield* world.open(given);

    yield* opened(world, session);

    return session;
  });

/** How a suite runs: how many runs a law gets, how many draws each run holds, and whether the draws run side by side. */
interface SuiteOptions {
  readonly runs: number;
  readonly draws: number;
  readonly concurrency: 1 | "unbounded";
}

/** A fixture with no `open`: the app gives none, and the first frame reaches `frame`. */
export const NO_OPEN: typeof Script.Type = { closed: "ok" };

/** The places a run's sleeps fall: before which frames, at most as many as the world lets one run sleep. */
export const sleepPlaces = (world: World, frames: number, places: ReadonlyArray<number>): ReadonlySet<number> =>
  new Set(places.filter((place) => place < frames).slice(0, world.maxSleeps));

/**
 * Sends frames 0 to `frames - 1` to each of `sessions`, each frame to all of them at once and then every reply read, with the object put to sleep before
 * each frame in `at`. `say` is what connection `c` sends as frame `f`: a command, or a text. It gives each connection's replies.
 */
const converse = (
  world: World,
  sessions: ReadonlyArray<Session>,
  plan: {
    readonly from: number;
    readonly frames: number;
    readonly at: ReadonlySet<number>;
    readonly say: (connection: number, frame: number) => typeof Command.Type | string;
  },
) =>
  Effect.gen(function* () {
    const replies: Array<Array<Seen>> = sessions.map(() => []);

    for (let frame = plan.from; frame < plan.frames; frame++) {
      if (plan.at.has(frame)) {
        yield* world.sleep;
      }

      for (const [connection, session] of sessions.entries()) {
        const said = plan.say(connection, frame);

        yield* Predicate.isString(said) ? send(session, said) : tell(session, said);
      }

      for (const [connection, session] of sessions.entries()) {
        replies[connection]?.push(yield* reply(world, session));
      }
    }

    return replies;
  });

/** The laws G1 to G12, registered on `tester`, each run on a world that `make` builds fresh for each draw and each script. */
export const gatewayLaws = <R>(
  tester: Vitest.Tester<Scope.Scope | R>,
  make: (script: typeof Script.Type) => Effect.Effect<World, never, Scope.Scope | R>,
  options: SuiteOptions,
): void => {
  const check = { arbitrary: { seed: SEED, runs: options.runs } };
  const fewer = { arbitrary: { seed: SEED, runs: Math.min(options.runs, 200) } };
  // A law that runs over 10 s at full depth gets fewer runs, never fewer classes: each run reaches every class its law names.
  const upTo = (runs: number) => ({ arbitrary: { seed: SEED, runs: Math.min(options.runs, runs) } });

  const draws = <A>(arbitrary: Arbitrary.Arbitrary<A>) =>
    Arbitrary.array(arbitrary, { minLength: options.draws, maxLength: options.draws });

  /** Runs `body` on a world that does what `script` says (real workerd does what it does), with the tracer and logger of the world in place. */
  const run = <A>(script: typeof Script.Type, body: (world: World) => Effect.Effect<A, never, Scope.Scope | R>) =>
    Effect.flatMap(make(script), (world) => world.watch(body(world)));

  /** Runs `body` for each draw, side by side or one after another. */
  const each = <A>(drawn: ReadonlyArray<A>, body: (seed: A) => Effect.Effect<void, never, Scope.Scope | R>) =>
    Effect.forEach(drawn, body, { concurrency: options.concurrency, discard: true });

  // G9 runs first: it is the first proof that real workerd lets a server close with 1011. Plant: let a defect leave the slot: `SlotFailed` is
  // reported, the "no failure and no defect reaches the platform" check is red; put the error's message in the close reason: the reason
  // check is red; skip `closed` after a failure: no `closed` report, the "exactly once" check is red; leave the connection open after a
  // failure: the client's end never closes, the 1011 check times out and is red.
  tester.prop(
    "G9 property: a handler that fails or dies closes the connection with 1011 and no reason, closed runs exactly once with that event, no failure and no defect reaches the platform, and the object keeps serving a new connection",
    { seeds: draws(failures) },
    ({ seeds }) =>
      each(seeds, (seed) =>
        Effect.gen(function* () {
          for (const mode of ["fail", "die"] as const) {
            // In `frame`, at frame `seed.at`: both worlds.
            yield* run(REAL_SCRIPT, (world) =>
              Effect.gen(function* () {
                const session = yield* connected(world);

                for (let index = 0; index < seed.at; index++) {
                  yield* echo(world, session, `before-${index}`);
                }

                yield* tell(session, Command.cases[mode].make({ secret: seed.secret }));

                expect(
                  yield* endedWith(world, session),
                  `${mode} in frame ${seed.at}: the client sees 1011 and no reason`,
                ).toEqual({
                  code: 1011,
                  reason: "",
                });

                const reports = yield* afterwards(world, session);

                expect(
                  slotFailures(reports),
                  `${mode} in frame ${seed.at}: no failure and no defect reaches the platform`,
                ).toEqual([]);
                expect(
                  calls(reports, "closed").map(({ close }) => close),
                  `${mode} in frame ${seed.at}: closed runs exactly once, with that event`,
                ).toEqual([{ code: 1011, reason: "" }]);
                expect(calls(reports, "frame").length, `${mode} in frame ${seed.at}: no frame call follows`).toBe(
                  seed.at + 1,
                );

                expect(
                  ranInCloseEvent(world, calls(reports, "closed")[0]),
                  `${mode} in frame ${seed.at}: closed runs in the call that failed, and not in the platform's later close event`,
                ).toBe(false);

                const next = yield* connected(world);

                expect(
                  (yield* echo(world, next, "after")).text,
                  `${mode} in frame ${seed.at}: the object keeps serving a new connection`,
                ).toBe("after");
              }),
            );

            // In `open` and in `closed`: the stand-in only, since real workerd's fixture is one and does neither.
            yield* run({ open: { frames: 1, ending: mode }, closed: "ok" }, (world) =>
              Effect.gen(function* () {
                if (world.kind !== "stand-in") {
                  return;
                }

                const session = yield* connected(world);

                expect(yield* endedWith(world, session), `${mode} in open: the client sees 1011 and no reason`).toEqual(
                  {
                    code: 1011,
                    reason: "",
                  },
                );

                const reports = yield* afterwards(world, session);

                expect(slotFailures(reports), `${mode} in open: no failure and no defect reaches the platform`).toEqual(
                  [],
                );
                expect(
                  calls(reports, "closed").map(({ close }) => close),
                  `${mode} in open: closed runs exactly once, with that event`,
                ).toEqual([{ code: 1011, reason: "" }]);
                expect(
                  (yield* endedWith(world, yield* connected(world)))?.code,
                  `${mode} in open: a new connection is served as well`,
                ).toBe(1011);
              }),
            );

            yield* run({ closed: mode }, (world) =>
              Effect.gen(function* () {
                if (world.kind !== "stand-in") {
                  return;
                }

                const session = yield* connected(world);

                yield* Effect.orDie(session.client.close(1000));

                const reports = yield* afterwards(world, session);

                expect(calls(reports, "closed").length, `${mode} in closed: closed ran once`).toBe(1);
                expect(
                  slotFailures(reports),
                  `${mode} in closed: no failure and no defect reaches the platform`,
                ).toEqual([]);

                const next = yield* connected(world);

                expect((yield* echo(world, next, "after")).text, `${mode} in closed: the object keeps serving`).toBe(
                  "after",
                );
              }),
            );
          }
        }),
      ),
    upTo(40),
  );
  // G1. Plant: run `open` after the 101 is returned, forked: the client reads a frame's reply before `open`'s frames, the first check is
  // red; run `open` again after a sleep: a second `open` report, the "exactly once" check is red.
  tester.prop(
    "G1 property: open runs exactly once, before any frame call, and the frames it sends are the client's first frames; with open left out, the first frame still reaches frame",
    { seeds: draws(sleeps) },
    ({ seeds }) =>
      each(seeds, (seed) =>
        Effect.gen(function* () {
          const note = noteVariants(seed.notes)[0] ?? { text: "", n: 0, big: 0n, items: [] };
          const script = { open: { frames: 2, save: encodeNote(note), ending: "ok" }, closed: "ok" } as const;

          yield* run(script, (world) =>
            Effect.gen(function* () {
              const at = sleepPlaces(world, seed.frames, seed.sleepsAt);
              const sessions: Array<Session> = [];
              const ids = new Set<string>();

              // Several connections at once, each sending its first frame before it reads anything.
              for (let index = 0; index < seed.connections; index++) {
                sessions.push(yield* world.open());
              }

              if (at.has(0)) {
                yield* world.sleep;
              }

              for (const [index, session] of sessions.entries()) {
                yield* send(session, `first-${index}`);
              }

              for (const session of sessions) {
                yield* opened(world, session);
                ids.add((yield* reply(world, session)).id);
              }

              yield* converse(world, sessions, {
                from: 1,
                frames: seed.frames,
                at,
                say: (connection, frame) => `frame-${connection}-${frame}`,
              });

              const reports = yield* afterwards(world, sessions[0] ?? (yield* connected(world)));

              for (const id of ids) {
                const mine = reports.filter((report) => isCalled(report) && report.id === id);
                const firstFrame = mine.findIndex((report) => isCalled(report) && report.event === "frame");

                expect(
                  calls(reports, "open", id).length,
                  "open runs exactly once for each connection, across every sleep",
                ).toBe(1);
                expect(
                  mine.findIndex((report) => isCalled(report) && report.event === "open"),
                  "and before any frame call",
                ).toBeLessThan(firstFrame);
                expect(calls(reports, "frame", id).length, "frame runs once for each frame sent").toBe(seed.frames);
              }

              expect(ids.size, "each connection has an id of its own").toBe(seed.connections);
            }),
          );

          // With `open` left out: the stand-in only, since real workerd's fixture has one.
          yield* run(NO_OPEN, (world) =>
            Effect.gen(function* () {
              if (world.kind !== "stand-in") {
                return;
              }

              const session = yield* connected(world);
              const reply = yield* echo(world, session, "first");
              const reports = yield* afterwards(world, session);

              expect(reply.text, "with open left out, the first frame still reaches frame").toBe("first");
              expect(calls(reports, "open"), "and no open call is made").toEqual([]);
            }),
          );
        }),
      ),
    upTo(120),
  );

  // G2. Plant: drop the per-connection lock: the held frame's neighbors run at once, "while held" is red; share one TextDecoder across
  // frames: the cut character joins the next frame, the byte frames' text is red; key the lock on the socket object: the stand-in gives a
  // new object for each event, "while held" is red; trim each frame's text: the empty frame is red.
  tester.prop(
    "G2 property: frame is called once for each frame, in the order sent, with the frame's text (bytes read as text, a decoder for each frame), and never two at once for one connection",
    { seeds: draws(Arbitrary.all({ frames, overlap })) },
    ({ seeds }) =>
      each(seeds, ({ frames: drawn, overlap: held }) =>
        run(REAL_SCRIPT, (world) =>
          Effect.gen(function* () {
            const session = yield* connected(world);
            const sent = outgoing(drawn);
            const texts: Array<string> = [];
            let before = 0;

            for (const item of sent) {
              yield* Predicate.isString(item.send) ? send(session, item.send) : session.bytes(item.send);

              const answer = yield* reply(world, session);

              expect(answer.text, `${item.id}: frame is called with the frame's text`).toBe(item.expected);
              expect(answer.active, `${item.id}: one call of this connection runs at a time`).toBe(1);
              expect(answer.seq, `${item.id}: once for each frame, in the order sent`).toBeGreaterThan(before);
              before = answer.seq;
              texts.push(answer.text);
            }

            expect(texts, "every frame of (c) and (d) is reached").toEqual(sent.map(({ expected }) => expected));

            // (n): one call is held while the client sends more frames: the others wait their turn, and run in order, one at a time.
            const other = yield* connected(world);

            yield* tell(session, Command.cases.hold.make({}));

            // The held call has begun when its report is there.
            yield* begun(world, session, '"hold"');

            for (let index = 0; index < held.frames; index++) {
              yield* send(session, `queued-${index}-${held.text}`);
            }

            yield* world.settle;

            const early = (yield* drained(session)).filter((report) => isCalled(report) && report.event === "frame");

            expect(early, "while one call is held, no other frame of the connection runs").toEqual([]);
            yield* ask(world, other, Command.cases.release.make({}));

            const replies: Array<Seen> = [];

            for (let index = 0; index <= held.frames; index++) {
              replies.push(yield* reply(world, session));
            }

            expect(
              replies.map(({ text }) => text).slice(1),
              "the frames sent while a call was held run in the order sent",
            ).toEqual(Array.from({ length: held.frames }, (_, index) => `queued-${index}-${held.text}`));
            expect(Math.max(...replies.map(({ active }) => active)), "and one at a time").toBe(1);
          }),
        ),
      ),
    upTo(150),
  );
  // G3. Plant: keep the note in a `Map` in memory: the first read after a sleep finds none, red; skip `toCodecJson` and store the note as it is:
  // the `BigInt` of (a) does not fit the attachment's JSON, the save is red.
  tester.prop(
    "G3 property: a note saved in open or in a frame is read by every later frame, across every sleep, equal under the note's schema, under the same id; before the first save it is none; the wake token is new after each sleep",
    { seeds: draws(sleeps) },
    ({ seeds }) =>
      each(seeds, (seed) =>
        Effect.gen(function* () {
          const variants = noteVariants(seed.notes);
          const first = variants[0] ?? { text: "", n: 0, big: 0n, items: [] };
          const saves = (frame: number) => variants[(frame / 2) % variants.length];

          yield* run({ open: { frames: 2, save: encodeNote(first), ending: "ok" }, closed: "ok" }, (world) =>
            Effect.gen(function* () {
              const at = sleepPlaces(world, seed.frames, seed.sleepsAt);
              const session = yield* connected(world);
              // What real workerd's fixture saves in `open` is its own: the law reads it from the script of the world.
              const initial = world.script.open?.save === undefined ? undefined : decodeNote(world.script.open.save);
              let held: Held | undefined = initial;
              const expected: Array<Held | undefined> = [];

              const [replies = []] = yield* converse(world, [session], {
                from: 0,
                frames: seed.frames,
                at,
                say: (_, frame) => {
                  expected.push(held);

                  const next = frame % 2 === 0 ? saves(frame) : undefined;

                  if (next === undefined) {
                    return `read-${frame}`;
                  }

                  held = next;

                  return Command.cases.save.make({ note: encodeNote(next) });
                },
              });

              let before: string | undefined;

              for (const [frame, reply] of replies.entries()) {
                expectNote(reply, expected[frame], `frame ${frame}`);
                expect(reply.id, `frame ${frame}: the same id in every frame`).toBe(replies[0]?.id);
                expect(
                  before === undefined || (reply.wake !== before) === at.has(frame),
                  `frame ${frame}: the wake token is new exactly when the object slept before it`,
                ).toBe(true);
                before = reply.wake;
              }

              const reports = yield* afterwards(world, session);

              expect(
                calls(reports, "open").map(({ id }) => id),
                "the id of open is the id of every frame",
              ).toEqual([replies[0]?.id]);
            }),
          );

          // Before the first save the note is none: the stand-in's fixture with no `open`.
          yield* run(NO_OPEN, (world) =>
            Effect.gen(function* () {
              if (world.kind !== "stand-in") {
                return;
              }

              const session = yield* connected(world);

              expectNote(yield* echo(world, session, "read"), undefined, "before any save");
              yield* ask(world, session, Command.cases.save.make({ note: encodeNote(first) }));
              yield* world.sleep;
              expectNote(yield* echo(world, session, "read"), first, "after a save and a sleep");
            }),
          );
        }),
      ),
    check,
  );

  // G4. Plant: map Alchemy's write error to a defect: the slot fails, `SlotFailed` is reported, red; clear the note on a failed save: the
  // next read is none, red.
  tester.prop(
    "G4 property: a note too big or not cloneable fails save with a NoteError of write or encode, the connection stays open, the next frame reads the note saved before, and no defect leaves the slot",
    { seeds: draws(notes) },
    ({ seeds }) =>
      each(seeds, (seed) =>
        run(NO_OPEN, (world) =>
          Effect.gen(function* () {
            const session = yield* connected(world);
            const kept = noteVariants(seed)[0] ?? { text: "", n: 0, big: 0n, items: [] };

            expect((yield* ask(world, session, Command.cases.save.make({ note: encodeNote(kept) }))).outcome).toEqual({
              saved: true,
            });

            const big = yield* ask(world, session, Command.cases.saveBig.make({ size: seed.size }));

            expect(big.outcome, "a note over 32 KiB is refused as a write, with its cause hidden").toEqual({
              refused: "write",
              hidden: true,
            });
            expectNote(yield* echo(world, session, "read"), kept, "after the note that was too big");

            if (world.kind === "stand-in") {
              const wild = yield* ask(world, session, Command.cases.saveFunction.make({ secret: seed.word }));

              expect(
                wild.outcome,
                "a note that encodes to a function is refused as an encode, with its cause hidden",
              ).toEqual({
                refused: "encode",
                hidden: true,
              });
              expectNote(yield* echo(world, session, "read"), kept, "after the note that was not cloneable");
            }

            expect(Deferred.isDoneUnsafe(session.client.ended), "the connection stays open").toBe(false);
            expect(slotFailures(yield* afterwards(world, session)), "no defect leaves the slot").toEqual([]);
          }),
        ),
      ),
    fewer,
  );

  // G5. Plant: read the note with `Schema.decodeUnknownSync`: the stale note is a defect and the slot fails, red; skip the decode and give the raw
  // value: the note reads as the number, red.
  tester.prop(
    "G5 property: a saved note the schema no longer reads fails note with a NoteError of decode, never a defect, and a save of a fitting note then makes note read it",
    { seeds: draws(notes) },
    ({ seeds }) =>
      each(seeds, (seed) =>
        run(NO_OPEN, (world) =>
          Effect.gen(function* () {
            // The stand-in only: real workerd's object cannot change its code under an open socket.
            const stand = world.standIn;

            if (stand === undefined) {
              return;
            }

            const session = yield* connected(world);
            const fitting = noteVariants(seed)[1] ?? { text: "", n: 0, big: 0n, items: [] };

            yield* echo(world, session, "first");

            // The attachment as it is stored, with a number where the note was.
            const attachment = asRecord(yield* stand.peek(session));

            yield* stand.tamper(session, { ...attachment, note: seed.stale });

            yield* send(session, "read");

            const answered = yield* replyOrEnd(world, session);

            if ("ended" in answered) {
              expect.fail(
                `a note the schema no longer reads is a failed call of note, and the connection stays open: it ended with ${JSON.stringify(answered.ended)}`,
              );
            }

            const stale = answered.answer;

            expect(heldNote(stale), "a note the schema no longer reads fails as a decode, with its cause hidden").toBe(
              "decode hidden",
            );
            expect(
              stand.noteErrors.map(({ reason }) => reason),
              "and the handler was given exactly that NoteError",
            ).toEqual(["decode"]);

            expect(
              (yield* ask(world, session, Command.cases.save.make({ note: encodeNote(fitting) }))).outcome,
              "a fitting note is saved",
            ).toEqual({
              saved: true,
            });
            expectNote(yield* echo(world, session, "read"), fitting, "after the fitting save");
            expect(slotFailures(yield* afterwards(world, session)), "and no defect leaves the slot").toEqual([]);
          }),
        ),
      ),
    upTo(150),
  );

  // G6. Plant: make the id from a counter kept in memory: two connections share one id after a sleep, red; keep the id by the socket object: a new
  // id after the sleep, red.
  tester.prop(
    "G6 property: each connection's id is the same in open, in every frame and in closed, across every sleep, and differs from the id of every other connection, a reconnect after a close included",
    { seeds: draws(sleeps) },
    ({ seeds }) =>
      each(seeds, (seed) =>
        run(REAL_SCRIPT, (world) =>
          Effect.gen(function* () {
            const at = sleepPlaces(world, seed.frames, seed.sleepsAt);
            const seen = new Map<string, number>();
            const ids: Array<string> = [];

            // One after another: each connection ends and the next is a reconnect.
            for (let index = 0; index < 2; index++) {
              const session = yield* connected(world);

              const [replies = []] = yield* converse(world, [session], {
                from: 0,
                frames: seed.frames,
                at,
                say: (_, frame) => `frame-${frame}`,
              });

              const id = replies[0]?.id ?? "";

              expect(new Set(replies.map((reply) => reply.id)).size, "every frame has the id of the connection").toBe(
                1,
              );
              yield* Effect.orDie(session.client.close(1000));

              const reports = yield* afterwards(world, session);

              expect(
                [
                  ...calls(reports, "open").map((call) => call.id),
                  ...calls(reports, "closed").map((call) => call.id),
                ].filter((each) => each === id).length,
                "open and closed carry the id too",
              ).toBe(2);
              ids.push(id);
            }

            // At once: the rest of the connections are open together.
            const sessions: Array<Session> = [];

            for (let index = 0; index < seed.connections; index++) {
              sessions.push(yield* connected(world));
            }

            const replies = yield* converse(world, sessions, { from: 0, frames: 1, at: new Set(), say: () => "hi" });

            ids.push(...replies.map(([reply]) => reply?.id ?? ""));

            for (const id of ids) {
              seen.set(id, (seen.get(id) ?? 0) + 1);
              expect(Schema.is(ConnectionId)(id) && id.length > 0, "the id is a ConnectionId").toBe(true);
            }

            expect(seen.size, "no two connections share an id").toBe(ids.length);
          }),
        ),
      ),
    upTo(120),
  );
  /** What a close the app or the client started must come to: the code the client sees and the event `closed` gets. */
  const expectedClose = (ending: Ending) => ({ code: ending.code ?? 1000, reason: ending.reason ?? "" });

  // G7. Plant: delete the `closing` check in `webSocketClose`: `closed` runs twice for the kept attachment, "exactly once" is red; run `closed`
  // only from the platform's event, with the event's code and reason: the reason is empty, the event check is red; let `webSocketError` skip
  // the `closing` check: `closed` runs twice after the `drop`, red; close with 1000 always: the code check is red.
  tester.prop(
    "G7 property: a close from the handler ends the client's stream with that code and reason, closed runs exactly once in the wake that called close with the same event, no frame call follows, and a send after close reaches no one and fails nothing",
    { seeds: draws(appCloses) },
    ({ seeds }) =>
      each(seeds, (seed) =>
        Effect.gen(function* () {
          const endings = appEndings(seed);

          for (const ending of endings) {
            // From frame `seed.at`: the earlier frames are read first.
            yield* run(REAL_SCRIPT, (world) =>
              Effect.gen(function* () {
                const session = yield* connected(world);

                for (let index = 1; index < seed.at; index++) {
                  yield* echo(world, session, `before-${index}`);
                }

                yield* tell(
                  session,
                  Command.cases.close.make({
                    ...(ending.code === undefined ? {} : { code: ending.code }),
                    ...(ending.reason === undefined ? {} : { reason: ending.reason }),
                  }),
                );
                // Two frames sent at once behind the close: the platform delivers them while the close runs, and they wait for the connection's lock.
                yield* send(session, "behind-1");
                yield* send(session, "behind-2");

                const closing = yield* reply(world, session);
                const seen = yield* endedWith(world, session);
                const want = expectedClose(ending);

                expect(seen?.code, `${ending.id} from frame ${seed.at}: the client sees the code`).toBe(want.code);

                expect(seen?.reason, `${ending.id} from frame ${seed.at}: and the reason`).toBe(want.reason);

                const reports = yield* afterwards(world, session);
                const closed = calls(reports, "closed");

                expect(
                  closed.map(({ close }) => close),
                  `${ending.id} from frame ${seed.at}: closed runs exactly once, with the code and reason given`,
                ).toEqual([want]);
                expect(closed[0]?.wake, `${ending.id}: in the wake that called close`).toBe(closing.wake);

                expect(
                  ranInCloseEvent(world, closed[0]),
                  `${ending.id}: in the call that closed, and not in the platform's later close event`,
                ).toBe(false);

                expect(calls(reports, "frame").length, `${ending.id}: no frame call follows`).toBe(seed.at);
                expect(slotFailures(reports), `${ending.id}: nothing fails`).toEqual([]);
                expect(
                  (yield* inboxed(session)).filter((text) => text.startsWith("sent")),
                  `${ending.id}: a send after the close reaches no one`,
                ).toEqual([]);
              }),
            );
          }

          // Frames queued behind a call that closes: they reach the gateway while it runs, wait for the connection's lock, and find the connection closing.
          yield* run(REAL_SCRIPT, (world) =>
            Effect.gen(function* () {
              const session = yield* connected(world);
              const other = yield* connected(world);

              yield* tell(session, Command.cases.holdClose.make({}));
              yield* begun(world, session, '"holdClose"');
              yield* send(session, "queued-1");
              yield* send(session, "queued-2");
              yield* world.settle;
              yield* ask(world, other, Command.cases.release.make({}));
              yield* reply(world, session);
              yield* endedWith(world, session);

              const reports = yield* afterwards(world, session);

              // The report of the held call was read above, so any frame call left is one that ran after the close.
              expect(
                calls(reports, "frame", calls(reports, "closed")[0]?.id).map(({ text }) => text),
                "no frame call follows a close, and the frames queued behind it find the connection closing",
              ).toEqual([]);
              expect(calls(reports, "closed").length, "closed runs once").toBe(1);
            }),
          );

          // From `open`, and with the platform's error event on top: the stand-in only.
          for (const ending of endings) {
            yield* run(
              {
                open: {
                  frames: 1,
                  ending: {
                    close: {
                      ...(ending.code === undefined ? {} : { code: ending.code }),
                      ...(ending.reason === undefined ? {} : { reason: ending.reason }),
                    },
                  },
                },
                closed: "ok",
              },
              (world) =>
                Effect.gen(function* () {
                  const stand = world.standIn;

                  if (stand === undefined) {
                    return;
                  }

                  const session = yield* connected(world);
                  const seen = yield* endedWith(world, session);
                  const want = expectedClose(ending);

                  expect(seen, `${ending.id} from open: the client sees the code and reason`).toEqual(want);

                  // The platform reports the socket broken after the close: an error event comes as well.
                  yield* stand.drop(session);

                  const reports = yield* afterwards(world, session);

                  expect(
                    calls(reports, "closed").map(({ close }) => close),
                    `${ending.id} from open: closed runs exactly once, whatever events follow`,
                  ).toEqual([want]);
                  expect(calls(reports, "frame"), `${ending.id} from open: no frame call follows`).toEqual([]);
                  expect(slotFailures(reports), `${ending.id} from open: nothing fails`).toEqual([]);
                }),
            );
          }
        }),
      ),
    upTo(40),
  );

  // G8. Plant: pass `wasClean` as the code: the code check is red; run `closed` for both `webSocketError` and the close event after it: two calls,
  // red; let `send` in `closed` die: the slot rejects, `SlotFailed` is reported, red; drop the reason of a 4000 close: red.
  tester.prop(
    "G8 property: a close from the client runs closed exactly once with the client's code and reason (1006 and no reason for an error event), no frame call follows, and a send from closed fails nothing",
    { seeds: draws(clientCloses) },
    ({ seeds }) =>
      each(seeds, (seed) =>
        Effect.gen(function* () {
          const endings =
            // Real workerd: 1000, one code of 3000 to 4999, and 4000 `NoSharedVersion`.
            clientEndings(seed);

          for (const ending of endings) {
            yield* run(REAL_SCRIPT, (world) =>
              Effect.gen(function* () {
                if (world.kind === "workerd" && !REAL_CLIENT_ENDINGS.includes(ending.id)) {
                  return;
                }

                const session = yield* connected(world);

                for (let index = 0; index < seed.frames; index++) {
                  yield* echo(world, session, `before-${index}`);
                }

                yield* Effect.orDie(
                  ending.reason === undefined
                    ? session.client.close(ending.code ?? 1000)
                    : session.client.close(ending.code ?? 1000, ending.reason),
                );

                const reports = yield* afterwards(world, session);

                expect(
                  calls(reports, "closed").map(({ close }) => close),
                  `${ending.id}: closed runs exactly once, with the client's code and reason`,
                ).toEqual([expectedClose(ending)]);
                expect(calls(reports, "frame").length, `${ending.id}: no frame call follows`).toBe(seed.frames);
                expect(slotFailures(reports), `${ending.id}: a send from closed fails nothing`).toEqual([]);
                expect(
                  (yield* inboxed(session)).filter((text) => text.startsWith("sent")),
                  `${ending.id}: and reaches no one`,
                ).toEqual([]);
              }),
            );
          }

          // An error event: the stand-in only, since a real client cannot break its connection.
          yield* run(REAL_SCRIPT, (world) =>
            Effect.gen(function* () {
              const stand = world.standIn;

              if (stand === undefined) {
                return;
              }

              const session = yield* connected(world);

              yield* stand.drop(session);

              const reports = yield* afterwards(world, session);

              expect(
                calls(reports, "closed").map(({ close }) => close),
                "an error event: closed runs once, with 1006 and no reason",
              ).toEqual([{ code: 1006, reason: "" }]);
              expect(slotFailures(reports), "an error event: nothing fails").toEqual([]);
            }),
          );
        }),
      ),
    upTo(80),
  );
  // G10. Plant: delete the held-schema decode and read `id` as `deserializeAttachment().id`: `{ id }` alone reaches `frame`, red; refuse without a
  // span: the refusal spans are missing, red.
  tester.prop(
    "G10 property: a message to a socket the gateway did not accept closes it with 1011 and calls no handler, a close event calls no handler, and each event makes one refused span with a failure status holding no attachment text",
    { seeds: draws(strangers) },
    ({ seeds }) =>
      each(seeds, (seed) =>
        Effect.gen(function* () {
          // Real workerd: a socket with no attachment only.
          const held = strangerAttachments(seed);

          for (const { id, attachment } of held) {
            yield* run(REAL_SCRIPT, (world) =>
              Effect.gen(function* () {
                const stand = world.standIn;

                if (stand === undefined && attachment !== undefined) {
                  return;
                }

                const stranger = yield* world.stranger;

                if (stand !== undefined && attachment !== undefined) {
                  yield* stand.tamper(stranger, attachment);
                }

                yield* send(stranger, `from-a-stranger-${seed.n}`);

                expect(yield* endsOrAnswers(world, stranger), `${id}: a message closes the socket with 1011`).toEqual({
                  ended: { code: 1011, reason: "" },
                });

                const reports = yield* afterwards(world, stranger);

                expect(reports, `${id}: no handler is called`).toEqual([]);

                if (stand !== undefined) {
                  const refused = stand.spans.filter(({ name }) => name === "transport.serve");

                  // The message, and the close event the platform gives for the close the gateway sent.
                  expect(refused.length, `${id}: each event makes one span`).toBe(2);

                  for (const span of refused) {
                    expect(
                      Object.fromEntries(span.attributes),
                      `${id}: a refusal names its event and nothing else`,
                    ).toEqual({
                      "kalfa.transport.event": "refused",
                    });
                    expect(
                      Predicate.isTagged(span.status, "Ended") && Exit.isFailure(span.status.exit),
                      `${id}: and ends with a failure status`,
                    ).toBe(true);
                    expect(spanText(span), `${id}: and holds no attachment text`).not.toContain(seed.word);
                  }
                }
              }),
            );
          }

          // A close event for a stranger: the client closes first.
          yield* run(REAL_SCRIPT, (world) =>
            Effect.gen(function* () {
              const stranger = yield* world.stranger;

              yield* Effect.orDie(stranger.client.close(1000));

              const reports = yield* afterwards(world, stranger);

              expect(reports, "a close event calls no handler").toEqual([]);

              if (world.standIn !== undefined) {
                expect(
                  world.standIn.spans.filter(({ name }) => name === "transport.serve").length,
                  "and makes one refused span",
                ).toBe(1);
              }
            }),
          );
        }),
      ),
    upTo(120),
  );
  // G11. Plant: run `frame` with no parent: the trace ids differ, red; skip `frame` when `Format.read` fails: the frame the format refuses gets no
  // call, red; take the trace only when the method is `value`: the `hello` frame's trace is lost, red.
  tester.prop(
    "G11 property: the span a frame's handler runs in is named transport.serve, has the frame's trace id and is a child of the frame's span, and a frame with a broken, missing or unreadable trace still reaches the handler once, with a trace of its own",
    { seeds: draws(traces) },
    ({ seeds }) =>
      each(seeds, (seed) =>
        run(NO_OPEN, (world) =>
          Effect.gen(function* () {
            const session = yield* connected(world);
            const every = tracedFrames(seed);

            // Real workerd: one valid and one broken trace.
            const chosen =
              world.kind === "workerd"
                ? [every.find(({ parent }) => parent !== undefined), every.find(({ foreign }) => foreign !== undefined)]
                : every;

            expect(
              new Set(every.filter(({ parent }) => parent !== undefined).map(({ id }) => id)).size,
              "every class of valid traces (l) is reached, in a value and in a hello",
            ).toBe(validTraces(seed.trace).length * METHODS.length);
            expect(
              every.filter(({ foreign }) => foreign !== undefined).length,
              "every class of broken traces (m) is reached",
            ).toBe(brokenMetas(seed.trace).length);

            for (const traced of chosen) {
              if (traced === undefined) {
                continue;
              }

              const reply = yield* echo(world, session, traced.frame);

              expect(reply.text, `${traced.id}: the handler is called once, with the frame`).toBe(traced.frame);
              expect(reply.span?.name, `${traced.id}: its span is named transport.serve`).toBe("transport.serve");
              expect(reply.span?.attributes["kalfa.transport.event"], `${traced.id}: and says it is a frame`).toBe(
                "frame",
              );

              if (traced.parent === undefined) {
                expect(
                  reply.span?.traceId,
                  `${traced.id}: a trace of its own, not the one in the frame's text`,
                ).not.toBe(traced.foreign);
                // The stand-in runs every event inside the span of the `upgrade` that began its socket, which real workerd does not: so the
                // frame's span is no child of an ambient span in particular, and is none of the frame's own text.
                expect(reply.span?.parentId, `${traced.id}: and no child of the span the frame's text names`).not.toBe(
                  seed.trace.span,
                );
              } else {
                expect(reply.span?.traceId, `${traced.id}: the frame's trace id`).toBe(traced.parent.traceId);
                expect(reply.span?.parentId, `${traced.id}: a child of the frame's span`).toBe(traced.parent.spanId);
              }
            }

            const reports = yield* afterwards(world, session);

            expect(slotFailures(reports), "no frame the format refuses fails a slot").toEqual([]);
            expect(calls(reports, "frame").length, "each frame reached the handler once").toBe(
              chosen.filter((each) => each !== undefined).length,
            );
            expect(Deferred.isDoneUnsafe(session.client.ended), "and the connection stays open").toBe(false);
          }),
        ),
      ),
    upTo(70),
  );

  // G12. Plant: keep `traceFrames` in memory: after a sleep the frame spans come back, red; turn the tracer off for `open` and `closed` too: their
  // spans are gone, red; count frames in memory: the count after a sleep is short, red; delete the options check: `{ traceFrames: "no" }` is taken
  // as traced, red.
  tester.prop(
    "G12 property: a connection upgraded with traceFrames false makes the spans of its open, closed and refusals, runs its frames with the tracer off, counts them on the closed span across every sleep, and a traced connection beside it keeps its frame spans; options a cast lets through die at upgrade with no socket accepted",
    { seeds: draws(untraced) },
    ({ seeds }) =>
      each(seeds, (seed) =>
        run(REAL_SCRIPT, (world) =>
          Effect.gen(function* () {
            const every = tracedFrames({ ...seed, cut: 0, body: { done: 0, total: 1 } });
            // Every frame of (e) on the stand-in; real workerd gets the first three, as its class list says.
            const frames = (world.kind === "workerd" ? every.slice(0, 3) : every).map(({ frame }) => frame);
            const at = sleepPlaces(world, frames.length, seed.sleepsAt);
            // One connection is ended by the client and one by the handler: the two ways of (g) and (h).
            const byClient = yield* connected(world, { traceFrames: false });
            const byApp = yield* connected(world, { traceFrames: false });
            const traced = yield* connected(world);

            const [fromClient = [], fromApp = [], fromTraced = []] = yield* converse(world, [byClient, byApp, traced], {
              from: 0,
              frames: frames.length,
              at,
              say: (_, frame) => frames[frame] ?? "",
            });

            // The handler's own end of a connection is a frame too, and is counted with the rest.
            const closing = yield* ask(world, byApp, Command.cases.close.make({ code: 4000, reason: "done" }));

            yield* Effect.orDie(byClient.client.close(1000));

            const reports = yield* afterwards(world, byClient);

            // Every handler of a connection that carries spans returns well, a send after its close included: that send leaves its event on no span there.
            const returns = reports.filter(isReturned);

            expect(
              returns.filter(({ id }) => id === closing.id).length,
              "the handler of the frame that closed returned, once for each of its frames",
            ).toBe(frames.length + 1);
            expect(
              returns.map(({ ok }) => ok),
              "and every handler returned well",
            ).not.toContain(false);

            for (const reply of [...fromClient, ...fromApp, closing]) {
              expect(reply.tracer, "the tracer is off for the frames of a connection that carries spans").toBe(false);
              expect(reply.span?.name, "so a frame makes no transport.serve span of its own").not.toBe(
                "transport.serve",
              );
            }

            for (const reply of fromTraced) {
              expect(reply.span?.name, "a traced connection beside it keeps its frame spans").toBe("transport.serve");
              expect(reply.tracer, "and its tracer").toBe(true);
            }

            const firstClosed = (id: string) => calls(reports, "closed", id)[0];

            for (const replies of [fromClient, fromApp]) {
              const id = replies[0]?.id ?? "";
              const opened = calls(reports, "open", id)[0];
              const closed = firstClosed(id);

              expect(opened?.tracer, "open runs with the tracer on").toBe(true);
              expect(opened?.span?.name, "and makes its span").toBe("transport.serve");
              expect(closed?.tracer, "closed runs with the tracer on").toBe(true);
              expect(closed?.span?.name, "and makes its span").toBe("transport.serve");
              expect(
                closed?.span?.attributes["kalfa.transport.frames"],
                "the closed span counts the frames, across every sleep",
              ).toBe(String(replies.length + (id === fromApp[0]?.id ? 1 : 0)));
            }

            // Each way of (g) and (h) ends a connection that carries spans: its first frames are read, then the client or the handler ends it.
            const few = frames.slice(0, 2);
            const carrying = new Set<string>([fromClient[0]?.id ?? "", fromApp[0]?.id ?? ""]);

            for (const { ending, by } of [
              ...appEndings(seed.endings).map((ending) => ({ ending, by: "the handler" as const })),
              ...clientEndings(seed.endings)
                .filter(({ id }) => world.kind !== "workerd" || REAL_CLIENT_ENDINGS.includes(id))
                .map((ending) => ({ ending, by: "the client" as const })),
            ]) {
              const session = yield* connected(world, { traceFrames: false });

              const [seen = []] = yield* converse(world, [session], {
                from: 0,
                frames: few.length,
                at: new Set(),
                say: (_, frame) => few[frame] ?? "",
              });

              if (by === "the handler") {
                yield* ask(
                  world,
                  session,
                  Command.cases.close.make({
                    ...(ending.code === undefined ? {} : { code: ending.code }),
                    ...(ending.reason === undefined ? {} : { reason: ending.reason }),
                  }),
                );
                yield* endedWith(world, session);
              } else {
                yield* Effect.orDie(
                  ending.reason === undefined
                    ? session.client.close(ending.code ?? 1000)
                    : session.client.close(ending.code ?? 1000, ending.reason),
                );
              }

              const ended = yield* afterwards(world, session);
              const id = seen[0]?.id ?? "";
              const [closed, ...rest] = calls(ended, "closed", id);

              carrying.add(id);

              expect(rest, `${ending.id}, ended by ${by}: closed runs once`).toEqual([]);
              expect(closed?.close, `${ending.id}, ended by ${by}: with the code and reason of that end`).toEqual(
                expectedClose(ending),
              );
              expect(closed?.tracer, `${ending.id}, ended by ${by}: closed runs with the tracer on`).toBe(true);
              expect(closed?.span?.name, `${ending.id}, ended by ${by}: and makes its span`).toBe("transport.serve");
              expect(
                closed?.span?.attributes["kalfa.transport.frames"],
                `${ending.id}, ended by ${by}: which counts the frames, the handler's own close among them`,
              ).toBe(String(few.length + (by === "the handler" ? 1 : 0)));
              expect(
                [
                  closed?.span?.attributes["kalfa.transport.close.code"],
                  closed?.span?.attributes["kalfa.transport.close.origin"],
                ],
                `${ending.id}, ended by ${by}: the closed span holds the code and who started the end`,
              ).toEqual([String(expectedClose(ending).code), by === "the handler" ? "app" : "client"]);
              expect(
                seen.map(({ tracer }) => tracer),
                `${ending.id}, ended by ${by}: the frames before it ran with the tracer off`,
              ).toEqual(few.map(() => false));
            }

            const stand = world.standIn;

            if (stand !== undefined) {
              expect(
                stand.spans
                  .filter(({ attributes }) => carrying.has(String(attributes.get("kalfa.transport.connection"))))
                  .map(({ attributes }) => attributes.get("kalfa.transport.event"))
                  .filter((event) => event !== "open" && event !== "closed"),
                "no span of the recorded tracer is a frame's, for a connection that carries spans",
              ).toEqual([]);

              // (o): the options a typed caller writes are taken, and the ones a cast lets through die at `upgrade`, with no socket accepted.
              for (const { id, options } of TYPED_OPTIONS) {
                const session = yield* connected(world, options);

                expect(
                  (yield* echo(world, session, "hi")).tracer,
                  `options ${id}: frames are traced unless traceFrames is false`,
                ).toBe(options?.traceFrames !== false);
              }

              for (const { id, options } of CAST_OPTIONS) {
                const before = yield* stand.accepted;
                const exit = yield* Effect.exit(stand.openUnchecked(options));

                yield* world.settle;

                const after = yield* Queue.clear(stand.reports);

                expect(Exit.isFailure(exit) && Cause.hasDies(exit.cause), `options ${id}: it dies`).toBe(true);
                expect(yield* stand.accepted, `options ${id}: no socket is accepted`).toBe(before);
                expect(
                  slotFailures(after).map(({ slot }) => slot),
                  `options ${id}: it dies in upgrade`,
                ).toEqual(["upgrade"]);
              }
            }
          }),
        ),
      ),
    upTo(70),
  );

  // G13. Plant: delete the `closing` check of `closeBy`: a second `close` runs `closed` again, and a `close` from `closed` runs it for ever, red; delete the
  // `closing` check of `afterHandler`: a handler that fails after `close` runs `closed` a second time, in `open` and in `frame`, red.
  tester.prop(
    "G13 property: closed runs exactly once however the connection is ended twice: close called twice, close called from closed, and a handler that fails or dies right after close, in open and in frame",
    { seeds: draws(lateEnds) },
    ({ seeds }) =>
      each(seeds, (seed) =>
        Effect.gen(function* () {
          const want = { code: seed.code, reason: "" };

          // In `frame`: both worlds.
          for (const [id, command] of [
            ["close twice", Command.cases.closeTwice.make({ code: seed.code })],
            ["close, then a failure", Command.cases.closeThenFail.make({ code: seed.code, secret: seed.secret })],
            ["close, then a defect", Command.cases.closeThenDie.make({ code: seed.code, secret: seed.secret })],
          ] as const) {
            yield* run(REAL_SCRIPT, (world) =>
              Effect.gen(function* () {
                const session = yield* connected(world);

                for (let index = 0; index < seed.at; index++) {
                  yield* echo(world, session, `before-${index}`);
                }

                yield* tell(session, command);

                expect(
                  yield* endedWith(world, session),
                  `${id} in frame ${seed.at}: the client sees the first close`,
                ).toEqual(want);

                const reports = yield* afterwards(world, session);

                expect(
                  calls(reports, "closed").map(({ close }) => close),
                  `${id} in frame ${seed.at}: closed runs exactly once, with the first close`,
                ).toEqual([want]);
                expect(slotFailures(reports), `${id} in frame ${seed.at}: nothing fails`).toEqual([]);
              }),
            );
          }

          // In `open`, and `close` from `closed`: the stand-in only, since real workerd's fixture is one and does neither.
          for (const afterClose of ["fail", "die"] as const) {
            yield* run(
              { open: { frames: 0, ending: { close: { code: seed.code }, afterClose } }, closed: "ok" },
              (world) =>
                Effect.gen(function* () {
                  if (world.standIn === undefined) {
                    return;
                  }

                  const session = yield* connected(world);

                  expect(
                    yield* endedWith(world, session),
                    `close, then a ${afterClose} in open: the client sees the first close`,
                  ).toEqual(want);

                  const reports = yield* afterwards(world, session);

                  expect(
                    calls(reports, "closed").map(({ close }) => close),
                    `close, then a ${afterClose} in open: closed runs exactly once, with the first close`,
                  ).toEqual([want]);
                  expect(slotFailures(reports), `close, then a ${afterClose} in open: nothing fails`).toEqual([]);
                }),
            );
          }

          yield* run({ closed: "close" }, (world) =>
            Effect.gen(function* () {
              if (world.standIn === undefined) {
                return;
              }

              // `closed` closes with 4001 at once: the connection is closing, so that does nothing, whoever ended it.
              const byClient = yield* connected(world);

              yield* Effect.orDie(byClient.client.close(seed.code));

              const fromClient = yield* afterwards(world, byClient);

              expect(
                calls(fromClient, "closed").map(({ close }) => close),
                "close from closed, after a client close: closed runs exactly once, with the client's close",
              ).toEqual([want]);

              const byApp = yield* connected(world);

              yield* tell(byApp, Command.cases.close.make({ code: seed.code }));

              expect(
                yield* endedWith(world, byApp),
                "close from closed, after a handler's close: the client sees the first",
              ).toEqual(want);

              const fromApp = yield* afterwards(world, byApp);

              expect(
                calls(fromApp, "closed", calls(fromApp, "closed")[0]?.id).map(({ close }) => close),
                "close from closed, after a handler's close: closed runs exactly once, with the first close",
              ).toEqual([want]);
            }),
          );
        }),
      ),
    upTo(45),
  );

  // G14. Plant: take the connection's lock off `ended`: `closed` runs while the frame call is held, before the release, red.
  tester.prop(
    "G14 property: a client close or an error event that comes while a frame call runs waits for that call: closed runs once, after the call returned",
    { seeds: draws(lateEnds) },
    ({ seeds }) =>
      each(seeds, (seed) =>
        Effect.gen(function* () {
          for (const kind of ["a client close", "an error event"] as const) {
            yield* run(REAL_SCRIPT, (world) =>
              Effect.gen(function* () {
                const stand = world.standIn;

                if (kind === "an error event" && stand === undefined) {
                  return;
                }

                const session = yield* connected(world);
                const other = yield* connected(world);

                yield* tell(session, Command.cases.hold.make({}));

                const held = yield* begun(world, session, '"hold"');

                yield* kind === "an error event" && stand !== undefined
                  ? stand.drop(session)
                  : Effect.orDie(session.client.close(seed.code));
                yield* world.settle;

                expect(
                  calls(yield* drained(session), "closed", held.id),
                  `${kind} while a frame call runs: closed waits for the call`,
                ).toEqual([]);

                yield* ask(world, other, Command.cases.release.make({}));

                const reports = yield* afterwards(world, session);
                const closed = calls(reports, "closed", held.id);

                expect(
                  closed.map(({ close }) => close),
                  `${kind} while a frame call runs: closed runs once, with that close`,
                ).toEqual([kind === "an error event" ? { code: 1006, reason: "" } : { code: seed.code, reason: "" }]);
                expect(
                  reports.findIndex((report) => isReturned(report) && report.id === held.id),
                  `${kind} while a frame call runs: the call returned first`,
                ).toBeLessThan(reports.findIndex((report) => isCalled(report) && report.event === "closed"));
                expect(slotFailures(reports), `${kind} while a frame call runs: nothing fails`).toEqual([]);
              }),
            );
          }
        }),
      ),
    upTo(80),
  );

  // G15. Plant: let `ended` close the socket too: a client close or an error event makes a `close` call, red; let a failed write of the closing mark
  // end the call: `closed` never runs, red; drop the fallback of `afterHandler`: a handler that fails when the attachment cannot be read ends nothing, red; let the guard of `webSocketMessage`
  // read the attachment's mark alone: the frames queued behind a close whose mark cannot be written are handled, red.
  tester.prop(
    "G15 property: the gateway closes no socket for a client close or an error event, and a connection whose closing mark cannot be written, or whose attachment cannot be read after its handler failed, still ends with closed once",
    { seeds: draws(lateEnds) },
    ({ seeds }) =>
      each(seeds, (seed) =>
        run(REAL_SCRIPT, (world) =>
          Effect.gen(function* () {
            const stand = world.standIn;

            if (stand === undefined) {
              return;
            }

            // The gateway's own close is counted: a handler's close is one call, and the platform's events make none.
            const before = yield* stand.closeCalls;
            const byApp = yield* connected(world);

            yield* ask(world, byApp, Command.cases.close.make({ code: seed.code }));
            yield* endedWith(world, byApp);
            yield* world.settle;
            expect(yield* stand.closeCalls, "a handler's close makes one call of close").toBe(before + 1);

            const byClient = yield* connected(world);

            yield* Effect.orDie(byClient.client.close(seed.code));
            yield* world.settle;

            const broken = yield* connected(world);

            yield* stand.drop(broken);
            yield* world.settle;
            expect(yield* stand.closeCalls, "a client close and an error event make no call of close").toBe(before + 1);

            // A closing mark that cannot be written.
            yield* stand.fault("closing mark");

            const unmarked = yield* connected(world);
            const unmarkedId = (yield* echo(world, unmarked, "id")).id;

            yield* Effect.orDie(unmarked.client.close(seed.code));

            const afterMark = yield* afterwards(world, unmarked);

            expect(
              calls(afterMark, "closed", unmarkedId).map(({ close }) => close),
              "a closing mark that cannot be written: after a client close, closed runs exactly once, with the client's close",
            ).toEqual([{ code: seed.code, reason: "" }]);
            expect(slotFailures(afterMark), "and nothing fails").toEqual([]);

            // The same for a close of the handler, which the platform follows with a close event of its own.
            const unmarkedByApp = yield* connected(world);
            const unmarkedByAppId = (yield* echo(world, unmarkedByApp, "id")).id;

            yield* tell(unmarkedByApp, Command.cases.close.make({ code: seed.code }));
            yield* endedWith(world, unmarkedByApp);

            const afterAppMark = yield* afterwards(world, unmarkedByApp);

            expect(
              calls(afterAppMark, "closed", unmarkedByAppId).map(({ close }) => close),
              "a closing mark that cannot be written: after a handler's close and the platform's close event, closed runs exactly once",
            ).toEqual([{ code: seed.code, reason: "" }]);
            expect(slotFailures(afterAppMark), "and nothing fails").toEqual([]);

            // Frames queued behind a close whose mark cannot be written: the attachment still says the connection is open, so only the gateway's own
            // memory of the close keeps them from `frame`.
            const queued = yield* connected(world);
            const releaser = yield* connected(world);

            yield* tell(queued, Command.cases.holdClose.make({}));
            yield* begun(world, queued, '"holdClose"');
            yield* send(queued, "queued-1");
            yield* send(queued, "queued-2");
            yield* world.settle;
            yield* ask(world, releaser, Command.cases.release.make({}));
            yield* reply(world, queued);
            yield* endedWith(world, queued);

            const afterQueued = yield* afterwards(world, queued);

            expect(
              calls(afterQueued, "frame", calls(afterQueued, "closed")[0]?.id).map(({ text }) => text),
              "a closing mark that cannot be written: the frames queued behind the close find the connection closing, and no frame call follows",
            ).toEqual([]);
            expect(calls(afterQueued, "closed").length, "and closed runs once").toBe(1);

            // An attachment that cannot be read once the handler has failed.
            const unread = yield* connected(world);
            const unreadId = (yield* echo(world, unread, "id")).id;

            yield* stand.fault("after the next frame call");
            yield* tell(unread, Command.cases.fail.make({ secret: seed.secret }));

            expect(yield* endedWith(world, unread), "an attachment that cannot be read after a failure: 1011").toEqual({
              code: 1011,
              reason: "",
            });

            const afterRead = yield* afterwards(world, unread);

            expect(
              calls(afterRead, "closed", unreadId).map(({ close }) => close),
              "an attachment that cannot be read after a failure: closed runs once, with 1011",
            ).toEqual([{ code: 1011, reason: "" }]);
            yield* stand.fault("none");
          }),
        ),
      ),
    upTo(80),
  );

  // G16, on the stand-in alone: it limits the attachment's JSON text, where workerd limits V8's serialized size, and a count there takes the same bytes
  // at 9 and 10 and at 99 and 100, so no note fills the attachment as the count gains a digit, and the law could not fail on workerd.
  // Plant: let the frame run when its count could not be written: the frame is handled, the "not handled" check is red; leave the failed write
  // as it is: the frame vanishes and the connection stays open, the 1011 check is red; skip the refused span: the span check is red; skip `closed`: red.
  tester.prop(
    "G16 property: a frame whose count cannot be written, as the note fills the attachment while the count gains a digit, ends the connection with 1011, closed runs once, the frame is not handled, and a refused span is made",
    { seeds: draws(fullNotes) },
    ({ seeds }) =>
      each(seeds, (seed) =>
        Effect.forEach(
          DIGIT_GAINS,
          (last) =>
            run(REAL_SCRIPT, (world) =>
              Effect.gen(function* () {
                const stand = world.standIn;

                if (stand === undefined) {
                  return;
                }

                // The count after which it gains a digit: 9, or 99.
                const session = yield* connected(world);

                for (let index = 1; index < last; index++) {
                  yield* echo(world, session, `before-${index}`);
                }

                // Frame number `last` fills the attachment: the next count has one more digit and does not fit.
                const filled = yield* ask(world, session, Command.cases.saveLargest.make({}));

                expect(filled.outcome, "the note fills the attachment").toEqual({ largest: expect.any(Number) });

                yield* send(session, seed.text);

                expect(
                  yield* endsOrAnswers(world, session),
                  `frame ${last + 1}, whose count cannot be written: the connection ends with 1011 and no reason`,
                ).toEqual({ ended: { code: 1011, reason: "" } });

                const reports = yield* afterwards(world, session);

                expect(
                  calls(reports, "closed").map(({ close }) => close),
                  `frame ${last + 1}: closed runs exactly once, with 1011`,
                ).toEqual([{ code: 1011, reason: "" }]);
                expect(calls(reports, "frame").length, `frame ${last + 1}: the frame is not handled`).toBe(last);
                expect(
                  calls(reports, "closed")[0]?.span?.attributes["kalfa.transport.frames"],
                  "and the closed span counts the frames that were handled",
                ).toBe(String(last));
                expect(slotFailures(reports), `frame ${last + 1}: nothing fails`).toEqual([]);

                const refused = stand.spans.filter(
                  (span) =>
                    span.name === "transport.serve" && span.attributes.get("kalfa.transport.event") === "refused",
                );

                expect(refused.length, `frame ${last + 1}: one refused span`).toBe(1);
                expect(
                  refused.every((span) => Predicate.isTagged(span.status, "Ended") && Exit.isFailure(span.status.exit)),
                  "and it ends with a failure status",
                ).toBe(true);
              }),
            ),
          { concurrency: 1, discard: true },
        ),
      ),
    upTo(30),
  );
};
