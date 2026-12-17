// G1 to G12, and the push laws U1 to U8 (ticket 3223), on real workerd: the same suite the stand-in runs on every pull request (`Gateway.test.ts`), run against the fixture app on `serve`
// mounted in a Durable Object by `gateway-worker.test-support.ts`, through Alchemy's local dev. It is an integration law: it starts workerd and
// binds a port on 127.0.0.1, so the laptop refuses it by its name and it runs in the lead's proof run and on main's full run. Its point is that the
// stand-in keeps the platform's rules, so no stand-in could replace it. The suite registers G9 first: it is the first proof that real workerd lets a
// server close with 1011, and the fallback if it does not is 4011 with an empty reason, a code every world allows.
//
// One run of three draws, each on an object of its own and side by side: a sleep waits for the platform's idle timer, so the 12 seconds are waited
// once for the three, not three times one after another (a test has 60 seconds). A run sleeps at most once. What the stand-in alone can make
// (an error event, a socket whose attachment another part of the class wrote, options a cast lets through, a stale note) is left to it; the suite
// asks each world what it can do.
import { NodeServices, NodeSocket } from "@effect/platform-node";
import { layer } from "@effect/vitest";
import { Context, Effect, FileSystem, Layer, Path, Queue, Schedule, Schema } from "effect";
import type { Scope } from "effect";
import { FetchHttpClient, HttpClient } from "effect/http";
import { Socket } from "effect/socket";

import { REAL_SCRIPT } from "./gateway-fixture.test-support.ts";
import { ReportText } from "./gateway-wire.test-support.ts";
import { gatewayLaws } from "./GatewayLaws.test-support.ts";
import type { Session, World } from "./GatewayWorld.test-support.ts";
import { pingLaws } from "./PingLaws.test-support.ts";
import { clientOn, freePort } from "./Platform.test-support.ts";
import { PushOutcome, TargetText } from "./push-wire.test-support.ts";
import { pushLaws } from "./PushLaws.test-support.ts";

/** How long the object is left alone: the platform says 10 seconds with no event (R0 saw 12 enough), and this is 12. */
const IDLE = "12 seconds";

/** How long an event that never comes is waited for, as R0's. */
const SETTLE = "3 seconds";

/** A module that would not load. It is a fault of the set-up, so the layer dies with it. */
class LoadFailed extends Schema.TaggedError<LoadFailed, { readonly brand: unique symbol }>()(
  "LoadFailed",
  {
    cause: Schema.Defect(),
  },
) {}

/** A module loaded now, after the environment is set. */
const load = <A>(module: () => Promise<A>) =>
  Effect.orDie(Effect.tryPromise({ try: module, catch: (cause) => new LoadFailed({ cause }) }));

class Deployed extends Context.Service<Deployed, { readonly port: number }>()(
  "@kalfa/transport/cloudflare/GatewayLaws.integration.test.Deployed",
) {}

/** The gateway Worker, built and run by Alchemy's local dev on a port of its own; released with the scope. */
const deployed = Layer.effect(
  Deployed,
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const home = yield* fs.makeTempDirectoryScoped({ prefix: "g-" });
    const port = yield* freePort;

    // Alchemy reads these two variables itself, so this file is the one place that writes them.
    yield* Effect.acquireRelease(
      Effect.sync(() => {
        const saved = [process.env.ALCHEMY_HOME, process.env.DO_NOT_TRACK] as const;

        process.env.ALCHEMY_HOME = path.join(home, "alchemy");
        process.env.DO_NOT_TRACK = "1";

        return saved;
      }),
      (saved) =>
        Effect.sync(() => {
          for (const [key, value] of [
            ["ALCHEMY_HOME", saved[0]],
            ["DO_NOT_TRACK", saved[1]],
          ] as const) {
            if (value === undefined) {
              delete process.env[key];
            } else {
              process.env[key] = value;
            }
          }
        }),
    );

    const Cloudflare = yield* load(() => import("@alchemy.run/cloudflare"));
    const Alchemy = yield* load(() => import("alchemy"));
    const { deploy } = yield* load(() => import("alchemy/Deploy"));
    const { localState } = yield* load(() => import("alchemy/State/LocalState"));
    const { AlchemyContext } = yield* load(() => import("alchemy/AlchemyContext"));
    const { ArtifactStore, createArtifactStore } = yield* load(() => import("alchemy/Artifacts"));
    const Interaction = yield* load(() => import("alchemy/Interaction"));
    const { AuthProvidersLive } = yield* load(() => import("alchemy/Auth/Registry"));

    // A plain async Worker: its module's default export routes, and its plain class is bound by name (ticket 3222).
    const stack = Alchemy.Stack(
      "gateway-gate",
      { providers: Cloudflare.providers(), state: Alchemy.localState() },
      Effect.asVoid(
        Cloudflare.Worker("GatewayGateHost", {
          main: path.join(import.meta.dirname, "gateway-worker.test-support.ts"),
          env: { GATES: Cloudflare.DurableObject("GatewayGate") },
          dev: { host: "127.0.0.1", port, strictPort: true },
          compatibility: { date: "2026-10-12" },
        }),
      ),
    );

    yield* deploy({ stack, stage: "local", dev: true, scope: yield* Effect.scope }).pipe(
      Effect.asVoid,
      Effect.provide(
        localState().pipe(
          Layer.provideMerge(
            Layer.mergeAll(
              Layer.succeed(AlchemyContext, {
                dotAlchemy: path.join(home, ".alchemy"),
                dev: true,
                adopt: false,
              }),
              Layer.succeed(ArtifactStore, createArtifactStore()),
              Interaction.layerNonInteractive(),
              AuthProvidersLive,
            ),
          ),
        ),
      ),
    );

    // Any answer says the Worker is up: this path names no object and role, so the Worker answers 404.
    yield* HttpClient.get(`http://127.0.0.1:${port}/ready`).pipe(
      Effect.retry({ times: 100, schedule: Schedule.spaced("100 millis") }),
    );

    return { port };
  }).pipe(Effect.provide([NodeServices.layer, FetchHttpClient.layer])),
);

let objects = 0;

/** A client of one real socket: its frames and its writer, read in the background until the scope ends. */
const dial = (url: string, reports: Queue.Queue<typeof ReportText.Type>) =>
  Effect.gen(function* () {
    const socket = yield* Effect.provide(Socket.Socket, NodeSocket.layerWebSocket(url));
    const client = yield* Effect.orDie(clientOn(socket, url));
    const writer = yield* socket.writer;

    return { client, reports, bytes: (data) => Effect.orDie(writer.write(data)) } satisfies Session;
  });

/** A world on real workerd: one object of its own, its three sockets told apart by path, its reports read from the log socket. */
const workerd: Effect.Effect<World, never, Deployed | Scope.Scope> = Effect.gen(function* () {
  const { port } = yield* Deployed;
  const base = `ws://127.0.0.1:${port}/g-${(objects += 1)}`;
  const reports = yield* Queue.unbounded<typeof ReportText.Type>();

  // The log socket first, so no report can be made before it is there to carry it.
  const log = yield* Effect.orDie(
    clientOn(
      yield* Effect.provide(Socket.Socket, NodeSocket.layerWebSocket(`${base}/log`)),
      `${base}/log`,
    ),
  );

  yield* Effect.forkScoped(
    Effect.forever(
      Effect.flatMap(Queue.take(log.inbox), (text) =>
        Effect.flatMap(Effect.orDie(Schema.decodeUnknownEffect(ReportText)(text)), (report) =>
          Queue.offer(reports, report),
        ),
      ),
    ),
  );

  const session = (path: string) => Effect.orDie(dial(`${base}/${path}`, reports));

  return {
    kind: "workerd",
    maxSleeps: 1,
    patience: "10 seconds",
    // The fixture's `open` and `closed` are the Worker's own: a world on real workerd does what it does.
    script: REAL_SCRIPT,
    open: (options) =>
      session(
        options === undefined
          ? "main"
          : `main?options=${encodeURIComponent(JSON.stringify(options))}`,
      ),
    stranger: session("stranger"),
    accept: (tags) => session(`stranger?tags=${encodeURIComponent(JSON.stringify(tags))}`),
    // A plain request the class's `fetch` answers by pushing, outside any socket event.
    push: (to, value) =>
      HttpClient.get(
        `${base.replace(/^ws/u, "http")}/push?to=${encodeURIComponent(Schema.encodeSync(TargetText)(to))}&value=${encodeURIComponent(JSON.stringify(value))}`,
      ).pipe(
        Effect.flatMap((response) => response.text),
        Effect.flatMap(Schema.decodeUnknownEffect(PushOutcome)),
        Effect.provide(FetchHttpClient.layer),
        Effect.orDie,
      ),
    sleep: Effect.sleep(IDLE),
    settle: Effect.sleep(SETTLE),
    watch: (effect) => effect,
  };
});

layer(deployed, { excludeTestServices: true, timeout: "120 seconds" })(
  "G1 to G12 on real workerd",
  (it) => {
    gatewayLaws(it.effect, () => workerd, { runs: 1, draws: 3, concurrency: "unbounded" });
    pushLaws(it.effect, () => workerd, { runs: 1, draws: 3, concurrency: "unbounded" });
    // G18 (ticket 2069): the platform answers the ping, awake and asleep, and no handler sees it. One run, in the same deploy.
    pingLaws(it.effect, () => workerd, { runs: 1 });
  },
);
