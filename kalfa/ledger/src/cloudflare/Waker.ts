/**
 * The Waker: what the app gives its Ledger object to send a wake to a reader's object. A wake is a hint and promises nothing: the reader asks the Ledger
 * again, and a lost wake is caught by the reader's recheck. The Ledger object hands each wake out after its entry is kept, in the background, so an append
 * never waits on a reader, and any failure, defect or hang of a wake is dropped there, leaving only its span.
 */
import { type Duration, Effect, Context, Layer, Schema } from "effect";
import { Revision } from "../Entry.ts";

/**
 * One wake, as the Ledger object hands it out: the reader, and the stream that grew past the reader's parked `after`, with its head when the wake was taken.
 *
 * @category models
 */
export const Wake = Schema.Struct({ reader: Schema.NonEmptyString, stream: Schema.NonEmptyString, revision: Revision });

export type Wake = typeof Wake.Type;

/**
 * What crosses to the reader's object: the stream and the head when the wake was taken. A hint only: the reader never answers this revision.
 *
 * @category models
 */
export const WakeCall = Schema.Struct({ stream: Schema.String, revision: Schema.Int });

/**
 * The app's way to reach a reader's object. Any failure, defect or hang is the Ledger object's to drop.
 *
 * @category services
 */
export class Waker extends Context.Service<
  Waker,
  {
    readonly wake: (wake: Wake) => Effect.Effect<void, unknown>;
  }
>()("@kalfa/ledger/cloudflare/Waker") {}

/**
 * How long one wake may take before it is given up, when `layer` is told nothing. A hung reader holds the Ledger object awake this long, never an append.
 *
 * @category constants
 */
export const TIMEOUT: Duration.Input = "10 seconds";

/**
 * The usual Waker: `send` reaches the reader's object by its name with the wake's call, bounded by `timeout` (`TIMEOUT` when left out). A `send` that
 * throws before it gives an Effect dies, as the Ledger object reads a defect. The reader's class hands the call to `Reader`'s `woken`, which decodes it.
 *
 * @category layers
 */
export const layer = (
  send: (reader: string, call: typeof WakeCall.Encoded) => Effect.Effect<unknown, unknown>,
  options?: { readonly timeout?: Duration.Input },
): Layer.Layer<Waker> =>
  Layer.succeed(
    Waker,
    Waker.of({
      wake: (wake) =>
        Effect.suspend(() => send(wake.reader, { stream: wake.stream, revision: wake.revision })).pipe(
          Effect.timeout(options?.timeout ?? TIMEOUT),
          Effect.asVoid,
        ),
    }),
  );
