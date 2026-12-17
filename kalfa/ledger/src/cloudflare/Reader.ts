/**
 * This object as a reader of the Ledger: its name, which a parked wait's wake goes to, and the wakes its class hands on. It lives in memory, built once per
 * object: a wake that comes while nothing waits is gone, and a wait that misses one is caught by its recheck.
 */
import { Context, Effect, Layer, PubSub, Schema, type Scope } from "effect";

import * as Checks from "../internal/checks.ts";
import { isConnectionReader, reserved } from "./internal/readers.ts";
import { WakeCall } from "./Waker.ts";

/**
 * The reader of this object. Its class calls `woken` with what crossed from the Ledger object; the stub waits on `next`.
 *
 * @category services
 */
export class Reader extends Context.Service<
  Reader,
  {
    readonly name: string;
    /** The reader class's `woken` method calls this with what crossed. A call that is no `WakeCall` is dropped. It never fails and never dies. */
    readonly woken: (call: unknown) => Effect.Effect<void>;
    /** For the stub: subscribes now, and the Effect it gives ends at the next wake of `stream` after the subscription. */
    readonly next: (stream: string) => Effect.Effect<Effect.Effect<void>, never, Scope.Scope>;
  }
>()("@kalfa/ledger/cloudflare/Reader") {}

/** What a reader's name must be: what a stream's name may be. */
const NO_NAME = "reader must be a name, as a stream's is: text with no lone surrogate, never empty";

const decodeCall = Schema.decodeUnknownEffect(WakeCall);

/**
 * The reader named `name`, usually the object's own name (`ctx.id.name`), which the app's Waker reaches. A name an append would refuse as a stream's name
 * (empty, a lone surrogate, no text) dies naming `reader` when the layer is built, and so does a name under the prefix only the Ledger object's connections
 * take, naming the name.
 *
 * @category layers
 */
export const layer = (name: string): Layer.Layer<Reader> =>
  Layer.effect(
    Reader,
    Effect.gen(function* () {
      if (!Checks.isName(name)) {
        return yield* Effect.die(new Error(NO_NAME));
      }

      if (isConnectionReader(name)) {
        return yield* Effect.die(reserved(name));
      }

      const wakes = yield* PubSub.unbounded<string>();

      return Reader.of({
        name,
        woken: (call) =>
          Effect.suspend(() => decodeCall(call)).pipe(
            Effect.flatMap((read) => PubSub.publish(wakes, read.stream)),
            Effect.asVoid,
            // A wake is a hint: one that is no call, or that cannot be read, wakes nobody, and the recheck catches any wait it was for.
            Effect.catchCause(() => Effect.void),
          ),
        next: (stream) =>
          Effect.map(PubSub.subscribe(wakes), (subscription) =>
            Effect.gen(function* () {
              for (;;) {
                if ((yield* PubSub.take(subscription)) === stream) {
                  return;
                }
              }
            }),
          ),
      });
    }),
  );
