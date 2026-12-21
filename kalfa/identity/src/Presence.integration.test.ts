// P10 uses the same scoped Alchemy local dev host as the GitHub login law.
import { createServer } from "node:net";

import { NodeServices } from "@effect/platform-node";
import { expect, layer } from "@effect/vitest";
import { Context, Effect, FileSystem, Layer, Path, Predicate, Schedule, Schema } from "effect";
import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/http";

import { Signed } from "./index.ts";
import { SEED } from "./Keys.test-support.ts";
import { draw, proof } from "./Presence.test-support.ts";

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

/** A port no one holds now, on 127.0.0.1. */
const freePort: Effect.Effect<number> = Effect.callback<number>((resume) => {
  const server = createServer();

  server.listen({ port: 0, host: "127.0.0.1", exclusive: true }, () => {
    const address = server.address();
    const port = Predicate.hasProperty(address, "port") ? Number(address.port) : 0;

    server.close(() => resume(Effect.succeed(port)));
  });
});

class Deployed extends Context.Service<Deployed, { readonly port: number }>()(
  "@kalfa/identity/Presence.integration.test/Deployed",
) {}

/** The passkey Worker, built and run by Alchemy's local dev on a port of its own; released with the scope. */
const deployed = Layer.effect(
  Deployed,
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const home = yield* fs.makeTempDirectoryScoped({ prefix: "presence-" });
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
    // A plain module Worker, bundled by Alchemy, with Node compatibility off. workerd turns both of its modes on by default from
    // 2026-08-04, so both are turned off by name: with only the first, `process`, `Buffer` and `node:crypto` are still there.
    const stack = Alchemy.Stack(
      "identity-presence",
      { providers: Cloudflare.providers(), state: Alchemy.localState() },
      Cloudflare.Worker("PasskeyHost", {
        main: path.join(import.meta.dirname, "presence-worker.test-support.ts"),
        dev: { host: "127.0.0.1", port, strictPort: true },
        compatibility: { date: "2026-10-12", flags: ["no_nodejs_compat", "no_nodejs_compat_v2"] },
      }).pipe(Effect.asVoid),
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

    // Any answer to a GET says the Worker is up.
    yield* HttpClient.get(`http://127.0.0.1:${port}/ready`).pipe(
      Effect.retry({ times: 100, schedule: Schedule.spaced("100 millis") }),
    );

    return { port };
  }).pipe(Effect.provide([NodeServices.layer, FetchHttpClient.layer])),
);

layer(deployed, { excludeTestServices: true, timeout: "120 seconds" })(
  "passkey proof on workerd",
  (it) => {
    it.effect.prop(
      "P10 workerd without Node compatibility accepts the exact order and refuses another quantity",
      draw,
      ({ scene, text, count }) =>
        Effect.gen(function* () {
          const { port } = yield* Deployed;
          const { first, signed, stream, id, assertion, value } = proof(scene, text, count);
          const encode = Schema.encodeSync(Signed.Json);
          const response = yield* HttpClientRequest.post(`http://127.0.0.1:${port}/check`).pipe(
            HttpClientRequest.bodyJsonUnsafe({
              first: encode(first),
              signed: encode(signed),
              stream,
              id,
              assertion,
              value,
            }),
            HttpClient.execute,
          );
          expect(response.status).toBe(200);
          expect(yield* response.text).toBe("true,false");
        }).pipe(Effect.provide(FetchHttpClient.layer)),
      { arbitrary: { seed: SEED, runs: 1 } },
    );
  },
);
