/**
 * The ping: a client checks that its gateway is still there, and fails as `Stalled` when it is not.
 *
 * **Details**
 *
 * A client that `connect` made pings at the interval the gateway named in its answer, while a chain reads its socket. The ping and the pong are two fixed frames of the format, so a platform can answer the ping by plain comparison, with no handler. A ping whose pong has not come by the next ping fails the connection, and Transport never connects again by itself.
 */
import { Effect, Option, Schema } from "effect";
import type { Format } from "./Format.ts";
import type { Frame } from "./Frame.ts";
import { send } from "./internal/message.ts";

/**
 * The gateway sent no pong by the next ping, or no challenge or answer within `ConnectWait`.
 *
 * **Details**
 *
 * It says what never came, and nothing else.
 *
 * @category errors
 */
export class Stalled extends Schema.TaggedError<Stalled, { readonly brand: unique symbol }>()("Stalled", {
  waiting: Schema.Literals(["challenge", "answer", "pong"]),
}) {}

// Writing `null` with no trace never fails, whatever the format: a failure here is a broken format, a defect.
const fixed = (method: "ping" | "pong") =>
  Effect.orDie(send(method)(Schema.Null)({ value: null, trace: Option.none() }));

/**
 * The ping and the pong, as the format writes them: method `ping` and `pong`, value `null`, and never a trace.
 *
 * **Details**
 *
 * The text is fixed, so a platform can answer the ping by comparing text. In JSON-RPC the ping is `{"jsonrpc":"2.0","method":"ping","params":{"value":null}}`.
 *
 * @category gateway
 */
export const pingFrames: Effect.Effect<{ readonly ping: Frame; readonly pong: Frame }, never, Format> = Effect.all({
  ping: fixed("ping"),
  pong: fixed("pong"),
});
