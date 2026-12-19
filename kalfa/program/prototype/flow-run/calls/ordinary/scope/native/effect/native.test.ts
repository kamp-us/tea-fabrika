import { expect, expectTypeOf, it } from "@effect/vitest";
import { Journal, Process, Program } from "@kalfa/program";
import { Effect, Layer, Option, Ref, Schema } from "effect";

import { check, connect, message, type Offer } from "./connect.ts";
import { Ready, ReviewUpdates, watchRequest, watchReviews } from "./declaration.ts";
import { onReady, watcher } from "./handlers.ts";
import type { handlers, Needs } from "./infer/handlers.ts";
import { type Actor, type Outbox, actor, needs } from "./native.ts";

const audit = actor("audit", ReviewUpdates);
const pushes = actor("changes", { ...ReviewUpdates, operation: "watch", id: "pushes.v1" });
const previous = actor("changes", { ...ReviewUpdates, id: "review-updates.v0" });
const input = { request: 41 };
const github = Process.Name.make("github");
const sandbox = Process.Name.make("sandbox");

const review = onReady(input);
const direct = Effect.andThen(Process.send(github, input), review);
const both = Effect.gen(function* () {
  yield* audit(input);
  return yield* review;
});

it("the compiler example reads the handler before the host provides its services", () => {
  expectTypeOf<Needs["onReady"]>().toEqualTypeOf<Effect.Services<typeof review>>();
  type Branches = Effect.Services<ReturnType<typeof handlers.program>>;
  expectTypeOf<Branches>().toEqualTypeOf<
    Actor<"changes", "watch", "commits"> | Actor<"changes", "watch_reviews", "reviews">
  >();
  expectTypeOf<Needs["program"]>().toEqualTypeOf<Branches>();
  expectTypeOf<Needs["optional"]>().toEqualTypeOf<never>();
});

it("the collector accepts a subset of the declared operations, not an arbitrary service", () => {
  expectTypeOf<Effect.Services<typeof review>>().toEqualTypeOf<
    Actor<"changes", "watch_reviews", "review-updates.v1">
  >();
  const start = Process.startChild({ name: Process.Name.make("watch"), program: watcher });
  expectTypeOf<Effect.Services<typeof start>>().toEqualTypeOf<
    | Process
    | Journal
    | Outbox<"watch_request", Actor<"changes", "watch_reviews", "review-updates.v1">>
  >();
  const checked = watchRequest.collect(review);
  expectTypeOf<Effect.Services<typeof checked>>().toEqualTypeOf<never>();
  const two = needs(watchReviews, audit);
  type Accepted = Parameters<typeof watchRequest.collect>[0];
  const none = needs();
  const wrongOperation = pushes(input);
  const wrongProtocol = previous(input);
  expectTypeOf(review).toMatchTypeOf<Accepted>();
  expectTypeOf(review).toMatchTypeOf<Parameters<typeof two.collect>[0]>();
  expectTypeOf(both).toMatchTypeOf<Parameters<typeof two.collect>[0]>();
  expectTypeOf(review).not.toMatchTypeOf<Parameters<typeof none.collect>[0]>();
  expectTypeOf(both).not.toMatchTypeOf<Accepted>();
  expectTypeOf(wrongOperation).not.toMatchTypeOf<Accepted>();
  expectTypeOf(wrongProtocol).not.toMatchTypeOf<Accepted>();
  expectTypeOf(direct).not.toMatchTypeOf<Accepted>();
  type Handler = Parameters<typeof watchRequest.handle>[0];
  const helper = () => both;
  const hidden = () => direct;
  expectTypeOf(onReady).toMatchTypeOf<Handler>();
  expectTypeOf(helper).not.toMatchTypeOf<Handler>();
  expectTypeOf(hidden).not.toMatchTypeOf<Handler>();
  // @ts-expect-error wrong field type
  const badField = () => watchReviews({ request: "41" });
  // @ts-expect-error no destination argument
  const badTarget = () => watchReviews({ request: 41, to: "github" });
  expect([badField, badTarget]).toHaveLength(2);
});

it("supplying one child discharges only that child's requirement", () => {
  const start = (name: string) =>
    Process.startChild({ name: Process.Name.make(name), program: watcher });
  const trial = start("trial");
  const normal = start("normal");
  const tied = trial.pipe(
    Effect.provide(connect(new Map([["changes", { name: sandbox, offers: [offered] }]]))),
  );
  const siblings = Effect.all([tied, normal]);
  const bothOpen = Effect.all([trial, normal]);
  // One copy and two copies have the same union. Keep the individual
  // obligations until each child's binding has been checked.
  expectTypeOf<Effect.Services<typeof tied>>().toEqualTypeOf<Process | Journal>();
  expectTypeOf<Effect.Services<typeof siblings>>().toEqualTypeOf<Effect.Services<typeof normal>>();
  expectTypeOf<Effect.Services<typeof bothOpen>>().toEqualTypeOf<Effect.Services<typeof normal>>();
});

it("a program publishes its request and continuing event without loading the handler", () => {
  const [use] = JSON.parse(JSON.stringify(watchRequest.manifest));
  expect(use).toMatchObject({
    role: "changes",
    operation: "watch_reviews",
    protocol: "review-updates.v1",
    input: {
      schema: { additionalProperties: false, properties: { request: { type: "integer" } } },
    },
    continuing: true,
    event: "reviewed",
    result: { schema: { properties: { approved: { type: "boolean" } } } },
  });
  expect(needs().manifest).toEqual([]);
  expect(() => needs(watchReviews, watchReviews)).toThrow("duplicate actor requirement");
});

it.effect(
  "a wider variable can hide extra fields from TS, so the boundary decodes the request",
  () =>
    Effect.gen(function* () {
      const extra = { ...input, to: "github" };
      const rejected = yield* Effect.flip(watchRequest.collect(watchReviews(extra)));
      expect(rejected.reason).toBe("invalid fields");
    }),
);

it.effect(
  "an old letter, a captured service or its saved effect cannot send from the next call",
  () =>
    Effect.gen(function* () {
      const saved = yield* Ref.make<Option.Option<typeof watchReviews.service.Service>>(
        Option.none(),
      );
      const old = yield* Ref.make<Option.Option<Effect.Success<typeof review>>>(Option.none());
      const first = yield* watchRequest.collect(
        Effect.gen(function* () {
          const issue = yield* watchReviews.service;
          yield* Ref.set(saved, Option.some(issue));
          const letter = issue({ request: 42 });
          yield* Ref.set(old, Option.some(letter));
          return letter;
        }),
      );
      expect(first.body).toEqual({ request: 42 });
      const copy = Option.getOrThrow(yield* Ref.get(saved));
      const cached = Option.getOrThrow(yield* Ref.get(old));
      const replay = Effect.succeed(cached);
      const replaced = Effect.provideService(review, watchReviews.service, copy);
      const captured = Effect.sync(() => copy(input));
      for (const action of [replay, replaced, captured]) {
        const failure = yield* Effect.flip(watchRequest.collect(action));
        expect(failure.reason).toBe("another invocation");
      }
      // Reusing the Effect that *looks up* the service is safe.
      expect((yield* watchRequest.collect(review)).body).toEqual(input);
    }),
);

// A simulated provider declaration, constructed independently of the consumer.
const offered: Offer = {
  operation: "watch_reviews",
  protocol: "review-updates.v1",
  input: Schema.toJsonSchemaDocument(Schema.Struct({ request: Schema.Int }), {
    onExcessProperty: "error",
  }),
  event: "reviewed",
  result: Schema.toJsonSchemaDocument(
    Schema.Struct({ request: Schema.Int, approved: Schema.Boolean }),
  ),
  continuing: true,
};

it.effect("the host checks all uses before entering the work, even with the right name", () =>
  Effect.gen(function* () {
    const wrong: Offer[] = [
      { ...offered, operation: "watch" },
      { ...offered, protocol: "review-updates.v0" },
      {
        ...offered,
        input: Schema.toJsonSchemaDocument(Schema.Struct({ request: Schema.String }), {
          onExcessProperty: "error",
        }),
      },
      { ...offered, event: "pushed" },
      { ...offered, result: Schema.toJsonSchemaDocument(Schema.Struct({ request: Schema.Int })) },
      { ...offered, continuing: false },
    ];
    const bindings = (offers: Offer[]) => new Map([["changes", { name: github, offers }]]);
    const began = yield* Ref.make(0);
    const work = Ref.update(began, (n) => n + 1);
    for (const offers of [[], ...wrong.map((o) => [o])]) {
      const failure = yield* Effect.flip(work.pipe(Effect.provide(connect(bindings(offers)))));
      expect(failure.reason).toBe("incompatible listener");
    }
    const missing = yield* Effect.flip(work.pipe(Effect.provide(connect(new Map()))));
    expect(missing.reason).toBe("missing listener");
    expect(yield* Ref.get(began)).toBe(0);
    const listener = bindings([...wrong, offered]);
    yield* work.pipe(Effect.provide(connect(listener)));
    expect(yield* Ref.get(began)).toBe(1);
    const required = needs(watchReviews, pushes).manifest;
    expect((yield* Effect.flip(check(required, listener))).reason).toBe("incompatible listener");
    expect((yield* check([], new Map())).size).toBe(0);
    expect((yield* Effect.flip(check(undefined, listener))).reason).toBe("unknown requirements");
  }),
);

it.effect("an optional lookup sees no host Process. Only the host chooses the recipient", () =>
  Effect.gen(function* () {
    const host = yield* Process;
    const calls = yield* Ref.make<Array<string>>([]);
    const trial = Process.Name.make("trial");
    const normal = Process.Name.make("normal");
    for (const name of [sandbox, github]) {
      const sink = Program.make("listener").pipe(
        Program.inputs(message, ({ request }) =>
          Ref.update(calls, (log) => [...log, name + "-" + request]),
        ),
      );
      const started = yield* host.startChild({ name, program: sink }, { id: "start-" + name });
      expect(started._tag).toBe("started");
    }
    const found = yield* Ref.make<ReadonlyArray<boolean>>([]);
    const authored = Effect.fnUntraced(function* (body: typeof Ready.Type) {
      const extra = yield* Effect.serviceOption(Process);
      yield* Ref.update(found, (log) => [...log, Option.isSome(extra)]);
      if (Option.isSome(extra))
        yield* extra.value.send(github, message.make(body), { id: "extra" });
      return yield* onReady(body);
    });
    const program = watchRequest.handle(authored);
    for (const [name, changes] of [
      [trial, sandbox],
      [normal, github],
    ] as const) {
      const outgoing = connect(new Map([["changes", { name: changes, offers: [offered] }]]));
      const result = yield* host
        .startChild({ name, program }, { id: "open-" + name })
        .pipe(Effect.provide(outgoing));
      expect(result._tag).toBe("started");
    }
    yield* host.send(trial, input, { id: "a" });
    yield* host.send(normal, { request: 42 }, { id: "b" });
    for (const name of [trial, normal, sandbox, github]) {
      yield* host.terminateChild(name, { id: "end-" + name });
    }
    expect(yield* Ref.get(found)).toEqual([false, false]);
    expect([...(yield* Ref.get(calls))].sort()).toEqual(["github-42", "sandbox-41"]);
  }).pipe(Effect.provide(Layer.merge(Process.layerMemory(), Journal.layerMemory))),
);
