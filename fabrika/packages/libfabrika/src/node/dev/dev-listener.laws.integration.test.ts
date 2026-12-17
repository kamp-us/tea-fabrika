// K1, fabrika/ (ticket 2866). A caller's RuntimeLifecycle listener hears every workerd event beside the
// driver's own, on a stand-in deploy. An integration file because the outbox writes real files under `home`.
import { RuntimeLifecycle, type RuntimeEvent } from "@alchemy.run/cloudflare-runtime/core/Runtime";
import { NodeServices } from "@effect/platform-node";
import { expect, it } from "@effect/vitest";
import { runsFor } from "@kampus/vitest";
import * as Arr from "effect/Array";
import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Tracer from "effect/Tracer";

import { ProcessIdGenerator } from "../../processes/ProcessIdGenerator.ts";
import { ControlPlugin } from "./ControlPlugin.ts";
import { bodyText } from "./dev-client.test-support.ts";
import { rssLayer } from "./dev.fixture.ts";
import { startDev } from "./dev.ts";

// The brain's two settings as these laws start it: 0292's 500 MB mark and OTP's 5 s grace.
const BRAIN = { memory: 500_000_000, grace: 5000 };

const between = (minimum: number, maximum: number) =>
  Schema.Int.check(Schema.isBetween({ minimum, maximum }));

const Exit = Schema.Struct({
  exitCode: Schema.NullOr(between(0, 255)),
  signal: Schema.NullOr(
    Schema.Union([Schema.Literals(["SIGTERM", "SIGKILL"]), Schema.Literal(15)]),
  ),
  stderr: Schema.Literal(""),
});

const worker = Schema.Literal("listener");

// (e) Each of Alchemy's four kinds. A start takes any integer pid, so also one libfabrika refuses.
const Event = Schema.Union([
  Schema.Struct({ worker, type: Schema.Literal("start"), pid: Schema.Int }),
  Schema.Struct({ worker, type: Schema.Literal("exit"), exit: Exit }),
  Schema.Struct({ worker, type: Schema.Literal("restart"), exit: Exit, delay: between(0, 10_000) }),
  Schema.Struct({
    worker,
    type: Schema.Literal("stop"),
    exit: Exit,
    reason: Schema.Literals(["intensity", "restart_failed"]),
  }),
]);

// (t) What a throwing listener throws: an Error, or a value no `instanceof Error` guard lets through.
const Thrown = Schema.Union([
  Schema.TaggedStruct("error", { message: Schema.String }),
  Schema.TaggedStruct("string", { value: Schema.String }),
  Schema.TaggedStruct("undefined", {}),
  Schema.TaggedStruct("null", {}),
  Schema.TaggedStruct("object", { value: Schema.Record(Schema.String, Schema.String) }),
]).pipe(Schema.toTaggedUnion("_tag"));

// A fresh value for each throw, so a warning's defect can be matched to the throw it records by identity.
const throwable = (thrown: typeof Thrown.Type): unknown =>
  Thrown.match(thrown, {
    error: ({ message }) => new Error(message),
    string: ({ value }) => value,
    undefined: () => undefined,
    null: () => null,
    object: ({ value }) => ({ ...value }),
  });

// (a) none provided, or a listener that records each event and then returns (q) or throws (t). One slot per
// event, the first start's included: the deploy's start plus at most four in the tail. `null` returns.
const Listener = Schema.Union([
  Schema.TaggedStruct("absent", {}),
  Schema.TaggedStruct("provided", {
    throws: Schema.Array(Schema.NullOr(Thrown)).check(Schema.isBetweenLength(5, 5)),
  }),
]).pipe(Schema.toTaggedUnion("_tag"));

type Run = {
  readonly first: number;
  readonly tail: ReadonlyArray<RuntimeEvent>;
  readonly listener: typeof Listener.Type;
};

const deploy =
  (first: number, keep: (hook: (event: RuntimeEvent) => void) => void) =>
  (local: Context.Context<never>) =>
    Effect.gen(function* () {
      const found = Context.getOption(local, ControlPlugin);
      const plugin =
        Option.isSome(found) && !Effect.isEffect(found.value) ? found.value : undefined;

      if (plugin?.start === undefined) {
        return yield* Effect.die(new Error("the driver's control plugin has no start"));
      }

      const hook = Context.get(local, RuntimeLifecycle);
      keep(hook);
      hook({ type: "start", worker: "listener", pid: first });
      yield* plugin.start({ "fabrika-control": 27002 });
    });

const listened = ({ first, tail, listener }: Run) =>
  Effect.gen(function* () {
    const home = yield* FileSystem.FileSystem.use((fs) =>
      fs.makeTempDirectoryScoped({ prefix: "k1-listener-" }),
    );
    const all: Array<RuntimeEvent> = [{ type: "start", worker: "listener", pid: first }, ...tail];
    const heard: Array<RuntimeEvent> = [];
    const brain: Array<string> = [];
    // Each value the listener threw, in order.
    const thrown: Array<unknown> = [];
    // Each warning's cause and the name of the span it was logged in.
    const warnings: Array<{ readonly cause: Cause.Cause<unknown>; readonly span: string | null }> =
      [];
    let hook: (event: RuntimeEvent) => void = () => {};

    const caller = (throws: ReadonlyArray<typeof Thrown.Type | null>) => (event: RuntimeEvent) => {
      const slot = throws[heard.length] ?? null;
      heard.push(event);

      if (slot !== null) {
        const value = throwable(slot);
        thrown.push(value);
        throw value;
      }
    };

    const provide = <A, E, R>(self: Effect.Effect<A, E, R>) =>
      Listener.match(listener, {
        absent: () => self,
        provided: ({ throws }) =>
          self.pipe(Effect.provideService(RuntimeLifecycle, caller(throws))),
      });

    const fetch = async (_url: RequestInfo | URL, options?: RequestInit) => {
      // SAFETY: each control body is the JSON dev.ts's dial writes; a "brain" call carries a BrainEvent as args[0].
      const call = JSON.parse(bodyText(options)) as {
        method: string;
        args: Array<{ _tag: string }>;
      };

      if (call.method === "brain") {
        brain.push(call.args[0]!._tag);
      }

      return Response.json({ value: call.method === "info" ? [] : null });
    };

    const logger = Logger.make(({ logLevel, cause, fiber }) => {
      if (logLevel === "Warn") {
        const span = Option.getOrNull(Context.getOption(fiber.context, Tracer.ParentSpan));
        warnings.push({ cause, span: span !== null && "name" in span ? span.name : null });
      }
    });

    yield* Effect.scoped(
      Effect.gen(function* () {
        yield* startDev(
          { name: "listener", port: 18787, build: "k1", home, ...BRAIN },
          deploy(first, (kept) => (hook = kept)),
        ).pipe(
          provide,
          // The driver's start waits for its own hook's event: a listener put in its place hangs here. A
          // healthy start takes well under a second, so this and the few shrinks below end inside Vitest's limit.
          Effect.timeout("10 seconds"),
        );

        for (const event of tail) {
          expect(() => hook(event), "the hook never throws into Alchemy").not.toThrow();
        }
      }),
    ).pipe(
      Effect.provide(
        FetchHttpClient.layer.pipe(
          Layer.provideMerge(ProcessIdGenerator.layer),
          Layer.provideMerge(SecureRandom.layerWebCrypto),
          Layer.provideMerge(rssLayer(() => 0)),
        ),
      ),
      Effect.provideService(FetchHttpClient.Fetch, fetch),
      Effect.provide(Logger.layer([logger])),
    );

    expect(heard, "the caller heard each event, in order").toEqual(
      Listener.guards.absent(listener) ? [] : all,
    );
    expect(brain, "the driver's own hook started the brain").toContain("started");

    // Each warning records one throw, in order, by the value thrown, so a swallowed throw of any kind is missed.
    expect(
      Arr.map(warnings, ({ cause }) => {
        const defect = Cause.findDefect(cause);

        return Result.isSuccess(defect) ? defect.success : "no defect";
      }),
      "one warning per throw, carrying what was thrown",
    ).toStrictEqual(thrown);
    expect(
      Arr.map(warnings, ({ span }) => span),
      "each warning lands on the brain.instance span",
    ).toEqual(Arr.map(thrown, () => "brain.instance"));
  }).pipe(Effect.provide(NodeServices.layer));

it.live.prop(
  "K1 a caller's RuntimeLifecycle listener hears every event beside the driver's, and a throw from it is logged and dropped",
  {
    first: between(1, 4_194_304),
    tail: Schema.Array(Event).check(Schema.isMaxLength(4)),
    listener: Listener,
  },
  listened,
  { arbitrary: { seed: 119120, runs: runsFor({ fast: 20, full: 100 }), maxShrinks: 3 } },
);

const crashed = { exitCode: 1, signal: null, stderr: "" };

it.live(
  "K1 scenario: a listener that throws on every event, each of the five thrown kinds once, is heard and warned five times",
  () =>
    listened({
      first: 27001,
      tail: [
        { type: "exit", worker: "listener", exit: crashed },
        { type: "restart", worker: "listener", exit: crashed, delay: 0 },
        { type: "start", worker: "listener", pid: 27003 },
        { type: "stop", worker: "listener", exit: crashed, reason: "intensity" },
      ],
      listener: Listener.cases.provided.make({
        throws: [
          { _tag: "error", message: "broke" },
          { _tag: "string", value: "broke" },
          { _tag: "undefined" },
          { _tag: "null" },
          { _tag: "object", value: { broke: "yes" } },
        ],
      }),
    }),
);
