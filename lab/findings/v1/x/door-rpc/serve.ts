/**
 * A candidate 2 program served by upstream's `RpcServer` over upstream's JSON. What is ours: one handler for every
 * declared `Rpc`, which passes the call to the process, and the names a caller sees when the process itself says no.
 */
import { Context, Deferred, Effect, Schema, type Scope } from "effect";
import * as HttpEffect from "effect/http/HttpEffect";
import type * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import { type Rpc, RpcGroup, RpcMiddleware, RpcSerialization, RpcServer } from "effect/rpc";

import { Process } from "../../../../candidates/joined/kalfa/index.ts";
import { Unanswerable } from "../../../author/kalfa.ts";

/** The header that names the message. The same name again gives the first answer. */
export const MessageId = "kalfa-message-id";

/** What any call can fail with besides its own failure. Upstream adds a middleware's error to every call's schema. */
export class FromProcess extends RpcMiddleware.Service<FromProcess>()("FromProcess", {
  error: Schema.Union([
    Process.StepRefused,
    Process.Stopped,
    Process.TakenOver,
    Process.Unavailable,
    Unanswerable,
  ]),
}) {}

/** The contract as one group. A question is served as `read:<name>`, which is also its name in the wiring. */
export const contract = <R extends Rpc.Any, Q extends Rpc.Any = never>(declaration: {
  readonly inputs: RpcGroup.RpcGroup<R>;
  readonly reads?: RpcGroup.RpcGroup<Q> | undefined;
}) =>
  declaration.inputs
    .merge((declaration.reads ?? RpcGroup.make()).prefix("read:"))
    .middleware(FromProcess);

/** An `Rpc` of any program. The claim is that its payload needs no services to be written. */
interface Declared extends Rpc.AnyWithProps {
  readonly payloadSchema: Schema.Codec<unknown, unknown>;
}
const asIs: RpcMiddleware.RpcMiddleware<any, any, any> = (call) => call;

export const serve = Effect.fnUntraced(function* (
  group: RpcGroup.RpcGroup<any>,
  process: Pick<Process.Process<any>, "send" | "view">,
) {
  const rpcs: ReadonlyArray<Declared> = [...group.requests.values()];
  const handler = (rpc: Declared): Rpc.ToHandlerFn<any, never> =>
    rpc._tag.startsWith("read:")
      ? // The wiring reads a question's argument in saved form, so what upstream decoded is encoded again.
        (payload) =>
          Effect.flatMap(
            Effect.orDie(Schema.encodeUnknownEffect(rpc.payloadSchema)(payload)),
            (argument) => process.view(rpc._tag, argument),
          )
      : (payload, { headers }) => process.send(rpc._tag, payload, { id: headers[MessageId] });
  let context: Context.Context<any> = yield* group.toHandlers(
    Object.fromEntries(rpcs.map((rpc) => [rpc._tag, handler(rpc)])),
  );
  // An author's middleware runs inside the step. Out here its error is declared and its code is a pass-through.
  for (const middleware of new Set(rpcs.flatMap((rpc) => [...rpc.middlewares])))
    context = Context.add(context, middleware, asIs);
  const http = yield* RpcServer.toHttpEffect(group, { disableFatalDefects: true }).pipe(
    // `group` is of any program, so what it still needs cannot be read off its type. All of it is in `context`.
    (server) =>
      Effect.provideContext(server, context) as ReturnType<typeof RpcServer.toHttpEffect<never>>,
    Effect.provideService(RpcSerialization.RpcSerialization, RpcSerialization.json),
  );
  // Upstream's loop is only forked by now. A call that comes before it runs is run by the loop's own fiber, and one that
  // is interrupted there ends the loop for every later caller. So the loop gets its turn first.
  yield* Effect.yieldNow;
  // A closed upstream server leaves a call with no answer for good. This answers it, and a call that comes later too.
  const closed = yield* Deferred.make<HttpServerResponse.HttpServerResponse>();
  yield* Effect.addFinalizer(() =>
    Deferred.succeed(closed, HttpServerResponse.empty({ status: 503 })),
  );
  // Upstream runs each call with this context, so a tracer of the host sees its spans.
  return HttpEffect.toWebHandlerWith<never, HttpServerRequest.HttpServerRequest | Scope.Scope>(
    yield* Effect.context<never>(),
  )(Effect.raceFirst(Deferred.await(closed), http));
});
