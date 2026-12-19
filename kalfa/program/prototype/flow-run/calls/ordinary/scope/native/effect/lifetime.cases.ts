import { strict as assert } from "node:assert";
import { test } from "node:test";

import { Journal, Process, Program } from "@kalfa/program";
import { Context, Effect, Layer, Option, Queue, Schema } from "effect";

const memory = Layer.merge(Process.layerMemory(), Journal.layerMemory);
const sandbox = Process.Name.make("sandbox");
const github = Process.Name.make("github");
const trial = Process.Name.make("trial");
const normal = Process.Name.make("normal");
const Watch = Schema.TaggedStruct("watch", { request: Schema.Int });
type Name = typeof Process.Name.Type;
type Port = { readonly watch: (n: number) => Effect.Effect<void, typeof Process.NoProcess.Type> };
class Changes extends Context.Service<Changes, Port>()("@example/watch.Changes") {}

const exercise = (kind: "provided" | "isolated" | "cached") =>
  Effect.gen(function* () {
    const real = yield* Process;
    const journal = yield* Journal;
    const seen: Array<[Name, number]> = [];
    const calls: Array<[string | undefined, Name]> = [];
    const service = Process.of({
      ...real,
      send: (to, message, call) =>
        Effect.suspend(() => {
          calls.push([call.caller?.name, to]);
          return real.send(to, message, call);
        }),
    });
    const bind = (to: Name): Port => ({
      watch: (n) =>
        Process.send(to, Watch.make({ request: n })).pipe(Effect.provideService(Process, service)),
    });
    for (const name of [sandbox, github]) {
      const program = Program.make("listener").pipe(
        Program.inputs(Watch, ({ request }) =>
          Effect.sync(() => {
            seen.push([name, request]);
          }),
        ),
      );
      const started = yield* real.startChild({ name, program }, { id: name });
      assert.equal(started._tag, "started");
    }
    const done = yield* Queue.unbounded<number>();
    let saved: Port | undefined;
    const handler = (
      request: number,
    ): Effect.Effect<void, typeof Process.NoProcess.Type, Changes> =>
      Effect.gen(function* () {
        const changes = yield* Changes;
        const fallback = yield* Effect.serviceOption(Process);
        if (kind === "cached") {
          saved ??= changes;
          yield* saved.watch(request);
        } else if (Option.isSome(fallback)) {
          yield* fallback.value.send(github, Watch.make({ request }), { id: "legacy-" + request });
        } else {
          yield* changes.watch(request);
        }
      });
    const program = Program.make("watch_request").pipe(
      Program.inputs(Watch, function* ({ request }) {
        yield* handler(request);
        yield* Queue.offer(done, request);
      }),
    );
    for (const [name, to, request] of [
      [normal, github, 42],
      [trial, sandbox, 41],
    ] as const) {
      const call = real
        .startChild({ name, program }, { id: name })
        .pipe(Effect.provide(Layer.succeed(Changes, bind(to))));
      const started = yield* kind === "provided"
        ? Effect.provideService(call, Process, service)
        : Effect.setContext(call, Context.make(Journal, journal));
      assert.equal(started._tag, "started");
      yield* real.send(name, Watch.make({ request }), { id: "ask-" + request });
      assert.equal(yield* Queue.take(done), request);
    }
    for (const name of [normal, trial, sandbox, github])
      yield* real.terminateChild(name, { id: "end-" + name });
    return { seen: seen.sort((a, b) => b[1] - a[1]), calls };
  }).pipe(Effect.provide(memory));

test("provided actor still sees ambient Process without declaring it", async () => {
  const result = await Effect.runPromise(exercise("provided"));
  assert.deepEqual(result, {
    seen: [
      [github, 42],
      [github, 41],
    ],
    calls: [
      [undefined, github],
      [undefined, github],
    ],
  });
});
test("setContext at startChild keeps Process out while retaining step tools", async () => {
  const result = await Effect.runPromise(exercise("isolated"));
  assert.deepEqual(result, {
    seen: [
      [github, 42],
      [sandbox, 41],
    ],
    calls: [
      [normal, github],
      [trial, sandbox],
    ],
  });
});
test("setContext alone permits a cached port to send from trial to github", async () => {
  const result = await Effect.runPromise(exercise("cached"));
  assert.deepEqual(result, {
    seen: [
      [github, 42],
      [github, 41],
    ],
    calls: [
      [normal, github],
      [trial, github],
    ],
  });
});

test("a scoped service provided to startChild is already released before message one", async () => {
  const events: string[] = [];
  const run = Effect.gen(function* () {
    const real = yield* Process;
    const journal = yield* Journal;
    const done = yield* Queue.unbounded<void>();
    const program = Program.make("worker").pipe(
      Program.inputs(Watch, function* ({ request }) {
        const port = yield* Changes;
        yield* port.watch(request);
        yield* Queue.offer(done, undefined);
      }),
    );
    const changes = Layer.effect(
      Changes,
      Effect.acquireRelease(
        Effect.sync(() => {
          events.push("acquired");
          return Changes.of({
            watch: (n) =>
              Effect.sync(() => {
                events.push(`watch ${n}`);
              }),
          });
        }),
        () =>
          Effect.sync(() => {
            events.push("released");
          }),
      ),
    );
    const call = real
      .startChild({ name: trial, program }, { id: trial })
      .pipe(Effect.provide(changes));
    const started = yield* Effect.setContext(call, Context.make(Journal, journal));
    assert.equal(started._tag, "started");
    events.push("started");
    yield* real.send(trial, Watch.make({ request: 41 }), { id: "ask" });
    yield* Queue.take(done);
    yield* real.terminateChild(trial, { id: "end" });
    events.push("stopped");
  });
  await Effect.runPromise(Effect.provide(run, memory));
  assert.deepEqual(events, ["acquired", "released", "started", "watch 41", "stopped"]);
});

// When the two branches share a layer that captures a listener, Effect can
// reuse its first result. This small counterexample only needs service values.
test("a shared layer can capture the first listener for both starts", () => {
  const Changes = Context.Service<"Changes", string>("changes");
  const trial = Layer.succeed(Changes)("sandbox");
  const normal = Layer.succeed(Changes)("github");
  const Captured = Context.Service<"Captured", string>("captured");
  const A = Context.Service<"A", string>("A");
  const B = Context.Service<"B", string>("B");
  const shared = Layer.effect(Captured, Changes);
  const run = (layer: typeof shared) => {
    const a = Layer.effect(A, Captured).pipe(Layer.provide(layer), Layer.provide(trial));
    const b = Layer.effect(B, Captured).pipe(Layer.provide(layer), Layer.provide(normal));
    return Effect.runSync(Effect.provide(Effect.all([A, B]), Layer.merge(a, b)));
  };
  assert.deepEqual(run(shared), ["sandbox", "sandbox"]);
  assert.deepEqual(run(Layer.fresh(shared)), ["sandbox", "github"]);
});
