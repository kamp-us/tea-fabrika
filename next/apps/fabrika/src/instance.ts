import { RuntimeLifecycle } from "@alchemy.run/cloudflare-runtime/core/Runtime";
import { startDev as start } from "@kampus/libfabrika/node/dev";
import { ProcessIdGenerator } from "@kampus/libfabrika/processes/ProcessIdGenerator";
import { settings as readSettings } from "@kampus/libfabrika/workers/runtime";
import { AlchemyContext } from "alchemy/AlchemyContext";
import { ArtifactStore, createArtifactStore } from "alchemy/Artifacts";
import { AuthProvidersLive } from "alchemy/Auth/Registry";
import { deploy } from "alchemy/Deploy";
import * as Interaction from "alchemy/Interaction";
import { localState } from "alchemy/State/LocalState";
import { ByteSize, Context, DateTime, Effect, Formatter, Layer, Option, Path } from "effect";
import { stack } from "../alchemy.run.ts";
import type { Built } from "./build.ts";
import { Settings, type Options } from "./settings.ts";

export const startDev = Effect.fn("instance.startDev")(function* (built: Omit<Built, "assets">, options: Options) {
  const path = yield* Path.Path;
  const identity = options.start ?? (yield* (yield* ProcessIdGenerator).next);
  const span = yield* Effect.currentSpan;
  // A caller's own listener for Alchemy's workerd starts and exits. Its default does nothing.
  const listener = yield* RuntimeLifecycle;
  // The caller's services, so a failure of its listener is logged by its own logger, at its own level.
  const services = yield* Effect.context<never>();

  const config = Settings.make({
    settings: options.settings,
    start: identity,
    build: built.build,
    repo: options.repo,
    founding: options.founding,
    name: options.name,
    origin: options.origin ?? {
      by: `instance:${identity}`,
      for: options.founding.person,
      sentAt: DateTime.formatIso(yield* DateTime.now),
      seen: 0,
      parent: null,
      traceId: span.traceId,
    },
    ...(options.limits === undefined ? {} : { limits: options.limits }),
    ...(options.mail === undefined ? {} : { mail: options.mail }),
    ...(options.starts === undefined ? {} : { starts: options.starts }),
  });

  const checked = yield* readSettings({ INSTANCE: Formatter.formatJson(config) });

  return yield* start(
    {
      name: config.name,
      build: config.build,
      port: checked.values.port,
      home: options.home,
      // A limit past 2^53 bytes is one no process reaches, so the largest safe number stands for it.
      memory: Option.getOrElse(ByteSize.toNumber(checked.values.brainMemory), () => Number.MAX_SAFE_INTEGER),
      grace: checked.values.brainGrace,
    },
    (local, scope) => {
      const own = Context.get(local, RuntimeLifecycle);

      // Alchemy calls this inside workerd's start and its restart loop, where a throw fails the start or
      // ends the loop. So the caller's listener never throws into it: a failure is logged and dropped.
      const both = Context.add(local, RuntimeLifecycle, (event) => {
        own(event);
        Effect.runSyncWith(services)(
          Effect.sync(() => listener(event)).pipe(
            Effect.catchCause((cause) => Effect.logWarning("a caller's runtime listener failed", cause)),
          ),
        );
      });

      const engine = Layer.mergeAll(
        Layer.succeed(AlchemyContext, {
          dotAlchemy: path.join(options.home, ".alchemy"),
          dev: true,
          adopt: false,
        }),
        Layer.succeed(ArtifactStore, createArtifactStore()),
        Interaction.layerNonInteractive(),
        AuthProvidersLive,
      );

      return deploy({ stack: stack(built, checked, both), stage: "local", dev: true, scope }).pipe(
        Effect.provide(localState()),
        Effect.provide(engine),
      );
    },
  );
});
