/**
 * Both ends of the two private sockets between the project and the agents process. All trouble is one word, "ask again": no
 * connection, an answer cut in half, a fault at the other end, another build. Only a saved answer is a "no". Nothing here sends a
 * call twice, but for `changed`, which only waits.
 */
import { NoSession } from "@kalfa/agents";
import { AgentsUnavailable } from "@kalfa/agents/ledger";
import { Unreachable } from "@kalfa/ledger";
import {
  Cause,
  Effect,
  Layer,
  Option,
  Queue,
  Redacted,
  Schedule,
  Schema,
  type Scope,
} from "effect";
import { type Rpc, RpcClient, type RpcGroup, RpcSerialization, RpcServer } from "effect/rpc";
import type { SocketServer } from "effect/socket";

import { AgentsCalls, ProjectCalls, version } from "./AgentsCalls.ts";

const header = "kalfa-build";
/** Prompts, people, rooms and jobs cross here, and none of them belongs in a trace. */
const hidden = Effect.withTracerEnabled(false);
const lines = RpcSerialization.layerNdJsonRpc();

type Named<R> = Exclude<R, { readonly _tag: "build" }>;
/**
 * One function for each call. What it fails with stays on this side: a `NoSession` is a "no" where the call has one, and
 * everything else is "ask again".
 */
type Handlers<R extends Rpc.Any> = {
  readonly [C in Named<R> as C["_tag"]]: (
    input: Rpc.Payload<C>,
  ) => Effect.Effect<Rpc.Success<C>, unknown>;
};
/** The same functions at the asking end. `AgentsUnavailable` is "ask again", also for a call that may have arrived. */
type Asks<R extends Rpc.Any> = {
  readonly [C in Named<R> as C["_tag"]]: (
    input: Rpc.Payload<C>,
  ) => Effect.Effect<
    Rpc.Success<C>,
    AgentsUnavailable | ("no" extends Rpc.Error<C> ? NoSession : never)
  >;
};
type Handler = (input: unknown) => Effect.Effect<unknown, unknown>;

/** `failure` hears privately why a call got "ask again". The cause may hold a prompt. */
const serve = <R extends Rpc.AnyWithProps>(
  group: RpcGroup.RpcGroup<R>,
  handlers: Handlers<R>,
  failure: (cause: Cause.Cause<unknown>) => Effect.Effect<void>,
) => {
  const answer = (handler: Handler, { errorSchema, successSchema }: Rpc.AnyWithProps) => {
    const mayRefuse = Schema.is(errorSchema)("no");
    return (input: unknown, { headers }: Parameters<Rpc.Handler<string>["handler"]>[1]) =>
      headers[header] === version
        ? Effect.suspend(() => handler(input)).pipe(
            // Effect would put the whole answer in its report of one that cannot be sent.
            Effect.filterOrFail(Schema.is(successSchema), () => "not an answer to this call"),
            Effect.catchCauseIf(
              (cause) => !Cause.hasInterruptsOnly(cause),
              (cause) =>
                mayRefuse && Option.exists(Cause.findErrorOption(cause), Schema.is(NoSession))
                  ? Effect.fail("no")
                  : Effect.andThen(Effect.ignoreCause(failure(cause)), Effect.fail("again")),
            ),
            hidden,
          )
        : Effect.fail("again");
  };
  // Typed by `Handlers` for every caller. Effect has decoded an input by its call's schema before a handler gets it.
  const given = new Map<string, Handler>(Object.entries(handlers));
  const all = Object.fromEntries(
    [...group.requests].map(([name, rpc]) => {
      const handler = given.get(name);
      return [name, handler ? answer(handler, rpc) : () => Effect.succeed(version)];
    }),
  ) as Record<string, any> as RpcGroup.HandlersFrom<R>;
  const served = Layer.build(
    // One fault must not cut the other open calls.
    RpcServer.layer(group, { disableTracing: true, disableFatalDefects: true }).pipe(
      Layer.provide(group.toLayer(all)),
      // Made here, so that no two sockets share one server.
      Layer.provide(Layer.effect(RpcServer.Protocol, RpcServer.makeProtocolSocketServer)),
      Layer.provide(lines),
    ),
  ).pipe(Effect.asVoid);
  // No message here needs a service to be read or written, which the type of any one group cannot say.
  return served as Effect.Effect<void, never, Scope.Scope | SocketServer.SocketServer>;
};

/** `other` runs once when the other end turns out to be another build, and again only after it was this one in between. */
const connect = Effect.fnUntraced(function* <R extends Rpc.Any>(
  group: RpcGroup.RpcGroup<R>,
  other: Effect.Effect<void>,
) {
  const opened = yield* Queue.sliding<void>(1);
  // It is the same computer, so trying often costs little.
  const protocol = yield* RpcClient.makeProtocolSocket({
    retryPolicy: Schedule.spaced("250 millis"),
  }).pipe(
    Effect.provideService(RpcClient.ConnectionHooks, {
      onConnect: Effect.asVoid(Queue.offer(opened, undefined)),
      onDisconnect: Effect.void,
    }),
    Effect.provide(lines),
  );
  const client = yield* RpcClient.make(group, { disableTracing: true, flatten: true }).pipe(
    Effect.provideService(RpcClient.Protocol, protocol),
  );
  const send: (name: string, input?: unknown) => Effect.Effect<unknown, unknown> = client as any;
  let told = false;
  yield* Queue.take(opened).pipe(
    Effect.andThen(send("build")),
    Effect.flatMap((build) => {
      const tell = build !== version && !told;
      told = build !== version;
      return tell ? other : Effect.void;
    }),
    Effect.ignoreCause,
    Effect.forever,
    hidden,
    Effect.forkScoped,
  );
  const ask = (name: string) => (input: unknown) =>
    Effect.suspend(() => send(name, input)).pipe(
      RpcClient.withHeaders({ [header]: version }),
      Effect.catchCause((cause) =>
        Effect.fail(
          Option.contains(Cause.findErrorOption(cause), "no")
            ? new NoSession()
            : new AgentsUnavailable({
                reason: new Unreachable({ cause: Redacted.make(cause) }),
              }),
        ),
      ),
      hidden,
    );
  return Object.fromEntries([...group.requests.keys()].map((name) => [name, ask(name)])) as Asks<R>;
});

type Failure = Parameters<typeof serve>[2];
/** The project's answers. Serve them only once the project is fully open: before that a good prompt looks unknown. */
export const serveProject = (
  handlers: Handlers<RpcGroup.Rpcs<typeof ProjectCalls>>,
  failure: Failure,
) => serve(ProjectCalls, handlers, failure);
export const serveAgents = (
  handlers: Handlers<RpcGroup.Rpcs<typeof AgentsCalls>>,
  failure: Failure,
) => serve(AgentsCalls, handlers, failure);

export const askAgents = (other: Effect.Effect<void>) => connect(AgentsCalls, other);
/** `changed` answers once something changed, however long the project is away. */
export const askProject = (other: Effect.Effect<void>) =>
  Effect.map(connect(ProjectCalls, other), ({ changed, ...asks }) => ({
    ...asks,
    changed: (after: Parameters<typeof changed>[0]) =>
      changed(after).pipe(Effect.retry(Schedule.spaced("1 second")), Effect.orDie),
  }));
