import { RuntimeLifecycle, type RuntimeEvent } from "@alchemy.run/cloudflare-runtime/core/Runtime";
import { NodeServices } from "@effect/platform-node";
import { expect, it } from "@effect/vitest";
import type { BrainEvent } from "@kampus/libfabrika/brain-event";
import { ProcessIdGenerator } from "@kampus/libfabrika/processes/ProcessIdGenerator";
import * as Declarations from "@kampus/libfabrika/settings/Declarations";
import type { settings } from "@kampus/libfabrika/workers/runtime";
import { runsFor } from "@kampus/vitest";
import {
  Array as Arr,
  Context,
  Deferred,
  Effect,
  Fiber,
  FileSystem,
  Layer,
  Match,
  Predicate,
  Schema,
} from "effect";
import { SecureRandom } from "effect/crypto";
import { FetchHttpClient } from "effect/http";
import { vi } from "vitest";

import type { Built } from "./build.ts";
import * as RecordWireTest from "./record-wire.test-support.ts";
import { rssStandIn } from "./rss.fixture.ts";

// P12, fabrika/. Exercise startDev twice with one real home. Deployment and HTTP are fake.
// The link law skips only the flush-to-disk waits. The outbox's own law in
// fabrika/packages/libfabrika/src/node/dev/local-dev.test.ts pins the sync calls and their order.
// The deployment reports a made-up pid, 27001, so nothing here may sample or signal it for real:
// the memory sample answers 0 KiB for every pid, and `process.kill` is a spy each law checks.
vi.mock("../alchemy.run.ts", () => ({
  stack: (
    _built: Pick<Built, "brain">,
    _config: Effect.Success<ReturnType<typeof settings>>,
    local: Context.Context<never>,
  ) => local,
}));

vi.mock("alchemy/Deploy", () => ({
  deploy: ({ stack }: { stack: Context.Context<never> }) =>
    Effect.gen(function* () {
      // SAFETY: Context's `mapUnsafe` types its values as `any`; `unknown` only drops that, and the
      // find below checks each entry with `typeof` and `in` before it reads one.
      const entries = [...stack.mapUnsafe.values()] as Array<unknown>;
      const plugin = entries.find(
        (entry) => Predicate.isObjectOrArray(entry) && "sockets" in entry,
      );

      if (!Predicate.isObjectOrArray(plugin) || !("start" in plugin)) {
        return yield* Effect.die("test deployment has no control plugin");
      }

      // SAFETY: the only entry with `sockets` is the ControlPlugin dev.ts adds to the stack's context,
      // and its `start` is Alchemy's PluginConfig hook, which takes the runtime's ports record.
      const start = plugin.start as (ports: Record<string, number>) => Effect.Effect<unknown>;
      const observe = Context.get(stack, RuntimeLifecycle);
      observe({ type: "start", worker: "fabrika", pid: 27001 });
      yield* start({ "fabrika-control": 27002 });
      // Let the real lifecycle queue consume its start event before the real outbox flush.
      yield* Effect.yieldNow;
    }),
}));

const fileWithoutSync = (file: FileSystem.File): FileSystem.File => ({
  [FileSystem.FileTypeId]: file[FileSystem.FileTypeId],
  get stat() {
    return file.stat;
  },
  sync: Effect.void,
  seek: (offset, from) => file.seek(offset, from),
  read: (buffer, options) => file.read(buffer, options),
  readAlloc: (size, options) => file.readAlloc(size, options),
  truncate: (length) => file.truncate(length),
  write: (buffer) => file.write(buffer),
  writeAll: (buffer) => file.writeAll(buffer),
});

const filesWithoutSync = Layer.effect(
  FileSystem.FileSystem,
  Effect.map(FileSystem.FileSystem, (fs) =>
    FileSystem.make({
      ...fs,
      open: (...args) => Effect.map(fs.open(...args), fileWithoutSync),
    }),
  ),
).pipe(Layer.provideMerge(NodeServices.layer));

// A test's folder, its stubbed home and its fetch spy all go back through the test's scope (1802).
const sandbox = Effect.gen(function* () {
  const folder = yield* FileSystem.FileSystem.use((fs) =>
    fs.makeTempDirectoryScoped({ prefix: "p12-m-" }),
  ).pipe(Effect.provide(NodeServices.layer), Effect.orDie);

  yield* Effect.acquireRelease(
    Effect.sync(() => vi.stubEnv("FABRIKA_HOME", folder)),
    () => Effect.sync(() => vi.unstubAllEnvs()),
  );

  return folder;
});

// One stand-in takes every request: the entry's own client is handed it (`fetchClient`), and the
// global `fetch` is the same stand-in for the scope, so a request on any other path is seen too.
const spyOnFetch = (impl: typeof fetch) =>
  Effect.acquireRelease(
    Effect.sync(() => {
      const fetched = vi.fn(impl);
      vi.stubGlobal("fetch", fetched);

      return fetched;
    }),
    () => Effect.sync(() => vi.unstubAllGlobals()),
  );

// No real signal leaves these laws: every `process.kill` reaches this spy, and each law checks that
// none came.
const spyOnKill = Effect.acquireRelease(
  Effect.sync(() => vi.spyOn(process, "kill").mockReturnValue(true)),
  (spy) => Effect.sync(() => spy.mockRestore()),
);

// The brain's memory sample answers 0 KiB for every pid, so it never reads the made-up pid with a
// real `ps` and never replaces it. Every other command runs for real.
const quietMemory = rssStandIn(() => 0).pipe(Layer.provide(NodeServices.layer));

// The entry's own client, sending through this run's stand-in: a real process hands it the global
// `fetch` once, and a law hands it a new stand-in on every run.
const fetchClient = (fetched: typeof fetch) =>
  FetchHttpClient.layer.pipe(Layer.provide(Layer.succeed(FetchHttpClient.Fetch, fetched)));

/** A stubbed `fetch` call's body as text, sent as a string or as the client's bytes. */
// SAFETY: dev.ts sends each control call with HttpClientRequest.bodyText, an HttpBody Uint8Array,
// and Effect's FetchHttpClient hands `fetch` that body's bytes, so a body that is not a string is one.
const bodyText = (options: RequestInit | undefined): string =>
  Predicate.isString(options?.body)
    ? options.body
    : new TextDecoder().decode(options?.body as Uint8Array);

// The installed runner takes runs and a seed, so the old example runs first from this callback.
const buildsPair = Schema.Tuple([Schema.NonEmptyString, Schema.NonEmptyString]);

const pinned: ReadonlyArray<readonly [string, string]> = [["build-a", "build-b"]];

it.live.prop(
  "Q11-start rejects invalid quota byte sizes before making a request",
  {
    field: Schema.Literals([
      "storage",
      "project.bytes",
      "project.message.bytes",
      "process.bytes",
      "process.message.bytes",
    ]),
    suffix: Schema.String,
  },
  ({ field, suffix }) =>
    Effect.gen(function* () {
      const { startDev } = yield* Effect.promise(() => import("./instance.ts"));
      const folder = yield* sandbox;
      const fetched = yield* spyOnFetch(async () => Response.json({ value: null }));

      const fixture = yield* RecordWireTest.startupFixture({
        home: folder,
        name: "quota-start",
        person: "person-test",
        founder: "public-test-key",
        window: null,
        port: 18787,
        build: "quota-start",
      });

      // The quota values ride in the settings snapshot, each as its declared schema encodes it.
      const values: Record<string, Schema.Json> = { ...fixture.settings.values };

      const recovery = yield* Schema.decodeUnknownEffect(
        Schema.toEncoded(Declarations.recovery.schema),
      )(values[Declarations.recovery.path]);

      const invalid = `invalid:${suffix}`;
      const { project, process } = recovery;

      if (field === "storage") {
        values[Declarations.storage.path] = invalid;
      } else {
        values[Declarations.recovery.path] = {
          project: Match.value(field).pipe(
            Match.when("project.bytes", () => ({ ...project, bytes: invalid })),
            Match.when("project.message.bytes", () => ({
              ...project,
              message: { ...project.message, bytes: invalid },
            })),
            Match.orElse(() => project),
          ),
          process: Match.value(field).pipe(
            Match.when("process.bytes", () => ({ ...process, bytes: invalid })),
            Match.when("process.message.bytes", () => ({
              ...process,
              message: { ...process.message, bytes: invalid },
            })),
            Match.orElse(() => process),
          ),
        };
      }

      // The snapshot's envelope accepts any JSON; each declared byte-size codec must still reject it.
      const declaration = field === "storage" ? Declarations.storage : Declarations.recovery;
      expect(Schema.decodeUnknownResult(declaration.schema)(values[declaration.path])._tag).toBe(
        "Failure",
      );
      const config = { ...fixture, settings: { ...fixture.settings, values } };

      const result = yield* Effect.scoped(
        startDev({ build: "quota-start", brain: "unused.mjs", programs: {} }, config),
      ).pipe(
        Effect.provide(
          fetchClient(fetched).pipe(
            Layer.provideMerge(ProcessIdGenerator.layer),
            Layer.provideMerge(SecureRandom.layerWebCrypto),
            Layer.provideMerge(filesWithoutSync),
          ),
        ),
        Effect.result,
      );

      expect(result).toMatchObject({ _tag: "Failure", failure: { _tag: "SchemaError" } });
      expect(fetched).not.toHaveBeenCalled();
    }),
  { arbitrary: { seed: 119120, runs: runsFor({ fast: 3, full: 40 }) } },
);

it.live.prop(
  "a later dev command links its first start to the last runtime in that home",
  [buildsPair],
  ([generated]) =>
    Effect.forEach(
      [...pinned, generated],
      (builds) =>
        Effect.gen(function* () {
          const { startDev } = yield* Effect.promise(() => import("./instance.ts"));
          const folder = yield* sandbox;
          const events: Array<typeof BrainEvent.Type> = [];

          const fetched = yield* spyOnFetch(async (_url, options) => {
            // SAFETY: dev.ts's dial writes every body as JSON.stringify({ target, project, name, method,
            // args }), and its outbox flush sends method "brain" with args `[event]`, a BrainEvent; only
            // that method's args are read below.
            const call = JSON.parse(bodyText(options)) as {
              method: string;
              args: Array<typeof BrainEvent.Type>;
            };

            if (call.method === "brain") {
              events.push(call.args[0]!);
            }

            return Response.json({ value: call.method === "info" ? [] : null });
          });

          const kill = yield* spyOnKill;

          const config = {
            home: folder,
            name: "life-contract",
            person: "person-test",
            founder: "public-test-key",
            window: null,
            port: 18787,
          };

          for (const build of builds) {
            const fixture = yield* RecordWireTest.startupFixture(config);

            yield* Effect.scoped(
              startDev({ build, brain: "unused.mjs", programs: {} }, fixture),
            ).pipe(
              Effect.provide(
                fetchClient(fetched).pipe(
                  Layer.provideMerge(ProcessIdGenerator.layer),
                  Layer.provideMerge(SecureRandom.layerWebCrypto),
                  Layer.provideMerge(quietMemory),
                  Layer.provideMerge(filesWithoutSync),
                ),
              ),
            );
          }

          expect(kill).not.toHaveBeenCalled();
          const starts = events.filter((event) => event._tag === "started");
          expect(starts).toHaveLength(2);
          expect(starts[1]).toMatchObject({ after: starts[0]!.start, build: builds[1] });
          expect(starts[1]!.start).not.toBe(starts[0]!.start);
        }),
      { discard: true, concurrency: 1 },
    ),
  { arbitrary: { seed: 119120, runs: runsFor({ fast: 3, full: 20 }) } },
);

it.live.prop(
  "instance readiness waits for the started event to reach the ledger",
  [Schema.String.check(Schema.isUUID())],
  ([build]) =>
    Effect.gen(function* () {
      const folder = yield* sandbox;
      const reached = yield* Deferred.make<void>();
      const release = yield* Deferred.make<void>();
      const events: Array<typeof BrainEvent.Type> = [];
      // The fetch stand-in is a plain async callback, so it runs with this law's services.
      const context = yield* Effect.context();

      const fetched = yield* spyOnFetch(async (_url, options) => {
        // SAFETY: each control body is the `{ target, project, name, method, args }` JSON dev.ts's dial
        // writes; a "brain" call, the one branch below, carries the flushed BrainEvent as `args[0]`.
        const call = JSON.parse(bodyText(options)) as {
          method: string;
          args: Array<typeof BrainEvent.Type>;
        };

        if (call.method === "brain") {
          events.push(call.args[0]!);
          Effect.runSyncWith(context)(Deferred.succeed(reached, undefined));
          await Effect.runPromiseWith(context)(Deferred.await(release));
        }

        return Response.json({ value: call.method === "write" ? { _tag: "written" } : null });
      });

      const kill = yield* spyOnKill;
      const { startDev } = yield* Effect.promise(() => import("./instance.ts"));
      yield* Effect.gen(function* () {
        const fixture = yield* RecordWireTest.startupFixture({
          home: folder,
          name: "life-contract",
          person: "person-test",
          founder: "public-test",
          window: null,
          port: 18787,
        });

        const starting = yield* Effect.forkChild(
          startDev({ build, brain: "unused.mjs", programs: {} }, fixture),
        );
        yield* Deferred.await(reached);
        yield* Effect.yieldNow;
        expect(starting.pollUnsafe()).toBeUndefined();
        expect(events).toMatchObject([{ _tag: "started", reason: "open", build }]);
        yield* Deferred.succeed(release, undefined);
        yield* Fiber.join(starting);
      }).pipe(
        Effect.ensuring(Deferred.succeed(release, undefined)),
        Effect.scoped,
        Effect.provide(
          fetchClient(fetched).pipe(
            Layer.provideMerge(ProcessIdGenerator.layer),
            Layer.provideMerge(SecureRandom.layerWebCrypto),
            Layer.provideMerge(quietMemory),
            Layer.provideMerge(NodeServices.layer),
          ),
        ),
      );
      expect(kill).not.toHaveBeenCalled();
    }),
  { arbitrary: { seed: 119120, runs: runsFor({ fast: 3, full: 10 }) } },
);

it.live.prop(
  "W2 a caller's RuntimeLifecycle listener hears the workerd start beside libfabrika's, which still starts the brain, even when the caller's listener throws",
  // The stand-in deployment sends one event, the start of pid 27001; W1 holds every kind. What varies
  // is whether the caller's listener throws on it.
  { throws: Schema.Boolean },
  ({ throws }) =>
    Effect.gen(function* () {
      const folder = yield* sandbox;
      // localInstance sets these two for Alchemy; stubbed first, so the scope gives the old values back.
      yield* Effect.acquireRelease(
        Effect.sync(() => {
          vi.stubEnv("DO_NOT_TRACK", process.env.DO_NOT_TRACK);
          vi.stubEnv("ALCHEMY_HOME", process.env.ALCHEMY_HOME);
        }),
        () => Effect.sync(() => vi.unstubAllEnvs()),
      );
      const events: Array<typeof BrainEvent.Type> = [];

      const fetched = yield* spyOnFetch(async (_url, options) => {
        // SAFETY: as in the laws above, each control body is the JSON dev.ts's dial writes, and a "brain"
        // call carries the flushed BrainEvent as `args[0]`.
        const call = JSON.parse(bodyText(options)) as {
          method: string;
          args: Array<typeof BrainEvent.Type>;
        };

        if (call.method === "brain") {
          events.push(call.args[0]!);
        }

        return Response.json({ value: call.method === "info" ? [] : null });
      });

      const kill = yield* spyOnKill;
      const { localInstance } = yield* Effect.promise(() => import("./local-instance.ts"));
      const heard: Array<RuntimeEvent> = [];

      const fixture = yield* RecordWireTest.startupFixture({
        home: folder,
        name: "life-contract",
        person: "person-test",
        founder: "public-test-key",
        window: null,
        port: 18787,
      });

      yield* localInstance({ build: "w2", brain: "unused.mjs", programs: {} }, fixture).pipe(
        Effect.provideService(RuntimeLifecycle, (event) => {
          heard.push(event);

          if (throws) {
            throw new Error("the caller's listener broke");
          }
        }),
        // libfabrika's start waits for its own listener's event: a listener put in its place hangs here.
        Effect.timeout("30 seconds"),
        Effect.scoped,
        Effect.provide(
          FetchHttpClient.layer
            .pipe(Layer.provide(Layer.succeed(FetchHttpClient.Fetch, fetched)))
            .pipe(
              Layer.provideMerge(SecureRandom.layerWebCrypto),
              Layer.provideMerge(quietMemory),
              Layer.provideMerge(filesWithoutSync),
            ),
        ),
      );

      expect(heard, "the caller's listener heard the start").toEqual([
        { type: "start", worker: "fabrika", pid: 27001 },
      ]);
      expect(
        Arr.map(events, (event) => event._tag),
        "libfabrika's listener started the brain",
      ).toContain("started");
      expect(kill).not.toHaveBeenCalled();
    }),
  { arbitrary: { seed: 119120, runs: runsFor({ fast: 4, full: 8 }) } },
);
