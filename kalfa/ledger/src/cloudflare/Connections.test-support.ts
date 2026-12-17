// What the laws of the Ledger object's connections share (ticket 2091): the object's gateway held by Transport's stand-in Durable Object
// (`@kalfa/transport/cloudflare/memory`) over the stand-in storage, the Ledger built as the class builds it, a test sign-in, a signed-in client end through
// the command's half, and a raw client end that sends and reads frames by hand. The class builds the same gateway on the platform's own sockets; the
// stand-in keeps the platform's rules (sockets and notes live through a sleep, memory does not), each proved on workerd by Transport's own laws.
import { Format, Transport } from "@kalfa/transport";
import type { MemoryGateway } from "@kalfa/transport/cloudflare/memory";
import * as Gateways from "@kalfa/transport/cloudflare/memory";
import {
  Cause,
  Context,
  Deferred,
  type Duration,
  Effect,
  Layer,
  Option,
  Predicate,
  Queue,
  Redacted,
  Result,
  Schema,
  Scope,
  Stream,
} from "effect";
import { Socket } from "effect/socket";

import * as Errors from "../Errors.ts";
import { Ledger, RemoteLedger } from "../Ledger.ts";
import type { AnyAdmission } from "../LedgerAdmission.ts";
import { defaults, type Settings } from "../Settings.ts";
import { layer as commandLayer } from "../transport/Remote.ts";
import type { SignIn } from "../transport/SignIn.ts";
import { wired } from "../transport/Wire.test-support.ts";
import { readers } from "./Channel.test-support.ts";
import { gateway, type Plain, pushAnswer } from "./internal/connections.ts";
import { objectLayer, Pushes } from "./internal/ledger.ts";
import { type Admissions, type Calls, serve } from "./LedgerObject.ts";
import type { StandIn } from "./Storage.test-support.ts";

// ---- the test sign-in

/** What a test client proves: a name, and the challenge it echoes. */
const Proof = Schema.Struct({ name: Schema.String, echo: Schema.String });

/** What a test client reads after its hello: in, under its name, or out. */
const Said = Schema.Union([
  Schema.TaggedStruct("In", { name: Schema.String }),
  Schema.TaggedStruct("Out", {}),
]);

/** A name the test sign-in refuses: one that starts with this. */
export const REFUSED = "refused";

/** One check the test sign-in ran: the proof, the challenge it was checked against, and the answer. */
interface Checked {
  readonly proof: typeof Proof.Type;
  readonly challenge: string;
  readonly signedIn: boolean;
}

/**
 * The test sign-in: each challenge it issues is new (`c-<n>`, counted outside the object, so a sleep does not repeat one), and a proof is let in when it
 * echoes the challenge and its name is not refused. It reads the Ledger it runs beside, as Identity's does. What it checked is kept outside the object.
 */
export const testSignIn = () => {
  const checked: Array<Checked> = [];
  const issued: Array<string> = [];
  let count = 0;

  const signIn: SignIn<typeof Schema.String, typeof Proof, typeof Said> = {
    challenge: Schema.String,
    proof: Proof,
    answer: Said,
    issue: Effect.sync(() => {
      count += 1;
      issued.push(`c-${count}`);

      return `c-${count}`;
    }),
    check: (proof, challenge) =>
      Effect.gen(function* () {
        yield* RemoteLedger;

        const signedIn = proof.echo === challenge && !proof.name.startsWith(REFUSED);

        checked.push({ proof, challenge, signedIn });

        return signedIn
          ? { _tag: "SignedIn", answer: { _tag: "In", name: proof.name } }
          : { _tag: "Refused", answer: { _tag: "Out" } };
      }),
  };

  return { signIn, checked, issued };
};

// ---- the object

/** One Ledger object that takes connections, on the stand-in: its gateway's object, its Ledger, and the program readers its app's Waker reaches. */
interface Connected {
  readonly object: MemoryGateway;
  readonly ledger: Ledger["Service"];
  readonly remote: RemoteLedger["Service"];
  readonly world: ReturnType<typeof readers>;
  /** The four calls the class answers over the platform's call, over the same Ledger. */
  readonly calls: Calls;
  /**
   * The object is evicted and starts again: its Ledger's layer is built again over the same storage, as a new instance of the class builds it, and the
   * gateway sleeps, so its next event is served by the new layer. Sockets and their attachments stay, as the platform keeps them.
   */
  readonly evict: Effect.Effect<void>;
}

/**
 * A Ledger object over `standIn`, built as the class builds one: the Ledger with these settings and admissions and the app's Waker of the stand-in readers,
 * and the gateway of `signIn` on Transport's stand-in object, over that Ledger.
 */
export const connected = <
  const List extends ReadonlyArray<AnyAdmission>,
  C extends Plain,
  P extends Plain,
  A extends Plain,
>(
  standIn: StandIn,
  signIn: SignIn<C, P, A>,
  options: {
    readonly settings?: Settings;
    readonly admissions?: Admissions<List>;
    /** Whether the next push fails, asked once per push: a law's switch for a push the platform could not send. */
    readonly pushFails?: () => boolean;
    /** Whether the next push is dropped, asked once per push: it sends nothing and succeeds, as the gateway drops a send the platform threw on. */
    readonly pushDrops?: () => boolean;
  } = {},
): Effect.Effect<Connected, never, Scope.Scope> =>
  Effect.gen(function* () {
    const world = readers();
    const settings = options.settings ?? defaults;
    const admissions = options.admissions;
    // As the class joins its Waker and its follows: a wake or a line for a connection is pushed through the gateway, once it is there.
    const held = yield* Deferred.make<MemoryGateway>();
    const pushes = Layer.succeed(
      Pushes,
      Pushes.of({
        push: (id, answer) =>
          options.pushFails?.() === true
            ? Effect.fail(
                new Errors.Unreachable({
                  cause: Redacted.make("a push the stand-in could not send"),
                }),
              )
            : options.pushDrops?.() === true
              ? Effect.void
              : Effect.flatMap(Deferred.await(held), (object) =>
                  object.call((built) => pushAnswer(built, id, answer)),
                ),
      }),
    );
    const services = Layer.merge(world.waker, pushes);
    const built = Layer.build(
      admissions === undefined
        ? objectLayer(standIn.state, settings).pipe(Layer.provide(services))
        : objectLayer(standIn.state, settings, admissions.list).pipe(
            Layer.provide(Layer.merge(admissions.layer, services)),
          ),
    ).pipe(Effect.orDie);
    const context = yield* built;
    // The layer the gateway is built over at its next wake: the first build, until an eviction builds another.
    let current = context;
    const object = yield* Gateways.make(
      gateway(signIn).pipe(Layer.provide(Layer.suspend(() => Layer.succeedContext(current)))),
    );

    yield* Deferred.succeed(held, object);

    const calls = yield* serve.pipe(Effect.provideContext(context));
    const scope = yield* Effect.scope;
    const evict = Effect.gen(function* () {
      current = yield* Scope.provide(built, scope);
      yield* object.sleep;
    });

    return {
      object,
      ledger: Context.get(context, Ledger),
      remote: Context.get(context, RemoteLedger),
      world,
      calls,
      evict,
    };
  });

// ---- a client signed in through the command's half

/** A client of the test sign-in, named `name`: its hello echoes the challenge. */
export const helloAs = (name: string) =>
  Transport.connect({
    versions: [1],
    features: [],
    challenge: Schema.String,
    hello: {
      schema: Proof,
      make: (challenge: string) => Effect.succeed({ name, echo: challenge }),
    },
    answer: Said,
  });

/** One client end of the object, its socket as the stand-in gives it: what a law closes by hand. */
interface Client {
  readonly socket: Socket.Socket;
  /** What the sign-in answered. */
  readonly answer: typeof Said.Type;
  /** The command's half over the signed-in connection. */
  readonly ledger: RemoteLedger["Service"];
  /** Closes the connection from the client's end with this code. */
  readonly close: (code: number) => Effect.Effect<void>;
}

/** A client connected to `object`, signed in as `name` with the test sign-in, and the command's half on the `app` log over it, for the scope. */
export const signedIn = (
  object: MemoryGateway,
  name: string,
  recheck: Duration.Input = "1 hour",
): Effect.Effect<Client, never, Scope.Scope> =>
  Effect.gen(function* () {
    const socket = yield* object.connect();
    const hello = yield* helloAs(name).pipe(
      Effect.provideService(Socket.Socket, socket),
      Effect.provide(Format.layerJsonRpc),
      Effect.orDie,
    );
    const ledger = Context.get(
      yield* Layer.build(
        commandLayer("app", { recheck }).pipe(Layer.provide(wired(hello.socket))),
      ).pipe(Effect.orDie),
      RemoteLedger,
    );
    const writer = yield* socket.writer;

    return {
      socket,
      ledger,
      answer: hello.answer,
      close: (code: number) => Effect.ignore(writer.write(new Socket.CloseEvent(code))),
    };
  });

/**
 * A client connected to `object` that signs in with `signIn`'s own schemas, its proof made from the challenge by `prove`: the answer, and how to open the
 * command's half on the `app` log over the connection, which fails `Unreachable` once a refused client's connection is closed. For a sign-in of another
 * package, such as Identity's.
 */
export const signedInWith = <C extends Plain, P extends Plain, A extends Plain>(
  object: MemoryGateway,
  signIn: SignIn<C, P, A>,
  prove: (challenge: C["Type"]) => P["Type"],
): Effect.Effect<
  {
    readonly answer: A["Type"];
    readonly open: Effect.Effect<RemoteLedger["Service"], Errors.Unreachable, Scope.Scope>;
  },
  never,
  Scope.Scope
> =>
  Effect.gen(function* () {
    const socket = yield* object.connect();
    const hello = yield* Transport.connect({
      versions: [1],
      features: [],
      challenge: signIn.challenge,
      hello: {
        schema: signIn.proof,
        make: (challenge: C["Type"]) => Effect.succeed(prove(challenge)),
      },
      answer: signIn.answer,
    }).pipe(
      Effect.provideService(Socket.Socket, socket),
      Effect.provide(Format.layerJsonRpc),
      Effect.orDie,
    );
    const open = Effect.map(
      Layer.build(
        commandLayer("app", { recheck: "1 hour" }).pipe(Layer.provide(wired(hello.socket))),
      ),
      (built) => Context.get(built, RemoteLedger),
    );

    return { answer: hello.answer, open };
  });

// ---- a raw client end, frames by hand

/** How the connection ended, as the client's end read it: the code and the reason of the close. */
interface Ended {
  readonly code: number;
  readonly reason: string;
}

/** One client end run by hand: every frame it reads, as the format reads it, and how the connection ended. */
export interface RawClient {
  /** The next frame read, as its method and value: fails once the connection ended. */
  readonly next: Effect.Effect<
    { readonly method: string; readonly value: unknown },
    Errors.Unreachable
  >;
  /** Every frame read so far, as its method and value. */
  readonly frames: Array<{ readonly method: string; readonly value: unknown }>;
  /** Sends text as one frame. */
  readonly text: (frame: string) => Effect.Effect<void>;
  /** Sends a value as one notification of `method`. */
  readonly send: (method: string, value: unknown) => Effect.Effect<void>;
  /** How the connection ended, once it did. */
  readonly ended: () => Option.Option<Ended>;
  /** Closes from the client's end with this code. */
  readonly close: (code: number) => Effect.Effect<void>;
}

/** A raw client end over a new connection to `object`, for the scope. */
export const rawClient = (object: MemoryGateway): Effect.Effect<RawClient, never, Scope.Scope> =>
  Effect.gen(function* () {
    const socket = yield* object.connect();
    const format = yield* Format;
    const incoming = yield* Queue.unbounded<
      { readonly method: string; readonly value: unknown },
      Errors.Unreachable
    >();
    const frames: Array<{ readonly method: string; readonly value: unknown }> = [];
    let ended = Option.none<Ended>();

    yield* Stream.never.pipe(
      Transport.socket,
      Stream.runForEach((frame) =>
        Effect.flatMap(Effect.orDie(format.read(frame)), (read) =>
          Effect.andThen(
            Effect.sync(() => frames.push({ method: read.method, value: read.value })),
            Queue.offer(incoming, { method: read.method, value: read.value }),
          ),
        ),
      ),
      Effect.exit,
      Effect.flatMap((exit) =>
        Effect.suspend(() => {
          const closed =
            exit._tag === "Failure" ? Cause.findErrorOption(exit.cause) : Option.none();

          ended = Option.some(
            Option.match(closed, {
              onNone: () => ({ code: 1000, reason: "" }),
              onSome: (error) =>
                Predicate.isTagged(error, "SocketError") &&
                Predicate.isTagged(error.reason, "SocketCloseError") &&
                Predicate.hasProperty(error.reason, "code")
                  ? {
                      code: Number(error.reason.code),
                      reason: String(error.reason.closeReason ?? ""),
                    }
                  : { code: -1, reason: String(error) },
            }),
          );

          return Queue.fail(incoming, new Errors.Unreachable({ cause: Redacted.make("ended") }));
        }),
      ),
      Effect.provideService(Socket.Socket, socket),
      Effect.forkScoped,
    );

    const writer = yield* socket.writer;
    const text = (frame: string) => Effect.ignore(writer.write(frame));

    const client: RawClient = {
      next: Queue.take(incoming),
      frames,
      text,
      send: (method, value) =>
        Effect.flatMap(Effect.orDie(format.write({ method, value, trace: Option.none() })), text),
      ended: () => ended,
      close: (code) => Effect.ignore(writer.write(new Socket.CloseEvent(code))),
    };

    return client;
  }).pipe(Effect.provide(Format.layerJsonRpc));

/** Waits until `done` holds, up to 2 seconds on the live clock: whether it held. A busy machine is slow, never wrong. */
export const soon = (done: () => boolean): Effect.Effect<boolean> =>
  Effect.gen(function* () {
    for (const _ of Array.from({ length: 200 })) {
      if (done()) {
        return true;
      }

      yield* Effect.sleep("10 millis");
    }

    return done();
  });

/** A hello's value with the test proof, as a raw client sends it, with these versions. */
export const helloValue = (name: string, echo: string, versions: ReadonlyArray<number> = [1]) => ({
  versions,
  features: [],
  proof: { name, echo },
});

/** Whether a value is the test answer `In`, read as Transport writes an answer. */
export const answerOf = (value: unknown): Result.Result<typeof Said.Type, unknown> =>
  Predicate.hasProperty(value, "answer")
    ? Schema.decodeUnknownResult(Said)(value.answer)
    : Result.fail(value);

/** A raw client end signed in as `name` by hand: it read the challenge, sent its hello, and read the answer. */
export const rawSignedIn = (object: MemoryGateway, name: string) =>
  Effect.gen(function* () {
    const client = yield* rawClient(object);
    const challenge = yield* Effect.orDie(client.next);

    yield* client.send("hello", helloValue(name, String(challenge.value)));
    yield* Effect.orDie(client.next);

    return client;
  });

/** The parked rows of the stand-in whose reader is a connection's, as the law reads the prefix: written here, not taken from the product. */
export const connectionRows = (standIn: StandIn) =>
  standIn.parked().filter((row) => String(row["reader"]).startsWith("@kalfa/ledger/connection/"));
