/**
 * A candidate 2 program served by upstream's `RpcServer` over upstream's JSON. What is ours: one handler for every
 * declared `Rpc`, which passes the call to the process, and the names a caller sees when the process itself says no.
 */
import { Context, Effect, Schema } from "effect";
import type * as Headers from "effect/http/Headers";
import * as HttpEffect from "effect/http/HttpEffect";
import { type Rpc, type RpcGroup, RpcMiddleware, RpcSerialization, RpcServer } from "effect/rpc";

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
export const contract = (declaration: {
  readonly inputs: RpcGroup.RpcGroup<any>;
  readonly reads?: RpcGroup.RpcGroup<any> | undefined;
}): RpcGroup.RpcGroup<any> => {
  const { inputs, reads } = declaration;
  return (reads === undefined ? inputs : inputs.merge(reads.prefix("read:"))).middleware(
    FromProcess,
  );
};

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
  let context: Context.Context<any> = yield* group.toHandlers(
    Object.fromEntries(
      rpcs.map((rpc) => [
        rpc._tag,
        rpc._tag.startsWith("read:")
          ? // The wiring reads a question's argument in saved form, so what upstream decoded is encoded again.
            (payload: unknown) =>
              Effect.flatMap(
                Effect.orDie(Schema.encodeUnknownEffect(rpc.payloadSchema)(payload)),
                (argument) => process.view(rpc._tag, argument),
              )
          : (payload: unknown, { headers }: { readonly headers: Headers.Headers }) =>
              process.send(rpc._tag, payload, { id: headers[MessageId] }),
      ]),
    ),
  );
  // An author's middleware runs inside the step. Out here its error is declared and its code is a pass-through.
  for (const middleware of new Set(rpcs.flatMap((rpc) => [...rpc.middlewares])))
    context = Context.add(context, middleware, asIs);
  const http = yield* RpcServer.toHttpEffect(group, { disableFatalDefects: true }).pipe(
    Effect.provideContext(context),
    Effect.provideService(RpcSerialization.RpcSerialization, RpcSerialization.json),
  );
  return HttpEffect.toWebHandler(http);
});
