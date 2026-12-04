/**
 * The Ledger object: the Ledger on a Durable Object's own SQLite, and the four calls its class hands the platform. The app owns the class; it builds `layer`
 * and hands the platform what `serve` gives, and nothing of any program runs in it (decisions 0076 and 0090).
 */
import * as Cloudflare from "@alchemy.run/cloudflare";
import { RuntimeContext } from "alchemy/RuntimeContext";
import { Context, Effect, Exit, Layer, Schema, Stream } from "effect";
import type { Revision } from "../Entry.ts";
import type { EntryId } from "../EntryId.ts";
import type { StorageFailed } from "../Errors.ts";
import * as Checks from "../internal/checks.ts";
import * as Provider from "../internal/provider.ts";
import { Ledger, type ReadOptions, RemoteLedger } from "../Ledger.ts";
import type { AnyAdmission } from "../LedgerAdmission.ts";
import { defaults, type Settings } from "../Settings.ts";
import * as SqliteLedger from "../SqliteLedger.ts";
import * as Parking from "./internal/parking.ts";
import { database } from "./internal/storage.ts";
import { AppendCall, Appended, Line, Name, ReadCall, StreamsCall, WaitCall, Waited } from "./internal/wire.ts";
import { ParkedWaits } from "./Parked.ts";
import { Waker } from "./Waker.ts";

/**
 * The platform's row limit: a Durable Object's SQLite keeps no string, BLOB or row above 2 MB (Cloudflare's limits page). An entry of exactly this many
 * counted bytes fits one row (probe R3).
 *
 * @category constants
 */
export const ROW_LIMIT = 2_000_000;

/**
 * The Ledger on the object's own SQLite, under both keys, with the app's admissions in their order. The settings' schema is checked first, as every
 * provider's is; then a limit above `ROW_LIMIT` dies when the layer is built, naming `limits.bytes`, the value and the row limit, so the object refuses to
 * start and no table is made; then the table is made, as `/sqlite` makes it, and the parked waits' table beside it. An append or a transaction that succeeded
 * hands each parked wait it woke to the app's `Waker`, through the platform's `waitUntil`, and answers without waiting on it.
 *
 * @category layers
 */
export const layer = <const Admissions extends ReadonlyArray<AnyAdmission> = readonly []>(
  settings: Settings = defaults,
  admissions?: Admissions,
): Layer.Layer<
  Ledger | RemoteLedger | ParkedWaits,
  StorageFailed,
  Cloudflare.DurableObjectState | RuntimeContext | Waker | Admissions[number]["Identifier"]
> =>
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

      const db = yield* database;
      const state = yield* Cloudflare.DurableObjectState;
      const runtime = yield* RuntimeContext;
      const waker = yield* Waker;
      const background = (work: Effect.Effect<void>) =>
        state.waitUntil(work).pipe(Effect.provideService(RuntimeContext, runtime));

      return Layer.effectContext(
        Effect.gen(function* () {
          const parking = yield* Parking.make(db, waker, background);
          const ledger = parking.wrap(yield* Ledger);

          return Context.make(Ledger, ledger).pipe(
            Context.add(RemoteLedger, ledger),
            Context.add(ParkedWaits, ParkedWaits.of({ wait: parking.wait })),
          );
        }),
      ).pipe(Layer.provide(SqliteLedger.layer(db, settings, admissions)));
    }),
  );

/**
 * What a Ledger object's class hands to the platform. Every member takes data and answers data: no step and no function cross, so the class takes no named
 * step (decision 0090). Each answer is `unknown`, failure included, since that is what a caller can really get back across an object call; the stub decodes it.
 *
 * @category models
 */
export interface Calls {
  readonly append: (call: typeof AppendCall.Encoded) => Effect.Effect<unknown, unknown>;
  readonly read: (call: typeof ReadCall.Encoded) => Stream.Stream<unknown, unknown>;
  readonly wait: (call: typeof WaitCall.Encoded) => Effect.Effect<unknown, unknown>;
  readonly streams: (call: typeof StreamsCall.Encoded) => Stream.Stream<unknown, unknown>;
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

/**
 * The four calls a Ledger object's class hands the platform, answered from the RemoteLedger and the parked waits in this object. Each decodes its call, and a
 * call that is not the wire's shape, a wait's reader that is no name included, dies naming the call. Every answer is data the wire writes, a refusal, a
 * failure and a defect included, so the object's calls never fail. A wait answers at once, `Ready` or `Parked`, and holds nothing in the object.
 *
 * @category constructors
 */
export const serve: Effect.Effect<Calls, never, RemoteLedger | ParkedWaits> = Effect.gen(function* () {
  const ledger = yield* RemoteLedger;
  const parked = yield* ParkedWaits;

  return {
    append: (call) =>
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

        return yield* encodeAppended(yield* Effect.exit(ledger.append(read.stream, id, entry, options)));
      }),
    read: (call) =>
      Stream.unwrap(
        Effect.map(decodeRead(call), (read) => {
          // An empty list goes on as sent: the Ledger answers EmptyTypes for it.
          // oxlint-disable-next-line fabrika/no-type-assertions -- edge: a wire's list handed on as sent, for the Ledger's own check
          const options: ReadOptions | undefined =
            read.types === undefined ? undefined : ({ types: read.types } as ReadOptions);

          // oxlint-disable-next-line fabrika/no-type-assertions -- edge: a wire's number handed on unbranded, for the Ledger's own check
          return lines(ledger.read(read.stream, read.after as Revision, options), encodeLine);
        }),
      ),
    wait: (call) =>
      Effect.gen(function* () {
        const read = yield* decodeWait(call);

        // oxlint-disable-next-line fabrika/no-type-assertions -- edge: a wire's number handed on unbranded, for the parked wait's own check
        return yield* encodeWaited(yield* Effect.exit(parked.wait(read.reader, read.stream, read.after as Revision)));
      }),
    streams: (call) =>
      Stream.unwrap(Effect.map(decodeStreams(call), (read) => lines(ledger.streams(read.prefix), encodeName))),
  };
});
