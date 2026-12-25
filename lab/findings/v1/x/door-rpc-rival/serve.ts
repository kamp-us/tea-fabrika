/**
 * A program of the rival served by upstream's `RpcServer` over upstream's JSON. It starts as a copy of
 * `../door-rpc/serve.ts`. What differs: the group is made here from the machine's declaration and the arguments of its
 * questions, and a question reads the model and calls the machine's own `read`.
 */
import { Context, Deferred, Effect, Schema, type Scope } from "effect";
import * as HttpEffect from "effect/http/HttpEffect";
import type * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import { Rpc, RpcGroup, RpcMiddleware, RpcSerialization, RpcServer } from "effect/rpc";

import { Process } from "../../../../candidates/joined/kalfa/index.ts";
import { type Machine, Unanswerable } from "../../rival/Machine.ts";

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

/** The argument of every question, which the rival does not declare. `Schema.Void` is for a question without one. */
export type Questions = Readonly<Record<string, Schema.Top>>;

/** The machine's contract as one group. A question is served as `read:<name>`. */
export const contract = (machine: Machine, questions: Questions) => {
  const { inputs, outputs } = machine.declaration;
  const names = (of: object) => Object.keys(of).toSorted().join(", ");
  // A question left out would be asked with no argument and die in its own code, so it is found at the start.
  if (names(outputs) !== names(questions))
    throw new Error(
      `"${machine.name}" answers ${names(outputs)}. Arguments are given for ${names(questions)}`,
    );
  return RpcGroup.make(
    ...Object.entries(inputs).map(([tag, input]) => Rpc.make(tag, input)),
    ...Object.entries(outputs).map(([name, success]) =>
      Rpc.make(`read:${name}`, { payload: questions[name]!, success }),
    ),
  ).middleware(FromProcess);
};

export const serve = Effect.fnUntraced(function* (
  machine: Machine,
  group: ReturnType<typeof contract>,
  process: Pick<Process.Process<any>, "send" | "view">,
) {
  const handler = (tag: string): Rpc.ToHandlerFn<any, never> =>
    tag.startsWith("read:")
      ? (argument) =>
          Effect.map(process.view("model"), (model) =>
            machine.read(model, tag.slice("read:".length), argument),
          )
      : (payload, { headers }) => process.send(tag, payload, { id: headers[MessageId] });
  const context = Context.add(
    yield* group.toHandlers(
      Object.fromEntries([...group.requests.keys()].map((tag) => [tag, handler(tag)])),
    ),
    FromProcess,
    (call) => call,
  );
  const http = yield* RpcServer.toHttpEffect(group, { disableFatalDefects: true }).pipe(
    // The schemas of a machine have lost their types, so what they need cannot be read off them. It is nothing.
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
