/**
 * COPY of `../door-rpc/serve.ts`: the text of a bug stays with the host (`hide` below). Nothing else is changed.
 *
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

/** What a caller reads in place of a bug's own text. */
export const Hidden = "a bug, see the host's log";
/** The process's own failures that carry a bug's text, without the text. Any other failure is as it was. */
const bare = (error: unknown): unknown => {
  if (error instanceof Unanswerable)
    return new Unanswerable({ input: error.input, problem: Hidden, kept: error.kept });
  if (error instanceof Process.Stopped)
    return new Process.Stopped({ process: error.process, cause: Hidden });
  if (error instanceof Process.Unavailable) return new Process.Unavailable({ cause: Hidden });
  return error;
};
/** The host's log gets a bug whole. The caller gets `Hidden`, since a bug may say anything. */
const hide = <A>(tag: string, call: Effect.Effect<A, unknown>): Effect.Effect<A, unknown> => {
  const log = (bug: unknown) => Effect.logError(`a bug behind "${tag}"`, bug);
  const failures = Effect.catch(call, (error) => {
    const told = bare(error);
    return Effect.andThen(told === error ? Effect.void : log(error), Effect.fail(told));
  });
  // An input's bug is a failure by now. What still dies in an input is the kernel's own word on a message id.
  return tag.startsWith("read:")
    ? Effect.catchDefect(failures, (bug) => Effect.andThen(log(bug), Effect.die(Hidden)))
    : failures;
};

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
            (argument) => hide(rpc._tag, process.view(rpc._tag, argument)),
          )
      : (payload, { headers }) =>
          hide(rpc._tag, process.send(rpc._tag, payload, { id: headers[MessageId] }));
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
