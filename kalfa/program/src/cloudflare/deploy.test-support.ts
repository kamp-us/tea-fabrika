// The Alchemy local-dev layer the runner object's integration tests run on (ticket 2146), a copy of the Ledger's own
// (`kalfa/ledger/src/cloudflare/deploy.test-support.ts`), which a package may not import, as `kalfa/github`'s login Worker runs its own
// (`kalfa/github/src/Login.integration.test.ts`): it builds one plain module Worker with Alchemy, its classes bound in `env`, runs it in workerd on a free
// port of 127.0.0.1, and stops it with the scope (ticket 3221). It starts workerd and binds a port, so only `*.integration.test.ts` files use it, and
// they run in the lead's proof run, on main's full run and in the scheduled run, never on the laptop.
import { createServer } from "node:net";

import { NodeServices } from "@effect/platform-node";
import type { deploy as deployFn } from "alchemy/Deploy";
import { Context, Effect, FileSystem, Layer, Path, Predicate, Schedule, Schema } from "effect";
import { FetchHttpClient, HttpClient } from "effect/http";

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

/** A port of 127.0.0.1 no one holds now. */
const freePort: Effect.Effect<number> = Effect.callback<number>((resume) => {
  const server = createServer();

  server.listen({ port: 0, host: "127.0.0.1", exclusive: true }, () => {
    const address = server.address();
    const port = Predicate.hasProperty(address, "port") ? Number(address.port) : 0;

    server.close(() => resume(Effect.succeed(port)));
  });
});

/** Where the fixture Worker answers: `http://127.0.0.1:<port>`. */
export class Deployed extends Context.Service<Deployed, { readonly origin: string }>()(
  "@kalfa/program/cloudflare/deploy.test-support.Deployed",
) {}

/** The stack a test runs: made by its own file, from its fixture Worker, on the port it is handed. */
type Made = Parameters<typeof deployFn>[0]["stack"];

/** The Alchemy modules a stack is made with, loaded after the environment is set, and the port its Worker answers on. */
interface Makers {
  readonly Alchemy: typeof import("alchemy");
  readonly Cloudflare: typeof import("@alchemy.run/cloudflare");
  readonly port: number;
}

/** The stack `make` gives, built and run by Alchemy's local dev; released with the scope. */
export const deployed = (stack: string, make: (makers: Makers) => Promise<Made>) =>
  Layer.effect(
    Deployed,
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const home = yield* fs.makeTempDirectoryScoped({ prefix: `${stack}-` });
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
      const made = yield* load(() => make({ Alchemy, Cloudflare, port }));

      yield* deploy({ stack: made, stage: "local", dev: true, scope: yield* Effect.scope }).pipe(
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

      const origin = `http://127.0.0.1:${port}`;

      // `deploy` returns once Alchemy says the dev server started; this one request confirms the Worker answers.
      yield* HttpClient.get(`${origin}/ready`).pipe(
        Effect.retry({ times: 100, schedule: Schedule.spaced("100 millis") }),
      );

      return { origin };
    }).pipe(Effect.provide([NodeServices.layer, FetchHttpClient.layer])),
  );
