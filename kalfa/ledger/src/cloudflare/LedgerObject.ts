/**
 * The Ledger object: the Ledger on a Durable Object's own SQLite, the four calls its class answers, and the class an app extends. Nothing of any program runs
 * in it (decisions 1878 and 0090), and it reaches the platform through the platform's own module and types (decision 3196).
 */
import type * as cf from "@cloudflare/workers-types";
import { Gateway, Hibernation } from "@kalfa/transport/cloudflare";
import {
  Context,
  Deferred,
  Effect,
  Exit,
  Layer,
  Option,
  Schema,
  Scope,
  Stream,
  Tracer,
} from "effect";
import { Headers, HttpTraceContext } from "effect/http";

import type { Revision } from "../Entry.ts";
import type { EntryId } from "../EntryId.ts";
import type { StorageFailed } from "../Errors.ts";
import * as Checks from "../internal/checks.ts";
import { type Ledger, type ReadOptions, RemoteLedger } from "../Ledger.ts";
import type { AnyAdmission } from "../LedgerAdmission.ts";
import { defaults, type Settings } from "../Settings.ts";
import type { SignIn } from "../transport/SignIn.ts";
import { gateway, type Plain, pushAnswer } from "./internal/connections.ts";
import { NO_PUSHES, objectLayer, Pushes } from "./internal/ledger.ts";
import { byteLines } from "./internal/lines.ts";
import { objectClass } from "./internal/object.ts";
import { isConnectionReader, reserved } from "./internal/readers.ts";
import type { Storage } from "./internal/storage.ts";
import {
  AppendCall,
  Appended,
  Line,
  Name,
  ReadCall,
  StreamsCall,
  WaitCall,
  Waited,
} from "./internal/wire.ts";
import { ParkedWaits } from "./Parked.ts";
import type { Waker } from "./Waker.ts";

export type { Storage } from "./internal/storage.ts";

export {
  /**
   * The platform's row limit: a Durable Object's SQLite keeps no string, BLOB or row above 2 MB (Cloudflare's limits page). An entry of exactly this many
   * counted bytes fits one row (probe R3).
   *
   * @category constants
   */
  ROW_LIMIT,
} from "./internal/ledger.ts";

/**
 * What the Ledger reaches of the platform's state for a Durable Object, as the platform hands it to a class (`ctx`): its storage, and `waitUntil`, which
 * keeps the object awake for work that runs after a call has answered.
 *
 * @category models
 */
export interface ObjectState {
  readonly storage: Storage;
  readonly waitUntil: (promise: Promise<unknown>) => void;
}

/**
 * The Ledger on the object's own SQLite, `state` as the platform hands it to a class (`ctx`), under both keys, with the app's admissions in their order. The
 * settings' schema is checked first, as every provider's is; then a limit above `ROW_LIMIT` dies when the layer is built, naming `limits.bytes`, the value
 * and the row limit, so the object refuses to start and no table is made; then the table is made, as `/sqlite` makes it, and the parked waits' table beside
 * it. An append or a transaction that succeeded hands each parked wait it woke to the app's `Waker`, through the platform's `waitUntil`, and answers without
 * waiting on it. A wake for a connection's reader never reaches the app's Waker: no program object is that reader.
 *
 * @category layers
 */
export const layer = <const Admissions extends ReadonlyArray<AnyAdmission> = readonly []>(
  state: ObjectState,
  settings: Settings = defaults,
  admissions?: Admissions,
): Layer.Layer<
  Ledger | RemoteLedger | ParkedWaits,
  StorageFailed,
  Waker | Admissions[number]["Identifier"]
> => objectLayer(state, settings, admissions).pipe(Layer.provide(NO_PUSHES));

/**
 * What a Ledger object answers over the platform's call. Every member takes a plain record and answers a promise of data: no step and no function cross,
 * so the object takes no named step (decision 0090). An append and a wait answer the wire's JSON; a read and a list answer a byte stream of JSON lines.
 * Each answer is `unknown` to a caller, failure included, since that is what a caller can really get back across an object call; the stub decodes it.
 *
 * @category models
 */
export interface Calls {
  readonly append: (call: typeof AppendCall.Encoded) => Promise<unknown>;
  readonly read: (call: typeof ReadCall.Encoded) => Promise<ReadableStream<Uint8Array>>;
  readonly wait: (call: typeof WaitCall.Encoded) => Promise<unknown>;
  readonly streams: (call: typeof StreamsCall.Encoded) => Promise<ReadableStream<Uint8Array>>;
}

/** A call as the wire writes it, or a defect naming the call: the stub sends only the wire's shape, so another shape is a caller past the types. */
const decoded =
  <S extends Schema.Top & { readonly DecodingServices: never }>(name: string, schema: S) =>
  (call: unknown): Effect.Effect<S["Type"]> =>
    Schema.decodeUnknownEffect(schema)(call).pipe(
      Effect.catch(() => Effect.die(new Error(`${name}: the call is not the wire's shape`))),
    );

const decodeAppend = decoded("append", AppendCall);

const decodeRead = decoded("read", ReadCall);

const decodeWait = decoded("wait", WaitCall);

const decodeStreams = decoded("streams", StreamsCall);

/** The body and metadata of an append, parsed from the text the stub's checks wrote, or a defect naming the call. */
const parsedEntry = (call: typeof AppendCall.Type) =>
  Effect.try({
    try: () => ({
      type: call.type,
      body: Checks.parsed(call.body),
      metadata: Checks.parsedMetadata(call.metadata),
    }),
    catch: () => undefined,
  }).pipe(
    Effect.catch(() =>
      Effect.die(new Error("append: the call's body or metadata is not the JSON the checks write")),
    ),
  );

/** A stream's elements as success lines, and its end, when it fails or dies, as one last line. */
const lines = <A, E>(
  stream: Stream.Stream<A, E>,
  encode: (exit: Exit.Exit<A, E>) => Effect.Effect<unknown>,
) =>
  stream.pipe(
    Stream.map((value): Exit.Exit<A, E> => Exit.succeed(value)),
    Stream.catchCause((cause) => Stream.succeed(Exit.failCause(cause))),
    Stream.mapEffect(encode),
  );

const encodeAppended = (exit: typeof Appended.Type) =>
  Effect.orDie(Schema.encodeEffect(Appended)(exit));

const encodeWaited = (exit: typeof Waited.Type) => Effect.orDie(Schema.encodeEffect(Waited)(exit));

const encodeLine = (exit: typeof Line.Type) => Effect.orDie(Schema.encodeEffect(Line)(exit));

const encodeName = (exit: typeof Name.Type) => Effect.orDie(Schema.encodeEffect(Name)(exit));

/** The caller's span a call carries: its W3C `traceparent` when it parses, and none otherwise, never a defect. */
const callerOf = (traceparent: string | undefined): Option.Option<Tracer.ExternalSpan> =>
  traceparent === undefined
    ? Option.none()
    : HttpTraceContext.w3c(Headers.fromRecordUnsafe({ traceparent }));

/** `effect` as a child of the caller's span, when the call carries one; a root otherwise. */
const underCaller = <A, E>(
  effect: Effect.Effect<A, E>,
  traceparent: string | undefined,
): Effect.Effect<A, E> =>
  Option.match(callerOf(traceparent), {
    onNone: () => effect,
    onSome: (parent) => Effect.withParentSpan(effect, parent),
  });

/** A read's or a list's stream as a child of the caller's span, as `underCaller` places an Effect. */
const underCallerStream = <A, E>(
  stream: Stream.Stream<A, E>,
  traceparent: string | undefined,
): Stream.Stream<A, E> =>
  Option.match(callerOf(traceparent), {
    onNone: () => stream,
    onSome: (parent) => Stream.provideService(stream, Tracer.ParentSpan, parent),
  });

/**
 * The four calls a Ledger object answers, from the RemoteLedger and the parked waits in this object. Each runs in the context this was built in, the
 * ledger and its tracer, under the caller's span. Each decodes its call, and a call that is not the wire's shape, a wait's reader that is no name
 * included, rejects naming the call. A wait's reader that starts as a connection's reader dies naming it: no program may take a connection's wakes. Every answer is data the wire writes, a refusal, a failure and a defect included, so the object's calls never reject
 * otherwise. A wait answers at once, `Ready` or `Parked`, and holds nothing in the object.
 *
 * @category constructors
 */
export const serve: Effect.Effect<Calls, never, RemoteLedger | ParkedWaits> = Effect.gen(
  function* () {
    const ledger = yield* RemoteLedger;
    const parked = yield* ParkedWaits;
    const context = yield* Effect.context<RemoteLedger | ParkedWaits>();
    // oxlint-disable-next-line fabrika/no-effect-run-outside-edge -- edge: the platform calls an object's method and awaits its promise
    const answer = Effect.runPromiseWith(context);

    return {
      append: (call) =>
        answer(
          Effect.gen(function* () {
            const read = yield* decodeAppend(call);
            const entry = yield* parsedEntry(read);
            // The id and the revision go on as sent: the Ledger checks them again, and answers BadEntry for one that is no id or no revision.
            // oxlint-disable-next-line fabrika/no-type-assertions -- edge: a wire's text handed on unbranded, for the Ledger's own check (step 2)
            const id = read.id as EntryId;
            const options =
              read.expectedRevision === undefined
                ? undefined
                : // oxlint-disable-next-line fabrika/no-type-assertions -- edge: a wire's number handed on unbranded, for the Ledger's own check (step 7)
                  { expectedRevision: read.expectedRevision as Revision };

            return yield* encodeAppended(
              yield* Effect.exit(
                underCaller(ledger.append(read.stream, id, entry, options), read.traceparent),
              ),
            );
          }),
        ),
      read: (call) =>
        answer(
          Effect.map(decodeRead(call), (read) => {
            // An empty list goes on as sent: the Ledger answers EmptyTypes for it.
            // oxlint-disable-next-line fabrika/no-type-assertions -- edge: a wire's list handed on as sent, for the Ledger's own check
            const options: ReadOptions | undefined =
              read.types === undefined ? undefined : ({ types: read.types } as ReadOptions);
            // oxlint-disable-next-line fabrika/no-type-assertions -- edge: a wire's number handed on unbranded, for the Ledger's own check
            const entries = ledger.read(read.stream, read.after as Revision, options);

            return byteLines(
              lines(underCallerStream(entries, read.traceparent), encodeLine),
              context,
            );
          }),
        ),
      wait: (call) =>
        answer(
          Effect.gen(function* () {
            const read = yield* decodeWait(call);

            if (isConnectionReader(read.reader)) {
              return yield* encodeWaited(Exit.die(reserved(read.reader)));
            }

            // oxlint-disable-next-line fabrika/no-type-assertions -- edge: a wire's number handed on unbranded, for the parked wait's own check
            const waited = parked.wait(read.reader, read.stream, read.after as Revision);

            return yield* encodeWaited(yield* Effect.exit(underCaller(waited, read.traceparent)));
          }),
        ),
      streams: (call) =>
        answer(
          Effect.map(decodeStreams(call), (read) =>
            byteLines(
              lines(underCallerStream(ledger.streams(read.prefix), read.traceparent), encodeName),
              context,
            ),
          ),
        ),
    };
  },
);

/**
 * A list of admissions with the layer that gives their services: one value, so the two cannot be passed apart or mismatched. The layer takes nothing and
 * cannot fail: an app whose admission needs more builds that first.
 *
 * @category models
 */
export interface Admissions<List extends ReadonlyArray<AnyAdmission>> {
  readonly list: List;
  readonly layer: Layer.Layer<List[number]["Identifier"]>;
}

/**
 * A Durable Object class whose objects answer the four calls and have no other public member. The platform constructs it with the object's state and the
 * Worker's env.
 *
 * @category models
 */
export type LedgerClass<Env = unknown> = new (
  ctx: cf.DurableObjectState,
  env: Env,
) => cf.CloudflareWorkersModule.DurableObject<Env> & Calls & Sockets;

/**
 * The platform's four socket slots of a Ledger object, each handed to its gateway: `fetch` takes a WebSocket upgrade, and the three others the events of a
 * socket it holds. A class made with no sign-in takes no socket: `fetch` answers 404.
 *
 * @category models
 */
export interface Sockets {
  readonly fetch: (request: cf.Request) => Promise<cf.Response>;
  readonly webSocketMessage: (ws: cf.WebSocket, message: string | ArrayBuffer) => Promise<void>;
  readonly webSocketClose: (
    ws: cf.WebSocket,
    code: number,
    reason: string,
    wasClean: boolean,
  ) => Promise<void>;
  readonly webSocketError: (ws: cf.WebSocket, error: unknown) => Promise<void>;
}

/**
 * What a Ledger object's class is made with besides its settings: the app's admissions, when it has any, its Waker, made from the Worker's env, which
 * reaches each reader's object, and its sign-in, when its objects take connections. An app whose objects never wait passes a Waker that reaches no one
 * (`Waker.layer(() => Effect.void)`).
 *
 * @category models
 */
export interface ObjectOptions<
  List extends ReadonlyArray<AnyAdmission>,
  Env,
  C extends Plain = typeof Schema.Never,
  P extends Plain = typeof Schema.Never,
  A extends Plain = typeof Schema.Never,
> {
  readonly admissions?: Admissions<List>;
  readonly waker: (env: Env) => Layer.Layer<Waker>;
  /** The app's sign-in. With it the class takes the signed-in connection (decision 1878); with none, `fetch` answers 404. */
  readonly signIn?: SignIn<C, P, A>;
}

/** A response of the platform's with no body: in Node the global one stands in, as the platform's own module does. */
declare const Response: typeof cf.Response;

const empty = (status: number): cf.Response => new Response(null, { status });

/** The socket slots of a class with no sign-in: no socket is accepted, and no event comes. */
const NO_SOCKETS: Sockets = {
  fetch: () => Promise.resolve(empty(404)),
  webSocketMessage: () => Promise.resolve(),
  webSocketClose: () => Promise.resolve(),
  webSocketError: () => Promise.resolve(),
};

/** The socket slots over a built gateway: `fetch` takes a WebSocket upgrade only, and answers 426 to any other request. */
const socketsOf = (held: Gateway["Service"]): Sockets => {
  // oxlint-disable-next-line fabrika/no-effect-run-outside-edge -- edge: the platform calls an object's slot and awaits its promise
  const run = <A>(effect: Effect.Effect<A>) => Effect.runPromise(effect);

  return {
    fetch: (request) =>
      run(
        request.headers.get("Upgrade")?.toLowerCase() === "websocket"
          ? held.upgrade({ traceFrames: true })
          : Effect.sync(() => empty(426)),
      ),
    webSocketMessage: (ws, message) => run(held.webSocketMessage(ws, message)),
    webSocketClose: (ws, code, reason, wasClean) =>
      run(held.webSocketClose(ws, code, reason, wasClean)),
    webSocketError: (ws, error) => run(held.webSocketError(ws, error)),
  };
};

/**
 * The four calls and the socket slots over `ctx`, built at once: a build that fails throws its cause, so the object refuses to start. With a sign-in, the
 * gateway is built on the platform's sockets beside the Ledger, over the same Ledger.
 */
const started = <
  const List extends ReadonlyArray<AnyAdmission>,
  C extends Plain,
  P extends Plain,
  A extends Plain,
>(
  ctx: cf.DurableObjectState,
  settings: Settings,
  admissions: Admissions<List>,
  waker: Layer.Layer<Waker>,
  signIn: SignIn<C, P, A> | undefined,
): Calls & Sockets =>
  // oxlint-disable-next-line fabrika/no-effect-run-outside-edge -- edge: the platform's constructor is synchronous, and the Ledger's build is too
  Effect.runSync(
    Effect.gen(function* () {
      const scope = Scope.makeUnsafe();
      // The gateway is built over the Ledger, and the Ledger's Waker and follows push through the gateway: a push only follows a write or a frame, and
      // each only follows this build, so the gateway is always there when a push awaits it.
      const opened = yield* Deferred.make<Gateway["Service"]>();
      const pushes =
        signIn === undefined
          ? NO_PUSHES
          : Layer.succeed(
              Pushes,
              Pushes.of({
                push: (id, answer) =>
                  Effect.flatMap(Deferred.await(opened), (held) => pushAnswer(held, id, answer)),
              }),
            );
      const built = yield* Layer.buildWithScope(
        objectLayer(ctx, settings, admissions.list).pipe(
          Layer.provide(Layer.mergeAll(admissions.layer, waker, pushes)),
        ),
        scope,
      );
      const calls = yield* serve.pipe(Effect.provideContext(built));

      if (signIn === undefined) {
        return { ...calls, ...NO_SOCKETS };
      }

      const held = Context.get(
        yield* Layer.buildWithScope(
          gateway(signIn).pipe(
            Layer.provide(Layer.merge(Hibernation.layer(ctx), Layer.succeedContext(built))),
          ),
          scope,
        ),
        Gateway,
      );

      yield* Deferred.succeed(opened, held);

      return { ...calls, ...socketsOf(held) };
    }).pipe(Effect.orDie),
  );

/** No admissions: an empty list, and a layer that gives nothing. */
const NONE: Admissions<readonly []> = { list: [], layer: Layer.empty };

/**
 * The class an app extends, exports and binds as a SQLite Durable Object: `export class WorkspaceLedger extends LedgerObject(settings, { admissions: {
 * list: [Quota], layer: quota }, waker: (env) => Waker.layer(...), signIn }) {}`. Each object builds the Ledger on its own storage in its constructor, for
 * its life, with these settings and admissions and the Waker made from its env, and answers the four calls. Settings that do not hold (a limit above
 * `ROW_LIMIT` included) and a list holding a tag twice throw from the constructor, so the object refuses to start and no table is made.
 *
 * With `signIn`, the class also takes WebSockets through Transport's gateway: the app's route hands a request to the object's `fetch`, and each connection
 * signs in with the hello, then speaks the remote ledger's wire (`@kalfa/ledger/transport`'s `layer("app")`) against this object's Ledger, the `app` log
 * only. A far wait that is not ready parks the connection's reader, as a stub's wait parks its object's.
 *
 * @category constructors
 */
export const LedgerObject = <
  const List extends ReadonlyArray<AnyAdmission> = readonly [],
  Env = unknown,
  C extends Plain = typeof Schema.Never,
  P extends Plain = typeof Schema.Never,
  A extends Plain = typeof Schema.Never,
>(
  settings: Settings,
  options: ObjectOptions<List, Env, C, P, A>,
): LedgerClass<Env> =>
  objectClass<Env>((ctx, env) =>
    options.admissions === undefined
      ? started(ctx, settings, NONE, options.waker(env), options.signIn)
      : started(ctx, settings, options.admissions, options.waker(env), options.signIn),
  );
