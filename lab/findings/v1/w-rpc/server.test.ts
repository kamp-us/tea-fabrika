/**
 * Experiment 3. Middleware by upstream. Upstream has no exported function that applies a group's middleware to a
 * handler (`applyMiddleware` is private, `RpcServer.ts:611`). The two ways left: our own loop over `rpc.middlewares`,
 * or `RpcServer` itself inside a step.
 */
import {
  Context,
  Deferred,
  Effect,
  Exit,
  type Fiber,
  Layer,
  Schema,
  Scope,
  Supervisor,
} from "effect";
import { Rpc, RpcGroup, RpcMiddleware, RpcServer } from "effect/rpc";
import { describe, expect, it } from "vitest";

import { flat } from "../test/kit.ts";

class Denied extends Schema.TaggedError<Denied>()("Denied", {}) {}
class Gate extends RpcMiddleware.Service<Gate>()("Gate", { error: Denied }) {}
const group = RpcGroup.make(
  Rpc.make("save", { payload: { text: Schema.String }, success: Schema.Int }),
).middleware(Gate);
/** What a step gives to its handler, and to nobody else. */
const Fake = Context.Service<{ readonly n: number }>("fake-step");
const handlers = group.toLayer({
  save: ({ text }) =>
    text === "die"
      ? Effect.die(new Error("a bug"))
      : Effect.map(Effect.service(Fake), ({ n }) => n + text.length),
}) as Layer.Layer<any>;
const gate = Layer.succeed(
  Gate,
  Gate.of(((effect: Effect.Effect<unknown, unknown>, { payload }: { payload: any }) =>
    payload.text === "no" ? Effect.fail(new Denied()) : effect) as never),
);
const options = { client: undefined, requestId: 0, remoteParentSpan: undefined, headers: {} };

/** The kernel's way to run a step, copied from `candidates/joined/kalfa/Process.ts:118`. */
const atOnce = <A, E>(
  context: Context.Context<any>,
  effect: Effect.Effect<A, E, any>,
): Exit.Exit<A, E> => {
  const alive = new Set<Fiber.Fiber<unknown, unknown>>();
  const watch: Supervisor.Supervisor = {
    onStart: (fiber) => void alive.add(fiber),
    onEnd: (fiber) => void alive.delete(fiber),
    onBlock: () => {},
    onUnblock: () => {},
  };
  const exit = Effect.runSyncExitWith(Context.add(context, Supervisor.Supervisor, watch))(effect);
  if (alive.size === 0) return exit;
  for (const fiber of alive) fiber.interruptUnsafe();
  return Exit.die(new Error("waits, or leaves work running"));
};
const step = (n: number) => Context.make(Fake as never, { n } as never);

describe("middleware by upstream", () => {
  it("control: our loop over `rpc.middlewares` around `accessHandler` runs at once, inside a step. 6 lines", async () => {
    const context = await Effect.runPromise(
      Effect.scoped(Layer.build(Layer.merge(handlers, gate))) as Effect.Effect<
        Context.Context<any>
      >,
    );
    const rpc = group.requests.get("save")! as unknown as Rpc.AnyWithProps;
    const call = (payload: { text: string }) =>
      Effect.flatMap(group.accessHandler("save"), (handler) =>
        [...rpc.middlewares].reduce(
          (inner, middleware) =>
            (Context.getUnsafe(context, middleware as never) as any)(inner, {
              ...options,
              rpc,
              payload,
            }),
          handler(payload, options as never) as Effect.Effect<unknown, unknown, any>,
        ),
      );
    const run = (n: number, text: string) =>
      flat(atOnce(Context.merge(context, step(n)), call({ text })));
    expect(run(1, "ab")).toContain(`"value":3`);
    expect(run(10, "ab")).toContain(`"value":12`);
    expect(run(1, "no")).toContain("Denied");
  });

  const server = (disableFatalDefects: boolean) =>
    Effect.gen(function* () {
      const waiting = new Map<unknown, Deferred.Deferred<unknown, unknown>>();
      const seen: Array<string> = [];
      const made = yield* RpcServer.makeNoSerialization(group, {
        disableFatalDefects,
        onFromServer: (response) => {
          seen.push(response._tag);
          if (response._tag !== "Exit") return Effect.void;
          return Deferred.done(waiting.get(response.requestId)!, response.exit as never);
        },
      });
      let ids = 0;
      const call = (text: string) =>
        Effect.gen(function* () {
          const id = ids++;
          const reply = yield* Deferred.make<unknown, unknown>();
          waiting.set(id, reply);
          yield* made.write(0, {
            _tag: "Request",
            id: id as never,
            tag: "save",
            payload: { text },
            headers: {} as never,
          });
          return yield* Deferred.await(reply);
        });
      return { call, seen };
    });
  /** The server lives in a scope that the test never closes: the test's process ends it. */
  const built = async (disableFatalDefects = false) => {
    const scope = Effect.runSync(Scope.make());
    const context = await Effect.runPromise(
      Layer.buildWithScope(Layer.merge(handlers, gate), scope) as Effect.Effect<
        Context.Context<any>
      >,
    );
    const made = await Effect.runPromise(
      Effect.provide(
        server(disableFatalDefects),
        Context.add(context, Scope.Scope, scope),
      ) as Effect.Effect<Effect.Success<ReturnType<typeof server>>>,
    );
    return { ...made, context };
  };

  it("`RpcServer` outside a step works: the middleware runs, and a service given at call time reaches the handler", async () => {
    const { call } = await built();
    const run = (n: number, text: string) =>
      Effect.runPromise(Effect.exit(Effect.provide(call(text), step(n)))).then(flat);
    expect(await run(1, "ab")).toContain(`"value":3`);
    expect(await run(10, "ab")).toContain(`"value":12`);
    expect(await run(1, "no")).toContain("Denied");
  });

  it("HYPOTHESIS REFUTED: `RpcServer` inside a step works. It forks a fiber for each request, but under the synchronous runner that fiber runs to its end before the step goes on, so the kernel's runner sees nothing left", async () => {
    const { call, context } = await built();
    const run = (n: number, text: string) =>
      flat(atOnce(Context.merge(context, step(n)), call(text)));
    // Repetition: each step gives its own service, and the middleware's refusal is the step's typed failure.
    expect(run(1, "ab")).toContain(`"value":3`);
    expect(run(10, "ab")).toContain(`"value":12`);
    expect(run(1, "no")).toContain("Denied");
  });

  it("COUNTEREXAMPLE: a handler that dies inside a step under `RpcServer` with its defaults. No `Exit` comes for the request, so the step waits for ever, which the kernel's runner turns into its own defect, and the cause is lost", async () => {
    const { call, context, seen } = await built();
    const exit = flat(atOnce(Context.merge(context, step(1)), call("die")));
    expect(seen).toEqual(["Defect"]);
    expect(exit).not.toContain("a bug");
  });

  it("a defect in one handler: `RpcServer` answers with a `Defect` message for the whole client, not an `Exit` for the request, unless `disableFatalDefects` is set", async () => {
    const fatal = await built();
    Effect.runFork(Effect.provide(fatal.call("die"), step(1)));
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(fatal.seen).toEqual(["Defect"]);
    const calm = await built(true);
    expect(
      flat(await Effect.runPromise(Effect.exit(Effect.provide(calm.call("die"), step(1))))),
    ).toContain("Die");
    expect(calm.seen).toEqual(["Exit"]);
  });
});
