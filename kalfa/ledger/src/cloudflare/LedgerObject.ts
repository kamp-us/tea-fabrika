/**
 * The Ledger object: the Ledger on a Durable Object's own SQLite, the four calls its class answers, and the class an app extends. Nothing of any program runs
 * in it (decisions 0076 and 0090), and it reaches the platform through the platform's own module and types (decision 0110).
 */
import type * as cf from "@cloudflare/workers-types";
import { type Duration, Effect, Exit, Layer, Option, Schema, Scope, Stream, Tracer } from "effect";
import { Headers, HttpTraceContext } from "effect/http";
import type { Revision } from "../Entry.ts";
import type { EntryId } from "../EntryId.ts";
import type { StorageFailed } from "../Errors.ts";
import * as Checks from "../internal/checks.ts";
import * as Provider from "../internal/provider.ts";
import { type Ledger, type ReadOptions, RemoteLedger } from "../Ledger.ts";
import type { AnyAdmission } from "../LedgerAdmission.ts";
import { defaults, type Settings } from "../Settings.ts";
import * as SqliteLedger from "../SqliteLedger.ts";
import { byteLines } from "./internal/lines.ts";
import { objectClass } from "./internal/object.ts";
import { database, type Storage } from "./internal/storage.ts";
import { AppendCall, Appended, Line, Name, ReadCall, StreamsCall, WaitCall, Waited } from "./internal/wire.ts";

export type { Storage } from "./internal/storage.ts";

/**
 * The platform's row limit: a Durable Object's SQLite keeps no string, BLOB or row above 2 MB (Cloudflare's limits page). An entry of exactly this many
 * counted bytes fits one row (probe R3).
 *
 * @category constants
 */
export const ROW_LIMIT = 2_000_000;

/**
 * The longest one turn of a wait is held in the Ledger object. A caller's wait asks again after a turn that ended with nothing, so a wait whose caller went
 * away leaves nothing in the object after one turn. As long polling's own bound (SQS's `WaitTimeSeconds` is at most 20 seconds).
 *
 * @category constants
 */
export const TURN: Duration.Input = "20 seconds";

/**
 * The Ledger on the object's own SQLite, `storage` as the platform hands it to a class (`ctx.storage`), under both keys, with the app's admissions in their
 * order. The settings' schema is checked first, as every provider's is; then a limit above `ROW_LIMIT` dies when the layer is built, naming `limits.bytes`,
 * the value and the row limit, so the object refuses to start and no table is made; then the table is made, as `/sqlite` makes it.
 *
 * @category layers
 */
export const layer = <const Admissions extends ReadonlyArray<AnyAdmission> = readonly []>(
  storage: Storage,
  settings: Settings = defaults,
  admissions?: Admissions,
): Layer.Layer<Ledger | RemoteLedger, StorageFailed, Admissions[number]["Identifier"]> =>
  Layer.unwrap(
    Effect.gen(function* () {
      yield* Provider.ready(settings, admissions ?? []);

      if (settings.limits.bytes > ROW_LIMIT) {
        return yield* Effect.die(
          new Error(
            `settings: limits.bytes is ${settings.limits.bytes}, above the platform's row limit of 2,000,000 bytes: an entry that big would not fit one row`,
          ),
        );
      }

      return SqliteLedger.layer(database(storage), settings, admissions);
    }),
  );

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
    try: () => ({ type: call.type, body: Checks.parsed(call.body), metadata: Checks.parsedMetadata(call.metadata) }),
    catch: () => undefined,
  }).pipe(
    Effect.catch(() => Effect.die(new Error("append: the call's body or metadata is not the JSON the checks write"))),
  );

/** A stream's elements as success lines, and its end, when it fails or dies, as one last line. */
const lines = <A, E>(stream: Stream.Stream<A, E>, encode: (exit: Exit.Exit<A, E>) => Effect.Effect<unknown>) =>
  stream.pipe(
    Stream.map((value): Exit.Exit<A, E> => Exit.succeed(value)),
    Stream.catchCause((cause) => Stream.succeed(Exit.failCause(cause))),
    Stream.mapEffect(encode),
  );

const encodeAppended = (exit: typeof Appended.Type) => Effect.orDie(Schema.encodeEffect(Appended)(exit));

const encodeWaited = (exit: typeof Waited.Type) => Effect.orDie(Schema.encodeEffect(Waited)(exit));

const encodeLine = (exit: typeof Line.Type) => Effect.orDie(Schema.encodeEffect(Line)(exit));

const encodeName = (exit: typeof Name.Type) => Effect.orDie(Schema.encodeEffect(Name)(exit));

/** The caller's span a call carries: its W3C `traceparent` when it parses, and none otherwise, never a defect. */
const callerOf = (traceparent: string | undefined): Option.Option<Tracer.ExternalSpan> =>
  traceparent === undefined ? Option.none() : HttpTraceContext.w3c(Headers.fromRecordUnsafe({ traceparent }));

/** `effect` as a child of the caller's span, when the call carries one; a root otherwise. */
const underCaller = <A, E>(effect: Effect.Effect<A, E>, traceparent: string | undefined): Effect.Effect<A, E> =>
  Option.match(callerOf(traceparent), {
    onNone: () => effect,
    onSome: (parent) => Effect.withParentSpan(effect, parent),
  });

/** A read's or a list's stream as a child of the caller's span, as `underCaller` places an Effect. */
const underCallerStream = <A, E>(stream: Stream.Stream<A, E>, traceparent: string | undefined): Stream.Stream<A, E> =>
  Option.match(callerOf(traceparent), {
    onNone: () => stream,
    onSome: (parent) => Stream.provideService(stream, Tracer.ParentSpan, parent),
  });

/**
 * The four calls, answered from the RemoteLedger in this object, with a wait's turns of `turn`. Each runs in the context this was built in, the ledger and
 * its tracer, under the caller's span. `serve` is this with `TURN`; a law shortens the turn.
 *
 * @category constructors
 */
export const serveTurning = (turn: Duration.Input): Effect.Effect<Calls, never, RemoteLedger> =>
  Effect.gen(function* () {
    const ledger = yield* RemoteLedger;
    const context = yield* Effect.context<RemoteLedger>();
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
              yield* Effect.exit(underCaller(ledger.append(read.stream, id, entry, options), read.traceparent)),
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

            return byteLines(lines(underCallerStream(entries, read.traceparent), encodeLine), context);
          }),
        ),
      wait: (call) =>
        answer(
          Effect.gen(function* () {
            const read = yield* decodeWait(call);
            // oxlint-disable-next-line fabrika/no-type-assertions -- edge: a wire's number handed on unbranded, for the Ledger's own check
            const waited = ledger.wait(read.stream, read.after as Revision).pipe(Effect.timeoutOption(turn));

            return yield* encodeWaited(yield* Effect.exit(underCaller(waited, read.traceparent)));
          }),
        ),
      streams: (call) =>
        answer(
          Effect.map(decodeStreams(call), (read) =>
            byteLines(lines(underCallerStream(ledger.streams(read.prefix), read.traceparent), encodeName), context),
          ),
        ),
    };
  });

/**
 * The four calls a Ledger object answers, from the RemoteLedger in this object. Each decodes its call, and a call that is not the wire's shape rejects,
 * naming the call. Every answer is data the wire writes, a refusal, a failure and a defect included, so the object's calls never reject otherwise. A wait
 * answers within one `TURN`, with none when the turn ended first.
 *
 * @category constructors
 */
export const serve: Effect.Effect<Calls, never, RemoteLedger> = serveTurning(TURN);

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
export type LedgerClass = new (
  ctx: cf.DurableObjectState,
  env: unknown,
) => cf.CloudflareWorkersModule.DurableObject<unknown> & Calls;

/** The four calls over `storage`, built at once: a build that fails throws its cause, so the object refuses to start. */
const started = <const List extends ReadonlyArray<AnyAdmission>>(
  storage: Storage,
  settings: Settings,
  admissions: Admissions<List>,
): Calls =>
  // oxlint-disable-next-line fabrika/no-effect-run-outside-edge -- edge: the platform's constructor is synchronous, and the Ledger's build is too
  Effect.runSync(
    Effect.flatMap(
      Layer.buildWithScope(
        layer(storage, settings, admissions.list).pipe(Layer.provide(admissions.layer)),
        Scope.makeUnsafe(),
      ),
      (built) => serve.pipe(Effect.provideContext(built)),
    ).pipe(Effect.orDie),
  );

/** No admissions: an empty list, and a layer that gives nothing. */
const NONE: Admissions<readonly []> = { list: [], layer: Layer.empty };

/**
 * The class an app extends, exports and binds as a SQLite Durable Object: `export class WorkspaceLedger extends LedgerObject(settings, { list: [Quota],
 * layer: quota }) {}`. Each object builds the Ledger on its own storage in its constructor, for its life, with these settings and admissions, and answers the
 * four calls. Settings that do not hold (a limit above `ROW_LIMIT` included) and a list holding a tag twice throw from the constructor, so the object
 * refuses to start and no table is made.
 *
 * @category constructors
 */
export const LedgerObject = <const List extends ReadonlyArray<AnyAdmission> = readonly []>(
  settings: Settings = defaults,
  admissions?: Admissions<List>,
): LedgerClass =>
  objectClass((storage) =>
    admissions === undefined ? started(storage, settings, NONE) : started(storage, settings, admissions),
  );
