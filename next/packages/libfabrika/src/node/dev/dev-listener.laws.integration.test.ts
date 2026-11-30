// K1, next/ (ticket 2866). A caller's RuntimeLifecycle listener hears every workerd event beside the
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
import * as Function from "effect/Function";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { ProcessIdGenerator } from "../../processes/ProcessIdGenerator.ts";
import { bodyText } from "./dev-client.test-support.ts";
import { rssLayer } from "./dev.fixture.ts";
import { startDev } from "./dev.ts";

// The brain's two settings as these laws start it: 0292's 500 MB mark and OTP's 5 s grace.
const BRAIN = { memory: 500_000_000, grace: 5000 };

const between = (minimum: number, maximum: number) => Schema.Int.check(Schema.isBetween({ minimum, maximum }));

const Exit = Schema.Struct({
  exitCode: Schema.NullOr(between(0, 255)),
  signal: Schema.NullOr(Schema.Union([Schema.Literals(["SIGTERM", "SIGKILL"]), Schema.Literal(15)])),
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

// The value itself, made once per run, so a warning's defect can be matched to it by identity.
const throwable = (thrown: typeof Thrown.Type): unknown =>
  Thrown.match(thrown, {
    error: ({ message }) => new Error(message),
    string: ({ value }) => value,
    undefined: () => undefined,
    null: () => null,
    object: ({ value }) => ({ ...value }),
  });

// (a) none provided, (q) one that records and returns, (t) one that records, then throws on chosen events.
const Listener = Schema.Union([
  Schema.TaggedStruct("absent", {}),
  Schema.TaggedStruct("quiet", {}),
  // One flag per event, the first start's included: the deploy's start plus at most four in the tail.
  Schema.TaggedStruct("throws", {
    on: Schema.Array(Schema.Boolean).check(Schema.isBetweenLength(5, 5)),
    value: Thrown,
  }),
]).pipe(Schema.toTaggedUnion("_tag"));

const deploy =
  (first: number, keep: (hook: (event: RuntimeEvent) => void) => void) => (local: Context.Context<never>) =>
    Effect.gen(function* () {
      // SAFETY: the deploy's local context holds one plugin with `sockets`, the control plugin, and it has `start`.
      const plugin = Option.getOrUndefined(
        Arr.findFirst([...local.mapUnsafe.values()], (value) => Predicate.isObjectOrArray(value) && "sockets" in value),
      ) as { start: (ports: Record<string, number>) => Effect.Effect<unknown> };

      const hook = Context.get(local, RuntimeLifecycle);
      keep(hook);
      hook({ type: "start", worker: "listener", pid: first });
      yield* plugin.start({ "fabrika-control": 27002 });
    });

it.live.prop(
  "K1 a caller's RuntimeLifecycle listener hears every event beside the driver's, and a throw from it is logged and dropped",
  {
    first: between(1, 4_194_304),
    tail: Schema.Array(Event).check(Schema.isMaxLength(4)),
    listener: Listener,
  },
  ({ first, tail, listener }) =>
    Effect.gen(function* () {
      const home = yield* FileSystem.FileSystem.use((fs) => fs.makeTempDirectoryScoped({ prefix: "k1-listener-" }));
      const all: Array<RuntimeEvent> = [{ type: "start", worker: "listener", pid: first }, ...tail];
      const heard: Array<RuntimeEvent> = [];
      const brain: Array<string> = [];
      const warnings: Array<Cause.Cause<unknown>> = [];
      let hook: (event: RuntimeEvent) => void = () => {};

      // Whether a listener is provided, which events it throws on, and the one value it throws.
      const { provided, on, value } = Listener.match(listener, {
        absent: () => ({ provided: false, on: [], value: undefined }),
        quiet: () => ({ provided: true, on: [], value: undefined }),
        throws: (t) => ({ provided: true, on: t.on.slice(0, all.length), value: throwable(t.value) }),
      });

      const caller = (event: RuntimeEvent) => {
        const at = heard.length;
        heard.push(event);

        if (on[at] === true) {
          throw value;
        }
      };

      const fetch = async (_url: RequestInfo | URL, options?: RequestInit) => {
        // SAFETY: each control body is the JSON dev.ts's dial writes; a "brain" call carries a BrainEvent as args[0].
        const call = JSON.parse(bodyText(options)) as { method: string; args: Array<{ _tag: string }> };

        if (call.method === "brain") {
          brain.push(call.args[0]!._tag);
        }

        return Response.json({ value: call.method === "info" ? [] : null });
      };

      const logger = Logger.make(({ logLevel, cause }) => {
        if (logLevel === "Warn") {
          warnings.push(cause);
        }
      });

      yield* Effect.scoped(
        Effect.gen(function* () {
          yield* startDev(
            { name: "listener", port: 18787, build: "k1", home, ...BRAIN },
            deploy(first, (kept) => (hook = kept)),
          ).pipe(
            provided ? Effect.provideService(RuntimeLifecycle, caller) : Function.identity,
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

      // A warning carries what the listener threw, so this counts the listener's failures and nothing else.
      const failures = Arr.filter(warnings, (cause) => {
        const defect = Cause.findDefect(cause);

        return Result.isSuccess(defect) && Object.is(defect.success, value);
      });

      const threw = Arr.filter(on, Function.identity);

      expect(heard, "the caller heard each event, in order").toEqual(provided ? all : []);
      expect(brain, "the driver's own hook started the brain").toContain("started");
      expect(failures.length, "one warning per event the listener threw on").toBe(threw.length);
      expect(warnings.length, "no other warning").toBe(threw.length);
    }).pipe(Effect.provide(NodeServices.layer)),
  { arbitrary: { seed: 119120, runs: runsFor({ fast: 4, full: 12 }), maxShrinks: 3 } },
);
